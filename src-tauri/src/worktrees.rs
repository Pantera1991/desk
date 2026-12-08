//! What a linked git worktree holds (branch, changes, merged or not) and its
//! removal: `git worktree remove`, never with `--force`.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// Branches a worktree is merged into, and that are never deleted.
pub const PROTECTED: [&str; 3] = ["main", "master", "develop"];

const READ: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    pub path: String,
    /// Branch name, or 7 characters of the commit when detached.
    pub branch: Option<String>,
    pub detached: bool,
    /// Changed or untracked paths; ignored ones are not counted.
    pub dirty: usize,
    /// Every commit of HEAD is in a base branch, as it is or as the same change.
    pub merged: bool,
    /// Commits of HEAD outside `base`.
    pub ahead: usize,
    /// The base it is merged into, else the closest one ("upstream/main").
    pub base: Option<String>,
    /// Ignored files and folders at the top of the worktree ("target/", ".env").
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

/// The top-level name of an ignored path from `git status`: "target/" for
/// anything inside a folder, ".env" for a file.
fn top_level(path: &str) -> String {
    let path = path.trim_matches('"');
    match path.split_once('/') {
        Some((dir, _)) => format!("{dir}/"),
        None => path.to_string(),
    }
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
            Some(path) => ignored.push(top_level(path)),
            None => dirty += 1,
        }
    }
    ignored.sort();
    ignored.dedup();

    let own = (!detached).then(|| branch.as_ref().map(|b| format!("refs/heads/{b}"))).flatten();
    let mut merged_into = None;
    let mut closest: Option<(usize, String)> = None;
    for base in bases(work_tree).into_iter().filter(|b| Some(b) != own.as_ref()) {
        let short = base
            .strip_prefix("refs/heads/")
            .or_else(|| base.strip_prefix("refs/remotes/"))
            .unwrap_or(&base)
            .to_string();
        let ancestor = git(work_tree, &["merge-base", "--is-ancestor", "HEAD", &base], READ)?.0 == 0;
        // The same changes under other commits (a rebase, a cherry-pick).
        let same = ancestor
            || read(work_tree, &["cherry", &base, "HEAD"]).is_some_and(|out| !out.lines().any(|l| l.starts_with('+')));
        if same {
            merged_into = Some(short);
            break;
        }
        let range = format!("{base}..HEAD");
        let ahead = read(work_tree, &["rev-list", "--count", &range])?.trim().parse().ok()?;
        if closest.as_ref().is_none_or(|(n, _)| ahead < *n) {
            closest = Some((ahead, short));
        }
    }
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
}
