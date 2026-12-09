//! Running a child process with a time limit.

use std::path::Path;
use std::time::Duration;

/// Run a program without a terminal and collect its stdout; killed after
/// `timeout`. A non-zero exit gives its trimmed stderr.
pub fn run(program: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let (status, stdout, stderr) = exec(program, args, timeout)?;
    if status.success() {
        Ok(String::from_utf8_lossy(&stdout).into_owned())
    } else {
        let text = String::from_utf8_lossy(&stderr).trim().to_string();
        if !text.is_empty() {
            return Err(text);
        }
        let name = program.file_name().map_or_else(|| program.to_string_lossy(), |n| n.to_string_lossy());
        Err(match status.code() {
            Some(n) => tr!(format!("{name} zakończył się kodem {n}"), format!("{name} exited with code {n}")),
            None => tr!(format!("{name} został przerwany"), format!("{name} was terminated")),
        })
    }
}

/// Like [`run`], but any exit is an answer: `(code, stdout, stderr)`, the
/// code -1 when a signal ended it. Err only when it could not start or ran
/// past `timeout`.
pub fn run_status(program: &Path, args: &[&str], timeout: Duration) -> Result<(i32, String, String), String> {
    let (status, stdout, stderr) = exec(program, args, timeout)?;
    Ok((
        status.code().unwrap_or(-1),
        String::from_utf8_lossy(&stdout).into_owned(),
        String::from_utf8_lossy(&stderr).into_owned(),
    ))
}

fn exec(
    program: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<(std::process::ExitStatus, Vec<u8>, Vec<u8>), String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    exec_command(cmd, timeout).map_err(ExecError::into_message)
}

/// Why [`exec_command`] gave no exit status.
#[derive(Debug, Clone, PartialEq)]
pub enum ExecError {
    /// Ran past the limit and was killed; carries `timeout_message`.
    TimedOut(String),
    /// Could not start or be waited for.
    Failed(String),
}

impl ExecError {
    pub fn into_message(self) -> String {
        match self {
            Self::TimedOut(m) | Self::Failed(m) => m,
        }
    }
}

/// How long output is still collected after the child exited, when a
/// descendant keeps a pipe open.
const PIPE_GRACE: Duration = Duration::from_secs(2);

/// Drains a pipe on a thread, sending chunks, so the caller can stop waiting.
fn drain(mut pipe: impl std::io::Read + Send + 'static) -> std::sync::mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        while let Ok(n) = pipe.read(&mut buf) {
            if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    rx
}

/// What arrived until the pipe closed or `until` passed.
fn collect(rx: &std::sync::mpsc::Receiver<Vec<u8>>, until: std::time::Instant) -> Vec<u8> {
    let mut all = Vec::new();
    while let Ok(chunk) = rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
        all.extend(chunk);
    }
    all
}

/// Runs a prepared command with stdin closed and both outputs collected.
/// On unix it leads its own process group, and past `timeout` the whole group
/// is killed (ssh, credential helpers and the like included). After the child
/// exits, output is awaited at most [`PIPE_GRACE`]: a descendant that keeps a
/// pipe open does not hold the call up.
pub fn exec_command(
    mut cmd: std::process::Command,
    timeout: Duration,
) -> Result<(std::process::ExitStatus, Vec<u8>, Vec<u8>), ExecError> {
    use std::process::Stdio;
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| ExecError::Failed(e.to_string()))?;
    let out = drain(child.stdout.take().unwrap());
    let err = drain(child.stderr.take().unwrap());
    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if std::time::Instant::now() >= deadline => {
                kill_tree(&mut child);
                let _ = child.wait();
                return Err(ExecError::TimedOut(timeout_message(timeout)));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(ExecError::Failed(e.to_string())),
        }
    };
    let until = std::time::Instant::now() + PIPE_GRACE;
    let stdout = collect(&out, until);
    let stderr = collect(&err, until);
    Ok((status, stdout, stderr))
}

/// Kills the child and, on unix, every process in its group.
fn kill_tree(child: &mut std::process::Child) {
    #[cfg(unix)]
    if let Ok(pid) = i32::try_from(child.id()) {
        // SAFETY: plain kill(2) on the group this child leads.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    let _ = child.kill();
}

/// "Did not answer" with the wait that really ran out (whole seconds, rounded up).
pub fn timeout_message(timeout: Duration) -> String {
    let s = timeout.as_secs() + u64::from(timeout.subsec_nanos() > 0);
    tr!(format!("serwer nie odpowiada ({s} s)"), format!("server did not answer ({s} s)"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn run_times_out_and_kills() {
        let t = std::time::Instant::now();
        let r = run(Path::new("sleep"), &["5"], Duration::from_secs(1));
        assert!(t.elapsed() < Duration::from_secs(3));
        let e = r.unwrap_err();
        assert!(e.contains("1 s"), "{e}");
    }

    #[cfg(unix)]
    #[test]
    fn exec_command_times_out() {
        let mut cmd = std::process::Command::new("sleep");
        cmd.arg("5");
        let e = exec_command(cmd, Duration::from_millis(100)).unwrap_err();
        assert_eq!(e, ExecError::TimedOut(timeout_message(Duration::from_millis(100))));
    }

    #[cfg(unix)]
    #[test]
    fn exec_command_returns_when_a_descendant_keeps_the_pipe() {
        let mut cmd = std::process::Command::new("sh");
        cmd.args(["-c", "sleep 30 & echo done"]);
        let t = std::time::Instant::now();
        let (status, out, _) = exec_command(cmd, Duration::from_secs(10)).unwrap();
        assert!(status.success());
        assert!(t.elapsed() < Duration::from_secs(4), "{:?}", t.elapsed());
        assert!(String::from_utf8_lossy(&out).contains("done"));
    }

    #[cfg(unix)]
    #[test]
    fn exec_command_timeout_kills_the_whole_group() {
        let mut cmd = std::process::Command::new("sh");
        cmd.args(["-c", "sleep 30 & sleep 30"]);
        let t = std::time::Instant::now();
        let e = exec_command(cmd, Duration::from_millis(200)).unwrap_err();
        assert!(matches!(e, ExecError::TimedOut(_)));
        assert!(t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
    }

    #[test]
    fn timeout_message_names_the_real_wait() {
        assert!(timeout_message(Duration::from_secs(3)).contains("(3 s)"));
        assert!(timeout_message(Duration::from_secs(30)).contains("(30 s)"));
    }

    #[cfg(unix)]
    #[test]
    fn run_failure_without_stderr_names_the_exit_code() {
        let e = run(Path::new("sh"), &["-c", "exit 3"], Duration::from_secs(2)).unwrap_err();
        assert!(e.contains('3'), "{e}");
        assert!(e.contains("sh"), "{e}");
        assert!(!e.contains("docker"), "{e}");
    }

    #[cfg(unix)]
    #[test]
    fn run_returns_stdout_and_stderr_on_failure() {
        assert_eq!(run(Path::new("sh"), &["-c", "echo hi"], Duration::from_secs(2)).unwrap(), "hi\n");
        let e = run(Path::new("sh"), &["-c", "echo boom >&2; exit 3"], Duration::from_secs(2)).unwrap_err();
        assert_eq!(e, "boom");
    }

    #[cfg(unix)]
    #[test]
    fn run_status_returns_any_exit() {
        let r = run_status(Path::new("sh"), &["-c", "echo out; echo err >&2; exit 1"], Duration::from_secs(2));
        assert_eq!(r.unwrap(), (1, "out\n".to_string(), "err\n".to_string()));
        let e = run_status(Path::new("sleep"), &["5"], Duration::from_secs(1)).unwrap_err();
        assert!(e.contains("1 s"), "{e}");
    }
}
