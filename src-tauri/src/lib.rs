#![cfg_attr(not(debug_assertions), allow(unused))]

use std::{
    fs::{self, OpenOptions},
    io::Write,
    net::{SocketAddr, TcpStream},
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
const SETUP_WINDOW: &str = "setup";
const MAIN_WINDOW: &str = "main";
const AUTH_WINDOW: &str = "auth";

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
    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("nyrplay"));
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

fn spawn_backend(app: &AppHandle) -> Option<Child> {
    if std::env::var("NYRPLAY_DISABLE_BACKEND").ok().as_deref() == Some("1") {
        log(app, "backend spawn disabled by NYRPLAY_DISABLE_BACKEND");
        return None;
    }
    if bridge_is_reachable() {
        log(app, "existing bridge detected on 127.0.0.1:8797");
        return None;
    }

    let paths = shell_paths(app);
    let mut envs: Vec<(String, String)> = vec![
        ("NYRPLAY_QUIET".into(), "1".into()),
        ("NYRPLAY_VERSION".into(), app.package_info().version.to_string()),
        ("NYRPLAY_DATA_DIR".into(), paths.data_dir.to_string_lossy().into_owned()),
    ];
    if let Some(manifest) = update_manifest(app) {
        envs.push((
            "NYRPLAY_UPDATE_MANIFEST".into(),
            manifest.to_string_lossy().into_owned(),
        ));
    }

    if let Some(binary) = bundled_backend(app) {
        let mut command = Command::new(&binary);
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_command(&mut command, &envs);
        match command.spawn() {
            Ok(child) => {
                log(app, &format!("spawned bundled bridge at {}", binary.display()));
                return Some(child);
            }
            Err(error) => log(
                app,
                &format!("failed to spawn bundled bridge {}: {error}", binary.display()),
            ),
        }
    }

    let project_root = paths.project_root?;
    let venv_python = project_root.join(if cfg!(windows) {
        ".venv/Scripts/python.exe"
    } else {
        ".venv/bin/python"
    });
    let python = std::env::var("NYRPLAY_PYTHON")
        .ok()
        .map(PathBuf::from)
        .or_else(|| venv_python.is_file().then_some(venv_python))
        .or_else(|| {
            let fallback = if cfg!(windows) { "python" } else { "python3" };
            Some(PathBuf::from(fallback))
        });

    let python = python?;
    let backend_dir = project_root.join("backend");
    if !backend_dir.is_dir() {
        log(app, "backend folder is missing; bridge was not started");
        return None;
    }
    envs.push((
        "PYTHONPATH".into(),
        backend_dir.to_string_lossy().into_owned(),
    ));

    let mut command = Command::new(&python);
    command
        .args(["-m", "nyrplay_bridge.main"])
        .current_dir(&project_root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    configure_command(&mut command, &envs);
    match command.spawn() {
        Ok(child) => {
            log(
                app,
                &format!("spawned development bridge with {}", python.display()),
            );
            Some(child)
        }
        Err(error) => {
            log(
                app,
                &format!("failed to spawn development bridge {}: {error}", python.display()),
            );
            None
        }
    }
}

fn stop_backend(app: &AppHandle) {
    if let Some(mut child) = app.state::<BackendProcess>().0.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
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
        .transparent(true)
        .maximized(true)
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
    let _ = main.maximize();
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
    window.close().map_err(|error| error.to_string())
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

/// Classify a track into category (official, slowed_reverb, speedrun, trending_tiktok, other)
#[tauri::command]
async fn classify_track(
    app: AppHandle,
    state: State<'_, AIServiceState>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_sec: Option<u32>,
) -> Result<TrackCategory, String> {
    if state.config.gemini_api_key.is_empty() {
        return Err("Gemini API key not configured".to_string());
    }

    let category = classify_track_fn(
        &state.config,
        &state.client,
        &title,
        &artist,
        album.as_deref(),
        duration_sec,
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
) -> Result<Vec<RecommendationResult>, String> {
    if state.config.gemini_api_key.is_empty() {
        return Err("Gemini API key not configured".to_string());
    }

    let recommendations = get_recommendations_fn(
        &state.config,
        &state.client,
        &user_tracks,
        &favorite_genres,
        &favorite_artists,
        &recent_plays,
        limit.unwrap_or(10),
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

    // Validate username
    state.username_registry.claim(&username)?;

    // Decode base64 image
    let image_data = general_purpose::STANDARD
        .decode(&image_base64)
        .map_err(|e| format!("Invalid base64 image: {}", e))?;

    // Upload to ImageKit
    let response = imagekit::upload_profile_photo(
        &state.config,
        &state.client,
        &username,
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
    // Initialize AI service config from environment
    let ai_config = AIServiceConfig::from_env().unwrap_or_else(|e| {
        eprintln!("[nyrplay] Warning: AI service config not fully loaded: {}", e);
        AIServiceConfig {
            gemini_api_key: String::new(),
            imagekit_public_key: String::new(),
            imagekit_private_key: String::new(),
            imagekit_url_endpoint: String::new(),
        }
    });

    let ai_state = AIServiceState {
        config: ai_config,
        client: reqwest::Client::new(),
        username_registry: UsernameRegistry::new(),
    };

    tauri::Builder::default()
        .manage(BackendProcess(Mutex::new(None)))
        .manage(ai_state)
        .setup(|app| {
            let handle = app.handle().clone();
            let child = spawn_backend(&handle);
            *app.state::<BackendProcess>().0.lock().unwrap() = child;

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
            open_auth_window,
            close_auth_window,
            open_external,
            backend_ready,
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
