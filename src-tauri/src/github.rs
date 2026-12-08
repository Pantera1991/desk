//! GitHub repos the user can clone into a new project, through the `gh` CLI
//! (its login and its ssh/https choice), and the check and login in Options.

use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    #[serde(alias = "full_name")]
    pub full_name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub private: bool,
}

/// Repos the user owns, collaborates on or sees through an organization,
/// most recently pushed first.
pub fn repos() -> Result<Vec<Repo>, String> {
    let out = gh()
        .args([
            "api",
            "--paginate",
            "user/repos?per_page=100&affiliation=owner,collaborator,organization_member&sort=pushed",
            "--jq",
            ".[] | {full_name, description, private}",
        ])
        .output()
        .map_err(missing)?;
    if !out.status.success() {
        return Err(failure(&out.stderr));
    }
    Ok(parse(&String::from_utf8_lossy(&out.stdout)))
}

fn parse(lines: &str) -> Vec<Repo> {
    lines
        .lines()
        .filter_map(|l| serde_json::from_str::<Repo>(l).ok())
        .filter(|r| valid_repo(&r.full_name))
        .collect()
}

/// `owner/name` from GitHub: never an option for gh or git.
fn valid_repo(full_name: &str) -> bool {
    let mut parts = full_name.split('/');
    let ok = |s: Option<&str>| {
        s.is_some_and(|s| {
            !s.is_empty()
                && !s.starts_with(['-', '.'])
                && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
    };
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

/// Clones `repo` into `parent/name` and returns the new folder.
pub fn clone(parent: &Path, name: &str, repo: &str) -> Result<PathBuf, String> {
    let name = crate::new_project::validate_name(name)?;
    if !valid_repo(repo) {
        return Err(tr!(format!("niepoprawne repo: {repo}"), format!("invalid repo: {repo}")));
    }
    if !parent.is_dir() {
        return Err(tr!(
            format!("folder nadrzędny nie istnieje: {}", parent.display()),
            format!("the parent folder does not exist: {}", parent.display())
        ));
    }
    let dir = parent.join(name);
    if dir.exists() {
        return Err(tr!(
            format!("{} już istnieje", dir.display()),
            format!("{} already exists", dir.display())
        ));
    }
    let out = gh()
        .args(["repo", "clone", repo])
        .arg(&dir)
        .args(["--", "-q"])
        .output()
        .map_err(missing)?;
    if !out.status.success() {
        return Err(failure(&out.stderr));
    }
    dir.canonicalize().map_err(|e| e.to_string())
}

/// What Options shows about the GitHub CLI.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// `gh --version`'s number; None: no gh at all.
    pub version: Option<String>,
    /// The GitHub account gh works as.
    pub login: Option<String>,
    /// gh is there but has no working login (none yet, or a revoked token).
    pub logged_out: bool,
    /// Anything else, in gh's own words (offline, GitHub down).
    pub error: Option<String>,
}

/// Is gh there, and does GitHub accept its login? Asks GitHub, so a revoked
/// token shows up here rather than as an empty ⌘P.
pub fn status() -> Status {
    let out = match gh().arg("--version").output() {
        Ok(out) => out,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Status::default(),
        Err(e) => {
            return Status {
                error: Some(format!("gh: {e}")),
                ..Status::default()
            };
        }
    };
    let version = Some(parse_version(&String::from_utf8_lossy(&out.stdout)).unwrap_or_else(|| "?".into()));
    let out = match gh().args(["api", "user", "--jq", ".login"]).output() {
        Ok(out) => out,
        Err(e) => {
            return Status {
                version,
                error: Some(format!("gh: {e}")),
                ..Status::default()
            };
        }
    };
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if out.status.success() && !stdout.is_empty() {
        Status {
            version,
            login: Some(stdout),
            ..Status::default()
        }
    } else if needs_login(&stderr) {
        Status {
            version,
            logged_out: true,
            ..Status::default()
        }
    } else {
        Status {
            version,
            error: Some(if stderr.is_empty() { format!("gh: {}", out.status) } else { stderr }),
            ..Status::default()
        }
    }
}

/// "gh version 2.40.1 (2023-12-13)" → "2.40.1".
fn parse_version(out: &str) -> Option<String> {
    let rest = out.lines().next()?.trim().strip_prefix("gh version ")?;
    rest.split_whitespace().next().map(str::to_string)
}

/// gh's answer when it has no token, or GitHub refused the one it has.
fn needs_login(stderr: &str) -> bool {
    stderr.contains("gh auth login") || stderr.contains("HTTP 401")
}

/// The one-time code and the page to type it on, from `login_start`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginCode {
    /// Which login this is, for `login_wait`.
    pub id: u64,
    pub code: String,
    pub url: String,
}

/// A `gh auth login` waiting for its code to be typed on github.com.
struct Login {
    id: u64,
    child: Child,
    /// What gh printed, for the error if it fails.
    said: Arc<Mutex<String>>,
}

static LOGIN: Mutex<Option<Login>> = Mutex::new(None);
static LOGIN_ID: AtomicU64 = AtomicU64::new(0);

/// Starts gh's browser login (GitHub's device flow, no terminal needed) and
/// returns its one-time code and page; `login_wait` then waits for gh to save
/// the token. A login still waiting is cancelled first.
pub fn login_start() -> Result<LoginCode, String> {
    login_cancel();
    // gh asks this in a terminal; keep what it uses now (https unless set).
    let protocol = gh()
        .args(["config", "get", "git_protocol", "--host", "github.com"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|p| p == "ssh" || p == "https")
        .unwrap_or_else(|| "https".into());
    let mut child = gh()
        .args(["auth", "login", "--hostname", "github.com", "--web", "--git-protocol", &protocol])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(missing)?;
    let said = Arc::new(Mutex::new(String::new()));
    let (tx, rx) = mpsc::channel::<String>();
    // Both pipes read to the end, so gh never blocks on a full one.
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
        child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
    ];
    for pipe in pipes.into_iter().flatten() {
        let (tx, said) = (tx.clone(), said.clone());
        std::thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if let Ok(mut s) = said.lock() {
                    s.push_str(&line);
                    s.push('\n');
                }
                let _ = tx.send(line);
            }
        });
    }
    drop(tx);
    let (mut code, mut url) = (None, None);
    let deadline = Instant::now() + Duration::from_secs(30);
    while code.is_none() || url.is_none() {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(line) => {
                code = code.or_else(|| code_in(&line));
                url = url.or_else(|| url_in(&line));
            }
            // gh ended, or said nothing usable in time.
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let text = said.lock().map(|s| s.trim().to_string()).unwrap_or_default();
                return Err(if text.is_empty() {
                    tr!("gh nie podał kodu logowania", "gh gave no login code").into()
                } else {
                    text
                });
            }
        }
    }
    let id = LOGIN_ID.fetch_add(1, Ordering::Relaxed) + 1;
    *LOGIN.lock().map_err(|e| e.to_string())? = Some(Login { id, child, said });
    Ok(LoginCode {
        id,
        code: code.unwrap_or_default(),
        url: url.unwrap_or_default(),
    })
}

/// Waits for login `id` to end: Ok once gh saved the token. GitHub drops the
/// code after 15 minutes, and gh ends then.
pub fn login_wait(id: u64) -> Result<(), String> {
    loop {
        {
            let mut slot = LOGIN.lock().map_err(|e| e.to_string())?;
            let Some(login) = slot.as_mut().filter(|l| l.id == id) else {
                return Err(tr!("logowanie przerwane", "login cancelled").into());
            };
            if let Some(exit) = login.child.try_wait().map_err(|e| e.to_string())? {
                let said = login.said.lock().map(|s| s.trim().to_string()).unwrap_or_default();
                *slot = None;
                return if exit.success() {
                    Ok(())
                } else if said.is_empty() {
                    Err(format!("gh: {exit}"))
                } else {
                    Err(said)
                };
            }
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

/// Stops a login that waits for its code, if any.
pub fn login_cancel() {
    let Ok(mut slot) = LOGIN.lock() else { return };
    if let Some(mut login) = slot.take() {
        let _ = login.child.kill();
        let _ = login.child.wait();
    }
}

/// gh's one-time code: "! First copy your one-time code: ABCD-1234" (older
/// gh) or "! One-time code (ABCD-1234) copied to clipboard".
fn code_in(line: &str) -> Option<String> {
    line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .find(|w| {
            let b = w.as_bytes();
            b.len() == 9
                && b[4] == b'-'
                && b.iter()
                    .enumerate()
                    .all(|(i, c)| i == 4 || c.is_ascii_uppercase() || c.is_ascii_digit())
        })
        .map(str::to_string)
}

/// The page gh asks to open; only GitHub's own, as desk opens it in the browser.
fn url_in(line: &str) -> Option<String> {
    line.split_whitespace()
        .find(|w| w.starts_with("https://github.com/"))
        .map(|w| w.trim_end_matches(['.', ',', ')']).to_string())
}

/// No terminal to type a password or passphrase into: fail instead of hanging.
fn gh() -> Command {
    let mut cmd = Command::new("gh");
    cmd.stdin(Stdio::null())
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    cmd
}

fn missing(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        tr!(
            "brak GitHub CLI: zainstaluj gh (brew install gh) i zaloguj się: gh auth login",
            "no GitHub CLI: install gh (brew install gh) and log in: gh auth login"
        )
        .into()
    } else {
        format!("gh: {e}")
    }
}

fn failure(stderr: &[u8]) -> String {
    let err = String::from_utf8_lossy(stderr).trim().to_string();
    if err.contains("gh auth login") {
        tr!(
            "gh nie jest zalogowany: uruchom gh auth login",
            "gh is not logged in: run gh auth login"
        )
        .into()
    } else {
        err
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gh_lines_and_drops_odd_names() {
        let lines = concat!(
            r#"{"full_name":"acme/api","description":"API","private":true}"#,
            "\n",
            r#"{"full_name":"me/notes","description":null,"private":false}"#,
            "\n",
            r#"{"full_name":"-x/--upload-pack=evil","description":null,"private":false}"#,
            "\nnot json\n",
        );
        assert_eq!(
            parse(lines),
            vec![
                Repo {
                    full_name: "acme/api".into(),
                    description: Some("API".into()),
                    private: true,
                },
                Repo {
                    full_name: "me/notes".into(),
                    description: None,
                    private: false,
                },
            ]
        );
    }

    #[test]
    fn accepts_only_owner_slash_name() {
        assert!(valid_repo("knehrybecki/desk"));
        assert!(valid_repo("a-b/c.d_e"));
        assert!(!valid_repo("desk"));
        assert!(!valid_repo("a/b/c"));
        assert!(!valid_repo("-a/b"));
        assert!(!valid_repo("a/.."));
        assert!(!valid_repo("a/b c"));
    }

    #[test]
    fn reads_the_version_number() {
        let out = "gh version 2.103.3 (2026-10-26)\nhttps://github.com/cli/cli/releases/tag/v2.103.3\n";
        assert_eq!(parse_version(out).as_deref(), Some("2.103.3"));
        assert_eq!(parse_version("something else"), None);
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn tells_a_missing_login_from_other_failures() {
        let none = "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.";
        assert!(needs_login(none));
        assert!(needs_login("HTTP 401: Bad credentials (https://api.github.com/user)"));
        assert!(!needs_login("error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com"));
    }

    #[test]
    fn finds_the_code_and_page_in_both_gh_wordings() {
        // gh 2.103, without a terminal.
        assert_eq!(code_in("! One-time code (AB12-CD34) copied to clipboard").as_deref(), Some("AB12-CD34"));
        // Older gh.
        assert_eq!(code_in("! First copy your one-time code: 9F3E-11AA").as_deref(), Some("9F3E-11AA"));
        assert_eq!(code_in("Open this URL to continue in your web browser: https://github.com/login/device"), None);
        assert_eq!(code_in("- gh config set -h github.com git_protocol https"), None);
        assert_eq!(
            url_in("Open this URL to continue in your web browser: https://github.com/login/device").as_deref(),
            Some("https://github.com/login/device")
        );
        assert_eq!(url_in("Press Enter to open https://evil.example/login in your browser..."), None);
        assert_eq!(url_in("! One-time code (AB12-CD34) copied to clipboard"), None);
    }

    #[test]
    fn waiting_for_an_unknown_login_ends_at_once() {
        assert!(login_wait(u64::MAX).is_err());
    }

    #[test]
    fn clone_refuses_bad_input_before_running_gh() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join("taken")).unwrap();
        let taken = clone(tmp.path(), "taken", "a/b").unwrap_err();
        assert!(taken.contains("już istnieje"), "{taken}");
        assert!(clone(tmp.path(), "x", "--help").is_err());
        assert!(clone(tmp.path(), "a/b", "a/b").is_err());
        assert!(clone(&tmp.path().join("missing"), "x", "a/b").is_err());
    }
}
