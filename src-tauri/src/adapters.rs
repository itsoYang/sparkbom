use std::env;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;
use tokio::time::timeout;

use crate::error::{Result, SparkError};
use crate::models::{agent_name, AgentInfo, ProjectInspection};

pub fn detect_agents() -> Vec<AgentInfo> {
    vec![
        detect_cli("codex", "Codex", "codex"),
        detect_cli("grok", "Grok Build", "grok"),
        detect_cli("dsh", "DeepSeek Harness", "dsh"),
        AgentInfo {
            id: "mock-alpha".into(),
            name: "Mock Alpha".into(),
            available: true,
            detail: "没有本机 CLI 时用来跑通讨论".into(),
        },
        AgentInfo {
            id: "mock-beta".into(),
            name: "Mock Beta".into(),
            available: true,
            detail: "第二个模拟 Agent，用来交叉验证".into(),
        },
    ]
}

pub fn inspect_project(path: &str) -> ProjectInspection {
    let project = PathBuf::from(path);
    let mut entries = Vec::new();
    if let Ok(read) = std::fs::read_dir(&project) {
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == ".git" || name == "node_modules" || name == "dist" || name == "target" {
                continue;
            }
            entries.push(name);
        }
    }
    entries.sort();
    entries.truncate(20);
    ProjectInspection {
        path: path.to_string(),
        exists: project.exists(),
        is_dir: project.is_dir(),
        is_git: project.join(".git").exists(),
        entries,
    }
}

pub async fn run_agent(agent_id: &str, project_path: &Path, prompt: &str) -> Result<String> {
    if agent_id.starts_with("mock-") {
        return Ok(run_mock(agent_id, project_path, prompt));
    }

    let (program, args) = command_for(agent_id, project_path, prompt)?;
    let output = timeout(
        Duration::from_secs(180),
        Command::new(&program)
            .args(&args)
            .current_dir(project_path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .env("PATH", augmented_path())
            .output(),
    )
    .await
    .map_err(|_| SparkError::msg(format!("{agent_id} 超时未返回")))?
    .map_err(|err| SparkError::msg(format!("无法启动 {agent_id}：{err}")))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return Err(SparkError::msg(format!("{agent_id} 失败：{detail}")));
    }
    if stdout.is_empty() {
        return Err(SparkError::msg(format!("{agent_id} 没有返回内容")));
    }
    Ok(stdout)
}

fn command_for(agent_id: &str, project_path: &Path, prompt: &str) -> Result<(PathBuf, Vec<String>)> {
    match agent_id {
        "codex" => Ok((
            resolve_cli("codex").ok_or_else(|| SparkError::msg("未找到 Codex CLI"))?,
            vec![
                "exec".into(),
                "--sandbox".into(),
                "read-only".into(),
                "-C".into(),
                project_path.display().to_string(),
                prompt.into(),
            ],
        )),
        "grok" => Ok((
            resolve_cli("grok").ok_or_else(|| SparkError::msg("未找到 Grok Build CLI"))?,
            vec![
                "--cwd".into(),
                project_path.display().to_string(),
                "--sandbox".into(),
                "read-only".into(),
                "--tools".into(),
                "read_file,grep,list_dir".into(),
                "-p".into(),
                prompt.into(),
            ],
        )),
        "dsh" => Ok((
            resolve_cli("dsh").ok_or_else(|| SparkError::msg("未找到 DeepSeek Harness CLI"))?,
            vec![
                "--profile".into(),
                "headless".into(),
                "--approval-policy".into(),
                "never".into(),
                prompt.into(),
            ],
        )),
        other => Err(SparkError::msg(format!("未知 Agent：{other}"))),
    }
}

fn run_mock(agent_id: &str, project_path: &Path, prompt: &str) -> String {
    let files = inspect_project(&project_path.display().to_string()).entries;
    let cited = files.first().cloned().unwrap_or_else(|| "README.md".into());
    if prompt.contains("回复主持人") {
        let question = prompt
            .split("主持人刚说：")
            .nth(1)
            .and_then(|rest| rest.lines().next())
            .unwrap_or("这个问题")
            .trim();
        format!(
            "{} 回复：已只读核对 {}。关于「{}」，建议先确认入口和影响范围，再决定是否采纳现有方案。",
            agent_name(agent_id),
            cited,
            question
        )
    } else if prompt.contains("交叉验证") {
        format!(
            "{} 挑错：其他方案如果没引用 {}，证据不足。讨论期必须保持只读。",
            agent_name(agent_id),
            cited
        )
    } else {
        format!(
            "{} 方案：先只读核对 {}，再给出迭代步骤和风险。",
            agent_name(agent_id),
            cited
        )
    }
}

fn detect_cli(id: &str, name: &str, bin: &str) -> AgentInfo {
    match resolve_cli(bin) {
        Some(path) => AgentInfo {
            id: id.into(),
            name: name.into(),
            available: true,
            detail: format!("已找到 {}", path.display()),
        },
        None => AgentInfo {
            id: id.into(),
            name: name.into(),
            available: false,
            detail: format!("未找到 {bin}"),
        },
    }
}

fn resolve_cli(bin: &str) -> Option<PathBuf> {
    for dir in env::split_paths(&augmented_path()) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn augmented_path() -> std::ffi::OsString {
    let mut paths: Vec<PathBuf> = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect())
        .unwrap_or_default();
    for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/tmp/sparkbom-demo-stubs"] {
        paths.push(PathBuf::from(extra));
    }
    if let Some(home) = env::var_os("HOME") {
        let home = PathBuf::from(home);
        paths.push(home.join(".local/bin"));
        paths.push(home.join(".grok/bin"));
    }
    env::join_paths(paths).unwrap_or_else(|_| env::var_os("PATH").unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[tokio::test]
    async fn mock_agent_cites_project_files() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("README.md"), "demo").unwrap();
        let text = run_agent("mock-alpha", dir.path(), "独立方案").await.unwrap();
        assert!(text.contains("README.md"));
        let critique = run_agent("mock-beta", dir.path(), "交叉验证").await.unwrap();
        assert!(critique.contains("挑错"));
        let reply = run_agent("mock-alpha", dir.path(), "回复主持人\n主持人刚说：先确认导出入口\n请作答")
            .await
            .unwrap();
        assert!(reply.contains("导出入口"));
        assert!(reply.contains("README.md"));
    }
}
