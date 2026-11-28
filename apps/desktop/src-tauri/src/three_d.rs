use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, MutexGuard},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Response, Manager};

const MAX_REQUEST: usize = 134 * 1024 * 1024;
const MAX_ASSET: u64 = 512 * 1024 * 1024;
const MAX_LOG: usize = 250;

#[derive(Default)]
pub struct ThreeDState(Mutex<Option<Job>>);

struct Job {
    id: String,
    action: String,
    pid: u32,
    started: Instant,
    elapsed: Option<f64>,
    phase: String,
    state: &'static str,
    log: VecDeque<String>,
    error: Option<String>,
    result: Option<Value>,
    download: Option<Value>,
    mlx_peak: Option<u64>,
    fraction: Option<f64>,
    cancel_requested: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    id: String,
    action: String,
    elapsed: f64,
    phase: String,
    state: &'static str,
    log: Vec<String>,
    error: Option<String>,
    result: Option<Value>,
    download: Option<Value>,
    mlx_peak_bytes: Option<u64>,
    stage_fraction: Option<f64>,
    rss_bytes: Option<u64>,
    memory_pressure: Option<&'static str>,
}

impl ThreeDState {
    fn lock(&self) -> Result<MutexGuard<'_, Option<Job>>, String> {
        self.0
            .lock()
            .map_err(|_| "The 3D process state is unavailable.".into())
    }
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(error)?
        .join("three-d");
    fs::create_dir_all(&root).map_err(error)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).map_err(error)?;
    }
    Ok(root)
}

fn worker(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let bundled = app
        .path()
        .resource_dir()
        .map_err(error)?
        .join("three-d/worker.py");
    if cfg!(debug_assertions) {
        let checkout =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools/three-d/worker.py");
        if checkout.is_file() {
            return checkout.canonicalize().map_err(error);
        }
    }
    if bundled.is_file() {
        return Ok(bundled);
    }
    Err("The 3D worker is missing from the application bundle.".into())
}

fn python() -> Result<PathBuf, String> {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        return Err("3D Model requires a native Apple Silicon Mac.".into());
    }
    let mut directories: Vec<_> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    directories.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    for name in ["python3.12", "python3.11", "python3"] {
        for directory in &directories {
            let executable = directory.join(name);
            if executable.is_file() {
                return Ok(executable);
            }
        }
    }
    Err("Install Python 3.11 or newer and uv to use 3D Model.".into())
}

fn command(app: &tauri::AppHandle, root: &Path, stage: &Path) -> Result<Command, String> {
    let mut cmd = Command::new(python()?);
    cmd.args(["-I", "-B", "-u"]);
    // Isolated mode excludes the worker directory, so add only the bundled directory.
    cmd.args(["-c", "import runpy,sys; from pathlib import Path; sys.argv.pop(0); sys.path.insert(0,str(Path(sys.argv[0]).parent)); runpy.run_path(sys.argv[0],run_name='__main__')"]);
    cmd.arg(worker(app)?).arg(root).arg(stage).current_dir(root);
    cmd.env_remove("PYTHONPATH")
        .env_remove("PYTHONHOME")
        .env_remove("HF_TOKEN");
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    Ok(cmd)
}

fn encode(request: &Value) -> Result<Vec<u8>, String> {
    let mut bytes = serde_json::to_vec(request).map_err(error)?;
    if bytes.len() > MAX_REQUEST {
        return Err("The 3D request is too large. Use smaller reference images.".into());
    }
    bytes.push(b'\n');
    Ok(bytes)
}

fn feed(mut input: impl Write, bytes: Vec<u8>) -> std::io::Result<()> {
    input.write_all(&bytes)
}

#[tauri::command]
pub async fn three_d_read(app: tauri::AppHandle, action: String) -> Result<Value, String> {
    if !matches!(action.as_str(), "status" | "list") {
        return Err("Unsupported 3D read operation.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = root(&app)?;
        let mut child = command(&app, &root, &root)?.spawn().map_err(error)?;
        feed(
            child
                .stdin
                .take()
                .ok_or("The 3D worker has no input pipe.")?,
            encode(&json!({"action": action}))?,
        )
        .map_err(error)?;
        let output = child.wait_with_output().map_err(error)?;
        let events = String::from_utf8_lossy(&output.stdout);
        for line in events.lines().rev() {
            if let Ok(event) = serde_json::from_str::<Value>(line) {
                if event["type"] == "result" && output.status.success() {
                    return Ok(event["result"].clone());
                }
                if let Some(message) = event["message"].as_str() {
                    return Err(message.into());
                }
            }
        }
        Err(format!("3D worker unavailable ({}).", output.status))
    })
    .await
    .map_err(error)?
}

#[cfg(unix)]
fn exclusive(root: &Path) -> Result<File, String> {
    use std::os::fd::AsRawFd;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join("operations.lock"))
        .map_err(error)?;
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err("A 3D operation is already running in another MLSM Studio window.".into());
    }
    Ok(file)
}

#[cfg(not(unix))]
fn exclusive(_: &Path) -> Result<File, String> {
    Err("The 3D process lock is unavailable on this platform.".into())
}

#[tauri::command]
pub async fn three_d_start(app: tauri::AppHandle, request: Value) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || start(&app, request))
        .await
        .map_err(error)?
}

fn start(app: &tauri::AppHandle, request: Value) -> Result<String, String> {
    let action = request
        .get("action")
        .and_then(Value::as_str)
        .ok_or("Missing 3D operation.")?
        .to_owned();
    if !matches!(
        action.as_str(),
        "generate"
            | "install"
            | "update"
            | "repair"
            | "remove"
            | "saveToken"
            | "clearToken"
            | "optimize"
            | "resume"
            | "export"
            | "import"
            | "rename"
            | "duplicate"
            | "delete"
    ) {
        return Err("Unsupported 3D operation.".into());
    }
    let initial = encode(&request)?;
    let root = root(app)?;
    let state = app.state::<ThreeDState>();
    let mut slot = state.lock()?;
    if slot.as_ref().is_some_and(|job| job.elapsed.is_none()) {
        return Err("Wait for the current 3D operation or cancel it.".into());
    }
    let lock = exclusive(&root)?;
    let id = format!(
        "{:x}-{:x}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(error)?
            .as_nanos()
    );
    let stages = root.join("staging");
    fs::create_dir_all(&stages).map_err(error)?;
    for entry in fs::read_dir(&stages).map_err(error)?.flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    let stage = stages.join(&id);
    fs::create_dir(&stage).map_err(error)?;
    let mut cmd = command(app, &root, &stage)?;
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(error)?;
    let input = child
        .stdin
        .take()
        .ok_or("The 3D worker has no input pipe.")?;
    let out = child
        .stdout
        .take()
        .ok_or("The 3D worker has no output pipe.")?;
    let err = child
        .stderr
        .take()
        .ok_or("The 3D worker has no error pipe.")?;
    *slot = Some(Job {
        id: id.clone(),
        action,
        pid: child.id(),
        started: Instant::now(),
        elapsed: None,
        phase: "Starting".into(),
        state: "running",
        log: VecDeque::new(),
        error: None,
        result: None,
        download: None,
        mlx_peak: None,
        fraction: None,
        cancel_requested: false,
    });
    let app = app.clone();
    let job_id = id.clone();
    std::thread::spawn(move || {
        let _lock = lock;
        let stdin = std::thread::spawn(move || feed(input, initial));
        let stdout = consume(app.clone(), job_id.clone(), out, true);
        let stderr = consume(app.clone(), job_id.clone(), err, false);
        let status = child.wait();
        let _ = stdin.join();
        let _ = stdout.join();
        let _ = stderr.join();
        let _ = fs::remove_dir_all(stage);
        drop(_lock);
        let state = app.state::<ThreeDState>();
        if let Ok(mut guard) = state.lock() {
            if let Some(job) = guard.as_mut().filter(|job| job.id == job_id) {
                job.elapsed = Some(job.started.elapsed().as_secs_f64());
                if job.cancel_requested && job.result.is_none() {
                    job.state = "cancelled";
                    job.phase = "Cancelled".into();
                    job.error = None;
                } else if status.as_ref().is_ok_and(|status| status.success())
                    && job.result.is_some()
                {
                    job.state = "completed";
                    job.phase = "Completed".into();
                } else {
                    job.state = "failed";
                    job.phase = "Failed".into();
                    let existing = job.error.take();
                    job.error = Some(
                        if job.log.iter().any(|line| memory_error(line))
                            || existing.as_ref().is_some_and(|e| memory_error(e))
                        {
                            "Out of memory. Try Preview, close other GPU tasks or reduce the texture size.".into()
                        } else {
                            existing.unwrap_or_else(|| {
                                format!(
                                    "3D worker exited unexpectedly ({}).",
                                    status.as_ref().map_or_else(error, error)
                                )
                            })
                        },
                    );
                }
            }
        };
    });
    Ok(id)
}

fn memory_error(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    [
        "out of memory",
        "bad_alloc",
        "memoryerror",
        "metal oom",
        "insufficient memory",
        "cannot allocate memory",
    ]
    .iter()
    .any(|phrase| text.contains(phrase))
}

fn consume(
    app: tauri::AppHandle,
    id: String,
    pipe: impl Read + Send + 'static,
    json_lines: bool,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut line = Vec::new();
        loop {
            line.clear();
            // Upstream progress bars use CR; normalize them without losing UTF-8 splits.
            if reader.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
                break;
            }
            for line in String::from_utf8_lossy(&line)
                .split('\r')
                .map(str::trim)
                .filter(|line| !line.is_empty())
            {
                let state = app.state::<ThreeDState>();
                if let Ok(mut guard) = state.lock() {
                    if let Some(job) = guard.as_mut().filter(|job| job.id == id) {
                        handle_line(job, line, json_lines);
                    }
                };
            }
        }
    })
}

fn handle_line(job: &mut Job, line: &str, json_lines: bool) {
    if let Some(event) = json_lines
        .then(|| serde_json::from_str::<Value>(line).ok())
        .flatten()
    {
        let message = event["message"].as_str().unwrap_or("");
        match event["type"].as_str() {
            Some("result") => {
                job.result = Some(event["result"].clone());
                return;
            }
            Some("metrics") => {
                job.mlx_peak = event["mlxPeakBytes"].as_u64();
                return;
            }
            Some("phase") => {
                job.phase = message.into();
                job.fraction = None;
                job.download = None;
            }
            Some("progress") => {
                job.phase = message.into();
                job.fraction = event["fraction"]
                    .as_f64()
                    .filter(|value| (0.0..=1.0).contains(value));
                return;
            }
            Some("download") => {
                job.phase = message.into();
                job.download = Some(event.clone());
            }
            Some("error") => {
                if job.error.is_none() {
                    job.error = Some(message.into());
                }
            }
            _ => {}
        }
        push_log(job, message);
        return;
    }
    let phase = [
        ("=== Stage 1: Sparse Structure", "Generating 3D structure"),
        ("=== Stage 2", "Generating geometry"),
        ("=== Stage 3: Decode Shape", "Generating geometry"),
        ("=== Mesh Extraction", "Generating geometry"),
        ("=== Stage 4: Texture", "Generating textures"),
        ("=== Stage 5: Texture", "Generating textures"),
        ("Multi-view conditioning:", "Image conditioning"),
        ("Loading pipeline", "Loading AI models"),
        (
            "Generating 3D model",
            "Generating 3D structure and textures",
        ),
        ("PBR baking", "Baking materials"),
    ]
    .iter()
    .find_map(|(prefix, phase)| line.starts_with(prefix).then_some(phase));
    if let Some(phase) = phase {
        job.phase = (*phase).into();
    }
    push_log(job, line);
}

fn push_log(job: &mut Job, line: &str) {
    if line.is_empty() {
        return;
    }
    if job.log.len() == MAX_LOG {
        job.log.pop_front();
    }
    job.log.push_back(line.chars().take(440).collect());
}

#[cfg(unix)]
fn signal(pid: u32, signal: i32) {
    unsafe {
        libc::kill(-(pid as i32), signal);
    }
}

#[cfg(not(unix))]
fn signal(_: u32, _: i32) {}

#[tauri::command]
pub fn three_d_cancel(app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<ThreeDState>();
    let mut guard = state.lock()?;
    if let Some(job) = guard
        .as_mut()
        .filter(|job| job.elapsed.is_none() && !job.cancel_requested)
    {
        job.cancel_requested = true;
        job.phase = "Cancelling".into();
        job.state = "cancelling";
        signal(job.pid, libc::SIGTERM);
        let (id, pid) = (job.id.clone(), job.pid);
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(2));
            let state = app.state::<ThreeDState>();
            if let Ok(guard) = state.lock() {
                if guard
                    .as_ref()
                    .is_some_and(|job| job.id == id && job.elapsed.is_none())
                {
                    signal(pid, libc::SIGKILL);
                }
            };
        });
    }
    Ok(())
}

pub fn shutdown(state: &ThreeDState) {
    if let Ok(guard) = state.lock() {
        if let Some(job) = guard.as_ref().filter(|job| job.elapsed.is_none()) {
            signal(job.pid, libc::SIGKILL);
        }
    }
}

fn memory(pid: u32) -> Option<u64> {
    let result = Command::new("/bin/ps")
        .args(["-axo", "pgid=,rss="])
        .output()
        .ok()?;
    if !result.status.success() {
        return None;
    }
    let rows = String::from_utf8_lossy(&result.stdout);
    let ks: u64 = rows
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_ascii_whitespace();
            (fields.next()?.parse::<u32>().ok()? == pid)
                .then(|| fields.next()?.parse::<u64>().ok())
                .flatten()
        })
        .sum();
    (ks > 0).then_some(ks * 1024)
}

fn pressure() -> Option<&'static str> {
    let result = Command::new("/usr/sbin/sysctl")
        .args(["-n", "kern.memorystatus_vm_pressure_level"])
        .output()
        .ok()?;
    match String::from_utf8_lossy(&result.stdout).trim() {
        "1" => Some("Normal"),
        "2" => Some("Warning"),
        "4" => Some("Critical"),
        _ => None,
    }
}

#[tauri::command]
pub async fn three_d_job(app: tauri::AppHandle) -> Result<Option<Snapshot>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ThreeDState>();
        let guard = state.lock()?;
        let Some(job) = guard.as_ref() else {
            return Ok(None);
        };
        let running = job.elapsed.is_none();
        let pid = job.pid;
        let mut snapshot = Snapshot {
            id: job.id.clone(),
            action: job.action.clone(),
            elapsed: job
                .elapsed
                .unwrap_or_else(|| job.started.elapsed().as_secs_f64()),
            phase: job.phase.clone(),
            state: job.state,
            log: job.log.iter().cloned().collect(),
            error: job.error.clone(),
            result: job.result.clone(),
            download: job.download.clone(),
            mlx_peak_bytes: job.mlx_peak,
            stage_fraction: job.fraction,
            rss_bytes: None,
            memory_pressure: None,
        };
        drop(guard);
        if running {
            snapshot.rss_bytes = memory(pid);
            snapshot.memory_pressure = pressure();
        }
        Ok(Some(snapshot))
    })
    .await
    .map_err(error)?
}

fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

#[tauri::command]
pub async fn three_d_asset(
    app: tauri::AppHandle,
    id: String,
    asset: String,
) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !valid_id(&id) {
            return Err("Invalid 3D project identifier.".into());
        }
        let root = root(&app)?.canonicalize().map_err(error)?;
        let project = root.join("projects").join(id);
        let asset = if matches!(asset.as_str(), "original.glb" | "thumbnail.png") {
            project.join(asset)
        } else if let Some(id) = asset.strip_prefix("version-").filter(|id| valid_id(id)) {
            project.join("versions").join(format!("{id}.glb"))
        } else if let Some((stem, ext)) = asset.split_once('.') {
            if !matches!(stem, "front" | "back" | "left" | "right")
                || !matches!(ext, "png" | "jpg" | "webp")
            {
                return Err("Invalid 3D asset.".into());
            }
            project.join("images").join(asset)
        } else {
            return Err("Invalid 3D asset.".into());
        };
        let path = asset.canonicalize().map_err(error)?;
        if !path.starts_with(&project)
            || !path.is_file()
            || path.metadata().map_err(error)?.len() > MAX_ASSET
        {
            return Err("The 3D asset is unavailable.".into());
        }
        Ok(Response::new(fs::read(path).map_err(error)?))
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_memory_failures_and_rejects_path_like_identifiers() {
        for text in [
            "MLX error: out of memory",
            "MPS backend OUT OF MEMORY",
            "std::bad_alloc",
            "MemoryError",
        ] {
            assert!(memory_error(text));
        }
        assert!(!memory_error("GPU watchdog limit"));
        assert!(valid_id("0123456789abcdef0123456789abcdef"));
        assert!(!valid_id("../0123456789abcdef0123456789abcde"));
    }
}
