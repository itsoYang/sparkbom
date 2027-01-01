use std::env;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;
use tokio::time::timeout;

use crate::error::{Result, SparkError};
use crate::models::{agent_name, AgentInfo, ProjectInspection, WorkspaceProject, WorktreeInfo};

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
            if skip_entry(&name) {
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
        is_git: is_git_root(&project),
        entries,
        projects: discover_projects(&project),
    }
}

fn skip_entry(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "dist" || name == "target"
}

fn is_git_root(path: &Path) -> bool {
    path.join(".git").exists()
}

fn is_linked_worktree(path: &Path) -> bool {
    path.join(".git").is_file()
}

fn looks_like_project(path: &Path) -> bool {
    is_git_root(path)
        || path.join("package.json").is_file()
        || path.join("Cargo.toml").is_file()
        || path.join("go.mod").is_file()
        || path.join("pyproject.toml").is_file()
        || path.join("pom.xml").is_file()
        || path.join("composer.json").is_file()
}

fn discover_projects(workspace: &Path) -> Vec<WorkspaceProject> {
    if !workspace.is_dir() {
        return Vec::new();
    }
    let mut projects = Vec::new();
    if let Ok(read) = std::fs::read_dir(workspace) {
        for entry in read.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if !path.is_dir() || skip_entry(&name) || is_linked_worktree(&path) || !looks_like_project(&path) {
                continue;
            }
            projects.push(build_project(workspace, &path));
        }
    }
    if projects.is_empty() {
        projects.push(build_project(workspace, workspace));
    }
    projects.sort_by(|left, right| left.name.cmp(&right.name));
    projects
}

fn build_project(workspace: &Path, project: &Path) -> WorkspaceProject {
    let name = project
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| project.display().to_string());
    let relative_path = project
        .strip_prefix(workspace)
        .ok()
        .map(|value| {
            let text = value.display().to_string();
            if text.is_empty() {
                ".".into()
            } else {
                text
            }
        })
        .unwrap_or_else(|| project.display().to_string());
    WorkspaceProject {
        name,
        path: project.display().to_string(),
        relative_path,
        is_git: is_git_root(project),
        worktrees: list_worktrees(project),
    }
}

fn list_worktrees(project: &Path) -> Vec<WorktreeInfo> {
    if is_git_root(project) {
        if let Ok(output) = std::process::Command::new("git")
            .args(["-C", &project.display().to_string(), "worktree", "list", "--porcelain"])
            .output()
        {
            if output.status.success() {
                let parsed = parse_worktrees(&String::from_utf8_lossy(&output.stdout), project);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
    }
    vec![WorktreeInfo {
        path: project.display().to_string(),
        branch: if is_git_root(project) { "HEAD".into() } else { "local".into() },
        head: current_head(project),
        is_main: true,
    }]
}

fn parse_worktrees(output: &str, project: &Path) -> Vec<WorktreeInfo> {
    let mut worktrees = Vec::new();
    let mut path = String::new();
    let mut head = String::from("—");
    let mut branch = String::from("HEAD");
    let flush = |worktrees: &mut Vec<WorktreeInfo>, path: &str, head: &str, branch: &str, project: &Path| {
        if path.is_empty() {
            return;
        }
        worktrees.push(WorktreeInfo {
            path: path.to_string(),
            branch: branch.to_string(),
            head: shorten_head(head),
            is_main: Path::new(path) == project,
        });
    };
    for line in output.lines() {
        if let Some(value) = line.strip_prefix("worktree ") {
            flush(&mut worktrees, &path, &head, &branch, project);
            path = value.to_string();
            head = "—".into();
            branch = "HEAD".into();
        } else if let Some(value) = line.strip_prefix("HEAD ") {
            head = value.to_string();
        } else if let Some(value) = line.strip_prefix("branch ") {
            branch = value.trim_start_matches("refs/heads/").to_string();
        } else if line.trim() == "detached" {
            branch = "detached".into();
        }
    }
    flush(&mut worktrees, &path, &head, &branch, project);
    worktrees
}

fn current_head(project: &Path) -> String {
    if !is_git_root(project) {
        return "—".into();
    }
    std::process::Command::new("git")
        .args(["-C", &project.display().to_string(), "rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "HEAD".into())
}

fn shorten_head(head: &str) -> String {
    head.chars().take(7).collect()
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

    #[test]
    fn discovers_multiple_projects_in_a_workspace() {
        let workspace = tempdir().unwrap();
        let alpha = workspace.path().join("alpha");
        let beta = workspace.path().join("beta");
        fs::create_dir_all(&alpha).unwrap();
        fs::create_dir_all(&beta).unwrap();
        fs::write(alpha.join("package.json"), "{}").unwrap();
        fs::write(beta.join("Cargo.toml"), "[package]\nname='beta'\n").unwrap();
        fs::create_dir_all(workspace.path().join("notes")).unwrap();

        let inspection = inspect_project(&workspace.path().display().to_string());
        let names = inspection.projects.iter().map(|item| item.name.as_str()).collect::<Vec<_>>();
        assert_eq!(names, vec!["alpha", "beta"]);
        assert_eq!(inspection.projects[0].relative_path, "alpha");
        assert!(!inspection.projects[0].worktrees.is_empty());
    }

    #[test]
    fn treats_a_single_project_directory_as_one_project() {
        let project = tempdir().unwrap();
        fs::write(project.path().join("package.json"), "{}").unwrap();
        fs::create_dir_all(project.path().join("src")).unwrap();
        let inspection = inspect_project(&project.path().display().to_string());
        assert_eq!(inspection.projects.len(), 1);
        assert_eq!(inspection.projects[0].relative_path, ".");
    }

    #[test]
    fn skips_linked_worktree_folders_when_discovering_projects() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("api");
        fs::create_dir_all(&project).unwrap();
        let init = std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(&project)
            .output()
            .unwrap();
        assert!(init.status.success());
        let _ = std::process::Command::new("git")
            .args(["config", "user.email", "sparkbom@example.com"])
            .current_dir(&project)
            .output();
        let _ = std::process::Command::new("git")
            .args(["config", "user.name", "SparkBom"])
            .current_dir(&project)
            .output();
        fs::write(project.join("README.md"), "api").unwrap();
        assert!(std::process::Command::new("git")
            .args(["add", "README.md"])
            .current_dir(&project)
            .output()
            .unwrap()
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["commit", "-m", "init"])
            .current_dir(&project)
            .output()
            .unwrap()
            .status
            .success());
        let extra = workspace.path().join("api-feat");
        assert!(std::process::Command::new("git")
            .args(["worktree", "add", extra.to_str().unwrap(), "-b", "feat"])
            .current_dir(&project)
            .output()
            .unwrap()
            .status
            .success());
        fs::create_dir_all(workspace.path().join("web")).unwrap();
        fs::write(workspace.path().join("web").join("package.json"), "{}").unwrap();

        let inspection = inspect_project(&workspace.path().display().to_string());
        let names = inspection.projects.iter().map(|item| item.name.as_str()).collect::<Vec<_>>();
        assert_eq!(names, vec!["api", "web"]);
        assert_eq!(inspection.projects[0].worktrees.len(), 2);
    }

    #[test]
    fn lists_git_worktrees_for_a_project() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("app");
        fs::create_dir_all(&project).unwrap();
        let init = std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(&project)
            .output()
            .unwrap();
        assert!(init.status.success());
        let _ = std::process::Command::new("git")
            .args(["config", "user.email", "sparkbom@example.com"])
            .current_dir(&project)
            .output();
        let _ = std::process::Command::new("git")
            .args(["config", "user.name", "SparkBom"])
            .current_dir(&project)
            .output();
        fs::write(project.join("README.md"), "app").unwrap();
        let commit = std::process::Command::new("git")
            .args(["add", "README.md"])
            .current_dir(&project)
            .output()
            .unwrap();
        assert!(commit.status.success());
        let commit = std::process::Command::new("git")
            .args(["commit", "-m", "init"])
            .current_dir(&project)
            .output()
            .unwrap();
        assert!(commit.status.success());
        let extra = workspace.path().join("app-feat");
        let added = std::process::Command::new("git")
            .args(["worktree", "add", extra.to_str().unwrap(), "-b", "feat"])
            .current_dir(&project)
            .output()
            .unwrap();
        assert!(added.status.success(), "{}", String::from_utf8_lossy(&added.stderr));

        let inspection = inspect_project(&workspace.path().display().to_string());
        assert_eq!(inspection.projects.len(), 1);
        let branches = inspection.projects[0]
            .worktrees
            .iter()
            .map(|item| item.branch.as_str())
            .collect::<Vec<_>>();
        assert!(branches.contains(&"main"));
        assert!(branches.contains(&"feat"));
    }
}
