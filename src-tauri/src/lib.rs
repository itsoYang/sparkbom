mod adapters;
mod db;
mod error;
mod models;
mod orchestrator;

use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Mutex;

use crate::db::Database;
use crate::models::{
    AgentInfo, AssignWorkRequest, Discussion, DiscussionContext, ProjectInspection, StartDiscussionRequest,
    WorktreeInfo,
};
use crate::orchestrator::SharedDb;

struct AppState {
    db: SharedDb,
}

#[tauri::command]
async fn detect_agents(state: State<'_, AppState>) -> Result<Vec<AgentInfo>, String> {
    let paths = state.db.lock().await.cli_paths().map_err(|err| err.to_string())?;
    adapters::set_cli_overrides(paths);
    Ok(adapters::detect_agents_probed().await)
}

#[tauri::command]
async fn set_agent_path(
    state: State<'_, AppState>,
    agent_id: String,
    path: String,
) -> Result<Vec<AgentInfo>, String> {
    if !matches!(agent_id.as_str(), "codex" | "grok" | "dsh" | "claude" | "gemini") {
        return Err("只能配置已接入的本机编码 CLI 路径".into());
    }
    let trimmed = path.trim();
    if !trimmed.is_empty() && !std::path::Path::new(trimmed).is_file() {
        return Err(format!("找不到 CLI 文件：{trimmed}"));
    }
    #[cfg(unix)]
    if !trimmed.is_empty() {
        use std::os::unix::fs::PermissionsExt;
        let executable = std::fs::metadata(trimmed)
            .map(|meta| meta.permissions().mode() & 0o111 != 0)
            .unwrap_or(false);
        if !executable {
            return Err(format!("CLI 文件不可执行：{trimmed}"));
        }
    }
    {
        let db = state.db.lock().await;
        db.set_cli_path(&agent_id, trimmed).map_err(|err| err.to_string())?;
        let paths = db.cli_paths().map_err(|err| err.to_string())?;
        adapters::set_cli_overrides(paths);
    }
    Ok(adapters::detect_agents_probed().await)
}

#[tauri::command]
fn inspect_project(path: String) -> ProjectInspection {
    adapters::inspect_project(&path)
}

#[tauri::command]
fn start_agent_login(agent_id: String) -> Result<String, String> {
    adapters::start_login(&agent_id).map_err(Into::into)
}

#[tauri::command]
async fn disabled_agents(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.lock().await.enabled_agents().map_err(|err| err.to_string())
}

#[tauri::command]
async fn set_agent_enabled(
    state: State<'_, AppState>,
    agent_id: String,
    enabled: bool,
) -> Result<Vec<String>, String> {
    let db = state.db.lock().await;
    db.set_agent_enabled(&agent_id, enabled).map_err(|err| err.to_string())?;
    db.enabled_agents().map_err(|err| err.to_string())
}

#[tauri::command]
async fn stop_discussion(
    state: State<'_, AppState>,
    discussion_id: String,
) -> Result<Discussion, String> {
    let db = state.db.lock().await;
    let discussion = db.get_discussion(&discussion_id).map_err(|err| err.to_string())?;
    if matches!(discussion.status.as_str(), "proposing" | "critiquing" | "replying" | "working" | "draft") {
        db.set_status(&discussion_id, "awaiting_decision", Some("已停止当前任务"))
            .map_err(|err| err.to_string())?;
        db.add_turn(&discussion_id, 3, "hub", "主持人已停止当前任务。")
            .map_err(|err| err.to_string())?;
    }
    db.get_discussion(&discussion_id).map_err(|err| err.to_string())
}

#[tauri::command]
async fn retry_discussion(
    app: AppHandle,
    state: State<'_, AppState>,
    discussion_id: String,
) -> Result<Discussion, String> {
    let db = state.db.clone();
    let snapshot = db.lock().await.get_discussion(&discussion_id).map_err(|err| err.to_string())?;
    if snapshot.status != "failed" && snapshot.error.is_none() {
        return Ok(snapshot);
    }
    {
        let db = db.lock().await;
        db.set_status(&discussion_id, "draft", None).map_err(|err| err.to_string())?;
    }
    let handle = app.clone();
    let retry_id = discussion_id.clone();
    tokio::spawn(async move {
        if let Err(err) = orchestrator::run_rounds(db.clone(), &retry_id, &|discussion| {
            let _ = handle.emit("discussion-updated", discussion);
        })
        .await
        {
            let db = db.lock().await;
            let _ = db.set_status(&retry_id, "failed", Some(&err.to_string()));
        }
    });
    state
        .db
        .lock()
        .await
        .get_discussion(&discussion_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err(format!("路径不存在：{path}"));
    }
    std::process::Command::new("xdg-open")
        .arg(&path)
        .spawn()
        .map_err(|err| err.to_string())?;
    Ok(())
}

#[tauri::command]
async fn pick_project_dir(app: AppHandle) -> Result<Option<String>, String> {
    let folder = tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
        .await
        .map_err(|err| err.to_string())?;
    Ok(folder.map(|path| path.to_string()))
}

#[tauri::command]
async fn list_discussions(state: State<'_, AppState>) -> Result<Vec<Discussion>, String> {
    state.db.lock().await.list_discussions().map_err(Into::into)
}

#[tauri::command]
async fn start_discussion(
    app: AppHandle,
    state: State<'_, AppState>,
    request: StartDiscussionRequest,
) -> Result<Discussion, String> {
    let db = state.db.clone();
    let handle = app.clone();
    orchestrator::start_discussion(db, request, move |discussion| {
        let _ = handle.emit("discussion-updated", discussion);
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
async fn send_human_message(
    app: AppHandle,
    state: State<'_, AppState>,
    discussion_id: String,
    content: String,
) -> Result<Discussion, String> {
    let discussion = state
        .db
        .lock()
        .await
        .add_human_message(&discussion_id, &content)
        .map_err(|err| err.to_string())?;
    let _ = app.emit("discussion-updated", &discussion);
    let db = state.db.clone();
    let handle = app.clone();
    let message = content.trim().to_string();
    orchestrator::reply_to_human(db.clone(), &discussion_id, &message, move |next| {
        let _ = handle.emit("discussion-updated", next);
    })
    .await
    .map_err(|err| err.to_string())?;
    let latest = db
        .lock()
        .await
        .get_discussion(&discussion_id)
        .map_err(|err| err.to_string())?;
    Ok(latest)
}

#[tauri::command]
async fn adopt_proposal(
    state: State<'_, AppState>,
    discussion_id: String,
    proposal_id: String,
) -> Result<Discussion, String> {
    state
        .db
        .lock()
        .await
        .adopt(&discussion_id, &proposal_id)
        .map_err(Into::into)
}

#[tauri::command]
fn create_worktree(project_path: String, branch: String) -> Result<WorktreeInfo, String> {
    adapters::create_worktree(&project_path, &branch).map_err(Into::into)
}

#[tauri::command]
fn worktree_diff(worktree_path: String) -> Result<String, String> {
    adapters::worktree_diff(&worktree_path).map_err(Into::into)
}

#[tauri::command]
async fn set_discussion_context(
    state: State<'_, AppState>,
    discussion_id: String,
    context: DiscussionContext,
) -> Result<Discussion, String> {
    state
        .db
        .lock()
        .await
        .set_discussion_context(&discussion_id, &context)
        .map_err(Into::into)
}

#[tauri::command]
async fn assign_work(
    app: AppHandle,
    state: State<'_, AppState>,
    request: AssignWorkRequest,
) -> Result<Discussion, String> {
    let db = state.db.clone();
    let handle = app.clone();
    orchestrator::assign_work(db, request, move |discussion| {
        let _ = handle.emit("discussion-updated", discussion);
    })
    .await
    .map_err(Into::into)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().map_err(|err| err.to_string())?;
            std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
            let db = Database::open(&dir.join("sparkbom.sqlite")).map_err(|err| err.to_string())?;
            if let Ok(paths) = db.cli_paths() {
                adapters::set_cli_overrides(paths);
            }
            app.manage(AppState {
                db: Arc::new(Mutex::new(db)),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_agents,
            set_agent_path,
            start_agent_login,
            disabled_agents,
            set_agent_enabled,
            open_path,
            stop_discussion,
            retry_discussion,
            inspect_project,
            pick_project_dir,
            list_discussions,
            start_discussion,
            send_human_message,
            adopt_proposal,
            create_worktree,
            worktree_diff,
            set_discussion_context,
            assign_work
        ])
        .run(tauri::generate_context!())
        .expect("error while running SparkBom");
}
