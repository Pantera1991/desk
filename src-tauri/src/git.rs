//! Current git branch read straight from `.git/HEAD` (no `git` process per poll),
//! and switching branches from a tile (`git switch`, which never drops changes).

use std::path::{Path, PathBuf};

/// The git directory for a work tree: `.git` itself, or the target of a
/// `gitdir:` file in a linked worktree.
pub fn git_dir(work_tree: &Path) -> Option<PathBuf> {
    let dot_git = work_tree.join(".git");
    let meta = std::fs::symlink_metadata(&dot_git).ok()?;
    if meta.is_dir() {
        return Some(dot_git);
    }
    let text = std::fs::read_to_string(&dot_git).ok()?;
    let target = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim();
    let target = Path::new(target);
    Some(if target.is_absolute() {
        target.to_path_buf()
    } else {
        work_tree.join(target)
    })
}

/// The main repository of a linked worktree (its git directory is
/// `<main>/.git/worktrees/<name>`); `None` for the main repository itself
/// and for anything that is not a worktree.
pub fn main_repo_of(work_tree: &Path) -> Option<PathBuf> {
    let git = git_dir(work_tree)?;
    let worktrees = git.parent()?;
    let dot_git = worktrees.parent()?;
    if worktrees.file_name()? != "worktrees" || dot_git.file_name()? != ".git" {
        return None;
    }
    Some(dot_git.parent()?.to_path_buf())
}

pub fn branch(work_tree: &Path) -> Option<String> {
    let head = std::fs::read_to_string(git_dir(work_tree)?.join("HEAD")).ok()?;
    parse_head(&head)
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSummary {
    pub branch: Option<String>,
    /// Changed or untracked paths (lines of `git status --porcelain`).
    pub dirty: usize,
}

/// Branch and number of changed paths; `None` when it is not a repository,
/// `git` is missing, fails or does not answer within 3 s.
pub fn summary(work_tree: &Path) -> Option<GitSummary> {
    let git = crate::agents::which("git")?;
    let dir = work_tree.to_str()?;
    let out = crate::proc::run(
        &git,
        // No index.lock: a refresh of the index is left to git run by the user.
        &["--no-optional-locks", "-C", dir, "status", "--porcelain"],
        std::time::Duration::from_secs(3),
    )
    .ok()?;
    Some(GitSummary {
        branch: branch(work_tree),
        dirty: out.lines().filter(|l| !l.trim().is_empty()).count(),
    })
}

pub fn parse_head(head: &str) -> Option<String> {
    let head = head.trim();
    if let Some(r) = head.strip_prefix("ref:") {
        let r = r.trim();
        return Some(r.strip_prefix("refs/heads/").unwrap_or(r).to_string());
    }
    (head.len() >= 7 && head.chars().all(|c| c.is_ascii_hexdigit())).then(|| head[..7].to_string())
}

/// Branches to switch to: local ones, most recent commit first, then remote
/// ones without a local branch (`git switch x` creates x tracking origin/x).
pub fn branches(work_tree: &Path) -> Result<Vec<String>, String> {
    let out = run(
        work_tree,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    Ok(parse_refs(&out))
}

pub fn parse_refs(out: &str) -> Vec<String> {
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for r in out.lines().map(str::trim) {
        if let Some(b) = r.strip_prefix("refs/heads/") {
            local.push(b.to_string());
        } else if let Some((_, b)) = r
            .strip_prefix("refs/remotes/")
            .and_then(|x| x.split_once('/'))
            && b != "HEAD"
        {
            remote.push(b.to_string());
        }
    }
    for b in remote {
        if !local.contains(&b) {
            local.push(b);
        }
    }
    local
}

/// `git switch <branch>`: git refuses (and says why) when local changes would
/// be overwritten, so nothing is lost. Only names from `branches` are accepted.
pub fn switch(work_tree: &Path, branch: &str) -> Result<(), String> {
    if branch.starts_with('-') || !branches(work_tree)?.iter().any(|b| b == branch) {
        return Err(tr!(format!("nie ma brancha {branch}"), format!("no branch {branch}")));
    }
    run(work_tree, &["switch", "--end-of-options", branch]).map(|_| ())
}

/// Names of the configured remotes (`git remote`).
pub fn remotes(work_tree: &Path) -> Result<Vec<String>, String> {
    Ok(run(work_tree, &["remote"])?
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect())
}

/// `git` with the fixed arguments every call of the app starts with.
pub(crate) fn command(work_tree: &Path) -> std::process::Command {
    let mut cmd = std::process::Command::new("git");
    cmd.arg("-C").arg(work_tree).args(["--no-optional-locks", "-c", "core.fsmonitor=false"]);
    cmd
}

/// Runs git in a work tree. The error is stderr, or stdout when stderr is
/// empty (git reports merge conflicts on stdout).
pub(crate) fn run(work_tree: &Path, args: &[&str]) -> Result<String, String> {
    // A repository's own config cannot start a program through fsmonitor;
    // its hooks still run, as with `git switch` in a terminal.
    let out = command(work_tree)
        .args(args)
        .output()
        .map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if err.is_empty() {
            Err(String::from_utf8_lossy(&out.stdout).trim().to_string())
        } else {
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_local_then_remote_only_branches() {
        let out = "refs/heads/main\nrefs/heads/feat/x\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/remotes/origin/fix/y\n";
        assert_eq!(parse_refs(out), vec!["main", "feat/x", "fix/y"]);
    }

    #[test]
    fn switches_without_losing_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let run = |args: &[&str]| super::run(d, args).unwrap();
        run(&["init", "-q", "-b", "main"]);
        std::fs::write(d.join("a.txt"), "1").unwrap();
        run(&["add", "."]);
        run(&[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "1",
        ]);
        run(&["branch", "other"]);
        assert_eq!(branches(d).unwrap().len(), 2);
        switch(d, "other").unwrap();
        assert_eq!(branch(d).as_deref(), Some("other"));
        assert!(switch(d, "--orphan").is_err(), "only listed branches");
        run(&["config", "core.fsmonitor", "touch fsmonitor-ran"]);
        switch(d, "main").unwrap();
        switch(d, "other").unwrap();
        assert!(
            !d.join("fsmonitor-ran").exists(),
            "repo config ran a program"
        );

        // A change that the other branch would overwrite: git refuses.
        std::fs::write(d.join("a.txt"), "2").unwrap();
        run(&[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qam",
            "2",
        ]);
        std::fs::write(d.join("a.txt"), "dirty").unwrap();
        assert!(switch(d, "main").is_err());
        assert_eq!(std::fs::read_to_string(d.join("a.txt")).unwrap(), "dirty");
    }

    #[test]
    fn parses_branch_and_detached_head() {
        assert_eq!(
            parse_head("ref: refs/heads/etap-0\n").as_deref(),
            Some("etap-0")
        );
        assert_eq!(
            parse_head("ref: refs/heads/feat/x").as_deref(),
            Some("feat/x")
        );
        assert_eq!(
            parse_head("0123456789abcdef0123456789abcdef01234567\n").as_deref(),
            Some("0123456")
        );
        assert_eq!(parse_head("garbage"), None);
    }

    #[test]
    fn reads_repo_and_worktree() {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("main");
        std::fs::create_dir_all(main.join(".git/worktrees/wt")).unwrap();
        std::fs::write(main.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        std::fs::write(
            main.join(".git/worktrees/wt/HEAD"),
            "ref: refs/heads/feature\n",
        )
        .unwrap();
        let wt = tmp.path().join("wt");
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::write(
            wt.join(".git"),
            format!("gitdir: {}\n", main.join(".git/worktrees/wt").display()),
        )
        .unwrap();

        assert_eq!(branch(&main).as_deref(), Some("main"));
        assert_eq!(branch(&wt).as_deref(), Some("feature"));
        assert_eq!(branch(tmp.path()), None);
        assert_eq!(main_repo_of(&wt), Some(main.clone()));
        assert_eq!(main_repo_of(&main), None);
        assert_eq!(main_repo_of(tmp.path()), None);
    }

    #[test]
    fn summary_counts_changed_and_untracked_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let g = |args: &[&str]| {
            let st = std::process::Command::new("git").arg("-C").arg(d).args(args).output().unwrap();
            assert!(st.status.success(), "{args:?}");
        };
        g(&["init", "-q"]);
        g(&["config", "user.name", "t"]);
        g(&["config", "user.email", "t@example.com"]);
        g(&["config", "commit.gpgsign", "false"]);
        std::fs::write(d.join("a.txt"), "1").unwrap();
        g(&["add", "a.txt"]);
        g(&["commit", "-q", "-m", "init"]);
        std::fs::write(d.join("a.txt"), "2").unwrap();
        std::fs::write(d.join("b.txt"), "new").unwrap();
        let s = summary(d).unwrap();
        assert_eq!(s.dirty, 2);
        assert!(s.branch.is_some());
    }

    #[test]
    fn summary_leaves_the_index_alone() {
        // A `git status` that refreshes stale stat data rewrites .git/index
        // (taking index.lock); the summary must not, a terminal may be using git.
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let g = |args: &[&str]| {
            let st = std::process::Command::new("git").arg("-C").arg(d).args(args).output().unwrap();
            assert!(st.status.success(), "{args:?}");
        };
        g(&["init", "-q"]);
        g(&["config", "user.name", "t"]);
        g(&["config", "user.email", "t@example.com"]);
        g(&["config", "commit.gpgsign", "false"]);
        std::fs::write(d.join("a.txt"), "1").unwrap();
        g(&["add", "a.txt"]);
        g(&["commit", "-q", "-m", "init"]);
        // Same content, other mtime: the index's stat data for a.txt is stale.
        let f = std::fs::OpenOptions::new().write(true).open(d.join("a.txt")).unwrap();
        f.set_modified(std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000)).unwrap();
        drop(f);
        let before = std::fs::read(d.join(".git/index")).unwrap();
        assert_eq!(summary(d).unwrap().dirty, 0);
        assert_eq!(std::fs::read(d.join(".git/index")).unwrap(), before, "index rewritten");
    }

    #[test]
    fn summary_of_a_plain_folder_is_none() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(summary(tmp.path()), None);
    }
}
