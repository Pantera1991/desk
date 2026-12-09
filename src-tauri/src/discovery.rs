//! Project discovery: git repositories under the home directory plus projects
//! Claude Code has been used in (`~/.claude/projects`).
//!
//! Contract used by the rest of the app (implemented by the discovery task):
//!
//! ```ignore
//! #[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
//! #[serde(rename_all = "camelCase")]
//! pub struct Project {
//!     pub path: String,               // absolute, canonical, no trailing slash
//!     pub name: String,               // last path component
//!     pub last_active_ms: u64,        // newest of: claude transcript mtime, .git/HEAD|index mtime; 0 if unknown
//!     pub is_git: bool,
//!     pub worktree_of: Option<String>,// main repo path when `path` is a linked git worktree
//!     pub claude_sessions: u32,       // number of *.jsonl transcripts for this cwd
//!     pub remotes: Vec<Remote>,       // git remotes from the repo's config, origin first
//! }
//!
//! pub struct DiscoverOptions {
//!     pub home: PathBuf,
//!     pub claude_projects_dirs: Vec<PathBuf>, // normally ~/.claude/projects
//!     pub max_depth: usize,             // 3 = ~/a/b/c
//!     pub extra: Vec<PathBuf>,          // folders added by hand; always included if they exist
//! }
//!
//! pub fn discover(opts: &DiscoverOptions) -> Vec<Project>; // sorted by last_active_ms desc, then name
//! ```

use crate::claude_projects;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub path: String,
    pub name: String,
    pub last_active_ms: u64,
    pub is_git: bool,
    pub worktree_of: Option<String>,
    pub claude_sessions: u32,
    /// Where the repo comes from: its remotes, `origin` first; empty without git or remotes.
    pub remotes: Vec<Remote>,
}

/// A git remote as the repo's `config` names it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Remote {
    pub name: String,
    pub url: String,
}

pub struct DiscoverOptions {
    pub home: PathBuf,
    pub claude_projects_dirs: Vec<PathBuf>,
    pub max_depth: usize,
    pub extra: Vec<PathBuf>,
}

const SKIP: &[&str] = &[
    "node_modules",
    "Library",
    "Applications",
    "Movies",
    "Music",
    "Pictures",
    "Public",
    "target",
    "dist",
    "build",
    "vendor",
    "Parallels",
    "Virtual Machines.localized",
    "OrbStack",
];

fn git_dir(path: &Path) -> Option<PathBuf> {
    let dot_git = path.join(".git");
    let kind = fs::symlink_metadata(&dot_git).ok()?.file_type();
    if kind.is_dir() {
        return Some(dot_git);
    }
    if kind.is_file() {
        let contents = fs::read_to_string(&dot_git).ok()?;
        let target = contents.lines().next()?.strip_prefix("gitdir:")?.trim();
        return path.join(target).canonicalize().ok();
    }
    None
}

fn is_repo(path: &Path) -> bool {
    fs::symlink_metadata(path.join(".git"))
        .is_ok_and(|metadata| metadata.is_dir() || metadata.is_file())
}

/// Remotes of the repo whose git directory is `git`, read from its `config`
/// file (no `git` process); a linked worktree reads the main repo's through
/// `commondir`.
fn remotes_of(git: &Path) -> Vec<Remote> {
    let common = fs::read_to_string(git.join("commondir"))
        .map(|dir| git.join(dir.trim()))
        .unwrap_or_else(|_| git.to_path_buf());
    fs::read_to_string(common.join("config"))
        .map(|config| parse_remotes(&config))
        .unwrap_or_default()
}

/// The first `url` of each `[remote "name"]` (or old-style `[remote.name]`)
/// section, `origin` first, the rest as the file lists them. Includes and
/// `insteadOf` are not followed.
fn parse_remotes(config: &str) -> Vec<Remote> {
    let mut remotes: Vec<Remote> = Vec::new();
    let mut section: Option<String> = None;
    for line in config.lines() {
        let line = line.trim();
        if let Some(header) = line.strip_prefix('[') {
            section = remote_section(header);
            continue;
        }
        let Some(name) = &section else { continue };
        let Some((key, value)) = line.split_once('=') else { continue };
        if !key.trim().eq_ignore_ascii_case("url") || remotes.iter().any(|r| &r.name == name) {
            continue;
        }
        let url = config_value(value);
        if !url.is_empty() {
            remotes.push(Remote { name: name.clone(), url });
        }
    }
    if let Some(i) = remotes.iter().position(|r| r.name == "origin") {
        let origin = remotes.remove(i);
        remotes.insert(0, origin);
    }
    remotes
}

/// The remote a section header (after its `[`) names: `remote "origin"]` or
/// `remote.origin]`; `None` for any other section.
fn remote_section(header: &str) -> Option<String> {
    let header = header.trim_start();
    let end = header.find(|c: char| c.is_whitespace() || c == '.' || c == ']')?;
    if !header[..end].eq_ignore_ascii_case("remote") {
        return None;
    }
    let rest = &header[end..];
    let name = match rest.strip_prefix('.') {
        Some(dotted) => dotted.split(']').next()?,
        None => {
            let quoted = rest.trim_start().strip_prefix('"')?;
            &quoted[..quoted.find('"')?]
        }
    };
    (!name.is_empty()).then(|| name.to_string())
}

/// A config value without its quotes and a trailing `#` / `;` comment.
fn config_value(raw: &str) -> String {
    let mut out = String::new();
    let mut quoted = false;
    let mut chars = raw.trim().chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => quoted = !quoted,
            '\\' => out.extend(chars.next()),
            '#' | ';' if !quoted => break,
            _ => out.push(c),
        }
    }
    out.trim().to_string()
}

fn scan_git(path: &Path, remaining: usize, found: &mut Vec<PathBuf>) {
    if remaining == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.')
            || SKIP.contains(&name.as_ref())
            || !entry.file_type().is_ok_and(|kind| kind.is_dir())
        {
            continue;
        }
        let path = entry.path();
        if is_repo(&path) {
            found.push(path);
        } else {
            scan_git(&path, remaining - 1, found);
        }
    }
}

fn in_temp_dir(path: &Path) -> bool {
    let temp = std::env::temp_dir();
    let canonical = temp.canonicalize().unwrap_or_else(|_| temp.clone());
    path.starts_with(&temp) || path.starts_with(&canonical)
}

fn excluded_claude(path: &Path, home: &Path) -> bool {
    path == home
        || [
            "/private/tmp",
            "/tmp",
            "/var/folders",
            "/private/var/folders",
        ]
        .iter()
        .any(|prefix| path.starts_with(prefix))
        // The OS temp folder wherever it is (%TEMP% on Windows, $TMPDIR).
        || in_temp_dir(path)
        || path
            .components()
            .any(|part| part.as_os_str() == "scratch-workspaces")
        || path
            .components()
            .collect::<Vec<_>>()
            .windows(2)
            .any(|parts| parts[0].as_os_str() == ".claude" && parts[1].as_os_str() == "worktrees")
}

fn add_project(
    projects: &mut BTreeMap<PathBuf, Project>,
    path: &Path,
    activity: u64,
    sessions: u32,
) {
    let Ok(path) = path.canonicalize() else {
        return;
    };
    if !path.is_dir() {
        return;
    }
    let project = projects.entry(path.clone()).or_insert_with(|| {
        let git = git_dir(&path);
        let worktree_of = crate::git::main_repo_of(&path)
            .and_then(|main| Some(main.canonicalize().ok()?.to_string_lossy().into_owned()));
        let last_active_ms = git.as_ref().map_or(0, |git| {
            ["HEAD", "index"]
                .iter()
                .filter_map(|name| fs::metadata(git.join(name)).ok())
                .map(|metadata| claude_projects::modified_ms(&metadata))
                .max()
                .unwrap_or(0)
        });
        Project {
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: path.to_string_lossy().into_owned(),
            last_active_ms,
            is_git: is_repo(&path),
            worktree_of,
            claude_sessions: 0,
            remotes: git.as_deref().map(remotes_of).unwrap_or_default(),
        }
    });
    project.last_active_ms = project.last_active_ms.max(activity);
    project.claude_sessions = project.claude_sessions.saturating_add(sessions);
}

pub fn discover(opts: &DiscoverOptions) -> Vec<Project> {
    let mut projects = BTreeMap::new();
    let mut repos = Vec::new();
    scan_git(&opts.home, opts.max_depth, &mut repos);
    for path in repos.iter().chain(&opts.extra) {
        add_project(&mut projects, path, 0, 0);
    }
    let home = opts
        .home
        .canonicalize()
        .unwrap_or_else(|_| opts.home.clone());
    let claude = opts.claude_projects_dirs.iter().flat_map(|d| claude_projects::scan(d));
    for project in claude {
        if !excluded_claude(&project.cwd, &home) {
            add_project(
                &mut projects,
                &project.cwd,
                project.last_active_ms,
                project.sessions,
            );
        }
    }
    let mut projects: Vec<_> = projects.into_values().collect();
    projects.sort_by(|a, b| {
        b.last_active_ms
            .cmp(&a.last_active_ms)
            .then(a.name.cmp(&b.name))
    });
    projects
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::time::{Duration, SystemTime};

    fn options(root: &Path, depth: usize) -> DiscoverOptions {
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        DiscoverOptions {
            home,
            claude_projects_dirs: vec![root.join("claude")],
            max_depth: depth,
            extra: vec![],
        }
    }

    fn repo(path: &Path) {
        fs::create_dir_all(path.join(".git")).unwrap();
    }

    fn session(root: &Path, name: &str, cwd: &Path, seconds: u64) {
        let dir = root.join(name);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session.jsonl");
        fs::write(&path, serde_json::json!({"cwd": cwd}).to_string()).unwrap();
        // Write access: Windows refuses to set times through a read-only handle.
        File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(seconds))
            .unwrap();
    }

    #[test]
    fn depth_skip_rules_and_repo_boundaries() {
        let temp = tempfile::tempdir().unwrap();
        let mut opts = options(temp.path(), 1);
        repo(&opts.home.join("one"));
        repo(&opts.home.join("one/nested"));
        repo(&opts.home.join("group/two"));
        repo(&opts.home.join("group/deeper/three"));
        for name in SKIP.iter().copied().chain([".hidden"]) {
            repo(&opts.home.join(name).join("ignored"));
        }
        assert_eq!(
            discover(&opts)
                .iter()
                .map(|p| p.name.as_str())
                .collect::<Vec<_>>(),
            ["one"]
        );
        opts.max_depth = 2;
        assert_eq!(discover(&opts).len(), 2);
        opts.max_depth = 3;
        assert_eq!(discover(&opts).len(), 3);
        opts.max_depth = 0;
        assert!(discover(&opts).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn scan_never_descends_symlinks_or_symlink_git_markers() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let opts = options(temp.path(), 4);
        repo(&temp.path().join("outside"));
        symlink(temp.path().join("outside"), opts.home.join("linked")).unwrap();
        symlink(&opts.home, opts.home.join("loop")).unwrap();
        fs::create_dir(opts.home.join("fake")).unwrap();
        symlink(
            temp.path().join("outside/.git"),
            opts.home.join("fake/.git"),
        )
        .unwrap();
        assert!(discover(&opts).is_empty());
    }

    #[test]
    fn worktrees_from_git_and_claude_use_gitdir_activity() {
        // Keep Claude fixtures outside the OS temporary trees that discovery excludes.
        let temp = tempfile::tempdir_in(".").unwrap();
        let mut opts = options(temp.path(), 1);
        let main = temp.path().join("main");
        repo(&main);
        let main = main.canonicalize().unwrap();
        let gitdir = main.join(".git/worktrees/branch");
        fs::create_dir_all(&gitdir).unwrap();
        for (name, seconds) in [("HEAD", 10), ("index", 20)] {
            let file = File::create(gitdir.join(name)).unwrap();
            file.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(seconds))
                .unwrap();
        }
        let worktree = opts.home.join("branch");
        fs::create_dir(&worktree).unwrap();
        fs::write(
            worktree.join(".git"),
            format!("gitdir: {}\n", gitdir.display()),
        )
        .unwrap();
        let projects = discover(&opts);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].worktree_of.as_deref(), main.to_str());
        assert_eq!(projects[0].last_active_ms, 20_000);
        opts.max_depth = 0;
        session(
            &opts.claude_projects_dirs[0],
            "-branch",
            &worktree.canonicalize().unwrap(),
            30,
        );
        let projects = discover(&opts);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].worktree_of.as_deref(), main.to_str());
        assert_eq!(projects[0].last_active_ms, 30_000);
        assert_eq!(projects[0].claude_sessions, 1);
        assert!(projects[0].is_git);
    }

    #[test]
    fn merges_sources_filters_claude_and_sorts_activity_then_name() {
        let temp = tempfile::tempdir_in(".").unwrap();
        let mut opts = options(temp.path(), 1);
        let a = opts.home.join("alpha");
        let b = opts.home.join("beta");
        let c = opts.home.join("recent");
        for path in [&a, &b, &c] {
            repo(path);
        }
        session(
            &opts.claude_projects_dirs[0],
            "-a",
            &a.canonicalize().unwrap(),
            10,
        );
        session(
            &opts.claude_projects_dirs[0],
            "-a-again",
            &a.canonicalize().unwrap().join("."),
            20,
        );
        session(
            &opts.claude_projects_dirs[0],
            "-b",
            &b.canonicalize().unwrap(),
            20,
        );
        session(
            &opts.claude_projects_dirs[0],
            "-c",
            &c.canonicalize().unwrap(),
            30,
        );
        let tmp = tempfile::tempdir().unwrap();
        for (name, path) in [
            ("-home", opts.home.clone()),
            ("-missing", opts.home.join("missing")),
            ("-tmp", tmp.path().to_owned()),
            ("-scratch", opts.home.join("scratch-workspaces/project")),
            ("-worktree", opts.home.join(".claude/worktrees/project")),
        ] {
            if name == "-scratch" || name == "-worktree" {
                fs::create_dir_all(&path).unwrap();
            }
            session(
                &opts.claude_projects_dirs[0],
                name,
                &path.canonicalize().unwrap_or(path),
                40,
            );
        }
        opts.extra = vec![a.clone(), a.join("."), opts.home.join("missing")];
        let projects = discover(&opts);
        assert_eq!(
            projects.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["recent", "alpha", "beta"]
        );
        assert_eq!(projects[1].claude_sessions, 2);
        assert_eq!(projects[1].last_active_ms, 20_000);
        let json = serde_json::to_value(&projects[1]).unwrap();
        assert_eq!(json["claudeSessions"], 2);
        assert_eq!(json["isGit"], true);
        opts.extra.push(tmp.path().to_owned());
        assert_eq!(discover(&opts).len(), 4);
        for path in [
            "/private/tmp/x",
            "/tmp/x",
            "/var/folders/x",
            "/x/scratch-workspaces/y",
            "/x/.claude/worktrees/y",
        ] {
            assert!(excluded_claude(Path::new(path), &opts.home));
        }
        assert!(!excluded_claude(Path::new("/tmp-project"), &opts.home));
    }

    fn remote(name: &str, url: &str) -> Remote {
        Remote { name: name.into(), url: url.into() }
    }

    #[test]
    fn parse_remotes_reads_sections_quotes_and_comments() {
        let config = r#"
[core]
	bare = false
[remote "upstream"]
	url = https://github.com/u/r.git
	fetch = +refs/heads/*:refs/remotes/upstream/*
[branch "main"]
	url = not-a-remote
[Remote "origin"]
	URL = "git@github.com:o/r.git" # the fork
	url = https://second.example/ignored
[remote.old]
	url = /srv/git/r.git ; a comment
"#;
        assert_eq!(
            parse_remotes(config),
            [
                remote("origin", "git@github.com:o/r.git"),
                remote("upstream", "https://github.com/u/r.git"),
                remote("old", "/srv/git/r.git"),
            ]
        );
        assert!(parse_remotes("").is_empty());
    }

    #[test]
    fn discover_reads_remotes_of_repo_and_worktree() {
        let temp = tempfile::tempdir().unwrap();
        let opts = options(temp.path(), 1);
        let main = opts.home.join("main");
        repo(&main);
        fs::write(
            main.join(".git/config"),
            "[remote \"origin\"]\n\turl = git@github.com:o/r.git\n",
        )
        .unwrap();
        let gitdir = main.join(".git/worktrees/b");
        fs::create_dir_all(&gitdir).unwrap();
        fs::write(gitdir.join("commondir"), "../..\n").unwrap();
        let worktree = opts.home.join("b");
        fs::create_dir(&worktree).unwrap();
        fs::write(
            worktree.join(".git"),
            format!("gitdir: {}\n", gitdir.canonicalize().unwrap().display()),
        )
        .unwrap();
        repo(&opts.home.join("bare"));
        let projects = discover(&opts);
        let by_name = |name: &str| projects.iter().find(|p| p.name == name).unwrap();
        let origin = [remote("origin", "git@github.com:o/r.git")];
        assert_eq!(by_name("main").remotes, origin);
        assert_eq!(by_name("b").remotes, origin);
        assert!(by_name("bare").remotes.is_empty());
        let json = serde_json::to_value(by_name("main")).unwrap();
        assert_eq!(json["remotes"][0]["name"], "origin");
        assert_eq!(json["remotes"][0]["url"], "git@github.com:o/r.git");
    }
}
