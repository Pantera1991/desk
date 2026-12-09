//! What a linked git worktree holds (branch, changes, merged or not) and its
//! removal: `git worktree remove`, never with `--force`.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// Branches a worktree is merged into, and that are never deleted.
pub const PROTECTED: [&str; 3] = ["main", "master", "develop"];

const READ: Duration = Duration::from_secs(3);

/// How long `git worktree remove` may take. It deletes the folder, build
/// output included: tens of gigabytes take minutes. A cut-off removal leaves
/// half a folder behind, so the limit only stops a git that hangs for good.
const REMOVE_LIMIT: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    pub path: String,
    /// Branch name, or 7 characters of the commit when detached.
    pub branch: Option<String>,
    pub detached: bool,
    /// Changed or untracked paths; ignored ones are not counted.
    pub dirty: usize,
    /// Every commit of HEAD is in a base branch, as it is or as the same change
    /// under another commit.
    pub merged: bool,
    /// HEAD itself is in a base branch: its branch can go without losing a commit.
    pub contained: bool,
    /// Commits of HEAD outside `base`.
    pub ahead: usize,
    /// The base it is merged into, else the closest one ("upstream/main").
    pub base: Option<String>,
    /// Ignored files and folders, as `git status` names them ("src-tauri/target/", ".env").
    pub ignored: Vec<String>,
}

/// `git` in `dir`: `(exit code, stdout, stderr)`; None when it is missing,
/// could not start or ran past `timeout`.
fn git(dir: &Path, args: &[&str], timeout: Duration) -> Option<(i32, String, String)> {
    let git = crate::agents::which("git")?;
    // A repository's own config cannot start a program through fsmonitor.
    let mut all = vec!["-C", dir.to_str()?, "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false"];
    all.extend_from_slice(args);
    crate::proc::run_status(&git, &all, timeout).ok()
}

/// stdout of a `git` call that succeeded.
fn read(dir: &Path, args: &[&str]) -> Option<String> {
    let (code, out, _) = git(dir, args, READ)?;
    (code == 0).then_some(out)
}

/// Base refs of a repository: local and remote `main`, `master`, `develop`.
fn bases(work_tree: &Path) -> Vec<String> {
    let Some(out) = read(work_tree, &["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]) else {
        return Vec::new();
    };
    out.lines()
        .map(str::trim)
        .filter(|r| {
            let name = r
                .strip_prefix("refs/heads/")
                .or_else(|| r.strip_prefix("refs/remotes/").and_then(|x| x.split_once('/')).map(|(_, b)| b));
            name.is_some_and(|n| PROTECTED.contains(&n))
        })
        .map(str::to_string)
        .collect()
}

/// State of a linked worktree; `None` when `work_tree` is not one, `git` is
/// missing, fails or does not answer in time.
pub fn state(work_tree: &Path) -> Option<WorktreeState> {
    crate::git::main_repo_of(work_tree)?;
    let head = std::fs::read_to_string(crate::git::git_dir(work_tree)?.join("HEAD")).ok()?;
    let detached = !head.trim_start().starts_with("ref:");
    let branch = crate::git::branch(work_tree);

    let status = read(work_tree, &["status", "--porcelain", "--ignored"])?;
    let mut dirty = 0;
    let mut ignored = Vec::new();
    for line in status.lines().filter(|l| !l.trim().is_empty()) {
        match line.strip_prefix("!! ") {
            // As git names it: a whole ignored folder is one entry ("src-tauri/target/").
            Some(path) => ignored.push(path.trim_matches('"').to_string()),
            None => dirty += 1,
        }
    }
    ignored.sort();
    ignored.dedup();

    let own = (!detached).then(|| branch.as_ref().map(|b| format!("refs/heads/{b}"))).flatten();
    let bases: Vec<String> = bases(work_tree).into_iter().filter(|b| Some(b) != own.as_ref()).collect();
    let short = |base: &str| {
        base.strip_prefix("refs/heads/")
            .or_else(|| base.strip_prefix("refs/remotes/"))
            .unwrap_or(base)
            .to_string()
    };
    // HEAD itself in a base: nothing of it can be lost.
    let mut contained_in = None;
    for base in &bases {
        if git(work_tree, &["merge-base", "--is-ancestor", "HEAD", base], READ)?.0 == 0 {
            contained_in = Some(short(base));
            break;
        }
    }
    // Else the same changes under other commits (a rebase, a cherry-pick).
    // `git cherry` does not list merge commits, so work put into one would
    // go unseen: a branch with a merge of its own is never taken as merged.
    let mut same_in = None;
    let mut closest: Option<(usize, String)> = None;
    if contained_in.is_none() {
        for base in &bases {
            let range = format!("{base}..HEAD");
            let count = |args: &[&str]| read(work_tree, args)?.trim().parse::<usize>().ok();
            let merges = count(&["rev-list", "--count", "--merges", &range])?;
            let picked = merges == 0
                && read(work_tree, &["cherry", base, "HEAD"]).is_some_and(|out| !out.lines().any(|l| l.starts_with('+')));
            if picked {
                same_in = Some(short(base));
                break;
            }
            let ahead = count(&["rev-list", "--count", &range])?;
            if closest.as_ref().is_none_or(|(n, _)| ahead < *n) {
                closest = Some((ahead, short(base)));
            }
        }
    }
    let contained = contained_in.is_some();
    let merged_into = contained_in.or(same_in);
    let merged = merged_into.is_some();
    let (ahead, base) = match (merged_into, closest) {
        (Some(base), _) => (0, Some(base)),
        (None, Some((ahead, base))) => (ahead, Some(base)),
        (None, None) => (0, None),
    };
    Some(WorktreeState {
        path: work_tree.to_string_lossy().into_owned(),
        branch,
        detached,
        dirty,
        merged,
        contained,
        ahead,
        base,
        ignored,
    })
}

/// States of many worktrees at once, in the order of `paths`.
pub fn states(paths: &[PathBuf]) -> Vec<Option<WorktreeState>> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out = std::sync::Mutex::new(vec![None; paths.len()]);
    std::thread::scope(|scope| {
        for _ in 0..paths.len().min(8) {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(path) = paths.get(i) else { break };
                let state = state(path);
                out.lock().unwrap()[i] = state;
            });
        }
    });
    out.into_inner().unwrap()
}

/// Removes a linked worktree with `git worktree remove`, never forced: git
/// refuses while it has changed or untracked files.
/// `expect_merged`: the user was told it is merged. When it no longer is,
/// nothing is removed; when it is and HEAD itself is in a base branch, its
/// local branch goes along, unless that is one of [`PROTECTED`].
pub fn remove(work_tree: &Path, expect_merged: bool) -> Result<(), String> {
    let main = crate::git::main_repo_of(work_tree).ok_or_else(|| tr!("to nie jest worktree", "not a worktree").to_string())?;
    let unreadable = || tr!("nie udało się odczytać stanu worktree", "could not read the worktree's state").to_string();
    // The commit the checks below are about; read first, so a commit made
    // after them leaves the branch pointing elsewhere and it is kept.
    let sha = read(work_tree, &["rev-parse", "--verify", "HEAD"]).ok_or_else(unreadable)?.trim().to_string();
    let state = state(work_tree).ok_or_else(unreadable)?;
    if expect_merged && !state.merged {
        return Err(tr!(
            "stan się zmienił: worktree nie jest już scalony",
            "the state changed: the worktree is no longer merged"
        )
        .to_string());
    }
    // Commits of a detached HEAD have no branch to stay on: they must be on some ref.
    if state.detached && !state.contained {
        let held = read(work_tree, &["for-each-ref", "--contains", "HEAD", "--count=1", "refs/heads", "refs/remotes"]);
        if !held.is_some_and(|out| !out.trim().is_empty()) {
            return Err(tr!(
                "commity tego worktree nie są na żadnej gałęzi; utwórz gałąź albo usuń go w terminalu",
                "this worktree's commits are on no branch; create a branch or remove it in a terminal"
            )
            .to_string());
        }
    }
    let path = work_tree.to_str().ok_or_else(|| tr!("to nie jest worktree", "not a worktree").to_string())?;
    match git(&main, &["worktree", "remove", "--", path], REMOVE_LIMIT) {
        Some((0, _, _)) => {}
        Some((_, _, err)) => return Err(err.trim().to_string()),
        None => return Err(tr!("git nie odpowiada", "git did not answer").to_string()),
    }
    // The worktree is gone. Its branch follows only when the user was told so
    // (`expect_merged`) and every commit of it is in a base branch as it is.
    if let Some(branch) = state.branch.as_deref().filter(|b| expect_merged && state.contained && !state.detached && !PROTECTED.contains(b)) {
        delete_branch_at(&main, branch, &sha);
    }
    Ok(())
}

/// Deletes the local branch only while it still points at `sha`, the commit
/// that was checked: a commit made meanwhile keeps its branch.
fn delete_branch_at(main: &Path, branch: &str, sha: &str) {
    let name = format!("refs/heads/{branch}");
    // Not a branch another worktree is on (update-ref would not refuse it).
    let in_use = read(main, &["worktree", "list", "--porcelain"]).is_none_or(|out| out.lines().any(|l| l.strip_prefix("branch ") == Some(name.as_str())));
    if in_use {
        return;
    }
    if git(main, &["update-ref", "-d", &name, sha], READ).is_some_and(|(code, _, _)| code == 0) {
        // What `git branch -D` would also drop: the branch's upstream settings.
        let section = format!("branch.{branch}");
        git(main, &["config", "--remove-section", &section], READ);
    }
}

/// Bytes of the files under `path`, links not followed; `None` when it is
/// not a folder or the count ran past `limit`.
pub fn dir_size(path: &Path, limit: Duration) -> Option<u64> {
    dir_size_skipping(path, &[], limit)
}

/// `dir_size` without the folders in `skip` (a project's worktrees that lie
/// inside it, counted on their own).
pub fn dir_size_skipping(path: &Path, skip: &[PathBuf], limit: Duration) -> Option<u64> {
    if !std::fs::symlink_metadata(path).ok()?.is_dir() {
        return None;
    }
    let deadline = std::time::Instant::now() + limit;
    let mut total = 0u64;
    let mut dirs = vec![path.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        if std::time::Instant::now() > deadline {
            return None;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            // DirEntry::metadata does not follow a link.
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                let sub = entry.path();
                if !skip.contains(&sub) {
                    dirs.push(sub);
                }
            } else if meta.is_file() {
                total += meta.len();
            }
        }
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    pub(super) fn git(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    pub(super) fn commit(dir: &Path, file: &str, text: &str) {
        fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", file]);
    }

    /// A repository `main` with one commit on `branch`, in its own temp folder.
    pub(super) fn repo_on(branch: &str) -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("main");
        fs::create_dir(&main).unwrap();
        git(&main, &["init", "-q", "-b", branch]);
        commit(&main, "a.txt", "a\n");
        (tmp, main)
    }

    pub(super) fn repo() -> (tempfile::TempDir, PathBuf) {
        repo_on("main")
    }

    /// A worktree `name` next to `main`, on a new branch.
    pub(super) fn add_wt(main: &Path, name: &str, branch: &str) -> PathBuf {
        let path = main.parent().unwrap().join(name);
        git(main, &["worktree", "add", "-q", "-b", branch, path.to_str().unwrap()]);
        path
    }

    #[test]
    fn merged_by_merge_commit() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        git(&main, &["merge", "-q", "--no-ff", "-m", "merge", "feat/x"]);
        let s = state(&wt).unwrap();
        assert!(s.merged);
        assert_eq!(s.ahead, 0);
        assert_eq!(s.base.as_deref(), Some("main"));
        assert_eq!(s.dirty, 0);
        assert!(!s.detached);
        assert_eq!(s.path, wt.to_string_lossy());
    }

    #[test]
    fn merged_by_rebase_is_seen_through_cherry() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        commit(&main, "c.txt", "c\n");
        git(&main, &["cherry-pick", "feat/x"]);
        assert!(state(&wt).unwrap().merged);
    }

    #[test]
    fn unmerged_counts_commits() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        commit(&wt, "c.txt", "c\n");
        let s = state(&wt).unwrap();
        assert!(!s.merged);
        assert_eq!(s.ahead, 2);
        assert_eq!(s.branch.as_deref(), Some("feat/x"));
        assert_eq!(s.base.as_deref(), Some("main"));
    }

    #[test]
    fn detached_head() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        let s = state(&wt).unwrap();
        assert!(s.detached);
        assert_eq!(s.branch.unwrap().len(), 7);
    }

    #[test]
    fn base_on_second_remote_only() {
        let (tmp, main) = repo();
        for remote in ["origin", "upstream"] {
            let bare = tmp.path().join(format!("{remote}.git"));
            git(tmp.path(), &["init", "-q", "--bare", bare.to_str().unwrap()]);
            git(&main, &["remote", "add", remote, bare.to_str().unwrap()]);
        }
        git(&main, &["push", "-q", "origin", "main"]);
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        git(&main, &["merge", "-q", "--no-ff", "-m", "merge", "feat/x"]);
        git(&main, &["push", "-q", "upstream", "main"]);
        // The local main and origin/main stay behind.
        git(&main, &["reset", "-q", "--hard", "HEAD~1"]);
        let s = state(&wt).unwrap();
        assert!(s.merged);
        assert_eq!(s.base.as_deref(), Some("upstream/main"));
    }

    #[test]
    fn dirty_and_ignored_are_separate() {
        let (_tmp, main) = repo();
        commit(&main, ".gitignore", "target/\n.env\n");
        let wt = add_wt(&main, "wt", "feat/x");
        fs::create_dir(wt.join("target")).unwrap();
        fs::write(wt.join("target/a"), "x").unwrap();
        fs::write(wt.join(".env"), "x").unwrap();
        fs::write(wt.join("new.txt"), "x").unwrap();
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        let s = state(&wt).unwrap();
        assert_eq!(s.dirty, 2);
        assert_eq!(s.ignored, vec![".env", "target/"]);
    }

    #[test]
    fn ignored_folder_inside_a_tracked_one_keeps_its_path() {
        let (_tmp, main) = repo();
        fs::create_dir(main.join("app")).unwrap();
        commit(&main, "app/code.rs", "x\n");
        commit(&main, ".gitignore", "app/target/\n");
        let wt = add_wt(&main, "wt", "feat/x");
        fs::create_dir(wt.join("app/target")).unwrap();
        fs::write(wt.join("app/target/a"), "x").unwrap();
        // Not "app/": the tracked folder itself stays in git.
        assert_eq!(state(&wt).unwrap().ignored, vec!["app/target/"]);
    }

    #[test]
    fn no_base_ref_means_unmerged() {
        let (_tmp, main) = repo_on("trunk");
        let wt = add_wt(&main, "wt", "feat/x");
        let s = state(&wt).unwrap();
        assert!(!s.merged);
        assert_eq!(s.base, None);
        assert_eq!(s.ahead, 0);
    }

    #[test]
    fn main_repo_and_plain_folder_have_no_state() {
        let (tmp, main) = repo();
        assert_eq!(state(&main), None);
        assert_eq!(state(tmp.path()), None);
    }

    #[test]
    fn missing_folder_has_no_state() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::remove_dir_all(&wt).unwrap();
        assert_eq!(state(&wt), None);
    }

    #[test]
    fn states_keep_order() {
        let (_tmp, main) = repo();
        let a = add_wt(&main, "a", "feat/a");
        let b = add_wt(&main, "b", "feat/b");
        let got = states(&[b.clone(), main.clone(), a.clone()]);
        assert_eq!(got.len(), 3);
        assert_eq!(got[0].as_ref().unwrap().branch.as_deref(), Some("feat/b"));
        assert_eq!(got[1], None);
        assert_eq!(got[2].as_ref().unwrap().branch.as_deref(), Some("feat/a"));
    }

    fn has_branch(main: &Path, branch: &str) -> bool {
        !git(main, &["branch", "--list", branch]).trim().is_empty()
    }

    /// A worktree on feat/x whose one commit is merged into main.
    fn merged_wt(main: &Path, name: &str) -> PathBuf {
        let wt = add_wt(main, name, "feat/x");
        commit(&wt, "b.txt", "b\n");
        git(main, &["merge", "-q", "--no-ff", "-m", "merge", "feat/x"]);
        wt
    }

    #[test]
    fn removes_merged_worktree_and_its_branch() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        assert_eq!(remove(&wt, true), Ok(()));
        assert!(!wt.exists());
        assert!(!has_branch(&main, "feat/x"));
    }

    #[test]
    fn unmerged_keeps_the_branch() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        assert_eq!(remove(&wt, false), Ok(()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn expect_merged_refuses_unmerged() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        assert!(remove(&wt, true).is_err());
        assert!(wt.exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn refuses_dirty_worktree() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join("new.txt"), "x").unwrap();
        assert!(remove(&wt, true).is_err());
        assert!(wt.join("new.txt").exists());
        fs::remove_file(wt.join("new.txt")).unwrap();
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        assert!(remove(&wt, true).is_err());
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "changed\n");
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn ignored_files_do_not_block() {
        let (_tmp, main) = repo();
        commit(&main, ".gitignore", ".env\n");
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join(".env"), "x").unwrap();
        assert_eq!(remove(&wt, true), Ok(()));
        assert!(!wt.exists());
    }

    #[test]
    fn refuses_main_repo_and_plain_folder() {
        let (tmp, main) = repo();
        assert!(remove(&main, false).is_err());
        assert!(remove(tmp.path(), false).is_err());
        assert!(main.join("a.txt").exists());
        assert!(tmp.path().exists());
    }

    #[test]
    fn keeps_protected_branch() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "develop");
        commit(&wt, "b.txt", "b\n");
        git(&main, &["merge", "-q", "--no-ff", "-m", "merge", "develop"]);
        assert!(state(&wt).unwrap().merged);
        assert_eq!(remove(&wt, true), Ok(()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "develop"));
    }

    #[test]
    fn path_with_space_and_unicode() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt zażółć");
        assert!(state(&wt).unwrap().merged);
        assert_eq!(remove(&wt, true), Ok(()));
        assert!(!wt.exists());
    }

    #[test]
    fn missing_folder_is_an_error_not_a_panic() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::remove_dir_all(&wt).unwrap();
        assert!(remove(&wt, false).is_err());
    }

    /// Another worktree whose folder is away (an unplugged disk) keeps its
    /// index and HEAD in the main repository: nothing is pruned.
    #[test]
    fn leaves_other_worktrees_records_alone() {
        let (_tmp, main) = repo();
        let a = add_wt(&main, "a", "feat/a");
        let b = add_wt(&main, "b", "feat/b");
        fs::remove_dir_all(&b).unwrap();
        assert_eq!(remove(&a, false), Ok(()));
        assert!(main.join(".git/worktrees/b/HEAD").exists());
        assert!(!main.join(".git/worktrees/a").exists());
    }

    /// feat/x is merged into main; then main is merged back with extra work
    /// put into the merge commit itself (`git cherry` does not list merges).
    fn work_in_a_merge_commit(main: &Path) -> PathBuf {
        let wt = merged_wt(main, "wt");
        git(&wt, &["merge", "-q", "--no-commit", "--no-ff", "main"]);
        fs::write(wt.join("only-here.txt"), "work\n").unwrap();
        git(&wt, &["add", "-A"]);
        git(&wt, &["commit", "-q", "-m", "merge main, with more"]);
        wt
    }

    #[test]
    fn work_in_a_merge_commit_is_not_merged() {
        let (_tmp, main) = repo();
        let wt = work_in_a_merge_commit(&main);
        let s = state(&wt).unwrap();
        assert!(!s.merged);
        assert!(!s.contained);
        assert!(remove(&wt, true).is_err());
        assert!(wt.join("only-here.txt").exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn same_changes_under_other_commits_keep_the_branch() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        commit(&main, "c.txt", "c\n");
        git(&main, &["cherry-pick", "feat/x"]);
        let s = state(&wt).unwrap();
        assert!(s.merged);
        assert!(!s.contained);
        assert_eq!(remove(&wt, true), Ok(()));
        assert!(!wt.exists());
        // Its own commits are in no base: only the folder goes.
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn contained_is_set_by_a_real_merge() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        let s = state(&wt).unwrap();
        assert!(s.merged && s.contained);
    }

    /// The page said "the branch stays" (it knew no state, or an old one).
    #[test]
    fn branch_stays_when_the_page_did_not_expect_merged() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        assert_eq!(remove(&wt, false), Ok(()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn detached_with_the_same_changes_elsewhere_is_kept() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        let sha = git(&wt, &["rev-parse", "HEAD"]);
        commit(&main, "c.txt", "c\n");
        git(&main, &["cherry-pick", sha.trim()]);
        assert!(state(&wt).unwrap().merged);
        assert!(remove(&wt, true).is_err());
        assert!(wt.exists());
    }

    #[test]
    fn a_branch_that_moved_is_not_deleted() {
        let (_tmp, main) = repo();
        git(&main, &["branch", "feat/y"]);
        let old = git(&main, &["rev-parse", "feat/y"]).trim().to_string();
        commit(&main, "c.txt", "c\n");
        git(&main, &["branch", "-f", "feat/y", "HEAD"]);
        delete_branch_at(&main, "feat/y", &old);
        assert!(has_branch(&main, "feat/y"));
        let now = git(&main, &["rev-parse", "feat/y"]).trim().to_string();
        delete_branch_at(&main, "feat/y", &now);
        assert!(!has_branch(&main, "feat/y"));
    }

    #[test]
    fn detached_commits_on_no_branch_are_kept() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        assert!(remove(&wt, false).is_err());
        assert!(wt.join("b.txt").exists());
    }

    #[test]
    fn detached_at_a_branch_tip_can_go() {
        let (_tmp, main) = repo();
        let one = add_wt(&main, "one", "feat/y");
        commit(&one, "b.txt", "b\n");
        let two = main.parent().unwrap().join("two");
        git(&main, &["worktree", "add", "-q", "--detach", two.to_str().unwrap(), "feat/y"]);
        assert_eq!(remove(&two, false), Ok(()));
        assert!(!two.exists());
        assert!(has_branch(&main, "feat/y"));
    }

    /// 0.2.17 gave it 30 s and would have killed git in the middle of a big folder.
    #[test]
    fn a_removal_is_given_minutes_not_seconds() {
        assert!(REMOVE_LIMIT >= Duration::from_secs(10 * 60));
    }

    #[test]
    fn dir_size_sums_files() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/b")).unwrap();
        fs::write(tmp.path().join("one"), "123").unwrap();
        fs::write(tmp.path().join("a/b/two"), "12345").unwrap();
        assert_eq!(dir_size(tmp.path(), Duration::from_secs(5)), Some(8));
    }

    #[cfg(unix)]
    #[test]
    fn dir_size_skips_symlinks() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir(tmp.path().join("a")).unwrap();
        fs::write(tmp.path().join("a/one"), "123").unwrap();
        std::os::unix::fs::symlink(tmp.path(), tmp.path().join("a/up")).unwrap();
        std::os::unix::fs::symlink(tmp.path().join("a/one"), tmp.path().join("link")).unwrap();
        assert_eq!(dir_size(tmp.path(), Duration::from_secs(5)), Some(3));
    }

    #[test]
    fn dir_size_of_a_file_is_none() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("one"), "123").unwrap();
        assert_eq!(dir_size(&tmp.path().join("one"), Duration::from_secs(5)), None);
        assert_eq!(dir_size(&tmp.path().join("missing"), Duration::from_secs(5)), None);
    }

    #[test]
    fn dir_size_skips_listed_folders() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir(tmp.path().join("wt")).unwrap();
        fs::write(tmp.path().join("one"), "123").unwrap();
        fs::write(tmp.path().join("wt/two"), "12345").unwrap();
        let limit = Duration::from_secs(5);
        assert_eq!(dir_size_skipping(tmp.path(), &[], limit), Some(8));
        assert_eq!(dir_size_skipping(tmp.path(), &[tmp.path().join("wt")], limit), Some(3));
    }
}
