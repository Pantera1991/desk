//! Read side of the git window: refs and the commit log of a repository.

use crate::git::{remotes, run};
use std::path::Path;

/// Commits per page of the log.
pub const LOG_PAGE: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RefKind {
    Local,
    Remote,
    Tag,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRef {
    /// Full name, `refs/heads/dev`.
    pub name: String,
    /// `dev`, `origin/dev` or `v1.0`.
    pub short: String,
    pub kind: RefKind,
    /// `origin` for remote refs.
    pub remote: Option<String>,
    /// Commit hash; annotated tags are peeled.
    pub target: String,
    /// `origin/dev` for a local branch that tracks one.
    pub upstream: Option<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRefs {
    /// Branch name; `None` when HEAD is detached.
    pub head: Option<String>,
    /// `None` in a repository without commits.
    pub head_commit: Option<String>,
    pub refs: Vec<GitRef>,
    /// `.git/MERGE_HEAD` exists.
    pub merging: bool,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Author time, unix seconds.
    pub time: i64,
    pub subject: String,
}

pub fn refs(work_tree: &Path) -> Result<RepoRefs, String> {
    let out = run(
        work_tree,
        &[
            "for-each-ref",
            "--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:short)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    // `symbolic-ref -q` exits 1 for a detached HEAD, which is not an error. Not
    // `--short`: with a tag of the same name it says `heads/dev`.
    let head = run(work_tree, &["symbolic-ref", "-q", "HEAD"])
        .ok()
        .and_then(|h| h.trim().strip_prefix("refs/heads/").map(String::from))
        .filter(|h| !h.is_empty());
    let head_commit = run(work_tree, &["rev-parse", "-q", "--verify", "HEAD"])
        .ok()
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty());
    let merge_head = run(work_tree, &["rev-parse", "--git-path", "MERGE_HEAD"])?;
    let merge_head = Path::new(merge_head.trim());
    let merging = if merge_head.is_absolute() {
        merge_head.exists()
    } else {
        work_tree.join(merge_head).exists()
    };
    Ok(RepoRefs {
        head,
        head_commit,
        refs: parse_refs(&out, &remotes(work_tree)?),
        merging,
    })
}

/// One page of the log, newest first, `skip` commits in. Stash commits stay
/// out: only branches, remotes, tags and HEAD are walked.
pub fn log(work_tree: &Path, skip: usize) -> Result<Vec<Commit>, String> {
    if run(work_tree, &["rev-parse", "-q", "--verify", "HEAD"]).is_err() {
        return Ok(Vec::new());
    }
    let out = run(
        work_tree,
        &[
            "log",
            "--branches",
            "--remotes",
            "--tags",
            "HEAD",
            "--topo-order",
            // The user's config must not add lines (log.showSignature) or
            // change the text's encoding (i18n.logOutputEncoding).
            "--no-show-signature",
            "--encoding=UTF-8",
            "--format=%H%x1f%P%x1f%an%x1f%at%x1f%s%x1e",
            &format!("--skip={skip}"),
            &format!("-n{LOG_PAGE}"),
        ],
    )?;
    Ok(parse_log(&out))
}

pub fn parse_refs(out: &str, remotes: &[String]) -> Vec<GitRef> {
    out.lines()
        .filter_map(|line| {
            let mut f = line.split('\x1f');
            let name = f.next()?.trim();
            let object = f.next()?;
            let peeled = f.next().unwrap_or("");
            let upstream = f.next().unwrap_or("").trim();
            let target = if peeled.is_empty() { object } else { peeled }.to_string();
            let upstream = (!upstream.is_empty()).then(|| upstream.to_string());
            if let Some(short) = name.strip_prefix("refs/heads/") {
                Some(GitRef {
                    name: name.into(),
                    short: short.into(),
                    kind: RefKind::Local,
                    remote: None,
                    target,
                    upstream,
                })
            } else if let Some(rest) = name.strip_prefix("refs/remotes/") {
                let remote = remotes
                    .iter()
                    .filter(|r| rest.strip_prefix(r.as_str()).is_some_and(|t| t.starts_with('/')))
                    .max_by_key(|r| r.len())
                    .cloned();
                // `origin/HEAD` is a pointer to the default branch, not a branch.
                if remote.as_ref().is_some_and(|r| rest.strip_prefix(r.as_str()) == Some("/HEAD")) {
                    return None;
                }
                Some(GitRef {
                    name: name.into(),
                    short: rest.into(),
                    kind: RefKind::Remote,
                    remote,
                    target,
                    upstream,
                })
            } else {
                name.strip_prefix("refs/tags/").map(|short| GitRef {
                    name: name.into(),
                    short: short.into(),
                    kind: RefKind::Tag,
                    remote: None,
                    target,
                    upstream,
                })
            }
        })
        .collect()
}

pub fn parse_log(out: &str) -> Vec<Commit> {
    out.split('\x1e')
        .filter_map(|rec| {
            // Records are separated by 0x1e plus the newline git adds.
            let rec = rec.strip_prefix('\n').unwrap_or(rec);
            if rec.trim().is_empty() {
                return None;
            }
            let mut f = rec.splitn(5, '\x1f');
            Some(Commit {
                hash: f.next()?.to_string(),
                parents: f.next()?.split_whitespace().map(String::from).collect(),
                author: f.next()?.to_string(),
                time: f.next()?.parse().ok()?,
                subject: f.next()?.to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::run;
    use std::path::Path;

    fn repo() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        run(d, &["init", "-q", "-b", "main"]).unwrap();
        run(d, &["config", "user.name", "t"]).unwrap();
        run(d, &["config", "user.email", "t@example.com"]).unwrap();
        run(d, &["config", "commit.gpgsign", "false"]).unwrap();
        tmp
    }

    fn commit(d: &Path, file: &str, text: &str, msg: &str) {
        std::fs::write(d.join(file), text).unwrap();
        run(d, &["add", "."]).unwrap();
        run(d, &["commit", "-q", "-m", msg]).unwrap();
    }

    #[test]
    fn parse_refs_splits_kinds_and_remotes() {
        let out = "refs/heads/dev\x1faaa\x1f\x1forigin/dev\n\
                   refs/remotes/origin/feat/x\x1fbbb\x1f\x1f\n\
                   refs/remotes/origin/HEAD\x1fbbb\x1f\x1f\n\
                   refs/tags/v1.0\x1ftagobj\x1fccc\x1f\n\
                   refs/tags/light\x1fddd\x1f\x1f\n";
        let refs = parse_refs(out, &["origin".to_string()]);
        assert_eq!(refs.len(), 4, "origin/HEAD is skipped");
        let dev = &refs[0];
        assert_eq!(dev.name, "refs/heads/dev");
        assert_eq!(dev.short, "dev");
        assert_eq!(dev.kind, RefKind::Local);
        assert_eq!(dev.remote, None);
        assert_eq!(dev.target, "aaa");
        assert_eq!(dev.upstream.as_deref(), Some("origin/dev"));
        let remote = &refs[1];
        assert_eq!(remote.kind, RefKind::Remote);
        assert_eq!(remote.remote.as_deref(), Some("origin"));
        assert_eq!(remote.short, "origin/feat/x");
        assert_eq!(remote.upstream, None);
        let tag = &refs[2];
        assert_eq!(tag.kind, RefKind::Tag);
        assert_eq!(tag.short, "v1.0");
        assert_eq!(tag.target, "ccc", "annotated tags are peeled");
        assert_eq!(refs[3].target, "ddd");
    }

    #[test]
    fn parse_refs_takes_the_longest_remote() {
        let out = "refs/remotes/a/b/x\x1fh1\x1f\x1f\n";
        let refs = parse_refs(out, &["a".to_string(), "a/b".to_string()]);
        assert_eq!(refs[0].remote.as_deref(), Some("a/b"));
        assert_eq!(refs[0].short, "a/b/x");
    }

    #[test]
    fn parse_log_reads_merges_and_odd_subjects() {
        let out = "m1\x1fp1 p2\x1fAnna\x1f1700000100\x1fMerge x\x1e\n\
                   p1\x1fr1\x1fBob\x1f1700000050\x1fzażółć | \"x\" \t ;\x1e\n\
                   r1\x1f\x1fBob\x1f1700000000\x1froot\x1e\n";
        let log = parse_log(out);
        assert_eq!(log.len(), 3);
        assert_eq!(log[0].parents, vec!["p1", "p2"]);
        assert_eq!(log[0].author, "Anna");
        assert_eq!(log[0].time, 1_700_000_100);
        assert_eq!(log[1].subject, "zażółć | \"x\" \t ;");
        assert_eq!(log[2].hash, "r1");
        assert!(log[2].parents.is_empty());
    }

    #[test]
    fn refs_and_log_of_an_empty_repo() {
        let tmp = repo();
        let r = refs(tmp.path()).unwrap();
        assert_eq!(r.head.as_deref(), Some("main"));
        assert_eq!(r.head_commit, None);
        assert!(r.refs.is_empty());
        assert!(!r.merging);
        assert_eq!(log(tmp.path(), 0).unwrap().len(), 0);
    }

    #[test]
    fn refs_with_a_detached_head() {
        let tmp = repo();
        let d = tmp.path();
        commit(d, "a.txt", "1", "one");
        run(d, &["checkout", "-q", "--detach"]).unwrap();
        let r = refs(d).unwrap();
        assert_eq!(r.head, None);
        assert!(r.head_commit.is_some());
        assert_eq!(r.refs.len(), 1);
        assert_eq!(r.refs[0].short, "main");
        assert_eq!(Some(&r.refs[0].target), r.head_commit.as_ref());
    }

    #[test]
    fn log_pages_and_skips_stash() {
        let tmp = repo();
        let d = tmp.path();
        commit(d, "a.txt", "1", "one");
        commit(d, "a.txt", "2", "two");
        commit(d, "a.txt", "3", "three");
        std::fs::write(d.join("a.txt"), "dirty").unwrap();
        run(d, &["stash", "push", "-q"]).unwrap();
        let all = log(d, 0).unwrap();
        let subjects: Vec<&str> = all.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["three", "two", "one"]);
        assert_eq!(all[0].author, "t");
        let rest = log(d, 2).unwrap();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].subject, "one");
    }

    #[test]
    fn log_parses_with_show_signature_set() {
        let tmp = repo();
        let d = tmp.path();
        run(d, &["config", "log.showSignature", "true"]).unwrap();
        commit(d, "a.txt", "1", "one");
        commit(d, "a.txt", "2", "two");
        let all = log(d, 0).unwrap();
        let subjects: Vec<&str> = all.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["two", "one"]);
        assert!(all.iter().all(|c| c.hash.len() == 40), "{all:?}");
    }

    #[test]
    fn head_is_the_branch_name_with_a_same_named_tag() {
        let tmp = repo();
        let d = tmp.path();
        commit(d, "a.txt", "1", "one");
        run(d, &["tag", "main"]).unwrap();
        assert_eq!(refs(d).unwrap().head.as_deref(), Some("main"));
    }

    #[test]
    fn merging_is_seen() {
        let tmp = repo();
        let d = tmp.path();
        commit(d, "a.txt", "base", "base");
        run(d, &["switch", "-q", "-c", "other"]).unwrap();
        commit(d, "a.txt", "other", "other");
        run(d, &["switch", "-q", "main"]).unwrap();
        commit(d, "a.txt", "main", "main");
        assert!(run(d, &["merge", "other"]).is_err(), "conflict expected");
        assert!(refs(d).unwrap().merging);
    }

    #[test]
    fn remotes_and_tracking_are_listed() {
        let tmp = repo();
        let d = tmp.path();
        commit(d, "a.txt", "1", "one");
        run(d, &["tag", "-a", "v1", "-m", "release"]).unwrap();
        run(d, &["remote", "add", "origin", "."]).unwrap();
        run(d, &["fetch", "-q", "origin"]).unwrap();
        run(d, &["branch", "-q", "--set-upstream-to=origin/main", "main"]).unwrap();
        let r = refs(d).unwrap();
        let main = r.refs.iter().find(|x| x.short == "main").unwrap();
        assert_eq!(main.upstream.as_deref(), Some("origin/main"));
        assert!(r.refs.iter().any(|x| x.kind == RefKind::Remote && x.remote.as_deref() == Some("origin")));
        let tag = r.refs.iter().find(|x| x.kind == RefKind::Tag).unwrap();
        assert_eq!(Some(&tag.target), r.head_commit.as_ref(), "tag is peeled to the commit");
    }
}
