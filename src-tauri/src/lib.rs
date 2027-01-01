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
use crate::models::{AgentInfo, Discussion, ProjectInspection, StartDiscussionRequest};
use crate::orchestrator::SharedDb;

struct AppState {
    db: SharedDb,
}

#[tauri::command]
fn detect_agents() -> Vec<AgentInfo> {
    adapters::detect_agents()
}

#[tauri::command]
fn inspect_project(path: String) -> ProjectInspection {
    adapters::inspect_project(&path)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().map_err(|err| err.to_string())?;
            std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
            let db = Database::open(&dir.join("sparkbom.sqlite")).map_err(|err| err.to_string())?;
            app.manage(AppState {
                db: Arc::new(Mutex::new(db)),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detect_agents,
            inspect_project,
            pick_project_dir,
            list_discussions,
            start_discussion,
            send_human_message,
            adopt_proposal
        ])
        .run(tauri::generate_context!())
        .expect("error while running SparkBom");
}
