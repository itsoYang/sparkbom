use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use tokio::process::Command;
use tokio::time::timeout;

use crate::error::{Result, SparkError};
use crate::models::{agent_name, AgentInfo, ProjectInspection, WorkspaceProject, WorktreeInfo};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum AgentMode {
    Discuss,
    Work,
}

fn cli_overrides() -> &'static Mutex<HashMap<String, String>> {
    static OVERRIDES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    OVERRIDES.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn set_cli_overrides(paths: HashMap<String, String>) {
    if let Ok(mut current) = cli_overrides().lock() {
        *current = paths;
    }
}

pub fn detect_agents() -> Vec<AgentInfo> {
    vec![
        detect_cli("codex", "Codex", "codex"),
        detect_cli("grok", "Grok Build", "grok"),
        detect_cli("dsh", "DeepSeek Harness", "dsh"),
        detect_cli("claude", "Claude Code", "claude"),
        detect_cli("gemini", "Gemini CLI", "gemini"),
        mock_agent("mock-alpha", "Mock Alpha", "没有本机 CLI 时用来跑通讨论"),
        mock_agent("mock-beta", "Mock Beta", "第二个模拟 Agent，用来交叉验证"),
    ]
}

pub async fn detect_agents_probed() -> Vec<AgentInfo> {
    let mut agents = detect_agents();
    for agent in &mut agents {
        if agent.id.starts_with("mock-") {
            continue;
        }
        let Some(path) = agent.binary_path.clone() else {
            continue;
        };
        agent.version = probe_version(&path).await;
        match probe_auth(&agent.id, &path).await {
            AuthState::Ready => {
                agent.available = true;
                agent.auth_required = false;
                agent.detail = format!("已登录 · {}", path);
            }
            AuthState::Required => {
                agent.available = false;
                agent.auth_required = true;
                agent.detail = "已安装，但还没有登录".into();
            }
            AuthState::Unknown => {
                agent.available = true;
                agent.auth_required = false;
                agent.detail = format!("已找到 {path}，登录态未能确认");
            }
        }
    }
    agents
}

fn mock_agent(id: &str, name: &str, detail: &str) -> AgentInfo {
    AgentInfo {
        id: id.into(),
        name: name.into(),
        available: true,
        auth_required: false,
        detail: detail.into(),
        binary_path: None,
        version: None,
        install_hint: String::new(),
        login_hint: String::new(),
    }
}

pub fn install_hint(agent_id: &str) -> &'static str {
    match agent_id {
        "codex" => "安装 Codex CLI：npm install -g @openai/codex\n或：curl -fsSL https://chatgpt.com/codex/install.sh | sh\n装好后运行 codex login。",
        "grok" => "安装 Grok Build CLI：curl -fsSL https://x.ai/cli/unified/install.sh | bash\n装好后运行 grok login。",
        "dsh" => "安装 DeepSeek Harness CLI：npm install -g @deepseek-ai/dsh\n需要 Node.js 22.19+。装好后配置 DeepSeek 账号或 API Key。",
        "claude" => "安装 Claude Code：npm install -g @anthropic-ai/claude-code\n装好后运行 claude auth login。",
        "gemini" => "安装 Gemini CLI：npm install -g @google/gemini-cli\n装好后运行 gemini，并选择登录方式。",
        _ => "",
    }
}

pub fn login_hint(agent_id: &str) -> &'static str {
    match agent_id {
        "codex" => "运行 codex login，按浏览器提示完成登录。无浏览器时用 codex login --device-auth。",
        "grok" => "运行 grok login。无浏览器时用 grok login --device-auth。",
        "dsh" => "运行 dsh，登录 DeepSeek 账号，或配置 DEEPSEEK_API_KEY。",
        "claude" => "运行 claude auth login，按提示完成登录。",
        "gemini" => "运行 gemini，选择 Login with Google 或配置 GEMINI_API_KEY。",
        _ => "",
    }
}

pub fn start_login(agent_id: &str) -> Result<String> {
    let bin = match agent_id {
        "codex" | "grok" | "dsh" | "claude" | "gemini" => agent_id,
        _ => return Err(SparkError::msg("这个 Agent 不需要登录")),
    };
    let program = resolve_cli(bin).ok_or_else(|| SparkError::msg(format!("未找到 {bin} CLI")))?;
    let args: &[&str] = match agent_id {
        "codex" => &["login"],
        "grok" => &["login"],
        "claude" => &["auth", "login"],
        "gemini" => &[],
        "dsh" => &[],
        _ => &[],
    };
    std::process::Command::new(&program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| SparkError::msg(format!("无法启动登录：{err}")))?;
    Ok(login_hint(agent_id).into())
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
    let (dirty_summary, changed_files) = worktree_changes(project, project);
    vec![WorktreeInfo {
        path: project.display().to_string(),
        branch: if is_git_root(project) { "HEAD".into() } else { "local".into() },
        head: current_head(project),
        is_main: true,
        dirty_summary,
        changed_files,
    }]
}

fn worktree_changes(worktree: &Path, project: &Path) -> (Option<String>, Vec<String>) {
    if !worktree.is_dir() || !is_git_root(worktree) {
        return (None, Vec::new());
    }
    let mut files = Vec::new();
    if let Ok(output) = std::process::Command::new("git")
        .args(["-C", &worktree.display().to_string(), "status", "--porcelain"])
        .output()
    {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                let path = line.get(3..).unwrap_or(line).trim();
                if !path.is_empty() {
                    files.push(path.to_string());
                }
            }
        }
    }
    let base = if git_ok(project, &["show-ref", "--verify", "--quiet", "refs/heads/main"]) {
        "main"
    } else {
        "HEAD"
    };
    if let Ok(output) = std::process::Command::new("git")
        .args([
            "-C",
            &worktree.display().to_string(),
            "diff",
            "--name-only",
            &format!("{base}...HEAD"),
        ])
        .output()
    {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                let path = line.trim();
                if !path.is_empty() && !files.iter().any(|item| item == path) {
                    files.push(path.to_string());
                }
            }
        }
    }
    files.truncate(12);
    let summary = if files.is_empty() {
        Some("干净".into())
    } else {
        Some(format!("{} 个改动", files.len()))
    };
    (summary, files)
}

pub fn worktree_diff(worktree_path: &str) -> Result<String> {
    let worktree = PathBuf::from(worktree_path);
    if !worktree.is_dir() || !is_git_root(&worktree) {
        return Err(SparkError::msg("只有 Git Worktree 才能查看差异"));
    }
    let project = worktree.as_path();
    let base = if git_ok(project, &["show-ref", "--verify", "--quiet", "refs/heads/main"]) {
        "main"
    } else {
        "HEAD"
    };
    let committed = git_stdout(
        &worktree,
        &["diff", "--stat", "--patch", &format!("{base}...HEAD")],
    );
    let unstaged = git_stdout(&worktree, &["diff", "--stat", "--patch"]);
    let staged = git_stdout(&worktree, &["diff", "--cached", "--stat", "--patch"]);
    let untracked = git_stdout(&worktree, &["ls-files", "--others", "--exclude-standard"]);
    let mut sections = Vec::new();
    if !committed.trim().is_empty() {
        sections.push(format!("相对 {base} 的提交差异\n{committed}"));
    }
    if !staged.trim().is_empty() {
        sections.push(format!("已暂存改动\n{staged}"));
    }
    if !unstaged.trim().is_empty() {
        sections.push(format!("未提交改动\n{unstaged}"));
    }
    if !untracked.trim().is_empty() {
        sections.push(format!("未跟踪文件\n{untracked}"));
    }
    if sections.is_empty() {
        return Ok("这个 Worktree 相对主分支没有改动。".into());
    }
    let mut text = sections.join("\n\n");
    const LIMIT: usize = 12_000;
    if text.len() > LIMIT {
        text.truncate(LIMIT);
        text.push_str("\n…差异过长，已截断。");
    }
    Ok(text)
}

fn git_stdout(worktree: &Path, args: &[&str]) -> String {
    std::process::Command::new("git")
        .args(args)
        .current_dir(worktree)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .unwrap_or_default()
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
        let (dirty_summary, changed_files) = worktree_changes(Path::new(path), project);
        worktrees.push(WorktreeInfo {
            path: path.to_string(),
            branch: branch.to_string(),
            head: shorten_head(head),
            is_main: Path::new(path) == project,
            dirty_summary,
            changed_files,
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

pub fn sanitize_branch(branch: &str) -> Result<String> {
    let trimmed = branch.trim().trim_matches('/');
    if trimmed.is_empty() {
        return Err(SparkError::msg("请填写 Worktree 分支名"));
    }
    if trimmed.contains("..") || trimmed.starts_with('-') || trimmed.contains(' ') {
        return Err(SparkError::msg("分支名不合法"));
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '/' | '.'))
    {
        return Err(SparkError::msg("分支名只能包含字母、数字、点、斜杠、下划线和短横线"));
    }
    Ok(trimmed.to_string())
}

pub fn default_work_branch(topic: &str) -> String {
    let slug = topic
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .split('-')
        .filter(|part| !part.is_empty())
        .take(4)
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        "sparkbom/work".into()
    } else {
        format!("sparkbom/{slug}")
    }
}

pub fn create_worktree(project_path: &str, branch: &str) -> Result<WorktreeInfo> {
    let project = PathBuf::from(project_path);
    if !is_git_root(&project) {
        return Err(SparkError::msg("只有 Git 项目才能开 Worktree"));
    }
    let branch = sanitize_branch(branch)?;
    let existing = list_worktrees(&project);
    if let Some(found) = existing.iter().find(|item| item.branch == branch) {
        return Ok(found.clone());
    }

    let parent = project.parent().unwrap_or(project.as_path());
    let folder = format!(
        "{}-{}",
        project
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| "project".into()),
        branch.replace('/', "-")
    );
    let worktree_path = parent.join(folder);
    if worktree_path.exists() {
        return Err(SparkError::msg(format!(
            "Worktree 目录已存在：{}",
            worktree_path.display()
        )));
    }

    let branch_exists = git_ok(&project, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")]);
    let mut args = vec!["worktree".to_string(), "add".to_string()];
    if !branch_exists {
        args.push("-b".into());
        args.push(branch.clone());
    }
    args.push(worktree_path.display().to_string());
    if branch_exists {
        args.push(branch.clone());
    }
    let output = std::process::Command::new("git")
        .args(&args)
        .current_dir(&project)
        .output()?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(SparkError::msg(format!("无法创建 Worktree：{detail}")));
    }

    list_worktrees(&project)
        .into_iter()
        .find(|item| item.path == worktree_path.display().to_string() || item.branch == branch)
        .ok_or_else(|| SparkError::msg("Worktree 已创建，但未能读取列表"))
}

fn git_ok(project: &Path, args: &[&str]) -> bool {
    std::process::Command::new("git")
        .args(args)
        .current_dir(project)
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

pub async fn run_agent(agent_id: &str, project_path: &Path, prompt: &str) -> Result<String> {
    run_agent_mode(agent_id, project_path, prompt, AgentMode::Discuss).await
}

pub async fn run_agent_mode(
    agent_id: &str,
    project_path: &Path,
    prompt: &str,
    mode: AgentMode,
) -> Result<String> {
    if agent_id.starts_with("mock-") {
        return run_mock(agent_id, project_path, prompt, mode);
    }

    let (program, args) = command_for(agent_id, project_path, prompt, mode)?;
    let timeout_secs = if mode == AgentMode::Work { 300 } else { 180 };
    let output = timeout(
        Duration::from_secs(timeout_secs),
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

fn command_for(
    agent_id: &str,
    project_path: &Path,
    prompt: &str,
    mode: AgentMode,
) -> Result<(PathBuf, Vec<String>)> {
    match agent_id {
        "codex" => Ok((
            resolve_cli("codex").ok_or_else(|| SparkError::msg("未找到 Codex CLI"))?,
            vec![
                "exec".into(),
                "--sandbox".into(),
                if mode == AgentMode::Work {
                    "workspace-write".into()
                } else {
                    "read-only".into()
                },
                "-C".into(),
                project_path.display().to_string(),
                prompt.into(),
            ],
        )),
        "grok" => {
            let mut args = vec![
                "--cwd".into(),
                project_path.display().to_string(),
                "--sandbox".into(),
                if mode == AgentMode::Work {
                    "workspace".into()
                } else {
                    "read-only".into()
                },
            ];
            if mode == AgentMode::Discuss {
                args.push("--tools".into());
                args.push("read_file,grep,list_dir".into());
            }
            args.push("-p".into());
            args.push(prompt.into());
            Ok((
                resolve_cli("grok").ok_or_else(|| SparkError::msg("未找到 Grok Build CLI"))?,
                args,
            ))
        }
        "dsh" => Ok((
            resolve_cli("dsh").ok_or_else(|| SparkError::msg("未找到 DeepSeek Harness CLI"))?,
            vec![
                "--profile".into(),
                "headless".into(),
                "--permission-mode".into(),
                if mode == AgentMode::Work {
                    "workspace-write".into()
                } else {
                    "read-only".into()
                },
                "--approval-policy".into(),
                "never".into(),
                prompt.into(),
            ],
        )),
        "claude" => {
            let mut args = vec!["-p".into(), prompt.into()];
            if mode == AgentMode::Discuss {
                args.push("--permission-mode".into());
                args.push("plan".into());
                args.push("--allowedTools".into());
                args.push("Read,Grep,Glob".into());
            } else {
                args.push("--permission-mode".into());
                args.push("acceptEdits".into());
            }
            Ok((
                resolve_cli("claude").ok_or_else(|| SparkError::msg("未找到 Claude Code CLI"))?,
                args,
            ))
        }
        "gemini" => {
            let mut args = vec!["-p".into(), prompt.into()];
            if mode == AgentMode::Work {
                args.push("--approval-mode".into());
                args.push("auto_edit".into());
            }
            Ok((
                resolve_cli("gemini").ok_or_else(|| SparkError::msg("未找到 Gemini CLI"))?,
                args,
            ))
        }
        other => Err(SparkError::msg(format!("未知 Agent：{other}"))),
    }
}

fn run_mock(agent_id: &str, project_path: &Path, prompt: &str, mode: AgentMode) -> Result<String> {
    let files = inspect_project(&project_path.display().to_string()).entries;
    let cited = files.first().cloned().unwrap_or_else(|| "README.md".into());
    if mode == AgentMode::Work {
        let note = format!(
            "{} 已在 {} 开工。\n议题相关改动会写在这个 Worktree 里。\n",
            agent_name(agent_id),
            project_path.display()
        );
        let work_file = project_path.join("SPARKBOM_WORK.md");
        if prompt.contains("继续干活") {
            let previous = std::fs::read_to_string(&work_file).unwrap_or_default();
            let followup = prompt
                .split("主持人刚说：")
                .nth(1)
                .and_then(|rest| rest.lines().next())
                .unwrap_or("继续处理")
                .trim();
            std::fs::write(
                &work_file,
                format!("{previous}\n继续处理：{followup}\n"),
            )?;
            return Ok(format!(
                "{} 已在 Worktree 继续干活，并更新了 SPARKBOM_WORK.md。",
                agent_name(agent_id)
            ));
        }
        std::fs::write(&work_file, &note)?;
        return Ok(format!(
            "{} 已在 Worktree 开工，并写下 SPARKBOM_WORK.md。",
            agent_name(agent_id)
        ));
    }
    if prompt.contains("回复主持人") {
        let question = prompt
            .split("主持人刚说：")
            .nth(1)
            .and_then(|rest| rest.lines().next())
            .unwrap_or("这个问题")
            .trim();
        Ok(format!(
            "{} 回复：已只读核对 {}。关于「{}」，建议先确认入口和影响范围，再决定是否采纳现有方案。",
            agent_name(agent_id),
            cited,
            question
        ))
    } else if prompt.contains("交叉验证") {
        Ok(format!(
            "{} 挑错：其他方案如果没引用 {}，证据不足。讨论期必须保持只读。",
            agent_name(agent_id),
            cited
        ))
    } else {
        Ok(format!(
            "{} 方案：先只读核对 {}，再给出迭代步骤和风险。",
            agent_name(agent_id),
            cited
        ))
    }
}

fn detect_cli(id: &str, name: &str, bin: &str) -> AgentInfo {
    match resolve_cli(bin) {
        Some(path) => AgentInfo {
            id: id.into(),
            name: name.into(),
            available: true,
            auth_required: false,
            detail: format!("已找到 {}", path.display()),
            binary_path: Some(path.display().to_string()),
            version: None,
            install_hint: install_hint(id).into(),
            login_hint: login_hint(id).into(),
        },
        None => AgentInfo {
            id: id.into(),
            name: name.into(),
            available: false,
            auth_required: false,
            detail: format!("未找到 {bin}"),
            binary_path: None,
            version: None,
            install_hint: install_hint(id).into(),
            login_hint: login_hint(id).into(),
        },
    }
}

enum AuthState {
    Ready,
    Required,
    Unknown,
}

async fn probe_version(program: &str) -> Option<String> {
    let output = timeout(
        Duration::from_secs(8),
        Command::new(program)
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .env("PATH", augmented_path())
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text.lines().next().unwrap_or("").trim();
    if line.is_empty() {
        None
    } else {
        Some(line.chars().take(40).collect())
    }
}

async fn probe_auth(agent_id: &str, program: &str) -> AuthState {
    match agent_id {
        "codex" => probe_command(program, &["login", "status"], |ok, text| {
            if ok && !text.to_lowercase().contains("not logged in") {
                AuthState::Ready
            } else {
                AuthState::Required
            }
        })
        .await,
        "claude" => probe_command(program, &["auth", "status"], |ok, _| {
            if ok {
                AuthState::Ready
            } else {
                AuthState::Required
            }
        })
        .await,
        "grok" => probe_command(program, &["models"], |_, text| {
            let lower = text.to_lowercase();
            if lower.contains("not authenticated") || lower.contains("not logged in") {
                AuthState::Required
            } else if lower.contains("logged in") {
                AuthState::Ready
            } else {
                AuthState::Unknown
            }
        })
        .await,
        "dsh" => {
            if env_or_file_present(&["DEEPSEEK_API_KEY"], &[".dsh/.credentials.yaml"]) {
                AuthState::Ready
            } else {
                AuthState::Unknown
            }
        }
        "gemini" => {
            if env_or_file_present(&["GEMINI_API_KEY", "GOOGLE_API_KEY"], &[".gemini/oauth_creds.json"]) {
                AuthState::Ready
            } else {
                AuthState::Unknown
            }
        }
        _ => AuthState::Unknown,
    }
}

async fn probe_command(program: &str, args: &[&str], classify: impl Fn(bool, &str) -> AuthState) -> AuthState {
    let output = timeout(
        Duration::from_secs(8),
        Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .env("PATH", augmented_path())
            .output(),
    )
    .await;
    match output {
        Ok(Ok(output)) => {
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            classify(output.status.success(), &text)
        }
        _ => AuthState::Unknown,
    }
}

fn env_or_file_present(envs: &[&str], files: &[&str]) -> bool {
    if envs.iter().any(|key| env::var_os(key).is_some()) {
        return true;
    }
    let Some(home) = env::var_os("HOME") else {
        return false;
    };
    files.iter().any(|rel| PathBuf::from(&home).join(rel).is_file())
}

fn is_cli_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|meta| meta.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn resolve_cli(bin: &str) -> Option<PathBuf> {
    if let Ok(overrides) = cli_overrides().lock() {
        if let Some(path) = overrides.get(bin) {
            let candidate = PathBuf::from(path);
            if is_cli_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    for dir in env::split_paths(&augmented_path()) {
        let candidate = dir.join(bin);
        if is_cli_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn augmented_path() -> std::ffi::OsString {
    let mut paths: Vec<PathBuf> = env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect())
        .unwrap_or_default();
    for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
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
        fs::write(extra.join("export.txt"), "diff").unwrap();
        let dirty = inspect_project(&workspace.path().display().to_string());
        let feat = dirty.projects[0]
            .worktrees
            .iter()
            .find(|item| item.branch == "feat")
            .unwrap();
        assert_eq!(feat.dirty_summary.as_deref(), Some("1 个改动"));
        assert!(feat.changed_files.iter().any(|item| item.contains("export.txt")));
        let diff = worktree_diff(&extra.display().to_string()).unwrap();
        assert!(diff.contains("export.txt"));
    }

    fn init_git_project(project: &Path) {
        fs::create_dir_all(project).unwrap();
        assert!(std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(project)
            .output()
            .unwrap()
            .status
            .success());
        let _ = std::process::Command::new("git")
            .args(["config", "user.email", "sparkbom@example.com"])
            .current_dir(project)
            .output();
        let _ = std::process::Command::new("git")
            .args(["config", "user.name", "SparkBom"])
            .current_dir(project)
            .output();
        fs::write(project.join("README.md"), "app").unwrap();
        assert!(std::process::Command::new("git")
            .args(["add", "README.md"])
            .current_dir(project)
            .output()
            .unwrap()
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["commit", "-m", "init"])
            .current_dir(project)
            .output()
            .unwrap()
            .status
            .success());
    }

    #[test]
    fn creates_a_worktree_for_assigned_work() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("api");
        init_git_project(&project);
        let created = create_worktree(&project.display().to_string(), "sparkbom/export").unwrap();
        assert_eq!(created.branch, "sparkbom/export");
        assert!(Path::new(&created.path).join("README.md").is_file());
        let reused = create_worktree(&project.display().to_string(), "sparkbom/export").unwrap();
        assert_eq!(reused.path, created.path);
        assert!(sanitize_branch("bad branch").is_err());
    }

    #[tokio::test]
    async fn mock_agent_writes_in_work_mode() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("README.md"), "demo").unwrap();
        let text = run_agent_mode("mock-alpha", dir.path(), "开 Worktree 干活", AgentMode::Work)
            .await
            .unwrap();
        assert!(text.contains("开工"));
        assert!(dir.path().join("SPARKBOM_WORK.md").is_file());
    }

    #[test]
    fn uses_custom_cli_path_when_present() {
        let dir = tempdir().unwrap();
        let custom = dir.path().join("codex");
        fs::write(&custom, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&custom).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&custom, perms).unwrap();
        }
        let mut paths = HashMap::new();
        paths.insert("codex".into(), custom.display().to_string());
        set_cli_overrides(paths);
        let detected = detect_agents();
        let codex = detected.iter().find(|item| item.id == "codex").unwrap();
        assert!(codex.available);
        assert_eq!(codex.binary_path.as_deref(), Some(custom.to_str().unwrap()));
        set_cli_overrides(HashMap::new());
        assert!(detect_agents()
            .iter()
            .find(|item| item.id == "codex")
            .unwrap()
            .install_hint
            .contains("npm install -g @openai/codex"));
    }

    #[test]
    fn ignores_non_executable_custom_cli_path() {
        let dir = tempdir().unwrap();
        let custom = dir.path().join("codex");
        fs::write(&custom, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&custom).unwrap().permissions();
            perms.set_mode(0o644);
            fs::set_permissions(&custom, perms).unwrap();
        }
        let mut paths = HashMap::new();
        paths.insert("codex".into(), custom.display().to_string());
        set_cli_overrides(paths);
        let detected = detect_agents();
        let codex = detected.iter().find(|item| item.id == "codex").unwrap();
        set_cli_overrides(HashMap::new());
        #[cfg(unix)]
        assert_ne!(codex.binary_path.as_deref(), Some(custom.to_str().unwrap()));
        #[cfg(not(unix))]
        assert!(codex.available);
    }
}
