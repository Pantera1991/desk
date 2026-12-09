//! Local actions of the git window: checkout, merge and a new branch. Every
//! outcome is decided from exit status, HEAD before/after, MERGE_HEAD and
//! commit counts, never from git's (possibly localized) output.

use crate::git::{self, run};
use crate::git_view::{RefKind, refs};
use crate::proc::{ExecError, exec_command};
use std::path::Path;
use std::time::Duration;

/// An action's failure. `terminal` is true only when running the command in a
/// terminal would help (push and fetch).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFailure {
    pub message: String,
    pub terminal: bool,
}

impl From<String> for GitFailure {
    fn from(message: String) -> Self {
        Self { message, terminal: false }
    }
}

/// Ok carries the message to show.
pub type Outcome = Result<String, GitFailure>;

/// What a checkout of `<remote>/<x>` does, from the commits `x` is ahead of and
/// behind it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemotePlan {
    /// No local `x`: create it tracking the remote branch.
    Track,
    /// Local `x` has everything the remote has: just switch.
    Switch,
    /// Local `x` is only behind: switch and fast-forward.
    FastForward,
    /// Both have own commits: switch, merge nothing.
    Diverged { ahead: usize, behind: usize },
}

pub fn remote_plan(local_exists: bool, ahead: usize, behind: usize) -> RemotePlan {
    match (local_exists, ahead, behind) {
        (false, ..) => RemotePlan::Track,
        (true, _, 0) => RemotePlan::Switch,
        (true, 0, _) => RemotePlan::FastForward,
        (true, ahead, behind) => RemotePlan::Diverged { ahead, behind },
    }
}

fn bad_ref(name: &str) -> GitFailure {
    tr!(format!("nie ma refa {name}"), format!("no ref {name}")).into()
}

/// Refuses a name git could read as an option or would not take as a branch.
fn check_branch_name(work_tree: &Path, name: &str) -> Result<(), GitFailure> {
    let bad = || -> GitFailure { tr!(format!("zła nazwa brancha {name}"), format!("bad branch name {name}")).into() };
    if name.starts_with('-') {
        return Err(bad());
    }
    run(work_tree, &["check-ref-format", "--branch", name]).map_err(|_| bad())?;
    Ok(())
}

/// `refname` is a full name from `refs()`; a local branch is switched to, a
/// remote one follows `remote_plan`. Git is given full refnames, so a tag of
/// the same name never stands in for a branch.
pub fn checkout(work_tree: &Path, refname: &str) -> Outcome {
    if refname.starts_with('-') {
        return Err(bad_ref(refname));
    }
    let all = refs(work_tree)?;
    let found = all.refs.iter().find(|r| r.name == refname).ok_or_else(|| bad_ref(refname))?;
    match found.kind {
        RefKind::Local => {
            git::switch(work_tree, &found.short)?;
            Ok(tr!(format!("Przełączono na {}", found.short), format!("Switched to {}", found.short)))
        }
        RefKind::Remote => {
            let remote = found.remote.as_deref().ok_or_else(|| bad_ref(refname))?;
            let short = found.short.as_str();
            let local = short.strip_prefix(remote).and_then(|s| s.strip_prefix('/')).ok_or_else(|| bad_ref(refname))?;
            let local_ref = format!("refs/heads/{local}");
            let local_exists = all.refs.iter().any(|r| r.kind == RefKind::Local && r.name == local_ref);
            let (ahead, behind) = if local_exists { ahead_behind(work_tree, &local_ref, &found.name)? } else { (0, 0) };
            match remote_plan(local_exists, ahead, behind) {
                RemotePlan::Track => {
                    // The local name is given: git would cut it at the first '/'
                    // of the remote's name (`my/fork/dev` -> `fork/dev`). `-c`
                    // takes it as a value, never as an option.
                    check_branch_name(work_tree, local)?;
                    run(work_tree, &["switch", "-c", local, "--track", "--end-of-options", &found.name])?;
                    Ok(tr!(
                        format!("Przełączono na {local}, śledzi {short}"),
                        format!("Switched to {local}, tracking {short}")
                    ))
                }
                RemotePlan::Switch => {
                    git::switch(work_tree, local)?;
                    Ok(tr!(format!("Przełączono na {local}"), format!("Switched to {local}")))
                }
                RemotePlan::FastForward => {
                    git::switch(work_tree, local)?;
                    run(work_tree, &["merge", "--ff-only", "--end-of-options", &found.name]).map_err(|e| {
                        tr!(
                            format!("Przełączono na {local}, ale nie udało się go zaktualizować do {short}: {e}"),
                            format!("Switched to {local}, but updating it to {short} failed: {e}")
                        )
                    })?;
                    Ok(tr!(
                        format!("Przełączono na {local} i zaktualizowano do {short}"),
                        format!("Switched to {local} and updated it to {short}")
                    ))
                }
                RemotePlan::Diverged { ahead, behind } => {
                    git::switch(work_tree, local)?;
                    Ok(tr!(
                        format!(
                            "Przełączono na {local}, ale różni się od {short}: {ahead} commitów do przodu, {behind} do tyłu. Niczego nie scalono."
                        ),
                        format!(
                            "Switched to {local}, but it differs from {short}: {ahead} ahead, {behind} behind. Nothing was merged."
                        )
                    ))
                }
            }
        }
        RefKind::Tag => Err(bad_ref(refname)),
    }
}

/// Commits `local` has that `remote` lacks, and the other way round.
fn ahead_behind(work_tree: &Path, local: &str, remote: &str) -> Result<(usize, usize), String> {
    let out = run(work_tree, &["rev-list", "--left-right", "--count", &format!("{local}...{remote}")])?;
    let mut n = out.split_whitespace().map(|x| x.parse::<usize>().ok());
    match (n.next().flatten(), n.next().flatten()) {
        (Some(a), Some(b)) => Ok((a, b)),
        _ => Err(tr!("nie udało się porównać branchy".to_string(), "could not compare the branches".to_string())),
    }
}

fn head_commit(work_tree: &Path) -> Option<String> {
    run(work_tree, &["rev-parse", "-q", "--verify", "HEAD"]).ok().map(|h| h.trim().to_string())
}

/// What `git merge` is given: git copies it into the commit subject
/// ("Merge branch 'dev'"), so the short name, unless git would resolve it to
/// another ref (a tag named like the branch wins): then the full refname.
fn merge_name<'a>(work_tree: &Path, full: &'a str, short: &'a str) -> &'a str {
    if short.starts_with('-') {
        return full;
    }
    match run(work_tree, &["rev-parse", "--symbolic-full-name", short]) {
        Ok(out) if out.trim() == full => short,
        _ => full,
    }
}

/// Merges a branch or tag from `refs()` into the current branch.
pub fn merge(work_tree: &Path, refname: &str) -> Outcome {
    if refname.starts_with('-') {
        return Err(bad_ref(refname));
    }
    let all = refs(work_tree)?;
    let found = all.refs.iter().find(|r| r.name == refname).ok_or_else(|| bad_ref(refname))?;
    let short = found.short.clone();
    let current = all.head.clone().unwrap_or_else(|| "HEAD".to_string());
    let before = head_commit(work_tree);
    let name = merge_name(work_tree, &found.name, &short);
    match run(work_tree, &["merge", "--no-edit", "--end-of-options", name]) {
        Ok(_) => {
            if head_commit(work_tree) == before {
                Ok(tr!(format!("{current} ma już wszystko z {short}"), format!("{current} already has everything from {short}")))
            } else {
                Ok(tr!(format!("Scalono {short} do {current}"), format!("Merged {short} into {current}")))
            }
        }
        Err(text) => {
            if refs(work_tree).map(|r| r.merging).unwrap_or(false) {
                let head = tr!(
                    format!("Merge {short} do {current} ma konflikty. Rozwiąż je w terminalu albo przerwij merge (git merge --abort)."),
                    format!("Merging {short} into {current} has conflicts. Resolve them in a terminal or abort the merge (git merge --abort).")
                );
                Err(format!("{head}\n{text}").into())
            } else {
                Err(text.into())
            }
        }
    }
}

/// Creates a branch from HEAD and switches to it. Git refuses an existing name.
pub fn create_branch(work_tree: &Path, name: &str) -> Outcome {
    check_branch_name(work_tree, name)?;
    // No `--end-of-options` here: `-c` takes the next argument as its value,
    // so it would become the name. The name is the value of `-c`, never parsed
    // as an option, and is checked above (no leading '-', check-ref-format).
    run(work_tree, &["switch", "-c", name])?;
    Ok(tr!(format!("Utworzono branch {name}"), format!("Created branch {name}")))
}

/// How long push or fetch may take before it is given up on.
const NET_TIMEOUT: Duration = Duration::from_secs(120);

/// True when the user has set none of the ways to change how git runs ssh, so
/// ours (`BatchMode`, no password prompt) may be used.
pub fn ssh_untouched(env: &dyn Fn(&str) -> Option<String>, core_ssh_command: Option<&str>) -> bool {
    ["GIT_SSH_COMMAND", "GIT_SSH", "SSH_ASKPASS"].iter().all(|k| env(k).is_none())
        && core_ssh_command.is_none_or(|c| c.trim().is_empty())
}

/// Whether the same command in a terminal could succeed: a time-out, or git
/// wanting a password, a key or a host confirmation it could not ask for.
pub fn needs_terminal(stderr: &str, timed_out: bool) -> bool {
    const MARKERS: [&str; 7] = [
        "authentication failed",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "permission denied (publickey",
        "host key verification failed",
        "batchmode",
    ];
    let lower = stderr.to_lowercase();
    timed_out || MARKERS.iter().any(|m| lower.contains(m))
}

/// Which tags a push carries: none, all of them, or only those on the pushed commits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PushTags {
    None,
    All,
    Follow,
}

/// The remote and branch a local branch tracks (branch without `refs/heads/`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upstream {
    pub remote: String,
    pub branch: String,
}

/// The upstream of a local branch, read by name so a remote containing a
/// slash is not cut; None when it has none.
pub fn upstream_of(work_tree: &Path, branch: &str) -> Result<Option<Upstream>, String> {
    let r = format!("refs/heads/{branch}");
    let out = run(work_tree, &["for-each-ref", "--format=%(upstream:remotename)%1f%(upstream:remoteref)", &r])?;
    let line = out.trim_end_matches('\n');
    Ok(line.split_once('\x1f').and_then(|(remote, rref)| {
        let branch = rref.strip_prefix("refs/heads/").unwrap_or(rref);
        (!remote.is_empty() && !branch.is_empty()).then(|| Upstream { remote: remote.to_string(), branch: branch.to_string() })
    }))
}

/// Where a push of the current branch goes. The preview shows it and the push
/// uses it, so both always agree.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushTarget {
    pub branch: String,
    pub remote: String,
    /// Always `branch`: a push never writes a differently-named remote branch.
    pub remote_branch: String,
    /// The remote has no such branch yet (no `refs/remotes/<remote>/<branch>`).
    pub new_branch: bool,
    /// The branch tracks a branch of a remote (not of `.`), so `-u` is not needed.
    pub has_upstream: bool,
}

/// Arguments of `git push` to `t`, always explicit:
/// `push [-u] <remote> refs/heads/<b>:refs/heads/<b> [--tags|--follow-tags]`,
/// `-u` only without an upstream. A full refspec with both sides: a bare
/// `<b>` would follow `push.default=upstream` or `remote.<r>.push` to
/// another branch, and could match a tag of the same name.
pub fn push_args(t: &PushTarget, tags: PushTags) -> Vec<String> {
    let mut args = vec!["push".to_string()];
    if !t.has_upstream {
        args.push("-u".to_string());
    }
    let r = format!("refs/heads/{}", t.branch);
    args.extend([t.remote.clone(), format!("{r}:{r}")]);
    match tags {
        PushTags::None => {}
        PushTags::All => args.push("--tags".to_string()),
        PushTags::Follow => args.push("--follow-tags".to_string()),
    }
    args
}

/// Where a push of the current branch goes. The remote is git's push remote
/// (`branch.<b>.pushRemote`, `remote.pushDefault`, then the upstream's remote),
/// or by `pick_remote` when there is none or it is `.`; the remote branch is
/// named like the local one. The one place that picks the remote.
pub fn push_target(work_tree: &Path) -> Result<PushTarget, String> {
    let (branch, upstream, remotes) = push_inputs(work_tree)?;
    let head = format!("refs/heads/{branch}");
    let configured = run(work_tree, &["for-each-ref", "--format=%(push:remotename)", &head])?.trim().to_string();
    let remote = if configured.is_empty() || configured == "." { pick_remote(&remotes)?.clone() } else { configured };
    let tracking = format!("refs/remotes/{remote}/{branch}");
    let new_branch = run(work_tree, &["rev-parse", "-q", "--verify", &tracking]).is_err();
    let has_upstream = upstream.is_some_and(|u| u.remote != ".");
    Ok(PushTarget { remote_branch: branch.clone(), branch, remote, new_branch, has_upstream })
}

/// The remote a branch goes to when git names none: the only one, else `origin`.
fn pick_remote(remotes: &[String]) -> Result<&String, String> {
    match remotes {
        [] => None,
        [only] => Some(only),
        many => many.iter().find(|r| *r == "origin"),
    }
    .ok_or_else(|| tr!("brak remote do wypchnięcia".to_string(), "no remote to push to".to_string()))
}

fn push_inputs(work_tree: &Path) -> Result<(String, Option<Upstream>, Vec<String>), String> {
    let head = refs(work_tree)?.head;
    let branch = head
        .filter(|b| !b.starts_with('-'))
        .ok_or_else(|| tr!("HEAD nie jest na branchu".to_string(), "HEAD is not on a branch".to_string()))?;
    let upstream = upstream_of(work_tree, &branch)?;
    let remotes: Vec<String> = run(work_tree, &["remote"])?.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
    Ok((branch, upstream, remotes))
}

fn push_args_for(work_tree: &Path, tags: PushTags) -> Result<Vec<String>, String> {
    Ok(push_args(&push_target(work_tree)?, tags))
}

/// The push as one line for a terminal; Err when a name would need quoting.
pub fn push_command(work_tree: &Path, tags: PushTags) -> Result<String, String> {
    let args = push_args_for(work_tree, tags)?;
    let safe = |s: &String| s.chars().all(|c| c.is_ascii_alphanumeric() || "._/-:".contains(c));
    if !args.iter().all(safe) {
        return Err(tr!("nazwa wymaga cudzysłowu".to_string(), "a name needs quoting".to_string()));
    }
    Ok(format!("git {}", args.join(" ")))
}

/// Runs git for the network without a terminal: no prompts, no password
/// asked by ssh, and a time limit. `done` is the message on success.
fn network(work_tree: &Path, args: &[String], done: String) -> Outcome {
    let core_ssh = run(work_tree, &["config", "--get", "core.sshCommand"]).ok().map(|s| s.trim().to_string());
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let mut cmd = git::command(work_tree);
    cmd.args(args).env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C");
    if ssh_untouched(&env, core_ssh.as_deref()) {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    let (status, stdout, stderr) = match exec_command(cmd, NET_TIMEOUT) {
        Ok(x) => x,
        Err(e) => {
            let timed_out = matches!(e, ExecError::TimedOut(_));
            return Err(GitFailure { message: e.into_message(), terminal: needs_terminal("", timed_out) });
        }
    };
    if status.success() {
        return Ok(done);
    }
    let stderr = String::from_utf8_lossy(&stderr).trim().to_string();
    let message = if stderr.is_empty() { String::from_utf8_lossy(&stdout).trim().to_string() } else { stderr.clone() };
    Err(GitFailure { message, terminal: needs_terminal(&stderr, false) })
}

pub fn push(work_tree: &Path, tags: PushTags) -> Outcome {
    let args = push_args_for(work_tree, tags)?;
    network(work_tree, &args, tr!("Wypchnięto".to_string(), "Pushed".to_string()))
}

pub fn fetch(work_tree: &Path) -> Outcome {
    let args = ["fetch", "--all", "--prune"].map(String::from);
    network(work_tree, &args, tr!("Pobrano".to_string(), "Fetched".to_string()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
}

/// A file a commit or a push changes; for a rename `path` is the new path.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub status: FileStatus,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutCommit {
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub time: i64,
    pub files: Vec<ChangedFile>,
}

/// What a push would send: the outgoing commits (newest first, at most
/// `PREVIEW_COMMITS` of `total`) and the files the push changes as a whole.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushPreview {
    pub branch: String,
    pub remote: String,
    pub remote_branch: String,
    pub new_branch: bool,
    pub commits: Vec<OutCommit>,
    pub total: usize,
    pub files: Vec<ChangedFile>,
}

pub const PREVIEW_COMMITS: usize = 500;

fn file_status(letter: &str) -> FileStatus {
    match letter {
        "A" => FileStatus::Added,
        "D" => FileStatus::Deleted,
        l if l.starts_with('R') => FileStatus::Renamed,
        _ => FileStatus::Modified,
    }
}

/// Parses the NUL-separated tokens of `--name-status -z`. A plain record is a
/// status, then one path, or two (old, new) for a rename or copy. In a
/// combined (merge) record every character of the status is one parent's
/// letter and exactly one path follows; it counts as modified.
fn parse_name_status<'a>(tokens: impl Iterator<Item = &'a str>, combined: bool) -> Vec<ChangedFile> {
    let mut tokens = tokens.filter(|t| !t.is_empty());
    let mut files = Vec::new();
    while let Some(status) = tokens.next() {
        if !combined && (status.starts_with('R') || status.starts_with('C')) {
            tokens.next();
        }
        let Some(path) = tokens.next() else { break };
        let status = if combined { FileStatus::Modified } else { file_status(status) };
        files.push(ChangedFile { path: path.to_string(), status });
    }
    files
}

/// Parses `git log -z --name-status --format=%x1e%H%x1f%P%x1f%an%x1f%at%x1f%s`.
fn parse_out_commits(out: &str) -> Vec<OutCommit> {
    out.split('\x1e')
        .filter(|c| !c.is_empty())
        .filter_map(|chunk| {
            let (head, rest) = chunk.split_once('\0').unwrap_or((chunk, ""));
            let mut f = head.splitn(5, '\x1f');
            let hash = f.next()?.to_string();
            let merge = f.next()?.split_whitespace().count() > 1;
            let author = f.next()?.to_string();
            let time = f.next()?.parse().ok()?;
            let subject = f.next()?.to_string();
            let files = parse_name_status(rest.trim_start_matches('\n').split('\0'), merge);
            Some(OutCommit { hash, subject, author, time, files })
        })
        .collect()
}

fn name_status(work_tree: &Path, range: &[&str]) -> Result<Vec<ChangedFile>, String> {
    // `--no-relative`: paths from the repository root even with `diff.relative`.
    let mut args = vec!["diff", "--no-relative", "--name-status", "-z", "-M", "--no-ext-diff"];
    args.extend(range);
    Ok(parse_name_status(run(work_tree, &args)?.split('\0'), false))
}

/// Every file of HEAD as added, for a push that sends the whole history.
fn all_files_added(work_tree: &Path) -> Result<Vec<ChangedFile>, String> {
    // `--full-tree`: paths from the repository root, like `log` and `diff`,
    // also when the project is a subfolder of the repository.
    let out = run(work_tree, &["ls-tree", "-r", "--full-tree", "--name-only", "-z", "HEAD"])?;
    Ok(out
        .split('\0')
        .filter(|p| !p.is_empty())
        .map(|p| ChangedFile { path: p.to_string(), status: FileStatus::Added })
        .collect())
}

/// What a push of the current branch would send. Read-only.
pub fn push_preview(work_tree: &Path) -> Result<PushPreview, String> {
    let PushTarget { branch, remote, remote_branch, new_branch, .. } = push_target(work_tree)?;
    // What the push updates; without it, everything the remote lacks.
    let tracking = format!("refs/remotes/{remote}/{remote_branch}");
    let has_tracking = !new_branch;
    let range: Vec<String> = if has_tracking {
        vec![format!("{tracking}..HEAD")]
    } else {
        vec!["HEAD".to_string(), "--not".to_string(), format!("--remotes={remote}")]
    };
    let range: Vec<&str> = range.iter().map(String::as_str).collect();

    let cap = format!("-n{PREVIEW_COMMITS}");
    let mut log = vec![
        "log",
        "--no-show-signature",
        "--encoding=UTF-8",
        "-z",
        "--no-relative",
        "--name-status",
        "--diff-merges=dense-combined",
        "-M",
        &cap,
        "--format=%x1e%H%x1f%P%x1f%an%x1f%at%x1f%s",
    ];
    log.extend(&range);
    let commits = parse_out_commits(&run(work_tree, &log)?);

    let mut count = vec!["rev-list", "--count"];
    count.extend(&range);
    let total = run(work_tree, &count)?.trim().parse().map_err(|_| tr!("nie udało się policzyć commitów".to_string(), "could not count the commits".to_string()))?;

    let files = if total == 0 {
        Vec::new()
    } else if has_tracking {
        name_status(work_tree, &[&format!("{tracking}...HEAD")])?
    } else {
        let mut boundary = vec!["rev-list", "--boundary"];
        boundary.extend(&range);
        let out = run(work_tree, &boundary)?;
        let bases: Vec<&str> = out.lines().filter_map(|l| l.strip_prefix('-')).collect();
        match bases.as_slice() {
            [] => all_files_added(work_tree)?,
            [one] => name_status(work_tree, &[one, "HEAD"])?,
            _ => union_of(&commits),
        }
    };
    Ok(PushPreview { branch, remote, remote_branch, new_branch, commits, total, files })
}

/// The union of the commits' own files, newest first so the first status seen
/// wins; a merge contributes only what it changed itself. Used when a push
/// builds on several commits the remote has, so no single diff fits. Only the
/// listed commits count, so past `PREVIEW_COMMITS` older files are missing.
fn union_of(commits: &[OutCommit]) -> Vec<ChangedFile> {
    let mut seen = std::collections::HashSet::new();
    commits.iter().flat_map(|c| &c.files).filter(|f| seen.insert(f.path.as_str())).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::run;
    use crate::git_view::refs;
    use std::path::Path;

    fn init(d: &Path) {
        run(d, &["init", "-q", "-b", "main"]).unwrap();
        conf(d);
    }

    fn conf(d: &Path) {
        run(d, &["config", "user.name", "t"]).unwrap();
        run(d, &["config", "user.email", "t@example.com"]).unwrap();
        run(d, &["config", "commit.gpgsign", "false"]).unwrap();
    }

    fn commit(d: &Path, file: &str, text: &str, msg: &str) {
        std::fs::write(d.join(file), text).unwrap();
        run(d, &["add", "."]).unwrap();
        run(d, &["commit", "-q", "-m", msg]).unwrap();
    }

    fn rev(d: &Path, name: &str) -> String {
        run(d, &["rev-parse", name]).unwrap().trim().to_string()
    }

    /// A repository with `main` and a remote branch `branch` on a second
    /// repository cloned as `origin`. Returns (origin, work).
    fn with_origin(branch: &str) -> (tempfile::TempDir, tempfile::TempDir) {
        let origin = tempfile::tempdir().unwrap();
        init(origin.path());
        commit(origin.path(), "a.txt", "base", "base");
        run(origin.path(), &["switch", "-q", "-c", branch]).unwrap();
        commit(origin.path(), "b.txt", "b", "on branch");
        run(origin.path(), &["switch", "-q", "main"]).unwrap();
        let work = tempfile::tempdir().unwrap();
        let o = origin.path().to_str().unwrap();
        run(work.path(), &["clone", "-q", o, "."]).unwrap();
        conf(work.path());
        (origin, work)
    }

    fn fetch(d: &Path) {
        run(d, &["fetch", "-q", "origin"]).unwrap();
    }

    #[test]
    fn remote_plan_covers_all_four() {
        assert!(matches!(remote_plan(false, 0, 0), RemotePlan::Track));
        assert!(matches!(remote_plan(false, 3, 4), RemotePlan::Track));
        assert!(matches!(remote_plan(true, 0, 0), RemotePlan::Switch));
        assert!(matches!(remote_plan(true, 2, 0), RemotePlan::Switch));
        assert!(matches!(remote_plan(true, 0, 2), RemotePlan::FastForward));
        assert!(matches!(
            remote_plan(true, 1, 2),
            RemotePlan::Diverged { ahead: 1, behind: 2 }
        ));
    }

    #[test]
    fn checkout_of_a_remote_branch_without_local_tracks_it() {
        let (_o, w) = with_origin("dev");
        let d = w.path();
        let msg = checkout(d, "refs/remotes/origin/dev").unwrap();
        assert!(!msg.is_empty());
        let r = refs(d).unwrap();
        assert_eq!(r.head.as_deref(), Some("dev"));
        let dev = r.refs.iter().find(|x| x.name == "refs/heads/dev").unwrap();
        assert_eq!(dev.upstream.as_deref(), Some("origin/dev"));
    }

    #[test]
    fn checkout_of_a_remote_branch_behind_fast_forwards() {
        let (o, w) = with_origin("dev");
        let d = w.path();
        checkout(d, "refs/remotes/origin/dev").unwrap();
        run(d, &["switch", "-q", "main"]).unwrap();
        run(o.path(), &["switch", "-q", "dev"]).unwrap();
        commit(o.path(), "c.txt", "c", "newer");
        fetch(d);
        assert_ne!(rev(d, "dev"), rev(d, "origin/dev"));
        checkout(d, "refs/remotes/origin/dev").unwrap();
        assert_eq!(rev(d, "dev"), rev(d, "origin/dev"));
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("dev"));
    }

    #[test]
    fn checkout_of_a_diverged_remote_branch_only_switches() {
        let (o, w) = with_origin("dev");
        let d = w.path();
        checkout(d, "refs/remotes/origin/dev").unwrap();
        commit(d, "mine.txt", "m", "local");
        run(d, &["switch", "-q", "main"]).unwrap();
        run(o.path(), &["switch", "-q", "dev"]).unwrap();
        commit(o.path(), "c.txt", "c", "newer 1");
        commit(o.path(), "d.txt", "d", "newer 2");
        fetch(d);
        let before = rev(d, "dev");
        let msg = checkout(d, "refs/remotes/origin/dev").unwrap();
        assert_eq!(rev(d, "dev"), before, "local dev must not move");
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("dev"));
        assert!(msg.contains('1') && msg.contains('2'), "{msg}");
    }

    #[test]
    fn checkout_of_a_remote_branch_with_a_slash() {
        let (_o, w) = with_origin("feat/x");
        let d = w.path();
        checkout(d, "refs/remotes/origin/feat/x").unwrap();
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("feat/x"));
    }

    #[test]
    fn checkout_of_a_branch_of_a_remote_with_a_slash_keeps_the_branch_name() {
        let (o, w) = with_origin("dev");
        let d = w.path();
        run(d, &["remote", "add", "my/fork", o.path().to_str().unwrap()]).unwrap();
        run(d, &["fetch", "-q", "my/fork"]).unwrap();
        checkout(d, "refs/remotes/my/fork/dev").unwrap();
        let r = refs(d).unwrap();
        assert_eq!(r.head.as_deref(), Some("dev"));
        let dev = r.refs.iter().find(|x| x.name == "refs/heads/dev").unwrap();
        assert_eq!(dev.upstream.as_deref(), Some("my/fork/dev"));
        assert!(!r.refs.iter().any(|x| x.name == "refs/heads/fork/dev"));
    }

    #[test]
    fn checkout_of_a_remote_branch_counts_the_branch_not_a_same_named_tag() {
        let (o, w) = with_origin("dev");
        let d = w.path();
        checkout(d, "refs/remotes/origin/dev").unwrap();
        commit(d, "mine.txt", "m", "local");
        run(d, &["switch", "-q", "main"]).unwrap();
        // A tag `dev` on the base commit: as a short name it would win over the
        // branch and make the diverged branch look only behind.
        run(d, &["tag", "dev", "main"]).unwrap();
        run(o.path(), &["switch", "-q", "dev"]).unwrap();
        commit(o.path(), "c.txt", "c", "newer");
        fetch(d);
        let before = rev(d, "refs/heads/dev");
        let msg = checkout(d, "refs/remotes/origin/dev").unwrap();
        assert_eq!(rev(d, "refs/heads/dev"), before, "diverged: local dev must not move");
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("dev"));
        assert!(msg.contains('1'), "{msg}");
    }

    #[test]
    fn checkout_of_a_local_branch_switches() {
        let (_o, w) = with_origin("dev");
        let d = w.path();
        run(d, &["branch", "other"]).unwrap();
        checkout(d, "refs/heads/other").unwrap();
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("other"));
    }

    #[test]
    fn checkout_refuses_unknown_and_dash_refs() {
        let (_o, w) = with_origin("dev");
        let d = w.path();
        let head = rev(d, "HEAD");
        assert!(checkout(d, "-x").is_err());
        assert!(checkout(d, "refs/heads/nope").is_err());
        assert!(checkout(d, "refs/remotes/origin/nope").is_err());
        assert_eq!(rev(d, "HEAD"), head);
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("main"));
    }

    fn two_branches() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        init(d);
        commit(d, "a.txt", "base", "base");
        tmp
    }

    #[test]
    fn merge_clean_makes_two_parents() {
        let tmp = two_branches();
        let d = tmp.path();
        run(d, &["switch", "-q", "-c", "other"]).unwrap();
        commit(d, "o.txt", "o", "other");
        run(d, &["switch", "-q", "main"]).unwrap();
        commit(d, "m.txt", "m", "main");
        let msg = merge(d, "refs/heads/other").unwrap();
        assert!(!msg.is_empty());
        let parents = run(d, &["rev-list", "--parents", "-n1", "HEAD"]).unwrap();
        assert_eq!(parents.split_whitespace().count(), 3, "commit + two parents");
    }

    #[test]
    fn merge_already_merged_says_so() {
        let tmp = two_branches();
        let d = tmp.path();
        run(d, &["branch", "other"]).unwrap();
        commit(d, "m.txt", "m", "main");
        let head = rev(d, "HEAD");
        let msg = merge(d, "refs/heads/other").unwrap();
        assert_eq!(rev(d, "HEAD"), head);
        assert!(msg.contains("main") && msg.contains("other"), "{msg}");
    }

    #[test]
    fn merge_conflict_leaves_merging_state() {
        let tmp = two_branches();
        let d = tmp.path();
        run(d, &["switch", "-q", "-c", "other"]).unwrap();
        commit(d, "a.txt", "other", "other");
        run(d, &["switch", "-q", "main"]).unwrap();
        commit(d, "a.txt", "main", "main");
        let err = merge(d, "refs/heads/other").unwrap_err();
        assert!(!err.message.is_empty());
        assert!(!err.terminal);
        assert!(refs(d).unwrap().merging);
    }

    #[test]
    fn merge_refused_by_local_changes_keeps_them() {
        let tmp = two_branches();
        let d = tmp.path();
        run(d, &["switch", "-q", "-c", "other"]).unwrap();
        commit(d, "a.txt", "other", "other");
        run(d, &["switch", "-q", "main"]).unwrap();
        std::fs::write(d.join("a.txt"), "dirty").unwrap();
        let err = merge(d, "refs/heads/other").unwrap_err();
        assert!(!err.message.is_empty());
        assert!(!refs(d).unwrap().merging);
        assert_eq!(std::fs::read_to_string(d.join("a.txt")).unwrap(), "dirty");
    }

    #[test]
    fn merge_commit_names_the_branch_by_its_short_name() {
        let tmp = two_branches();
        let d = tmp.path();
        run(d, &["switch", "-q", "-c", "other"]).unwrap();
        commit(d, "o.txt", "o", "other");
        run(d, &["switch", "-q", "main"]).unwrap();
        commit(d, "m.txt", "m", "main");
        merge(d, "refs/heads/other").unwrap();
        let subject = run(d, &["log", "-1", "--format=%s"]).unwrap();
        assert_eq!(subject.trim(), "Merge branch 'other'");
    }

    #[test]
    fn merge_of_a_branch_ignores_a_same_named_tag() {
        let tmp = two_branches();
        let d = tmp.path();
        // A tag `x` on the base commit, a branch `x` one commit ahead.
        run(d, &["tag", "x"]).unwrap();
        run(d, &["switch", "-q", "-c", "x"]).unwrap();
        commit(d, "x.txt", "x", "on x");
        run(d, &["switch", "-q", "main"]).unwrap();
        commit(d, "m.txt", "m", "main");
        let branch = rev(d, "refs/heads/x");
        merge(d, "refs/heads/x").unwrap();
        let parents = run(d, &["rev-list", "--parents", "-n1", "HEAD"]).unwrap();
        assert!(parents.split_whitespace().skip(1).any(|p| p == branch), "{parents}");
    }

    #[test]
    fn merge_refuses_unknown_and_dash_refs() {
        let tmp = two_branches();
        let d = tmp.path();
        assert!(merge(d, "-x").is_err());
        assert!(merge(d, "refs/heads/nope").is_err());
    }

    #[test]
    fn ssh_untouched_respects_every_user_setting() {
        let none = |_: &str| None;
        assert!(ssh_untouched(&none, None));
        for key in ["GIT_SSH_COMMAND", "GIT_SSH", "SSH_ASKPASS"] {
            let only = |k: &str| (k == key).then(|| "x".to_string());
            assert!(!ssh_untouched(&only, None), "{key}");
        }
        assert!(!ssh_untouched(&none, Some("ssh -i k")));
    }

    #[test]
    fn needs_terminal_on_auth_errors_and_timeout() {
        assert!(needs_terminal("fatal: could not read Username for 'https://x': terminal prompts disabled", false));
        assert!(needs_terminal("git@x: Permission denied (publickey).", false));
        assert!(needs_terminal("Host key verification failed.", false));
        assert!(needs_terminal("", true));
        assert!(!needs_terminal(" ! [rejected] main -> main (non-fast-forward)", false));
    }

    #[test]
    fn pick_remote_takes_the_only_one_else_origin() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(pick_remote(&s(&["up", "origin"])).unwrap(), "origin");
        assert_eq!(pick_remote(&s(&["up"])).unwrap(), "up");
        assert!(pick_remote(&s(&["x", "y"])).is_err());
        assert!(pick_remote(&[]).is_err());
    }

    #[test]
    fn push_args_are_always_explicit() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let t = |has_upstream: bool| PushTarget {
            branch: "dev".into(),
            remote: "origin".into(),
            remote_branch: "dev".into(),
            new_branch: false,
            has_upstream,
        };
        let r = "refs/heads/dev:refs/heads/dev";
        assert_eq!(push_args(&t(true), PushTags::None), s(&["push", "origin", r]));
        assert_eq!(push_args(&t(true), PushTags::All), s(&["push", "origin", r, "--tags"]));
        assert_eq!(push_args(&t(true), PushTags::Follow), s(&["push", "origin", r, "--follow-tags"]));
        assert_eq!(push_args(&t(false), PushTags::None), s(&["push", "-u", "origin", r]));
        assert_eq!(push_args(&t(false), PushTags::Follow), s(&["push", "-u", "origin", r, "--follow-tags"]));
    }

    #[test]
    fn upstream_of_reads_a_remote_with_a_slash() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        let fork = tempfile::tempdir().unwrap();
        run(fork.path(), &["init", "-q", "--bare", "-b", "main"]).unwrap();
        run(d, &["remote", "add", "my/fork", fork.path().to_str().unwrap()]).unwrap();
        run(d, &["switch", "-q", "-c", "dev"]).unwrap();
        assert_eq!(upstream_of(d, "dev").unwrap(), None);
        run(d, &["push", "-q", "-u", "my/fork", "dev"]).unwrap();
        assert_eq!(upstream_of(d, "dev").unwrap(), Some(Upstream { remote: "my/fork".into(), branch: "dev".into() }));
    }

    #[test]
    fn push_with_tags_pushes_branch_and_tags() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        commit(d, "t.txt", "t", "tagged");
        run(d, &["tag", "-a", "v1", "-m", "v1"]).unwrap();
        push(d, PushTags::Follow).unwrap();
        assert!(run(bare.path(), &["rev-parse", "--verify", "refs/tags/v1"]).is_ok());
        assert_eq!(rev(bare.path(), "main"), rev(d, "main"));
    }

    #[test]
    fn push_command_names_the_tag_flag() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        run(d, &["switch", "-q", "-c", "feat/a"]).unwrap();
        assert_eq!(push_command(d, PushTags::All).unwrap(), "git push -u origin refs/heads/feat/a:refs/heads/feat/a --tags");
    }

    #[test]
    fn push_command_with_upstream_and_tags_names_remote_and_branch() {
        let (_b, work) = with_bare_origin();
        assert_eq!(push_command(work.path(), PushTags::All).unwrap(), "git push origin refs/heads/main:refs/heads/main --tags");
    }

    #[test]
    fn push_target_picks_the_push_remote_else_the_rule() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        let t = |b: &str, new_branch: bool, has_upstream: bool| PushTarget {
            branch: b.into(),
            remote: "origin".into(),
            remote_branch: b.into(),
            new_branch,
            has_upstream,
        };
        assert_eq!(push_target(d).unwrap(), t("main", false, true));
        run(d, &["switch", "-q", "-c", "feat/a"]).unwrap();
        assert_eq!(push_target(d).unwrap(), t("feat/a", true, false));
        run(d, &["switch", "-q", "-c", "feat/b", "origin/main"]).unwrap();
        assert_eq!(push_target(d).unwrap(), t("feat/b", true, true));
    }

    /// A work repository on `main` with a bare repository as `origin`.
    /// Returns (bare, work).
    fn with_bare_origin() -> (tempfile::TempDir, tempfile::TempDir) {
        let bare = tempfile::tempdir().unwrap();
        run(bare.path(), &["init", "-q", "--bare", "-b", "main"]).unwrap();
        let work = tempfile::tempdir().unwrap();
        init(work.path());
        commit(work.path(), "a.txt", "base", "base");
        run(work.path(), &["remote", "add", "origin", bare.path().to_str().unwrap()]).unwrap();
        run(work.path(), &["push", "-q", "-u", "origin", "main"]).unwrap();
        (bare, work)
    }

    #[test]
    fn push_sets_upstream_the_first_time() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        create_branch(d, "feat/a").unwrap();
        commit(d, "f.txt", "f", "feat");
        push(d, PushTags::None).unwrap();
        assert!(run(bare.path(), &["rev-parse", "--verify", "refs/heads/feat/a"]).is_ok());
        let r = refs(d).unwrap();
        let a = r.refs.iter().find(|x| x.name == "refs/heads/feat/a").unwrap();
        assert_eq!(a.upstream.as_deref(), Some("origin/feat/a"));
        push(d, PushTags::None).unwrap();
    }

    /// `feat` made from `origin/main`, so it tracks the remote `main`, with
    /// one commit of its own. Returns (bare, work).
    fn feat_tracking_origin_main() -> (tempfile::TempDir, tempfile::TempDir) {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        run(d, &["switch", "-q", "-c", "feat", "origin/main"]).unwrap();
        assert_eq!(upstream_of(d, "feat").unwrap(), Some(Upstream { remote: "origin".into(), branch: "main".into() }));
        commit(d, "f.txt", "f", "feat");
        (bare, work)
    }

    #[test]
    fn push_with_tags_never_writes_a_differently_named_branch() {
        let (bare, work) = feat_tracking_origin_main();
        let main_before = rev(bare.path(), "main");
        push(work.path(), PushTags::All).unwrap();
        assert_eq!(rev(bare.path(), "main"), main_before);
        assert_eq!(rev(bare.path(), "refs/heads/feat"), rev(work.path(), "feat"));
    }

    #[test]
    fn push_of_a_branch_tracking_another_name_creates_its_own() {
        let (bare, work) = feat_tracking_origin_main();
        let main_before = rev(bare.path(), "main");
        push(work.path(), PushTags::None).unwrap();
        assert_eq!(rev(bare.path(), "main"), main_before);
        assert_eq!(rev(bare.path(), "refs/heads/feat"), rev(work.path(), "feat"));
    }

    #[test]
    fn push_ignores_push_default_upstream() {
        let (bare, work) = feat_tracking_origin_main();
        let d = work.path();
        run(d, &["config", "push.default", "upstream"]).unwrap();
        let main_before = rev(bare.path(), "main");
        push(d, PushTags::None).unwrap();
        assert_eq!(rev(bare.path(), "main"), main_before);
        assert_eq!(rev(bare.path(), "refs/heads/feat"), rev(d, "feat"));
    }

    #[test]
    fn push_ignores_a_remote_push_refspec() {
        let (bare, work) = feat_tracking_origin_main();
        let d = work.path();
        run(d, &["config", "remote.origin.push", "refs/heads/feat:refs/heads/other"]).unwrap();
        push(d, PushTags::None).unwrap();
        assert_eq!(rev(bare.path(), "refs/heads/feat"), rev(d, "feat"));
        assert!(run(bare.path(), &["rev-parse", "-q", "--verify", "refs/heads/other"]).is_err());
    }

    #[test]
    fn preview_of_a_branch_tracking_another_name() {
        let (_b, work) = feat_tracking_origin_main();
        let p = push_preview(work.path()).unwrap();
        assert_eq!((p.branch.as_str(), p.remote.as_str(), p.remote_branch.as_str()), ("feat", "origin", "feat"));
        assert!(p.new_branch);
        assert_eq!(p.total, 1);
    }

    #[test]
    fn push_honours_push_remote() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        let fork = tempfile::tempdir().unwrap();
        run(fork.path(), &["init", "-q", "--bare", "-b", "main"]).unwrap();
        run(d, &["remote", "add", "fork", fork.path().to_str().unwrap()]).unwrap();
        run(d, &["config", "branch.main.pushRemote", "fork"]).unwrap();
        let origin_before = rev(bare.path(), "main");
        commit(d, "m.txt", "m", "mine");
        let p = push_preview(d).unwrap();
        assert_eq!((p.remote.as_str(), p.remote_branch.as_str()), ("fork", "main"));
        push(d, PushTags::None).unwrap();
        assert_eq!(rev(fork.path(), "main"), rev(d, "main"));
        assert_eq!(rev(bare.path(), "main"), origin_before);
    }

    #[test]
    fn push_of_a_branch_tracking_a_local_one_goes_to_the_remote() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        run(d, &["switch", "-q", "-c", "dev"]).unwrap();
        run(d, &["branch", "-q", "--set-upstream-to=main"]).unwrap();
        commit(d, "d.txt", "d", "dev");
        let main_before = rev(d, "main");
        let p = push_preview(d).unwrap();
        assert_eq!((p.remote.as_str(), p.remote_branch.as_str()), ("origin", "dev"));
        assert!(p.new_branch);
        push(d, PushTags::All).unwrap();
        assert_eq!(rev(d, "main"), main_before);
        assert_eq!(rev(bare.path(), "refs/heads/dev"), rev(d, "dev"));
    }

    #[test]
    fn a_new_branch_without_commits_can_be_previewed_and_pushed() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        create_branch(d, "feat/empty").unwrap();
        let p = push_preview(d).unwrap();
        assert!(p.new_branch);
        assert_eq!(p.total, 0);
        assert!(p.commits.is_empty() && p.files.is_empty());
        push(d, PushTags::None).unwrap();
        assert_eq!(rev(bare.path(), "refs/heads/feat/empty"), rev(d, "main"));
    }

    #[test]
    fn preview_from_a_subfolder_lists_paths_from_the_repo_root() {
        let d = tempfile::tempdir().unwrap();
        let d = d.path();
        init(d);
        std::fs::create_dir(d.join("sub")).unwrap();
        commit(d, "sub/a.txt", "a", "one");
        commit(d, "top.txt", "t", "two");
        let bare = tempfile::tempdir().unwrap();
        run(bare.path(), &["init", "-q", "--bare", "-b", "main"]).unwrap();
        run(d, &["remote", "add", "origin", bare.path().to_str().unwrap()]).unwrap();
        // Would make `log` and `diff` cut the paths to the subfolder.
        run(d, &["config", "diff.relative", "true"]).unwrap();
        let sub = d.join("sub");
        let p = push_preview(&sub).unwrap();
        assert_eq!(sorted(&p.files), vec![entry("sub/a.txt", FileStatus::Added), entry("top.txt", FileStatus::Added)]);
        assert_eq!(sorted(&p.commits[0].files), vec![entry("top.txt", FileStatus::Added)]);
        push(&sub, PushTags::None).unwrap();
        commit(d, "sub/a.txt", "b", "three");
        commit(d, "top.txt", "u", "four");
        let p = push_preview(&sub).unwrap();
        assert_eq!(sorted(&p.files), vec![entry("sub/a.txt", FileStatus::Modified), entry("top.txt", FileStatus::Modified)]);
        assert_eq!(sorted(&p.commits[0].files), vec![entry("top.txt", FileStatus::Modified)]);
    }

    #[test]
    fn rejected_push_is_not_a_terminal_case() {
        let (bare, work) = with_bare_origin();
        let other = tempfile::tempdir().unwrap();
        run(other.path(), &["clone", "-q", bare.path().to_str().unwrap(), "."]).unwrap();
        conf(other.path());
        commit(other.path(), "o.txt", "o", "theirs");
        run(other.path(), &["push", "-q"]).unwrap();
        commit(work.path(), "w.txt", "w", "mine");
        let e = push(work.path(), PushTags::None).unwrap_err();
        assert!(!e.terminal, "{e:?}");
        assert!(!e.message.is_empty());
    }

    #[test]
    fn fetch_brings_new_commits() {
        let (bare, work) = with_bare_origin();
        let other = tempfile::tempdir().unwrap();
        run(other.path(), &["clone", "-q", bare.path().to_str().unwrap(), "."]).unwrap();
        conf(other.path());
        commit(other.path(), "o.txt", "o", "theirs");
        run(other.path(), &["push", "-q"]).unwrap();
        super::fetch(work.path()).unwrap();
        assert_ne!(rev(work.path(), "main"), rev(work.path(), "origin/main"));
    }

    #[test]
    fn push_command_refuses_unquotable_names() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        run(d, &["switch", "-q", "-c", "a$b"]).unwrap();
        assert!(push_command(d, PushTags::None).is_err());
        run(d, &["switch", "-q", "-c", "feat/a"]).unwrap();
        assert_eq!(push_command(d, PushTags::None).unwrap(), "git push -u origin refs/heads/feat/a:refs/heads/feat/a");
    }

    #[test]
    fn create_branch_switches_to_it() {
        let tmp = two_branches();
        let d = tmp.path();
        create_branch(d, "feat/new").unwrap();
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("feat/new"));
    }

    #[test]
    fn create_branch_refuses_bad_and_taken_names() {
        let tmp = two_branches();
        let d = tmp.path();
        for bad in ["a..b", "-x", "main", ""] {
            assert!(create_branch(d, bad).is_err(), "{bad:?}");
            assert_eq!(refs(d).unwrap().head.as_deref(), Some("main"));
        }
    }

    fn sorted(files: &[ChangedFile]) -> Vec<(String, FileStatus)> {
        let mut v: Vec<_> = files.iter().map(|f| (f.path.clone(), f.status)).collect();
        v.sort_by(|a, b| a.0.cmp(&b.0));
        v
    }

    fn entry(path: &str, status: FileStatus) -> (String, FileStatus) {
        (path.to_string(), status)
    }

    #[test]
    fn preview_lists_outgoing_commits_and_files() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        std::fs::create_dir(d.join("x")).unwrap();
        commit(d, "x/a.txt", "1", "first");
        std::fs::write(d.join("b.txt"), "b").unwrap();
        commit(d, "x/a.txt", "2", "second");
        let p = push_preview(d).unwrap();
        assert_eq!((p.branch.as_str(), p.remote.as_str(), p.remote_branch.as_str()), ("main", "origin", "main"));
        assert!(!p.new_branch);
        assert_eq!(p.total, 2);
        assert_eq!(p.commits.len(), 2);
        assert_eq!(p.commits[0].subject, "second");
        assert_eq!(p.commits[0].hash, rev(d, "HEAD"));
        assert_eq!(p.commits[0].author, "t");
        assert_eq!(p.commits[1].subject, "first");
        assert_eq!(sorted(&p.commits[0].files), vec![entry("b.txt", FileStatus::Added), entry("x/a.txt", FileStatus::Modified)]);
        assert_eq!(sorted(&p.files), vec![entry("b.txt", FileStatus::Added), entry("x/a.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_of_a_new_branch() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        create_branch(d, "feat/a").unwrap();
        commit(d, "f.txt", "f", "feat");
        let p = push_preview(d).unwrap();
        assert!(p.new_branch);
        assert_eq!(p.remote_branch, "feat/a");
        assert_eq!(p.commits.len(), 1);
        assert_eq!(sorted(&p.files), vec![entry("f.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_skips_files_merged_from_the_remote() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        let other = tempfile::tempdir().unwrap();
        run(other.path(), &["clone", "-q", bare.path().to_str().unwrap(), "."]).unwrap();
        conf(other.path());
        commit(other.path(), "o.txt", "o", "theirs");
        run(other.path(), &["push", "-q"]).unwrap();
        commit(d, "w.txt", "w", "mine");
        fetch(d);
        run(d, &["merge", "-q", "--no-edit", "origin/main"]).unwrap();
        let p = push_preview(d).unwrap();
        assert_eq!(p.total, 2);
        assert_eq!(p.commits.len(), 2);
        assert!(p.commits[0].files.is_empty(), "{:?}", p.commits[0].files);
        assert_eq!(sorted(&p.files), vec![entry("w.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_on_an_empty_remote() {
        let d = tempfile::tempdir().unwrap();
        let d = d.path();
        init(d);
        commit(d, "a.txt", "a", "one");
        commit(d, "b c.txt", "b", "two");
        let bare = tempfile::tempdir().unwrap();
        run(bare.path(), &["init", "-q", "--bare", "-b", "main"]).unwrap();
        run(d, &["remote", "add", "origin", bare.path().to_str().unwrap()]).unwrap();
        let p = push_preview(d).unwrap();
        assert!(p.new_branch);
        assert_eq!(p.commits.len(), 2);
        assert_eq!(sorted(&p.files), vec![entry("a.txt", FileStatus::Added), entry("b c.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_diffs_from_the_one_boundary_commit() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        create_branch(d, "feat/a").unwrap();
        commit(d, "a.txt", "changed", "edit");
        commit(d, "n.txt", "n", "add");
        let p = push_preview(d).unwrap();
        assert!(p.new_branch);
        assert_eq!(p.commits.len(), 2);
        assert_eq!(sorted(&p.files), vec![entry("a.txt", FileStatus::Modified), entry("n.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_unites_files_over_several_boundary_commits() {
        let (bare, work) = with_bare_origin();
        let d = work.path();
        let other = tempfile::tempdir().unwrap();
        run(other.path(), &["clone", "-q", bare.path().to_str().unwrap(), "."]).unwrap();
        conf(other.path());
        run(other.path(), &["switch", "-q", "-c", "side"]).unwrap();
        commit(other.path(), "o.txt", "o", "theirs");
        run(other.path(), &["push", "-q", "-u", "origin", "side"]).unwrap();
        create_branch(d, "feat/a").unwrap();
        commit(d, "w.txt", "w", "mine");
        fetch(d);
        run(d, &["merge", "-q", "--no-edit", "origin/side"]).unwrap();
        let p = push_preview(d).unwrap();
        assert_eq!(p.total, 2);
        // o.txt is the remote's own; only what the outgoing commits changed counts.
        assert_eq!(sorted(&p.files), vec![entry("w.txt", FileStatus::Added)]);
    }

    #[test]
    fn preview_is_empty_when_pushed() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        commit(d, "p.txt", "p", "mine");
        push(d, PushTags::None).unwrap();
        let p = push_preview(d).unwrap();
        assert!(p.commits.is_empty() && p.files.is_empty());
        assert_eq!(p.total, 0);
    }

    #[test]
    fn preview_caps_commits() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        create_branch(d, "feat/many").unwrap();
        for _ in 0..=PREVIEW_COMMITS {
            run(d, &["commit", "--allow-empty", "-q", "-m", "n"]).unwrap();
        }
        let p = push_preview(d).unwrap();
        assert_eq!(p.commits.len(), PREVIEW_COMMITS);
        assert_eq!(p.total, PREVIEW_COMMITS + 1);
    }

    #[test]
    fn preview_reports_renames_and_deletes() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        commit(d, "gone.txt", "g", "more");
        push(d, PushTags::None).unwrap();
        run(d, &["mv", "a.txt", "c.txt"]).unwrap();
        run(d, &["rm", "-q", "gone.txt"]).unwrap();
        run(d, &["commit", "-q", "-m", "move"]).unwrap();
        let p = push_preview(d).unwrap();
        assert_eq!(sorted(&p.commits[0].files), vec![entry("c.txt", FileStatus::Renamed), entry("gone.txt", FileStatus::Deleted)]);
        assert_eq!(sorted(&p.files), vec![entry("c.txt", FileStatus::Renamed), entry("gone.txt", FileStatus::Deleted)]);
    }

    // Windows has no file with a tab in its name to make.
    #[cfg(not(windows))]
    #[test]
    fn preview_keeps_awkward_paths_whole() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        std::fs::create_dir(d.join("dir with space")).unwrap();
        commit(d, "dir with space/tab\tż.txt", "1", "odd");
        let p = push_preview(d).unwrap();
        assert_eq!(p.commits[0].files[0].path, "dir with space/tab\tż.txt");
        assert_eq!(p.files[0].path, "dir with space/tab\tż.txt");
    }

    #[test]
    fn preview_needs_a_branch_and_a_remote() {
        let d = tempfile::tempdir().unwrap();
        init(d.path());
        commit(d.path(), "a.txt", "a", "one");
        let no_remote = push_preview(d.path()).unwrap_err();
        assert_eq!(Err(no_remote), push_args_for(d.path(), PushTags::None));
        run(d.path(), &["checkout", "-q", "--detach"]).unwrap();
        let detached = push_preview(d.path()).unwrap_err();
        assert_eq!(Err(detached), push_args_for(d.path(), PushTags::None));
    }

    #[test]
    fn preview_reads_a_merge_that_resolved_a_renamed_file() {
        let (_b, work) = with_bare_origin();
        let d = work.path();
        // Long enough for git to see the renamed file as the same one.
        let text = |t: &str| format!("{}{t}\n", "same line\n".repeat(20));
        std::fs::write(d.join("a.txt"), text("base")).unwrap();
        commit(d, "z.txt", "z", "z");
        push(d, PushTags::None).unwrap();
        run(d, &["switch", "-q", "-c", "side"]).unwrap();
        run(d, &["mv", "a.txt", "c.txt"]).unwrap();
        std::fs::write(d.join("c.txt"), text("theirs")).unwrap();
        std::fs::write(d.join("z.txt"), "theirs").unwrap();
        run(d, &["commit", "-q", "-a", "-m", "rename"]).unwrap();
        run(d, &["switch", "-q", "main"]).unwrap();
        std::fs::write(d.join("a.txt"), text("mine")).unwrap();
        std::fs::write(d.join("z.txt"), "mine").unwrap();
        run(d, &["commit", "-q", "-a", "-m", "edit"]).unwrap();
        assert!(run(d, &["merge", "--no-edit", "side"]).is_err());
        std::fs::write(d.join("c.txt"), text("merged")).unwrap();
        std::fs::write(d.join("z.txt"), "merged").unwrap();
        run(d, &["add", "-A"]).unwrap();
        run(d, &["commit", "-q", "--no-edit"]).unwrap();
        let p = push_preview(d).unwrap();
        let merge = &p.commits[0];
        assert_eq!(sorted(&merge.files), vec![entry("c.txt", FileStatus::Modified), entry("z.txt", FileStatus::Modified)]);
    }
}
