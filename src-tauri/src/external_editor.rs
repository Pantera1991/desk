//! Programs that open files outside desk, set in Options as in Notepad++:
//! each one has a name, the program, and the extensions it opens ("md",
//! "markdown"). A file with one of them goes to that program wherever desk
//! opens a file outside itself (a terminal link opened outside, ↗, a double
//! click in the tree, Find in Files), not to the app the system picked for it
//! (Xcode for Markdown on many Macs). Every program can also be picked for any
//! file from the tree's right-click menu.
//!
//! The same care as the file editor (file_editor.rs): a program that would
//! run the file instead of opening it (a shell, an interpreter, a system
//! opener, a terminal app) is refused.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExternalEditor {
    /// What Options and the tree's menu call it ("Typora").
    pub name: String,
    /// A program in PATH (`code`), a path to one (`~/bin/subl`,
    /// `C:\Program Files\Notepad++\notepad++.exe`), or on macOS an app
    /// (`/Applications/Typora.app`).
    pub command: String,
    /// Extensions it opens, lowercase and without the dot ("md").
    pub extensions: Vec<String>,
}

/// macOS apps that run what they are given (a script in a terminal, a jar)
/// instead of showing it, by lowercase name without ".app" and digits.
const RUNNING_APPS: &[&str] = &[
    "terminal",
    "iterm",
    "warp",
    "ghostty",
    "kitty",
    "alacritty",
    "wezterm",
    "hyper",
    "tabby",
    "python launcher",
    "jar launcher",
    "script editor",
    "automator",
];

/// What starts the program.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launcher {
    /// An executable, given the file (and its line when it takes one).
    Program(PathBuf),
    /// A macOS app, given the file by the system (`open -a`).
    App(PathBuf),
}

/// The editor that opens `file`, by its extension (any case).
pub fn for_file<'a>(editors: &'a [ExternalEditor], file: &Path) -> Option<&'a ExternalEditor> {
    let ext = file.extension()?.to_str()?.to_lowercase();
    editors.iter().find(|e| e.extensions.iter().any(|x| x.eq_ignore_ascii_case(&ext)))
}

/// The editor called `name` (any case).
pub fn named<'a>(editors: &'a [ExternalEditor], name: &str) -> Option<&'a ExternalEditor> {
    editors.iter().find(|e| e.name.trim().eq_ignore_ascii_case(name.trim()))
}

fn expand(cmd: &str, home: &Path) -> PathBuf {
    match cmd.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => PathBuf::from(cmd),
    }
}

fn is_app(cmd: &str) -> bool {
    cmd.trim_end_matches('/').to_ascii_lowercase().ends_with(".app")
}

/// How `command` is started, or why it is refused.
pub fn launcher(command: &str, home: &Path) -> Result<Launcher, String> {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Err(tr!("nie wpisano programu", "no program given").to_string());
    }
    if cmd.chars().any(char::is_control) {
        return Err(tr!(format!("zła komenda {cmd}"), format!("bad command {cmd}")));
    }
    let path = expand(cmd, home);
    if cfg!(target_os = "macos") && is_app(cmd) {
        let app = path.as_path();
        if !app.is_absolute() || !app.is_dir() {
            return Err(tr!(format!("nie ma aplikacji {cmd}"), format!("no app {cmd}")));
        }
        let name = app
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        if RUNNING_APPS.contains(&name.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ')) {
            return Err(runs_files(cmd));
        }
        return Ok(Launcher::App(app.to_path_buf()));
    }
    if !path.is_absolute() {
        // A name in PATH, by the file editor's rules.
        return crate::file_editor::program(cmd, home).map(Launcher::Program);
    }
    if crate::file_editor::DENIED.contains(&crate::file_editor::family(&path).as_str()) {
        return Err(runs_files(cmd));
    }
    path.to_str()
        .and_then(crate::agents::which)
        .map(Launcher::Program)
        .ok_or_else(|| tr!(format!("nie ma programu {cmd}"), format!("no program {cmd}")))
}

fn runs_files(cmd: &str) -> String {
    tr!(
        format!("ten program uruchomiłby plik, a nie go otworzył: {cmd}"),
        format!("this program would run the file, not open it: {cmd}")
    )
}

/// Options' list before it is saved: names given and unique, programs that
/// can start, each extension at one program only. The first problem, said.
pub fn check(editors: &[ExternalEditor], home: &Path) -> Result<(), String> {
    for (i, e) in editors.iter().enumerate() {
        let name = e.name.trim();
        if name.is_empty() {
            return Err(tr!("każdy edytor potrzebuje nazwy", "every editor needs a name").to_string());
        }
        if editors[..i].iter().any(|o| o.name.trim().eq_ignore_ascii_case(name)) {
            return Err(tr!(format!("dwa edytory nazywają się {name}"), format!("two editors are called {name}")));
        }
        launcher(&e.command, home).map_err(|err| format!("{name}: {err}"))?;
        for ext in &e.extensions {
            if ext.is_empty() || ext.contains(['.', '/', '\\', ' ']) {
                return Err(tr!(format!("{name}: złe rozszerzenie „{ext}”"), format!("{name}: bad extension \"{ext}\"")));
            }
            if let Some(other) = editors[..i].iter().find(|o| o.extensions.iter().any(|x| x.eq_ignore_ascii_case(ext))) {
                let other = other.name.trim();
                return Err(tr!(
                    format!(".{ext} otwiera już {other}, nie może też {name}"),
                    format!(".{ext} already opens in {other}, not also in {name}")
                ));
            }
        }
    }
    Ok(())
}

/// The command line for `file` (at `line` when the program takes one).
pub fn command(launcher: &Launcher, file: &Path, line: Option<u32>) -> std::process::Command {
    match launcher {
        Launcher::Program(program) => {
            let mut c = std::process::Command::new(program);
            match line {
                Some(line) => c.args(crate::file_editor::args(program, file, line)),
                None => c.arg(file),
            };
            c
        }
        Launcher::App(app) => {
            let mut c = std::process::Command::new("/usr/bin/open");
            c.arg("-a").arg(app).arg(file);
            c
        }
    }
}

/// Open `file` (an absolute path) in `editor`.
pub fn open(editor: &ExternalEditor, home: &Path, file: &Path, line: Option<u32>) -> Result<(), String> {
    use std::process::Stdio;
    let launcher = launcher(&editor.command, home).map_err(|err| format!("{}: {err}", editor.name.trim()))?;
    let mut child = command(&launcher, file, line)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("{}: {e}", editor.name.trim()))?;
    // Reaped when it ends: GUI editors return at once, terminal ones later.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn editor(name: &str, command: &str, extensions: &[&str]) -> ExternalEditor {
        ExternalEditor {
            name: name.into(),
            command: command.into(),
            extensions: extensions.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[cfg(unix)]
    fn executable(dir: &Path, name: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join(name);
        std::fs::write(&p, "").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    #[test]
    fn picks_the_editor_by_extension_in_any_case() {
        let list = [editor("Typora", "typora", &["md", "markdown"]), editor("Code", "code", &["ts"])];
        assert_eq!(for_file(&list, Path::new("/p/README.md")).unwrap().name, "Typora");
        assert_eq!(for_file(&list, Path::new("/p/NOTES.MD")).unwrap().name, "Typora");
        assert_eq!(for_file(&list, Path::new("/p/types.d.ts")).unwrap().name, "Code");
        assert!(for_file(&list, Path::new("/p/Makefile")).is_none());
        assert!(for_file(&list, Path::new("/p/a.mdx")).is_none());
        assert!(for_file(&[], Path::new("/p/a.md")).is_none());
        assert_eq!(named(&list, " typora ").unwrap().command, "typora");
        assert!(named(&list, "vim").is_none());
    }

    #[cfg(unix)]
    #[test]
    fn programs_by_name_path_or_home() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("my apps");
        std::fs::create_dir(&dir).unwrap();
        let ed = executable(&dir, "ed it");
        assert_eq!(launcher(ed.to_str().unwrap(), home.path()), Ok(Launcher::Program(ed.clone())));
        assert_eq!(launcher("~/my apps/ed it", home.path()), Ok(Launcher::Program(ed)));
        assert!(launcher("~/my apps/none", home.path()).is_err());
        assert!(launcher("no-such-editor-for-desk", home.path()).is_err());
        assert!(launcher("", home.path()).is_err());
        assert!(launcher("su\nbl", home.path()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_what_would_run_the_file() {
        let home = tempfile::tempdir().unwrap();
        let bin = home.path().join("bin");
        std::fs::create_dir(&bin).unwrap();
        for name in ["bash", "python3", "node", "open", "osascript"] {
            let p = executable(&bin, name);
            let err = launcher(p.to_str().unwrap(), home.path()).unwrap_err();
            assert!(err.contains("uruchomiłby plik"), "{name}: {err}");
        }
        assert!(launcher("php", home.path()).unwrap_err().contains("uruchomiłby plik"));
        assert!(launcher("/usr/bin/open", home.path()).unwrap_err().contains("uruchomiłby plik"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_apps_open_through_the_system_but_not_terminals() {
        use std::ffi::OsStr;
        let home = tempfile::tempdir().unwrap();
        let app = home.path().join("Typora.app");
        std::fs::create_dir(&app).unwrap();
        assert_eq!(launcher(app.to_str().unwrap(), home.path()), Ok(Launcher::App(app.clone())));
        assert_eq!(launcher("~/Typora.app/", home.path()), Ok(Launcher::App(home.path().join("Typora.app/"))));
        assert!(launcher("~/Missing.app", home.path()).is_err());
        assert!(launcher("Typora.app", home.path()).is_err(), "a bare name is no app");
        for name in ["Terminal.app", "iTerm2.app", "iTerm.app", "Python Launcher 3.app", "Jar Launcher.app"] {
            let p = home.path().join(name);
            std::fs::create_dir(&p).unwrap();
            let err = launcher(p.to_str().unwrap(), home.path()).unwrap_err();
            assert!(err.contains("uruchomiłby plik"), "{name}: {err}");
        }
        let cmd = command(&Launcher::App(app.clone()), Path::new("/p/a b.md"), Some(3));
        assert_eq!(cmd.get_program(), OsStr::new("/usr/bin/open"));
        let args: Vec<&OsStr> = cmd.get_args().collect();
        assert_eq!(args, [OsStr::new("-a"), app.as_os_str(), OsStr::new("/p/a b.md")]);
    }

    #[test]
    fn a_program_gets_the_line_when_it_takes_one() {
        let file = Path::new("/p/a.md");
        let args = |program: &str, line| {
            let c = command(&Launcher::Program(program.into()), file, line);
            c.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>()
        };
        assert_eq!(args("/usr/bin/code", Some(7)), ["--goto", "/p/a.md:7"]);
        assert_eq!(args("/usr/bin/code", None), ["/p/a.md"]);
        assert_eq!(args("/usr/bin/gedit", Some(7)), ["/p/a.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn checks_the_list_before_saving() {
        let home = tempfile::tempdir().unwrap();
        let ed = executable(home.path(), "ed");
        let ed = ed.to_str().unwrap();
        assert!(check(&[], home.path()).is_ok());
        assert!(check(&[editor("Ed", ed, &["md", "txt"]), editor("Other", ed, &[])], home.path()).is_ok());
        let err = |list: &[ExternalEditor]| check(list, home.path()).unwrap_err();
        assert!(err(&[editor(" ", ed, &[])]).contains("nazwy"));
        assert!(err(&[editor("Ed", ed, &[]), editor("ed", ed, &[])]).contains("dwa edytory"));
        assert!(err(&[editor("Ed", "~/none", &[])]).starts_with("Ed: "));
        assert!(err(&[editor("Ed", ed, &["m.d"])]).contains("złe rozszerzenie"));
        let twice = err(&[editor("Ed", ed, &["md"]), editor("Other", ed, &["MD"])]);
        assert!(twice.contains(".MD otwiera już Ed"), "{twice}");
    }

    #[cfg(unix)]
    #[test]
    fn opens_the_file_in_the_program() {
        let home = tempfile::tempdir().unwrap();
        let out = home.path().join("got");
        let script = home.path().join("fake-editor");
        std::fs::write(&script, format!("#!/bin/sh\necho \"$@\" > '{}'\n", out.display())).unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let ed = editor("Fake", script.to_str().unwrap(), &["md"]);
        open(&ed, home.path(), Path::new("/p/notes.md"), None).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !out.exists() || std::fs::read_to_string(&out).unwrap().is_empty() {
            assert!(std::time::Instant::now() < deadline, "the program never ran");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(std::fs::read_to_string(&out).unwrap().trim(), "/p/notes.md");
        let missing = editor("Gone", "~/gone", &[]);
        assert!(open(&missing, home.path(), Path::new("/p/a.md"), None).unwrap_err().starts_with("Gone: "));
    }
}
