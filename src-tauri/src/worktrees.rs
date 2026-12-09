//! What a linked git worktree holds (branch, changes, merged or not) and its
//! removal: `git worktree remove`, with `--force` only when the user chose to
//! drop the changes; otherwise they are refused or put in `git stash` first.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// Branches a worktree is merged into, and that are never deleted.
pub const PROTECTED: [&str; 3] = ["main", "master", "develop"];

const READ: Duration = Duration::from_secs(3);

/// How long `git worktree remove` may take. It deletes the folder, build
/// output included: tens of gigabytes take minutes. A cut-off removal leaves
/// half a folder behind, so the limit only stops a git that hangs for good.
const REMOVE_LIMIT: Duration = Duration::from_secs(30 * 60);

/// How many changed paths a state names; `dirty` counts them all.
pub const CHANGES_KEPT: usize = 10;

/// How long the look for repositories among the untracked folders may take.
const NESTED_LIMIT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    pub path: String,
    /// Branch name, or 7 characters of the commit when detached.
    pub branch: Option<String>,
    pub detached: bool,
    /// Changed or untracked paths; ignored ones are not counted.
    pub dirty: usize,
    /// The first [`CHANGES_KEPT`] of them as `git status --porcelain` names
    /// them ("M src/a.ts", "?? notes.md").
    pub changes: Vec<String>,
    /// Stands for all of them: a removal that drops the changes checks they
    /// are still the ones the dialog showed.
    pub changes_id: String,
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

    // Untracked files counted even where status.showUntrackedFiles=no hides them:
    // `git worktree remove` would delete them without a word.
    let status = read(work_tree, &["status", "--porcelain", "--ignored", "--untracked-files=normal"])?;
    let mut dirty = 0;
    let mut changes = Vec::new();
    let mut every = std::hash::DefaultHasher::new();
    let mut ignored = Vec::new();
    for line in status.lines().filter(|l| !l.trim().is_empty()) {
        match line.strip_prefix("!! ") {
            // As git names it: a whole ignored folder is one entry ("src-tauri/target/").
            Some(path) => ignored.push(path.trim_matches('"').to_string()),
            None => {
                dirty += 1;
                std::hash::Hash::hash(line, &mut every);
                if changes.len() < CHANGES_KEPT {
                    changes.push(line.trim_start().to_string());
                }
            }
        }
    }
    let changes_id = format!("{:016x}", std::hash::Hasher::finish(&every));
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
        changes,
        changes_id,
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

/// What a removal does with changed or untracked files.
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Changes {
    /// Nothing is removed while there are any.
    Refuse,
    /// `git stash push --include-untracked` first: they stay in the stash of
    /// the main repository (`refs/stash` is shared by its worktrees).
    Stash,
    /// `git worktree remove --force`: they are gone.
    Discard,
}

/// What a removal did besides deleting the folder.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    /// The changes went to the stash first.
    pub stashed: bool,
    /// The branch made for commits nothing else held (those of a detached HEAD).
    pub branch: Option<String>,
}

/// A branch for commits no ref holds: "desk/<folder>", or with the commit
/// after the name when that is taken. None when git makes none of them.
fn keep_on_branch(main: &Path, work_tree: &Path, sha: &str) -> Option<String> {
    let folder = work_tree.file_name()?.to_string_lossy().into_owned();
    let short = &sha[..sha.len().min(7)];
    // `git branch` refuses a name that is taken or not a valid ref: the next one is tried.
    [format!("desk/{folder}"), format!("desk/{folder}-{short}"), format!("desk/detached-{short}")]
        .into_iter()
        .find(|name| git(main, &["branch", "--no-track", name, sha], READ).is_some_and(|(code, _, _)| code == 0))
}

/// Why a worktree was not removed.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveFailure {
    pub message: String,
    /// Set when the changes stood in the way: the state read just now, for the
    /// page to ask what to do with them.
    pub changed: Option<Box<WorktreeState>>,
    /// The changes went to the stash before the removal failed: they are no
    /// longer in the folder.
    pub stashed: bool,
}

impl From<String> for RemoveFailure {
    fn from(message: String) -> Self {
        Self { message, changed: None, stashed: false }
    }
}

fn refused_for_changes(state: WorktreeState) -> RemoveFailure {
    let name = Path::new(&state.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let what = tr!("ma niezapisane zmiany", "has uncommitted changes");
    RemoveFailure { message: format!("Worktree {name} {what}: {}", state.dirty), changed: Some(Box::new(state)), stashed: false }
}

/// Repositories among the untracked folders of a worktree ("inner/",
/// ".claude/worktrees/agent/"): a stash skips them and `--force` deletes them
/// with commits that may be nowhere else. None when the look ran past its limit.
fn nested_repos(work_tree: &Path) -> Option<Vec<String>> {
    let status = read(work_tree, &["status", "--porcelain", "--untracked-files=normal"])?;
    let deadline = std::time::Instant::now() + NESTED_LIMIT;
    let mut found = Vec::new();
    for top in status.lines().filter_map(|l| l.strip_prefix("?? ")).map(|p| p.trim_matches('"')).filter(|p| p.ends_with('/')) {
        let mut dirs = vec![work_tree.join(top)];
        while let Some(dir) = dirs.pop() {
            if std::time::Instant::now() > deadline {
                return None;
            }
            // A folder or a file (a worktree's or a submodule's link to its git folder).
            if std::fs::symlink_metadata(dir.join(".git")).is_ok() {
                // With `/` as git writes paths, on Windows too.
                let rel = dir.strip_prefix(work_tree).unwrap_or(&dir).to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/");
                found.push(format!("{}/", rel.trim_end_matches('/')));
                continue;
            }
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            // DirEntry::file_type does not follow a link.
            dirs.extend(entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()));
        }
    }
    found.sort();
    Some(found)
}

/// Removes a linked worktree with `git worktree remove`. `changes` says what
/// happens to changed or untracked files; ignored ones go with the folder.
/// `expect_merged`: the user was told it is merged. When it no longer is,
/// nothing is removed; when it is and HEAD itself is in a base branch, its
/// local branch goes along, unless that is one of [`PROTECTED`].
/// `shown`: the `changes_id` of the state the user saw; changes are dropped
/// only while they are still those. Commits of a detached HEAD that no ref
/// holds are kept on a new branch first (see [`Removed`]).
pub fn remove(work_tree: &Path, expect_merged: bool, changes: Changes, shown: Option<&str>) -> Result<Removed, RemoveFailure> {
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
        .to_string()
        .into());
    }
    // Commits of a detached HEAD that no ref holds would go with the folder:
    // they get a branch of their own, made right before the removal.
    let orphan = state.detached
        && !state.contained
        && !read(work_tree, &["for-each-ref", "--contains", "HEAD", "--count=1", "refs/heads", "refs/remotes"]).is_some_and(|out| !out.trim().is_empty());
    let path = work_tree.to_str().ok_or_else(|| tr!("to nie jest worktree", "not a worktree").to_string())?;
    // git refuses a locked worktree only after a stash has taken its changes: say it first.
    if crate::git::git_dir(work_tree).is_some_and(|dir| dir.join("locked").exists()) {
        return Err(tr!(
            "worktree jest zablokowany (git worktree lock); odblokuj go albo usuń w terminalu",
            "the worktree is locked (git worktree lock); unlock it or remove it in a terminal"
        )
        .to_string()
        .into());
    }
    if state.dirty > 0 && changes != Changes::Refuse {
        // What neither a stash keeps nor `--force` should take: the clones of
        // submodules (in this worktree's own git folder) and repositories inside.
        if crate::git::git_dir(work_tree).is_some_and(|dir| dir.join("modules").exists()) {
            return Err(tr!(
                "worktree ma submoduły, a ich commity mogą być tylko tutaj; usuń go w terminalu",
                "the worktree has submodules whose commits may be only here; remove it in a terminal"
            )
            .to_string()
            .into());
        }
        let nested = nested_repos(work_tree).ok_or_else(unreadable)?;
        if !nested.is_empty() {
            let what = tr!("w worktree są osobne repozytoria; przenieś je albo usuń w terminalu", "the worktree holds repositories of its own; move or remove them in a terminal");
            return Err(format!("{what}: {}", nested.join(", ")).into());
        }
    }
    let mut stashed = false;
    if state.dirty > 0 {
        match changes {
            Changes::Refuse => return Err(refused_for_changes(state)),
            Changes::Stash => {
                let name = work_tree.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let at = state.branch.as_deref().unwrap_or("HEAD");
                let message = format!("desk: worktree {name} ({at})");
                match git(work_tree, &["stash", "push", "--include-untracked", "-m", &message], REMOVE_LIMIT) {
                    Some((0, _, _)) => stashed = true,
                    Some((_, out, err)) => {
                        // "a.txt: needs merge" comes on stdout, "could not write index" on stderr.
                        let why: Vec<&str> = [out.trim(), err.trim()].into_iter().filter(|s| !s.is_empty()).collect();
                        return Err(format!("{}: {}", tr!("nie udało się odłożyć zmian", "could not stash the changes"), why.join("; ")).into());
                    }
                    None => return Err(tr!("git nie odpowiada", "git did not answer").to_string().into()),
                }
            }
            // Only what the dialog listed: a change made since, nobody agreed to lose.
            Changes::Discard if shown != Some(state.changes_id.as_str()) => return Err(refused_for_changes(state)),
            Changes::Discard => {}
        }
    }
    let mut branch = None;
    if orphan {
        match keep_on_branch(&main, work_tree, &sha) {
            Some(name) => branch = Some(name),
            None => {
                let message = tr!("nie udało się zapisać commitów tego worktree na nowej gałęzi", "could not keep this worktree's commits on a new branch");
                return Err(RemoveFailure { stashed, ..RemoveFailure::from(message.to_string()) });
            }
        }
    }
    let force = changes == Changes::Discard && state.dirty > 0;
    let args: &[&str] = if force { &["worktree", "remove", "--force", "--", path] } else { &["worktree", "remove", "--", path] };
    let failed = match git(&main, args, REMOVE_LIMIT) {
        Some((0, _, _)) => None,
        // A change made after the check above: the state says which, not git's message.
        Some((_, _, err)) => Some(match self::state(work_tree).filter(|s| s.dirty > 0 && !force) {
            Some(now) => refused_for_changes(now),
            None => RemoveFailure::from(err.trim().to_string()),
        }),
        None => Some(RemoveFailure::from(tr!("git nie odpowiada", "git did not answer").to_string())),
    };
    if let Some(failure) = failed {
        return Err(RemoveFailure { stashed, ..failure });
    }
    // The worktree is gone. Its branch follows only when the user was told so
    // (`expect_merged`) and every commit of it is in a base branch as it is.
    if let Some(branch) = state.branch.as_deref().filter(|b| expect_merged && state.contained && !state.detached && !PROTECTED.contains(b)) {
        delete_branch_at(&main, branch, &sha);
    }
    Ok(Removed { stashed, branch })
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
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed::default()));
        assert!(!wt.exists());
        assert!(!has_branch(&main, "feat/x"));
    }

    #[test]
    fn unmerged_keeps_the_branch() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        assert_eq!(remove(&wt, false, Changes::Refuse, None), Ok(Removed::default()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn expect_merged_refuses_unmerged() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "b.txt", "b\n");
        assert!(remove(&wt, true, Changes::Refuse, None).is_err());
        assert!(wt.exists());
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn refuses_dirty_worktree() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join("new.txt"), "x").unwrap();
        let refused = remove(&wt, true, Changes::Refuse, None).unwrap_err();
        // The fresh state comes along, so the page can ask what to do with the changes.
        let changed = refused.changed.expect("the state of a worktree refused for its changes");
        assert_eq!((changed.dirty, changed.changes), (1, vec!["?? new.txt".to_string()]));
        assert!(wt.join("new.txt").exists());
        fs::remove_file(wt.join("new.txt")).unwrap();
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        assert!(remove(&wt, true, Changes::Refuse, None).unwrap_err().changed.is_some());
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "changed\n");
        assert!(has_branch(&main, "feat/x"));
    }

    #[test]
    fn state_lists_the_first_changes() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        for i in 0..12 {
            fs::write(wt.join(format!("n{i:02}.txt")), "x").unwrap();
        }
        let s = state(&wt).unwrap();
        assert_eq!(s.dirty, 13);
        assert_eq!(s.changes.len(), CHANGES_KEPT);
        assert_eq!(s.changes[0], "M a.txt");
        assert_eq!(s.changes[1], "?? n00.txt");
    }

    fn stashes(main: &Path) -> String {
        git(main, &["stash", "list", "--format=%gs"])
    }

    #[test]
    fn stash_keeps_the_changes_in_the_main_repo() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        fs::write(wt.join("new.txt"), "x").unwrap();
        assert_eq!(remove(&wt, true, Changes::Stash, None), Ok(Removed { stashed: true, branch: None }));
        assert!(!wt.exists());
        // Merged: the branch goes as before; the stash holds its commit.
        assert!(!has_branch(&main, "feat/x"));
        assert!(stashes(&main).contains("desk: worktree wt (feat/x)"), "{}", stashes(&main));
        assert_eq!(git(&main, &["show", "stash@{0}:a.txt"]), "changed\n");
        // Untracked files are in the stash's third parent.
        assert_eq!(git(&main, &["show", "stash@{0}^3:new.txt"]), "x");
    }

    #[test]
    fn discard_removes_the_changes() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        fs::write(wt.join("new.txt"), "x").unwrap();
        let shown = state(&wt).unwrap().changes_id;
        assert_eq!(remove(&wt, false, Changes::Discard, Some(&shown)), Ok(Removed::default()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "feat/x"));
        assert_eq!(stashes(&main), "");
    }

    #[test]
    fn discard_drops_only_the_changes_that_were_shown() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::write(wt.join("seen.txt"), "x").unwrap();
        let shown = state(&wt).unwrap().changes_id;
        // Written after the dialog listed the changes: nobody agreed to lose it.
        fs::write(wt.join("later.txt"), "y").unwrap();
        let refused = remove(&wt, false, Changes::Discard, Some(&shown)).unwrap_err();
        assert_eq!(refused.changed.map(|s| s.dirty), Some(2));
        assert!(wt.join("later.txt").exists());
        // Without what was shown nothing is dropped either.
        assert!(remove(&wt, false, Changes::Discard, None).unwrap_err().changed.is_some());
        assert!(wt.join("seen.txt").exists());
    }

    #[test]
    fn untracked_files_count_where_status_hides_them() {
        let (_tmp, main) = repo();
        git(&main, &["config", "status.showUntrackedFiles", "no"]);
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join("notes.md"), "x").unwrap();
        assert_eq!(state(&wt).unwrap().changes, vec!["?? notes.md".to_string()]);
        assert!(remove(&wt, true, Changes::Refuse, None).unwrap_err().changed.is_some());
        assert!(wt.join("notes.md").exists());
    }

    #[test]
    fn a_locked_worktree_is_refused_before_anything_is_stashed() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        git(&main, &["worktree", "lock", wt.to_str().unwrap()]);
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        let shown = state(&wt).unwrap().changes_id;
        for (changes, seen) in [(Changes::Stash, None), (Changes::Discard, Some(shown.as_str()))] {
            let failed = remove(&wt, false, changes, seen).unwrap_err();
            assert!(failed.message.contains("git worktree lock"), "{}", failed.message);
            assert!(failed.changed.is_none() && !failed.stashed);
        }
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "changed\n");
        assert_eq!(stashes(&main), "");
    }

    /// A repository with a commit of its own at `dir`, inside a worktree's untracked files.
    fn nested_repo(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q"]);
        commit(dir, "only-here.txt", "x\n");
    }

    #[test]
    fn a_repository_inside_is_neither_stashed_nor_dropped() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        nested_repo(&wt.join(".claude/worktrees/agent"));
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        let shown = state(&wt).unwrap().changes_id;
        for (changes, seen) in [(Changes::Stash, None), (Changes::Discard, Some(shown.as_str()))] {
            let failed = remove(&wt, false, changes, seen).unwrap_err();
            assert!(failed.message.contains(".claude/worktrees/agent/"), "{}", failed.message);
            assert!(failed.changed.is_none());
        }
        assert!(wt.join(".claude/worktrees/agent/only-here.txt").exists());
        assert_eq!(fs::read_to_string(wt.join("a.txt")).unwrap(), "changed\n");
        assert_eq!(stashes(&main), "");
    }

    #[test]
    fn submodules_are_neither_stashed_nor_dropped() {
        let (tmp, main) = repo();
        let lib = tmp.path().join("lib");
        nested_repo(&lib);
        let wt = add_wt(&main, "wt", "feat/x");
        git(&wt, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", lib.to_str().unwrap(), "sub"]);
        git(&wt, &["commit", "-q", "-m", "sub"]);
        // A commit only the submodule's clone in this worktree has.
        commit(&wt.join("sub"), "local.txt", "x\n");
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        let shown = state(&wt).unwrap().changes_id;
        for (changes, seen) in [(Changes::Stash, None), (Changes::Discard, Some(shown.as_str()))] {
            let failed = remove(&wt, false, changes, seen).unwrap_err();
            assert!(failed.message.contains("submodu"), "{}", failed.message);
        }
        assert!(wt.join("sub/local.txt").exists());
        assert_eq!(stashes(&main), "");
    }

    // Read-only by Unix permission bits: nothing like it to set up on Windows.
    #[cfg(unix)]
    #[test]
    fn a_stash_whose_removal_fails_says_the_changes_are_stashed() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::create_dir(wt.join("ro")).unwrap();
        commit(&wt, "ro/f.txt", "f\n");
        fs::write(wt.join("a.txt"), "changed\n").unwrap();
        // git cannot empty a folder it may not write to.
        let ro = wt.join("ro");
        let mode = |m: u32| std::os::unix::fs::PermissionsExt::from_mode(m);
        fs::set_permissions(&ro, mode(0o555)).unwrap();
        if fs::write(ro.join("probe"), "").is_ok() {
            // Root writes anyway: nothing to show here.
            fs::set_permissions(&ro, mode(0o755)).unwrap();
            return;
        }
        let failed = remove(&wt, false, Changes::Stash, None).unwrap_err();
        fs::set_permissions(&ro, mode(0o755)).unwrap();
        assert!(failed.stashed, "{}", failed.message);
        assert_eq!(git(&main, &["show", "stash@{0}:a.txt"]), "changed\n");
    }

    #[test]
    fn stash_of_a_clean_worktree_makes_none() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt");
        assert_eq!(remove(&wt, true, Changes::Stash, None), Ok(Removed::default()));
        assert!(!wt.exists());
        assert_eq!(stashes(&main), "");
    }

    #[test]
    fn a_failed_stash_removes_nothing() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        commit(&wt, "a.txt", "theirs\n");
        git(&main, &["switch", "-q", "-c", "other"]);
        commit(&main, "a.txt", "ours\n");
        // A merge left half done: git cannot stash unmerged paths.
        let merge = std::process::Command::new("git")
            .arg("-C")
            .arg(&wt)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "merge", "other"])
            .output()
            .unwrap();
        assert!(!merge.status.success());
        let failed = remove(&wt, false, Changes::Stash, None).unwrap_err();
        assert!(failed.changed.is_none(), "{}", failed.message);
        assert!(failed.message.contains("needs merge"), "{}", failed.message);
        assert!(wt.join("a.txt").exists());
        assert_eq!(stashes(&main), "");
    }

    #[test]
    fn ignored_files_do_not_block() {
        let (_tmp, main) = repo();
        commit(&main, ".gitignore", ".env\n");
        let wt = merged_wt(&main, "wt");
        fs::write(wt.join(".env"), "x").unwrap();
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed::default()));
        assert!(!wt.exists());
    }

    #[test]
    fn refuses_main_repo_and_plain_folder() {
        let (tmp, main) = repo();
        assert!(remove(&main, false, Changes::Refuse, None).is_err());
        assert!(remove(tmp.path(), false, Changes::Refuse, None).is_err());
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
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed::default()));
        assert!(!wt.exists());
        assert!(has_branch(&main, "develop"));
    }

    #[test]
    fn path_with_space_and_unicode() {
        let (_tmp, main) = repo();
        let wt = merged_wt(&main, "wt zażółć");
        assert!(state(&wt).unwrap().merged);
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed::default()));
        assert!(!wt.exists());
    }

    #[test]
    fn missing_folder_is_an_error_not_a_panic() {
        let (_tmp, main) = repo();
        let wt = add_wt(&main, "wt", "feat/x");
        fs::remove_dir_all(&wt).unwrap();
        assert!(remove(&wt, false, Changes::Refuse, None).is_err());
    }

    /// Another worktree whose folder is away (an unplugged disk) keeps its
    /// index and HEAD in the main repository: nothing is pruned.
    #[test]
    fn leaves_other_worktrees_records_alone() {
        let (_tmp, main) = repo();
        let a = add_wt(&main, "a", "feat/a");
        let b = add_wt(&main, "b", "feat/b");
        fs::remove_dir_all(&b).unwrap();
        assert_eq!(remove(&a, false, Changes::Refuse, None), Ok(Removed::default()));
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
        assert!(remove(&wt, true, Changes::Refuse, None).is_err());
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
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed::default()));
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
        assert_eq!(remove(&wt, false, Changes::Refuse, None), Ok(Removed::default()));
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
        // The same changes, but not this commit: it stays on a branch of its own.
        assert_eq!(remove(&wt, true, Changes::Refuse, None), Ok(Removed { stashed: false, branch: Some("desk/wt".into()) }));
        assert_eq!(git(&main, &["rev-parse", "desk/wt"]), sha);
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
    fn detached_commits_on_no_branch_go_to_a_branch_of_their_own() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        let sha = git(&wt, &["rev-parse", "HEAD"]);
        assert_eq!(remove(&wt, false, Changes::Refuse, None), Ok(Removed { stashed: false, branch: Some("desk/wt".into()) }));
        assert!(!wt.exists());
        assert_eq!(git(&main, &["rev-parse", "desk/wt"]), sha);
    }

    #[test]
    fn a_taken_name_gets_the_commit_after_it() {
        let (_tmp, main) = repo();
        git(&main, &["branch", "desk/wt"]);
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        let sha = git(&wt, &["rev-parse", "HEAD"]);
        let branch = format!("desk/wt-{}", &sha[..7]);
        assert_eq!(remove(&wt, false, Changes::Refuse, None), Ok(Removed { stashed: false, branch: Some(branch.clone()) }));
        assert_eq!(git(&main, &["rev-parse", &branch]), sha);
        // The branch that had the name keeps pointing where it did.
        assert_ne!(git(&main, &["rev-parse", "desk/wt"]), sha);
    }

    #[test]
    fn detached_commits_and_changes_both_stay() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        fs::write(wt.join("new.txt"), "x").unwrap();
        assert_eq!(remove(&wt, false, Changes::Stash, None), Ok(Removed { stashed: true, branch: Some("desk/wt".into()) }));
        assert_eq!(git(&main, &["show", "stash@{0}^3:new.txt"]), "x");
        assert_eq!(git(&main, &["show", "desk/wt:b.txt"]), "b\n");
    }

    #[test]
    fn a_refused_removal_makes_no_branch() {
        let (_tmp, main) = repo();
        let wt = main.parent().unwrap().join("wt");
        git(&main, &["worktree", "add", "-q", "--detach", wt.to_str().unwrap()]);
        commit(&wt, "b.txt", "b\n");
        fs::write(wt.join("new.txt"), "x").unwrap();
        assert!(remove(&wt, false, Changes::Refuse, None).unwrap_err().changed.is_some());
        assert_eq!(git(&main, &["branch", "--list", "desk/*"]), "");
    }

    #[test]
    fn detached_at_a_branch_tip_can_go() {
        let (_tmp, main) = repo();
        let one = add_wt(&main, "one", "feat/y");
        commit(&one, "b.txt", "b\n");
        let two = main.parent().unwrap().join("two");
        git(&main, &["worktree", "add", "-q", "--detach", two.to_str().unwrap(), "feat/y"]);
        assert_eq!(remove(&two, false, Changes::Refuse, None), Ok(Removed::default()));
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
