use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub auth_required: bool,
    pub detail: String,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub install_hint: String,
    pub login_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
    pub is_main: bool,
    pub dirty_summary: Option<String>,
    pub changed_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProject {
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub is_git: bool,
    pub worktrees: Vec<WorktreeInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInspection {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
    pub is_git: bool,
    pub entries: Vec<String>,
    pub projects: Vec<WorkspaceProject>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub discussion_id: String,
    pub round: i64,
    pub agent_id: String,
    pub status: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub id: String,
    pub discussion_id: String,
    pub agent_id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Discussion {
    pub id: String,
    pub project_path: String,
    pub topic: String,
    pub status: String,
    pub agent_ids: Vec<String>,
    pub adopted_proposal_id: Option<String>,
    pub assigned_agent_id: Option<String>,
    pub work_project_path: Option<String>,
    pub work_worktree_path: Option<String>,
    pub work_branch: Option<String>,
    pub mounted_projects: HashMap<String, bool>,
    pub selected_worktrees: HashMap<String, String>,
    pub error: Option<String>,
    pub created_at: String,
    pub turns: Vec<Turn>,
    pub proposals: Vec<Proposal>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionContext {
    pub mounted_projects: HashMap<String, bool>,
    pub selected_worktrees: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartDiscussionRequest {
    pub project_path: String,
    pub topic: String,
    pub agent_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignWorkRequest {
    pub discussion_id: String,
    pub agent_id: String,
    pub project_path: String,
    pub branch: Option<String>,
    pub use_current_worktree: bool,
    pub worktree_path: Option<String>,
}

pub fn agent_name(id: &str) -> &'static str {
    match id {
        "codex" => "Codex",
        "grok" => "Grok Build",
        "dsh" => "DeepSeek Harness",
        "claude" => "Claude Code",
        "gemini" => "Gemini CLI",
        "mock-alpha" => "Mock Alpha",
        "mock-beta" => "Mock Beta",
        "human" => "主持人",
        "hub" => "Hub",
        _ => "Unknown",
    }
}
