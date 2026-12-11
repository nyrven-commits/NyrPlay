#![cfg_attr(not(debug_assertions), allow(unused))]

use std::{
    fs::{self, OpenOptions},
    io::Write,
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

mod ai_services;
use ai_services::{imagekit, username::UsernameRegistry, AIServiceConfig, RecommendationResult, TrackCategory, UserTrackSummary, classify_track as classify_track_fn, get_recommendations as get_recommendations_fn};

const BRIDGE_PORT: u16 = 8797;
const EXPECTED_BRIDGE_VERSION: &str = "2.0.0";
const EXPECTED_BRIDGE_SCHEMA_VERSION: u64 = 2;
const SETUP_WINDOW: &str = "setup";
const MAIN_WINDOW: &str = "main";
const AUTH_WINDOW: &str = "auth";

/// Load key/value pairs from a `.env` file without overriding real process
/// environment variables. Installed builds keep their secrets in the app-data
/// folder, so the desktop shell can configure ImageKit/Gemini after packaging.
fn load_env_files() {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(explicit) = std::env::var("NYRPLAY_ENV_FILE") {
        candidates.push(PathBuf::from(explicit));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(".env.local"));
        candidates.push(cwd.join(".env"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join(".env.local"));
            candidates.push(parent.join(".env"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".env.local"));
            candidates.push(dir.join(".env"));
        }
    }
    #[cfg(windows)]
    if let Ok(appdata) = std::env::var("APPDATA") {
        let base = PathBuf::from(appdata).join("com.nyrven.nyrplay");
        candidates.push(base.join(".env.local"));
        candidates.push(base.join(".env"));
    }
    #[cfg(target_os = "macos")]
    if let Ok(home) = std::env::var("HOME") {
        let base = PathBuf::from(home).join("Library/Application Support/com.nyrven.nyrplay");
        candidates.push(base.join(".env.local"));
        candidates.push(base.join(".env"));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Ok(config) = std::env::var("XDG_CONFIG_HOME")
        .or_else(|_| std::env::var("HOME").map(|home| format!("{home}/.config")))
    {
        let base = PathBuf::from(config).join("com.nyrven.nyrplay");
        candidates.push(base.join(".env.local"));
        candidates.push(base.join(".env"));
    }

    for path in candidates {
        let Ok(contents) = fs::read_to_string(&path) else {
            continue;
        };
        for line in contents.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let line = line.strip_prefix("export ").unwrap_or(line);
            let Some((key, value)) = line.split_once('=') else {
                continue;
            };
            let key = key.trim();
            if key.is_empty() || std::env::var_os(key).is_some() {
                continue;
            }
            let value = value.trim().trim_matches('"').trim_matches('\'');
            std::env::set_var(key, value);
        }
    }
}

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Default, Serialize, Deserialize)]
struct SetupMarker {
    installed: bool,
    completed_at: Option<u64>,
    app_version: Option<String>,
}

struct BackendProcess(Mutex<Option<Child>>);

#[derive(Clone, Serialize)]
struct BridgeRuntimeConfig {
    #[serde(rename = "baseUrl")]
    base_url: String,
    secret: Option<String>,
    owned: bool,
    verified: bool,
    #[serde(rename = "runtimeMode")]
    runtime_mode: Option<String>,
    #[serde(rename = "buildId")]
    build_id: Option<String>,
    error: Option<String>,
}

impl BridgeRuntimeConfig {
    fn unowned(base_url: String) -> Self {
        Self {
            base_url,
            secret: None,
            owned: false,
            verified: false,
            runtime_mode: None,
            build_id: None,
            error: None,
        }
    }

    fn failed(base_url: String, error: String) -> Self {
        Self {
            base_url,
            secret: None,
            owned: false,
            verified: false,
            runtime_mode: None,
            build_id: None,
            error: Some(error),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum BridgeRuntimeMode {
    Development,
    Packaged,
}

impl BridgeRuntimeMode {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Packaged => "packaged",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum BridgeLaunchTarget {
    DevelopmentPython {
        python: PathBuf,
        backend_dir: PathBuf,
        entrypoint: PathBuf,
        working_dir: PathBuf,
    },
    BundledExecutable {
        binary: PathBuf,
        build_meta_path: Option<PathBuf>,
    },
}

#[derive(Debug, Clone, Deserialize)]
struct ExpectedBridgeMeta {
    #[serde(rename = "bridgeVersion")]
    bridge_version: Option<String>,
    #[serde(rename = "buildId")]
    build_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExpectedBridgeIdentity {
    runtime_mode: BridgeRuntimeMode,
    bridge_version: String,
    expected_build_id: Option<String>,
    expected_schema_version: u64,
    expected_data_dir: PathBuf,
}

#[derive(Debug, Clone, Deserialize)]
struct BridgeHealthPayload {
    ok: Option<bool>,
    #[serde(rename = "bridgeVersion")]
    bridge_version: Option<String>,
    #[serde(rename = "buildId")]
    build_id: Option<String>,
    #[serde(rename = "runtimeMode")]
    runtime_mode: Option<String>,
    #[serde(rename = "schemaVersion")]
    schema_version: Option<u64>,
    #[serde(rename = "dataDir")]
    data_dir: Option<String>,
    #[serde(rename = "bridgeAuthRequired")]
    bridge_auth_required: Option<bool>,
}

struct BridgeRuntimeState(Mutex<BridgeRuntimeConfig>);

struct AIServiceState {
    config: AIServiceConfig,
    client: reqwest::Client,
    username_registry: UsernameRegistry,
}

struct ShellPaths {
    data_dir: PathBuf,
    project_root: Option<PathBuf>,
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or_default()
}

fn shell_paths(app: &AppHandle) -> ShellPaths {
    let data_dir = std::env::var("NYRPLAY_DATA_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            app.path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("nyrplay"))
        });
    let _ = fs::create_dir_all(&data_dir);
    ShellPaths {
        data_dir,
        project_root: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .map(Path::to_path_buf),
    }
}

fn log(app: &AppHandle, message: &str) {
    let line = format!("{} {}\n", now_epoch(), message);
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(shell_paths(app).data_dir.join("shell.log"))
    {
        let _ = file.write_all(line.as_bytes());
    }
    #[cfg(debug_assertions)]
    eprintln!("[nyrplay] {message}");
}

fn setup_marker_path(app: &AppHandle) -> PathBuf {
    shell_paths(app).data_dir.join("setup.json")
}

fn read_setup_marker(app: &AppHandle) -> SetupMarker {
    fs::read_to_string(setup_marker_path(app))
        .ok()
        .and_then(|raw| serde_json::from_str::<SetupMarker>(&raw).ok())
        .unwrap_or_default()
}

fn write_setup_marker(app: &AppHandle) -> Result<(), String> {
    let marker = SetupMarker {
        installed: true,
        completed_at: Some(now_epoch()),
        app_version: Some(app.package_info().version.to_string()),
    };
    let payload = serde_json::to_vec_pretty(&marker).map_err(|error| error.to_string())?;
    let path = setup_marker_path(app);
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, payload).map_err(|error| error.to_string())?;
    fs::rename(&temporary, &path).map_err(|error| error.to_string())
}

fn bridge_is_reachable() -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], BRIDGE_PORT));
    TcpStream::connect_timeout(&address, Duration::from_millis(350)).is_ok()
}

fn pick_available_port_from(preferred_port: u16) -> Result<u16, String> {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", preferred_port)) {
        drop(listener);
        return Ok(preferred_port);
    }
    let fallback = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("failed to allocate localhost bridge port: {error}"))?;
    let port = fallback
        .local_addr()
        .map_err(|error| format!("failed to read allocated bridge port: {error}"))?
        .port();
    drop(fallback);
    Ok(port)
}

fn pick_available_port() -> Result<u16, String> {
    pick_available_port_from(BRIDGE_PORT)
}

fn log_legacy_appdata_mismatch(app: &AppHandle, active_data_dir: &Path) {
    let legacy_db = {
        #[cfg(windows)]
        {
            std::env::var("APPDATA")
                .ok()
                .map(|base| PathBuf::from(base).join("NyrPlay").join("nyrplay.db"))
        }
        #[cfg(target_os = "macos")]
        {
            std::env::var("HOME")
                .ok()
                .map(|home| {
                    PathBuf::from(home)
                        .join("Library/Application Support/NyrPlay/nyrplay.db")
                })
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::env::var("XDG_DATA_HOME")
                .ok()
                .or_else(|| std::env::var("HOME").ok().map(|h| format!("{h}/.local/share")))
                .map(|base| PathBuf::from(base).join("NyrPlay").join("nyrplay.db"))
        }
    };
    if let Some(legacy_path) = legacy_db {
        if legacy_path.is_file() {
            if let Some(legacy_dir) = legacy_path.parent() {
                if legacy_dir != active_data_dir {
                    log(
                        app,
                        &format!(
                            "notice: separate legacy DB exists at {} (using {} without modifying legacy DB)",
                            legacy_path.display(),
                            active_data_dir.display()
                        ),
                    );
                }
            }
        }
    }
}

fn bundled_backend(app: &AppHandle) -> Option<PathBuf> {
    let executable = if cfg!(windows) {
        "nyrplay-bridge.exe"
    } else {
        "nyrplay-bridge"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("backend").join(executable));
        candidates.push(resource_dir.join("resources").join("backend").join(executable));
        candidates.push(resource_dir.join(executable));
    }
    if let Ok(current) = std::env::current_exe() {
        if let Some(directory) = current.parent() {
            candidates.push(directory.join(executable));
            candidates.push(directory.join("backend").join(executable));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn update_manifest(app: &AppHandle) -> Option<PathBuf> {
    let resource_dir = app.path().resource_dir().ok()?;
    let path = resource_dir.join("updates").join("manifest.json");
    path.is_file().then_some(path)
}

fn configure_command(command: &mut Command, envs: &[(String, String)]) {
    command.envs(envs.iter().map(|(key, value)| (key, value)));
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn venv_python_path(project_root: &Path) -> PathBuf {
    project_root.join(if cfg!(windows) {
        ".venv/Scripts/python.exe"
    } else {
        ".venv/bin/python"
    })
}

fn select_bridge_launch_target(
    is_debug: bool,
    project_root: Option<&Path>,
    python_override: Option<&str>,
    bundled_binary: Option<&Path>,
) -> Result<BridgeLaunchTarget, String> {
    if is_debug {
        let root = project_root.ok_or_else(|| {
            "debug runtime error: project root could not be resolved for Python development bridge"
                .to_string()
        })?;
        let backend_dir = root.join("backend");
        let entrypoint = backend_dir.join("nyrplay_bridge").join("main.py");
        if !backend_dir.is_dir() || !entrypoint.is_file() {
            return Err(format!(
                "debug runtime error: Python bridge source missing at {}",
                entrypoint.display()
            ));
        }
        let python = if let Some(override_val) = python_override
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            let override_path = PathBuf::from(override_val);
            if override_path.is_file() {
                override_path
            } else {
                return Err(format!(
                    "debug runtime error: NYRPLAY_PYTHON does not point to an existing file: {}",
                    override_path.display()
                ));
            }
        } else {
            let venv = venv_python_path(root);
            if venv.is_file() {
                venv
            } else {
                return Err(format!(
                    "debug runtime error: project virtualenv Python is missing at {}; refusing fallback to bundled binary in debug mode",
                    venv.display()
                ));
            }
        };
        return Ok(BridgeLaunchTarget::DevelopmentPython {
            python,
            backend_dir,
            entrypoint,
            working_dir: root.to_path_buf(),
        });
    }

    let binary = bundled_binary
        .filter(|path| path.is_file())
        .ok_or_else(|| {
            "release runtime error: bundled nyrplay-bridge executable is missing".to_string()
        })?
        .to_path_buf();
    let build_meta_path = binary
        .parent()
        .map(|dir| dir.join("bridge-build.json"))
        .filter(|path| path.is_file());
    Ok(BridgeLaunchTarget::BundledExecutable {
        binary,
        build_meta_path,
    })
}

fn read_expected_bridge_meta(meta_path: Option<&Path>) -> Option<ExpectedBridgeMeta> {
    let path = meta_path?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<ExpectedBridgeMeta>(&raw).ok()
}

fn build_expected_identity(
    target: &BridgeLaunchTarget,
    expected_data_dir: &Path,
) -> ExpectedBridgeIdentity {
    match target {
        BridgeLaunchTarget::DevelopmentPython { .. } => ExpectedBridgeIdentity {
            runtime_mode: BridgeRuntimeMode::Development,
            bridge_version: EXPECTED_BRIDGE_VERSION.to_string(),
            expected_build_id: None,
            expected_schema_version: EXPECTED_BRIDGE_SCHEMA_VERSION,
            expected_data_dir: expected_data_dir.to_path_buf(),
        },
        BridgeLaunchTarget::BundledExecutable { build_meta_path, .. } => {
            let meta = read_expected_bridge_meta(build_meta_path.as_deref());
            ExpectedBridgeIdentity {
                runtime_mode: BridgeRuntimeMode::Packaged,
                bridge_version: meta
                    .as_ref()
                    .and_then(|value| value.bridge_version.clone())
                    .unwrap_or_else(|| EXPECTED_BRIDGE_VERSION.to_string()),
                expected_build_id: meta.and_then(|value| value.build_id),
                expected_schema_version: EXPECTED_BRIDGE_SCHEMA_VERSION,
                expected_data_dir: expected_data_dir.to_path_buf(),
            }
        }
    }
}

fn normalize_dir_for_compare(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = resolved.to_string_lossy().to_string();
    let stripped = text
        .strip_prefix(r"\\?\")
        .unwrap_or(&text)
        .trim_end_matches(['\\', '/']);
    if cfg!(windows) {
        stripped.to_lowercase()
    } else {
        stripped.to_string()
    }
}

fn verify_bridge_health_payload(
    payload: &BridgeHealthPayload,
    expected: &ExpectedBridgeIdentity,
) -> Result<String, String> {
    if payload.ok != Some(true) {
        return Err("bridge health returned ok != true".to_string());
    }
    let version = payload.bridge_version.as_deref().unwrap_or("");
    if version != expected.bridge_version {
        return Err(format!(
            "bridge version mismatch: expected {}, got {:?}",
            expected.bridge_version, payload.bridge_version
        ));
    }
    let runtime_mode = payload.runtime_mode.as_deref().unwrap_or("");
    if runtime_mode != expected.runtime_mode.as_str() {
        return Err(format!(
            "bridge runtimeMode mismatch: expected {}, got {:?}",
            expected.runtime_mode.as_str(),
            payload.runtime_mode
        ));
    }
    let build_id = payload
        .build_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "bridge health missing buildId".to_string())?;
    let expected_prefix = match expected.runtime_mode {
        BridgeRuntimeMode::Development => "src-",
        BridgeRuntimeMode::Packaged => "pkg-",
    };
    if !build_id.starts_with(expected_prefix) {
        return Err(format!(
            "bridge buildId {:?} does not match expected prefix {}",
            build_id, expected_prefix
        ));
    }
    if let Some(ref expected_build_id) = expected.expected_build_id {
        if build_id != expected_build_id {
            return Err(format!(
                "bridge buildId mismatch: expected {}, got {}",
                expected_build_id, build_id
            ));
        }
    }
    if payload.schema_version != Some(expected.expected_schema_version) {
        return Err(format!(
            "bridge schemaVersion mismatch: expected {}, got {:?}",
            expected.expected_schema_version, payload.schema_version
        ));
    }
    if payload.bridge_auth_required != Some(true) {
        return Err("bridge health reported bridgeAuthRequired != true".to_string());
    }
    let actual_dir_raw = payload
        .data_dir
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "bridge health missing dataDir".to_string())?;
    let expected_dir = normalize_dir_for_compare(&expected.expected_data_dir);
    let actual_dir = normalize_dir_for_compare(Path::new(actual_dir_raw));
    if actual_dir != expected_dir {
        return Err(format!(
            "bridge dataDir mismatch: expected {}, got {}",
            expected.expected_data_dir.display(),
            actual_dir_raw
        ));
    }
    Ok(build_id.to_string())
}

fn terminate_child_process(child: &mut Child) {
    // The PyInstaller one-file bootloader runs the real bridge as a child
    // process, so killing only the launcher leaves the server (and its
    // port) alive. Terminate the whole tree on Windows.
    #[cfg(windows)]
    {
        let mut command = Command::new("taskkill");
        command.args(["/PID", &child.id().to_string(), "/T", "/F"]);
        command.creation_flags(CREATE_NO_WINDOW);
        let _ = command.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn fail_and_cleanup_bridge(app: &AppHandle, reason: String) {
    if let Some(mut child) = app.state::<BackendProcess>().0.lock().unwrap().take() {
        terminate_child_process(&mut child);
    }
    if let Ok(mut guard) = app.state::<BridgeRuntimeState>().0.lock() {
        guard.verified = false;
        guard.owned = false;
        guard.secret = None;
        guard.error = Some(reason.clone());
    }
    log(app, &format!("rejected owned bridge: {reason}; terminated child"));
}

enum HealthFetchResult {
    Ok(BridgeHealthPayload),
    Retry(String),
    Fatal(String),
}

fn fetch_bridge_health_sync(port: u16) -> HealthFetchResult {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(1)) {
        Ok(stream) => stream,
        Err(error) => return HealthFetchResult::Retry(format!("connect failed: {error}")),
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let request = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    if let Err(error) = stream.write_all(request.as_bytes()) {
        return HealthFetchResult::Retry(format!("write failed: {error}"));
    }
    let _ = stream.flush();

    let mut response_bytes = Vec::new();
    if let Err(error) = std::io::Read::read_to_end(&mut stream, &mut response_bytes) {
        return HealthFetchResult::Retry(format!("read failed: {error}"));
    }
    let response_text = String::from_utf8_lossy(&response_bytes);
    let Some((headers, body)) = response_text.split_once("\r\n\r\n") else {
        return HealthFetchResult::Retry("incomplete HTTP response from bridge".to_string());
    };
    let status_line = headers.lines().next().unwrap_or("");
    if !status_line.contains(" 200 ") {
        return HealthFetchResult::Retry(format!("bridge health HTTP status: {status_line}"));
    }
    match serde_json::from_str::<BridgeHealthPayload>(body.trim()) {
        Ok(payload) => HealthFetchResult::Ok(payload),
        Err(error) => HealthFetchResult::Fatal(format!("bridge health returned malformed JSON: {error}")),
    }
}

fn verify_spawned_bridge(
    app: &AppHandle,
    port: u16,
    expected: ExpectedBridgeIdentity,
    timeout: Duration,
) {
    let deadline = std::time::Instant::now() + timeout;
    let mut last_retry_error: Option<String> = None;

    loop {
        {
            let backend_proc = app.state::<BackendProcess>();
            let mut proc_guard = backend_proc.0.lock().unwrap();
            let Some(child) = proc_guard.as_mut() else {
                // Stopped externally (e.g. app shutting down).
                return;
            };
            match child.try_wait() {
                Ok(Some(status)) => {
                    drop(proc_guard);
                    fail_and_cleanup_bridge(
                        app,
                        format!("owned bridge exited prematurely with status {status}"),
                    );
                    return;
                }
                Ok(None) => {}
                Err(error) => {
                    drop(proc_guard);
                    fail_and_cleanup_bridge(
                        app,
                        format!("failed to query owned bridge process status: {error}"),
                    );
                    return;
                }
            }
        }

        match fetch_bridge_health_sync(port) {
            HealthFetchResult::Ok(payload) => match verify_bridge_health_payload(&payload, &expected) {
                Ok(build_id) => {
                    let runtime_state = app.state::<BridgeRuntimeState>();
                    if let Ok(mut guard) = runtime_state.0.lock() {
                        guard.verified = true;
                        guard.build_id = Some(build_id.clone());
                        guard.error = None;
                    }
                    log(
                        app,
                        &format!(
                            "verified owned bridge ({}, buildId={build_id}) on 127.0.0.1:{port}",
                            expected.runtime_mode.as_str()
                        ),
                    );
                    return;
                }
                Err(reason) => {
                    fail_and_cleanup_bridge(app, reason);
                    return;
                }
            },
            HealthFetchResult::Fatal(reason) => {
                fail_and_cleanup_bridge(app, reason);
                return;
            }
            HealthFetchResult::Retry(reason) => {
                last_retry_error = Some(reason);
            }
        }

        if std::time::Instant::now() >= deadline {
            let detail = last_retry_error
                .map(|err| format!(" ({err})"))
                .unwrap_or_default();
            fail_and_cleanup_bridge(
                app,
                format!(
                    "timed out waiting for owned bridge ({}) on 127.0.0.1:{port} to pass /api/health verification{detail}",
                    expected.runtime_mode.as_str()
                ),
            );
            return;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

fn spawn_backend(
    app: &AppHandle,
) -> (Option<Child>, BridgeRuntimeConfig, Option<ExpectedBridgeIdentity>) {
    let default_base_url = format!("http://127.0.0.1:{BRIDGE_PORT}");
    if std::env::var("NYRPLAY_DISABLE_BACKEND").ok().as_deref() == Some("1") {
        log(app, "backend spawn disabled by NYRPLAY_DISABLE_BACKEND");
        return (None, BridgeRuntimeConfig::unowned(default_base_url), None);
    }

    let paths = shell_paths(app);
    log_legacy_appdata_mismatch(app, &paths.data_dir);

    if bridge_is_reachable() {
        log(
            app,
            &format!(
                "port {BRIDGE_PORT} is already occupied by an unmanaged listener; refusing silent attach and isolating owned bridge"
            ),
        );
    }

    let port = match pick_available_port() {
        Ok(port) => port,
        Err(error) => {
            log(app, &error);
            return (None, BridgeRuntimeConfig::failed(default_base_url, error), None);
        }
    };
    let isolated_base_url = format!("http://127.0.0.1:{port}");
    let python_override = std::env::var("NYRPLAY_PYTHON").ok();
    let bundled = bundled_backend(app);
    let target = match select_bridge_launch_target(
        cfg!(debug_assertions),
        paths.project_root.as_deref(),
        python_override.as_deref(),
        bundled.as_deref(),
    ) {
        Ok(target) => target,
        Err(error) => {
            log(app, &error);
            return (None, BridgeRuntimeConfig::failed(isolated_base_url, error), None);
        }
    };

    let expected_identity = build_expected_identity(&target, &paths.data_dir);
    let secret = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let owned_config = BridgeRuntimeConfig {
        base_url: isolated_base_url.clone(),
        secret: Some(secret.clone()),
        owned: true,
        verified: false,
        runtime_mode: Some(expected_identity.runtime_mode.as_str().to_string()),
        build_id: expected_identity.expected_build_id.clone(),
        error: None,
    };
    let mut envs: Vec<(String, String)> = vec![
        ("NYRPLAY_QUIET".into(), "1".into()),
        ("NYRPLAY_VERSION".into(), app.package_info().version.to_string()),
        ("NYRPLAY_DATA_DIR".into(), paths.data_dir.to_string_lossy().into_owned()),
        ("NYRPLAY_BRIDGE_PORT".into(), port.to_string()),
        ("NYRPLAY_BRIDGE_SECRET".into(), secret),
        ("NYRPLAY_REQUIRE_BRIDGE_SECRET".into(), "1".into()),
        ("NYRPLAY_PARENT_PID".into(), std::process::id().to_string()),
    ];
    if let Some(manifest) = update_manifest(app) {
        envs.push((
            "NYRPLAY_UPDATE_MANIFEST".into(),
            manifest.to_string_lossy().into_owned(),
        ));
    }

    match target {
        BridgeLaunchTarget::DevelopmentPython {
            python,
            backend_dir,
            working_dir,
            ..
        } => {
            envs.push((
                "PYTHONPATH".into(),
                backend_dir.to_string_lossy().into_owned(),
            ));
            let mut command = Command::new(&python);
            command
                .args(["-m", "nyrplay_bridge.main"])
                .current_dir(&working_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            configure_command(&mut command, &envs);
            match command.spawn() {
                Ok(child) => {
                    log(
                        app,
                        &format!(
                            "spawned owned development bridge on 127.0.0.1:{port} with {}",
                            python.display()
                        ),
                    );
                    (Some(child), owned_config, Some(expected_identity))
                }
                Err(error) => {
                    let message = format!(
                        "failed to spawn development bridge {}: {error}",
                        python.display()
                    );
                    log(app, &message);
                    (
                        None,
                        BridgeRuntimeConfig::failed(isolated_base_url, message),
                        None,
                    )
                }
            }
        }
        BridgeLaunchTarget::BundledExecutable { binary, .. } => {
            let mut command = Command::new(&binary);
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            configure_command(&mut command, &envs);
            match command.spawn() {
                Ok(child) => {
                    log(
                        app,
                        &format!(
                            "spawned owned bundled bridge on 127.0.0.1:{port} ({})",
                            binary.display()
                        ),
                    );
                    (Some(child), owned_config, Some(expected_identity))
                }
                Err(error) => {
                    let message = format!(
                        "failed to spawn bundled bridge {}: {error}",
                        binary.display()
                    );
                    log(app, &message);
                    (
                        None,
                        BridgeRuntimeConfig::failed(isolated_base_url, message),
                        None,
                    )
                }
            }
        }
    }
}

fn stop_backend(app: &AppHandle) {
    if let Some(mut child) = app.state::<BackendProcess>().0.lock().unwrap().take() {
        terminate_child_process(&mut child);
        log(app, "bridge stopped");
    }
}

fn build_setup_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(
        app,
        SETUP_WINDOW,
        WebviewUrl::App("index.html".into()),
    )
    .title("NyrPlay Setup")
    .inner_size(460.0, 720.0)
    .min_inner_size(420.0, 680.0)
    .resizable(false)
    .maximizable(false)
    .decorations(false)
    .transparent(true)
    .center()
    .build()
}

fn build_main_window(app: &AppHandle, fresh: bool) -> tauri::Result<WebviewWindow> {
    let url = if fresh {
        "index.html?main=1&fresh=1"
    } else {
        "index.html?main=1"
    };
    let window = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App(url.into()))
        .title("NyrPlay")
        .inner_size(1440.0, 900.0)
        .min_inner_size(1100.0, 700.0)
        .resizable(true)
        .maximizable(true)
        .decorations(false)
        // The main shell paints its own opaque background. Keeping the window
        // non-transparent avoids a WebView2 compositing bug where a transparent
        // window goes fully black after being maximized/fullscreened.
        .transparent(false)
        .build()?;
    let _ = window.set_fullscreen(true);
    Ok(window)
}

fn promote_to_main(app: &AppHandle, fresh: bool) -> Result<(), String> {
    let setup = app.get_webview_window(SETUP_WINDOW);
    let main = match app.get_webview_window(MAIN_WINDOW) {
        Some(window) => window,
        None => build_main_window(app, fresh).map_err(|error| error.to_string())?,
    };
    main.show().map_err(|error| error.to_string())?;
    let _ = main.set_fullscreen(true);
    main.set_focus().map_err(|error| error.to_string())?;
    if let Some(setup) = setup {
        let _ = setup.close();
    }
    log(
        app,
        if fresh {
            "setup completed; main window opened in landscape fullscreen"
        } else {
            "authenticated launch; portrait setup replaced by landscape main window"
        },
    );
    Ok(())
}

#[tauri::command]
async fn finish_setup(app: AppHandle) -> Result<(), String> {
    write_setup_marker(&app)?;
    promote_to_main(&app, true)
}

#[tauri::command]
async fn open_main(app: AppHandle, fresh: bool) -> Result<bool, String> {
    if fresh {
        write_setup_marker(&app)?;
    }
    promote_to_main(&app, fresh)?;
    Ok(true)
}

#[tauri::command]
fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn toggle_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    let was_fullscreen = window.is_fullscreen().unwrap_or(false);
    window
        .set_fullscreen(!was_fullscreen)
        .map_err(|error| error.to_string())?;
    if was_fullscreen {
        let _ = window.maximize();
    }
    Ok(!was_fullscreen)
}

#[tauri::command]
fn close_window(window: WebviewWindow) -> Result<(), String> {
    // The titlebar X closes NyrPlay entirely, including any auxiliary
    // setup/auth window that may still be alive. Signing out lives on Profile.
    window.app_handle().exit(0);
    Ok(())
}

#[tauri::command]
fn restart_app(app: AppHandle) -> Result<(), String> {
    stop_backend(&app);
    app.restart();
}

#[tauri::command]
async fn return_to_setup(app: AppHandle) -> Result<(), String> {
    // Signing out from Profile returns to the portrait setup/login window.
    if app.get_webview_window(SETUP_WINDOW).is_none() {
        build_setup_window(&app).map_err(|error| error.to_string())?;
    }
    if let Some(main) = app.get_webview_window(MAIN_WINDOW) {
        let _ = main.close();
    }
    if let Some(setup) = app.get_webview_window(SETUP_WINDOW) {
        setup.show().map_err(|error| error.to_string())?;
        setup.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_auth_window(app: AppHandle) -> Result<(), String> {
    // Close existing auth window if any
    if let Some(existing) = app.get_webview_window(AUTH_WINDOW) {
        let _ = existing.close();
    }
    // Build a new portrait auth window
    WebviewWindowBuilder::new(
        &app,
        AUTH_WINDOW,
        WebviewUrl::App("index.html?auth=1".into()),
    )
    .title("NyrPlay - Sign In")
    .inner_size(460.0, 720.0)
    .min_inner_size(420.0, 680.0)
    .resizable(false)
    .maximizable(false)
    .decorations(false)
    .transparent(true)
    .center()
    .build()
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn close_auth_window(app: AppHandle) -> Result<(), String> {
    if let Some(auth) = app.get_webview_window(AUTH_WINDOW) {
        auth.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_external(url: String) -> Result<bool, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Ok(false);
    }
    open::that_detached(trimmed)
        .map(|_| true)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn backend_ready(app: AppHandle) -> bool {
    log(&app, "renderer reported the bridge ready");
    true
}

/// Writes frontend boot/error diagnostics into shell.log. Black renderer
/// screens otherwise leave no trace once the window is closed.
#[tauri::command]
fn renderer_log(app: AppHandle, level: String, message: String) {
    let safe_level: String = level
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    let safe_message: String = message
        .replace(['\r', '\n'], " ")
        .chars()
        .take(2000)
        .collect();
    log(&app, &format!("renderer {safe_level}: {safe_message}"));
}

#[tauri::command]
fn get_bridge_secret(state: State<'_, BridgeRuntimeState>) -> Option<String> {
    state.0.lock().ok().and_then(|guard| guard.secret.clone())
}

#[tauri::command]
fn get_bridge_config(state: State<'_, BridgeRuntimeState>) -> Option<BridgeRuntimeConfig> {
    state.0.lock().ok().map(|guard| guard.clone())
}

/// Classify a track into category (official, slowed_reverb, speedrun, trending_tiktok, other)
#[tauri::command]
async fn classify_track(
    app: AppHandle,
    state: State<'_, AIServiceState>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_sec: Option<u32>,
    id_token: Option<String>,
) -> Result<TrackCategory, String> {
    if state.config.worker_url.is_empty() {
        return Err("NYRPLAY_AI_WORKER_URL not configured".to_string());
    }

    let category = classify_track_fn(
        &state.config,
        &state.client,
        &title,
        &artist,
        album.as_deref(),
        duration_sec,
        id_token.as_deref(),
    )
    .await?;

    log(&app, &format!("Classified '{}' by '{}' as {:?}", title, artist, category));
    Ok(category)
}

/// Get AI-powered music recommendations
#[tauri::command]
async fn get_ai_recommendations(
    app: AppHandle,
    state: State<'_, AIServiceState>,
    user_tracks: Vec<UserTrackSummary>,
    favorite_genres: Vec<String>,
    favorite_artists: Vec<String>,
    recent_plays: Vec<String>,
    limit: Option<usize>,
    id_token: Option<String>,
) -> Result<Vec<RecommendationResult>, String> {
    if state.config.worker_url.is_empty() {
        return Err("NYRPLAY_AI_WORKER_URL not configured".to_string());
    }

    let recommendations = get_recommendations_fn(
        &state.config,
        &state.client,
        &user_tracks,
        &favorite_genres,
        &favorite_artists,
        &recent_plays,
        limit.unwrap_or(10),
        id_token.as_deref(),
    )
    .await?;

    log(&app, &format!("Generated {} AI recommendations", recommendations.len()));
    Ok(recommendations)
}

/// Upload profile photo to ImageKit
#[tauri::command]
async fn upload_profile_photo(
    app: AppHandle,
    state: State<'_, AIServiceState>,
    username: String,
    image_base64: String,
    old_file_id: Option<String>,
) -> Result<imagekit::UploadResponse, String> {
    if state.config.imagekit_private_key.is_empty() || state.config.imagekit_url_endpoint.is_empty() {
        return Err("ImageKit not configured".to_string());
    }

    // Sanitize the username for use in the ImageKit file name. Uploading a
    // photo should not reserve the username or reject names containing dots.
    let username = username.trim();
    if username.is_empty() {
        return Err("Username cannot be empty".to_string());
    }
    let file_stem: String = username
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect();

    // Decode base64 image
    let image_data = general_purpose::STANDARD
        .decode(&image_base64)
        .map_err(|e| format!("Invalid base64 image: {}", e))?;

    // Upload to ImageKit
    let response = imagekit::upload_profile_photo(
        &state.config,
        &state.client,
        &file_stem,
        &image_data,
        old_file_id.as_deref(),
    )
    .await?;

    log(&app, &format!("Uploaded profile photo for user: {}", username));
    Ok(response)
}

/// Delete profile photo from ImageKit
#[tauri::command]
async fn delete_profile_photo(
    app: AppHandle,
    state: State<'_, AIServiceState>,
    file_id: String,
) -> Result<(), String> {
    if state.config.imagekit_private_key.is_empty() || state.config.imagekit_url_endpoint.is_empty() {
        return Err("ImageKit not configured".to_string());
    }

    imagekit::delete_file(&state.config, &state.client, &file_id).await?;
    log(&app, &format!("Deleted profile photo: {}", file_id));
    Ok(())
}

/// Check if username is available
#[tauri::command]
fn check_username_availability(
    state: State<'_, AIServiceState>,
    username: String,
) -> Result<bool, String> {
    Ok(state.username_registry.is_available(&username))
}

/// Claim a username (mark as taken)
#[tauri::command]
fn claim_username(
    state: State<'_, AIServiceState>,
    username: String,
) -> Result<(), String> {
    state.username_registry.claim(&username)
}

/// Release a username (mark as available)
#[tauri::command]
fn release_username(
    state: State<'_, AIServiceState>,
    username: String,
) -> Result<(), String> {
    state.username_registry.release(&username);
    Ok(())
}

pub fn run() {
    load_env_files();

    // Initialize AI service config from environment
    let ai_config = AIServiceConfig::from_env().unwrap_or_else(|e| {
        eprintln!("[nyrplay] Warning: AI service config not fully loaded: {}", e);
        AIServiceConfig {
            worker_url: String::new(),
            imagekit_private_key: String::new(),
            imagekit_url_endpoint: String::new(),
        }
    });

    let ai_state = AIServiceState {
        config: ai_config,
        client: reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new()),
        username_registry: UsernameRegistry::new(),
    };

    tauri::Builder::default()
        .manage(BackendProcess(Mutex::new(None)))
        .manage(BridgeRuntimeState(Mutex::new(
            BridgeRuntimeConfig::unowned(format!("http://127.0.0.1:{BRIDGE_PORT}")),
        )))
        .manage(ai_state)
        .setup(|app| {
            let handle = app.handle().clone();
            let (child, runtime_config, expected_identity) = spawn_backend(&handle);
            let health_port = runtime_config
                .base_url
                .rsplit(':')
                .next()
                .and_then(|value| value.parse::<u16>().ok())
                .unwrap_or(BRIDGE_PORT);
            *app.state::<BackendProcess>().0.lock().unwrap() = child;
            *app.state::<BridgeRuntimeState>().0.lock().unwrap() = runtime_config;
            if let Some(expected) = expected_identity {
                let verify_handle = handle.clone();
                std::thread::spawn(move || {
                    verify_spawned_bridge(
                        &verify_handle,
                        health_port,
                        expected,
                        Duration::from_secs(20),
                    );
                });
            }

            let marker = read_setup_marker(&handle);
            build_setup_window(&handle)?;
            log(
                &handle,
                if marker.installed {
                    "installed launch: portrait auth window created; main opens after authentication"
                } else {
                    "first launch: portrait setup window created"
                },
            );
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            finish_setup,
            open_main,
            minimize_window,
            toggle_fullscreen,
            close_window,
            restart_app,
            return_to_setup,
            open_auth_window,
            close_auth_window,
            open_external,
            backend_ready,
            renderer_log,
            get_bridge_secret,
            get_bridge_config,
            classify_track,
            get_ai_recommendations,
            upload_profile_photo,
            delete_profile_photo,
            check_username_availability,
            claim_username,
            release_username
        ])
        .build(tauri::generate_context!())
        .expect("error while building the NyrPlay desktop shell")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                stop_backend(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "nyrplay-rust-test-{}-{}",
                prefix,
                uuid::Uuid::new_v4().simple()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn create_file(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    #[test]
    fn debug_selects_venv_python_even_when_bundled_exe_exists() {
        let root = TempDirGuard::new("debug-venv-wins");
        let venv_python = venv_python_path(&root.0);
        let entrypoint = root.0.join("backend/nyrplay_bridge/main.py");
        let bundled = root.0.join("src-tauri/resources/backend/nyrplay-bridge.exe");
        create_file(&venv_python, "");
        create_file(&entrypoint, "");
        create_file(&bundled, "");

        let selected = select_bridge_launch_target(
            true,
            Some(&root.0),
            None,
            Some(&bundled),
        )
        .expect("debug mode should select venv python");

        assert_eq!(
            selected,
            BridgeLaunchTarget::DevelopmentPython {
                python: venv_python,
                backend_dir: root.0.join("backend"),
                entrypoint,
                working_dir: root.0.clone(),
            }
        );
    }

    #[test]
    fn debug_fails_explicitly_when_venv_python_missing_even_if_bundled_exists() {
        let root = TempDirGuard::new("debug-no-venv");
        let entrypoint = root.0.join("backend/nyrplay_bridge/main.py");
        let bundled = root.0.join("src-tauri/resources/backend/nyrplay-bridge.exe");
        create_file(&entrypoint, "");
        create_file(&bundled, "");

        let err = select_bridge_launch_target(true, Some(&root.0), None, Some(&bundled))
            .expect_err("debug mode must fail when .venv python is missing");
        assert!(err.contains("refusing fallback to bundled binary"));
    }

    #[test]
    fn debug_fails_explicitly_when_backend_source_missing() {
        let root = TempDirGuard::new("debug-no-source");
        let venv_python = venv_python_path(&root.0);
        create_file(&venv_python, "");

        let err = select_bridge_launch_target(true, Some(&root.0), None, None)
            .expect_err("debug mode must fail when backend source is missing");
        assert!(err.contains("Python bridge source missing"));
    }

    #[test]
    fn release_selects_bundled_exe_and_build_meta() {
        let root = TempDirGuard::new("release-bundled");
        let bundled = root.0.join("backend/nyrplay-bridge.exe");
        let meta = root.0.join("backend/bridge-build.json");
        create_file(&bundled, "");
        create_file(
            &meta,
            r#"{"bridgeVersion":"2.0.0","buildId":"pkg-0123456789abcdef","schemaVersion":2}"#,
        );

        let selected = select_bridge_launch_target(false, None, None, Some(&bundled))
            .expect("release mode should select bundled executable");

        assert_eq!(
            selected,
            BridgeLaunchTarget::BundledExecutable {
                binary: bundled,
                build_meta_path: Some(meta),
            }
        );
    }

    #[test]
    fn release_fails_explicitly_when_bundled_exe_missing() {
        let root = TempDirGuard::new("release-missing");
        let venv_python = venv_python_path(&root.0);
        let entrypoint = root.0.join("backend/nyrplay_bridge/main.py");
        create_file(&venv_python, "");
        create_file(&entrypoint, "");

        let err = select_bridge_launch_target(false, Some(&root.0), None, None)
            .expect_err("release mode must not fall back to python");
        assert!(err.contains("bundled nyrplay-bridge executable is missing"));
    }

    #[test]
    fn health_verification_accepts_matching_development_and_packaged_payloads() {
        let temp_dir = TempDirGuard::new("health-ok");
        let dev_expected = ExpectedBridgeIdentity {
            runtime_mode: BridgeRuntimeMode::Development,
            bridge_version: "2.0.0".into(),
            expected_build_id: None,
            expected_schema_version: 2,
            expected_data_dir: temp_dir.0.clone(),
        };
        let dev_payload = BridgeHealthPayload {
            ok: Some(true),
            bridge_version: Some("2.0.0".into()),
            build_id: Some("src-abcdef0123456789".into()),
            runtime_mode: Some("development".into()),
            schema_version: Some(2),
            data_dir: Some(format!("{}/", temp_dir.0.display())),
            bridge_auth_required: Some(true),
        };
        assert_eq!(
            verify_bridge_health_payload(&dev_payload, &dev_expected).unwrap(),
            "src-abcdef0123456789"
        );

        let pkg_expected = ExpectedBridgeIdentity {
            runtime_mode: BridgeRuntimeMode::Packaged,
            bridge_version: "2.0.0".into(),
            expected_build_id: Some("pkg-0123456789abcdef".into()),
            expected_schema_version: 2,
            expected_data_dir: temp_dir.0.clone(),
        };
        let pkg_payload = BridgeHealthPayload {
            ok: Some(true),
            bridge_version: Some("2.0.0".into()),
            build_id: Some("pkg-0123456789abcdef".into()),
            runtime_mode: Some("packaged".into()),
            schema_version: Some(2),
            data_dir: Some(temp_dir.0.to_string_lossy().into_owned()),
            bridge_auth_required: Some(true),
        };
        assert_eq!(
            verify_bridge_health_payload(&pkg_payload, &pkg_expected).unwrap(),
            "pkg-0123456789abcdef"
        );
    }

    #[test]
    fn health_verification_rejects_mismatched_identity_and_security() {
        let temp_dir = TempDirGuard::new("health-reject");
        let other_dir = TempDirGuard::new("health-other");
        let expected = ExpectedBridgeIdentity {
            runtime_mode: BridgeRuntimeMode::Development,
            bridge_version: "2.0.0".into(),
            expected_build_id: Some("src-1111111111111111".into()),
            expected_schema_version: 2,
            expected_data_dir: temp_dir.0.clone(),
        };
        let valid = BridgeHealthPayload {
            ok: Some(true),
            bridge_version: Some("2.0.0".into()),
            build_id: Some("src-1111111111111111".into()),
            runtime_mode: Some("development".into()),
            schema_version: Some(2),
            data_dir: Some(temp_dir.0.to_string_lossy().into_owned()),
            bridge_auth_required: Some(true),
        };

        let mut wrong_mode = valid.clone();
        wrong_mode.runtime_mode = Some("packaged".into());
        assert!(verify_bridge_health_payload(&wrong_mode, &expected)
            .unwrap_err()
            .contains("runtimeMode mismatch"));

        let mut wrong_build = valid.clone();
        wrong_build.build_id = Some("src-2222222222222222".into());
        assert!(verify_bridge_health_payload(&wrong_build, &expected)
            .unwrap_err()
            .contains("buildId mismatch"));

        let mut wrong_schema = valid.clone();
        wrong_schema.schema_version = Some(1);
        assert!(verify_bridge_health_payload(&wrong_schema, &expected)
            .unwrap_err()
            .contains("schemaVersion mismatch"));

        let mut unauth = valid.clone();
        unauth.bridge_auth_required = Some(false);
        assert!(verify_bridge_health_payload(&unauth, &expected)
            .unwrap_err()
            .contains("bridgeAuthRequired"));

        let mut wrong_dir = valid;
        wrong_dir.data_dir = Some(other_dir.0.to_string_lossy().into_owned());
        assert!(verify_bridge_health_payload(&wrong_dir, &expected)
            .unwrap_err()
            .contains("dataDir mismatch"));
    }

    #[test]
    fn port_collision_allocates_isolated_ephemeral_port() {
        let occupied = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let occupied_port = occupied.local_addr().unwrap().port();

        let isolated = pick_available_port_from(occupied_port).unwrap();
        assert_ne!(isolated, 0);
        assert_ne!(isolated, occupied_port);
        drop(occupied);
    }

    #[test]
    fn terminate_child_process_kills_spawned_process() {
        let mut child = if cfg!(windows) {
            Command::new("cmd")
                .args(["/C", "ping -n 15 127.0.0.1 >nul"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .unwrap()
        } else {
            Command::new("sleep").arg("15").spawn().unwrap()
        };
        assert!(child.try_wait().unwrap().is_none());
        terminate_child_process(&mut child);
        assert!(child.try_wait().unwrap().is_some());
    }

    #[test]
    fn fetch_bridge_health_sync_parses_loopback_health_response() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let _ = std::io::Read::read(&mut sock, &mut buf);
            let body = r#"{"ok":true,"bridgeVersion":"2.0.0","buildId":"src-1234567890abcdef","runtimeMode":"development","schemaVersion":2,"dataDir":"C:\\Temp","bridgeAuthRequired":true}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = sock.write_all(resp.as_bytes());
        });

        match fetch_bridge_health_sync(port) {
            HealthFetchResult::Ok(payload) => {
                assert_eq!(payload.ok, Some(true));
                assert_eq!(payload.build_id.as_deref(), Some("src-1234567890abcdef"));
                assert_eq!(payload.runtime_mode.as_deref(), Some("development"));
            }
            HealthFetchResult::Retry(err) | HealthFetchResult::Fatal(err) => {
                panic!("expected Ok health payload, got error: {err}");
            }
        }
        handle.join().unwrap();
    }
}
