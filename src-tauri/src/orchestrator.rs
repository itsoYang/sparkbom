use std::path::Path;
use std::sync::Arc;

use tokio::sync::Mutex;

use crate::adapters::{self, AgentMode};
use crate::db::Database;
use crate::error::{Result, SparkError};
use crate::models::{agent_name, AssignWorkRequest, Discussion, Proposal, StartDiscussionRequest};

pub type SharedDb = Arc<Mutex<Database>>;

pub async fn start_discussion(
    db: SharedDb,
    request: StartDiscussionRequest,
    on_update: impl Fn(&Discussion) + Send + Sync + 'static,
) -> Result<Discussion> {
    validate(&request)?;
    let discussion = {
        let db = db.lock().await;
        db.create_discussion(&request.project_path, request.topic.trim(), &request.agent_ids)?
    };
    on_update(&discussion);
    let id = discussion.id.clone();
    tokio::spawn(async move {
        if let Err(err) = run_rounds(db.clone(), &id, &on_update).await {
            let db = db.lock().await;
            let _ = db.set_status(&id, "failed", Some(&err.to_string()));
            if let Ok(failed) = db.get_discussion(&id) {
                on_update(&failed);
            }
        }
    });
    Ok(discussion)
}

pub async fn reply_to_human(
    db: SharedDb,
    discussion_id: &str,
    human_message: &str,
    on_update: impl Fn(&Discussion) + Send + Sync + 'static,
) -> Result<Discussion> {
    let snapshot = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    if snapshot.status != "awaiting_decision"
        && snapshot.status != "decided"
        && snapshot.status != "worked"
    {
        return Ok(snapshot);
    }
    let resume_status = snapshot.status.clone();
    let continue_work = snapshot.status == "worked"
        && snapshot.assigned_agent_id.is_some()
        && snapshot.work_worktree_path.is_some()
        && should_continue_work(human_message, snapshot.assigned_agent_id.as_deref(), &snapshot.agent_ids);
    let id = discussion_id.to_string();
    let message = human_message.to_string();
    {
        let db = db.lock().await;
        db.set_status(
            discussion_id,
            if continue_work { "working" } else { "replying" },
            None,
        )?;
    }
    emit(&db, discussion_id, &on_update).await?;
    let reply_db = db.clone();
    tokio::spawn(async move {
        let result = if continue_work {
            run_continue_work(reply_db.clone(), &id, &message, &on_update).await
        } else {
            run_replies(reply_db.clone(), &id, &message, &resume_status, &on_update).await
        };
        if let Err(err) = result {
            let db = reply_db.lock().await;
            let _ = db.set_status(&id, &resume_status, Some(&err.to_string()));
            if let Ok(failed) = db.get_discussion(&id) {
                on_update(&failed);
            }
        }
    });
    let latest = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    Ok(latest)
}

pub async fn run_replies(
    db: SharedDb,
    discussion_id: &str,
    human_message: &str,
    resume_status: &str,
    on_update: &(dyn Fn(&Discussion) + Send + Sync),
) -> Result<()> {
    let snapshot = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    let project = Path::new(&snapshot.project_path);
    let reply_round = snapshot.turns.iter().map(|turn| turn.round).max().unwrap_or(2).max(2) + 1;
    let targets = reply_targets(human_message, &snapshot.agent_ids);

    {
        let db = db.lock().await;
        db.add_turn(discussion_id, reply_round, "hub", "群成员正在只读回复主持人。")?;
    }
    emit(&db, discussion_id, on_update).await?;

    for agent_id in &targets {
        let prompt = followup_prompt(&snapshot, human_message);
        match adapters::run_agent(agent_id, project, &prompt).await {
            Ok(content) => {
                let db = db.lock().await;
                db.add_turn(discussion_id, reply_round, agent_id, &content)?;
            }
            Err(err) => {
                let db = db.lock().await;
                db.add_turn(
                    discussion_id,
                    reply_round,
                    agent_id,
                    &format!("{} 未能回复：{err}", agent_name(agent_id)),
                )?;
            }
        }
        emit(&db, discussion_id, on_update).await?;
    }

    {
        let db = db.lock().await;
        db.set_status(discussion_id, resume_status, None)?;
        db.add_turn(discussion_id, reply_round, "hub", "本轮回复结束，讨论仍保持只读。")?;
    }
    emit(&db, discussion_id, on_update).await?;
    Ok(())
}

fn should_continue_work(human_message: &str, assigned_agent_id: Option<&str>, agent_ids: &[String]) -> bool {
    let Some(assigned) = assigned_agent_id else {
        return false;
    };
    let mentioned = reply_targets(human_message, agent_ids);
    mentioned.len() == agent_ids.len() || mentioned.iter().any(|id| id == assigned)
}

pub async fn run_continue_work(
    db: SharedDb,
    discussion_id: &str,
    human_message: &str,
    on_update: &(dyn Fn(&Discussion) + Send + Sync),
) -> Result<()> {
    let snapshot = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    let agent_id = snapshot
        .assigned_agent_id
        .clone()
        .ok_or_else(|| SparkError::msg("还没有指定干活的 Agent"))?;
    let worktree_path = snapshot
        .work_worktree_path
        .clone()
        .ok_or_else(|| SparkError::msg("还没有可继续干活的 Worktree"))?;
    let round = snapshot.turns.iter().map(|turn| turn.round).max().unwrap_or(3).max(3) + 1;
    {
        let db = db.lock().await;
        db.add_turn(
            discussion_id,
            round,
            "hub",
            &format!("{} 继续在 Worktree 干活。", agent_name(&agent_id)),
        )?;
    }
    emit(&db, discussion_id, on_update).await?;

    let prompt = continue_work_prompt(&snapshot, human_message);
    match adapters::run_agent_mode(&agent_id, Path::new(&worktree_path), &prompt, AgentMode::Work).await {
        Ok(content) => {
            let db = db.lock().await;
            db.add_turn(discussion_id, round, &agent_id, &content)?;
            db.set_status(discussion_id, "worked", None)?;
            db.add_turn(discussion_id, round, "hub", "指定 Agent 已按这条消息继续干完一轮。")?;
        }
        Err(err) => {
            let db = db.lock().await;
            db.add_turn(
                discussion_id,
                round,
                &agent_id,
                &format!("{} 未能继续干活：{err}", agent_name(&agent_id)),
            )?;
            db.set_status(discussion_id, "worked", Some(&err.to_string()))?;
        }
    }
    emit(&db, discussion_id, on_update).await?;
    Ok(())
}

pub async fn run_rounds(
    db: SharedDb,
    discussion_id: &str,
    on_update: &(dyn Fn(&Discussion) + Send + Sync),
) -> Result<()> {
    let snapshot = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    let project = Path::new(&snapshot.project_path);

    {
        let db = db.lock().await;
        db.set_status(discussion_id, "proposing", None)?;
        db.add_turn(discussion_id, 1, "hub", "第一轮：各 Agent 独立给出方案。")?;
    }
    emit(&db, discussion_id, on_update).await?;

    for agent_id in &snapshot.agent_ids {
        let prompt = proposal_prompt(&snapshot);
        match adapters::run_agent(agent_id, project, &prompt).await {
            Ok(content) => {
                let db = db.lock().await;
                db.add_proposal(discussion_id, agent_id, &content)?;
                db.add_turn(discussion_id, 1, agent_id, &content)?;
            }
            Err(err) => {
                let db = db.lock().await;
                db.add_turn(
                    discussion_id,
                    1,
                    agent_id,
                    &format!("{} 未能给出方案：{err}", agent_name(agent_id)),
                )?;
            }
        }
        emit(&db, discussion_id, on_update).await?;
    }

    let after = {
        let db = db.lock().await;
        db.get_discussion(discussion_id)?
    };
    if after.proposals.len() < 2 {
        return Err(SparkError::msg("成功提交的方案不足两份，无法交叉验证"));
    }

    {
        let db = db.lock().await;
        db.set_status(discussion_id, "critiquing", None)?;
        db.add_turn(discussion_id, 2, "hub", "第二轮：各 Agent 互相挑漏洞。")?;
    }
    emit(&db, discussion_id, on_update).await?;

    for proposal in &after.proposals {
        let prompt = critique_prompt(&snapshot, &proposal.agent_id, &after.proposals);
        match adapters::run_agent(&proposal.agent_id, project, &prompt).await {
            Ok(content) => {
                let db = db.lock().await;
                db.add_turn(discussion_id, 2, &proposal.agent_id, &content)?;
            }
            Err(err) => {
                let db = db.lock().await;
                db.add_turn(
                    discussion_id,
                    2,
                    &proposal.agent_id,
                    &format!("{} 未能完成挑错：{err}", agent_name(&proposal.agent_id)),
                )?;
            }
        }
        emit(&db, discussion_id, on_update).await?;
    }

    {
        let db = db.lock().await;
        db.set_status(discussion_id, "awaiting_decision", None)?;
        db.add_turn(discussion_id, 2, "hub", "交叉验证结束，讨论已对齐，可以指定 Agent 开 Worktree 干活。")?;
    }
    emit(&db, discussion_id, on_update).await?;
    Ok(())
}

pub async fn assign_work(
    db: SharedDb,
    request: AssignWorkRequest,
    on_update: impl Fn(&Discussion) + Send + Sync + 'static,
) -> Result<Discussion> {
    let snapshot = {
        let db = db.lock().await;
        db.get_discussion(&request.discussion_id)?
    };
    if snapshot.status != "awaiting_decision" && snapshot.status != "decided" && snapshot.status != "worked" {
        return Err(SparkError::msg("讨论对齐后才能指定 Agent 干活"));
    }
    if !snapshot.agent_ids.iter().any(|id| id == &request.agent_id) {
        return Err(SparkError::msg("只能指定本群里的 Agent"));
    }
    let inspection = adapters::inspect_project(&snapshot.project_path);
    let project = inspection
        .projects
        .iter()
        .find(|item| item.path == request.project_path)
        .ok_or_else(|| SparkError::msg("请选择工作空间里的项目"))?;
    if !project.is_git {
        return Err(SparkError::msg("只有 Git 项目才能开 Worktree 干活"));
    }
    let worktree = if request.use_current_worktree {
        let selected = request
            .worktree_path
            .clone()
            .or_else(|| snapshot.selected_worktrees.get(&project.path).cloned())
            .or_else(|| {
                project
                    .worktrees
                    .iter()
                    .find(|item| item.is_main)
                    .map(|item| item.path.clone())
            })
            .ok_or_else(|| SparkError::msg("请选择要干活的 Worktree"))?;
        project
            .worktrees
            .iter()
            .find(|item| item.path == selected)
            .cloned()
            .ok_or_else(|| SparkError::msg("当前选中的 Worktree 不存在"))?
    } else {
        let branch = match request.branch.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) => adapters::sanitize_branch(value)?,
            None => adapters::default_work_branch(&snapshot.topic),
        };
        adapters::create_worktree(&project.path, &branch)?
    };
    {
        let db = db.lock().await;
        db.record_assignment(
            &snapshot.id,
            &request.agent_id,
            &project.path,
            &worktree.path,
            &worktree.branch,
        )?;
        let mut context = crate::models::DiscussionContext {
            mounted_projects: snapshot.mounted_projects.clone(),
            selected_worktrees: snapshot.selected_worktrees.clone(),
        };
        context.mounted_projects.insert(project.path.clone(), true);
        context
            .selected_worktrees
            .insert(project.path.clone(), worktree.path.clone());
        db.set_discussion_context(&snapshot.id, &context)?;
        db.set_status(&snapshot.id, "working", None)?;
        db.add_turn(
            &snapshot.id,
            3,
            "hub",
            &format!(
                "已指定 {} 在 {} 的 Worktree {} 干活。",
                agent_name(&request.agent_id),
                project.name,
                worktree.branch
            ),
        )?;
    }
    emit(&db, &snapshot.id, &on_update).await?;

    let discussion_id = snapshot.id.clone();
    let agent_id = request.agent_id.clone();
    let prompt = work_prompt(&snapshot, &project.name, &worktree.path, &worktree.branch);
    let worktree_path = worktree.path.clone();
    let work_db = db.clone();
    tokio::spawn(async move {
        let result = adapters::run_agent_mode(&agent_id, Path::new(&worktree_path), &prompt, AgentMode::Work).await;
        let db = work_db.lock().await;
        match result {
            Ok(content) => {
                let _ = db.add_turn(&discussion_id, 3, &agent_id, &content);
                let _ = db.set_status(&discussion_id, "worked", None);
                let _ = db.add_turn(&discussion_id, 3, "hub", "指定 Agent 已在 Worktree 完成这一轮干活。");
            }
            Err(err) => {
                let _ = db.add_turn(
                    &discussion_id,
                    3,
                    &agent_id,
                    &format!("{} 未能完成干活：{err}", agent_name(&agent_id)),
                );
                let _ = db.set_status(&discussion_id, "awaiting_decision", Some(&err.to_string()));
            }
        }
        if let Ok(updated) = db.get_discussion(&discussion_id) {
            on_update(&updated);
        }
    });

    let latest = {
        let db = db.lock().await;
        db.get_discussion(&snapshot.id)?
    };
    Ok(latest)
}

fn work_prompt(discussion: &Discussion, project_name: &str, worktree_path: &str, branch: &str) -> String {
    let plans = discussion
        .proposals
        .iter()
        .map(|item| format!("## {}\n{}", agent_name(&item.agent_id), item.content))
        .collect::<Vec<_>>()
        .join("\n\n");
    let recent = discussion
        .turns
        .iter()
        .rev()
        .take(10)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|turn| format!("{}：{}", agent_name(&turn.agent_id), turn.content))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "你正在 SparkBom 群聊中被指定开 Worktree 干活。\n工作空间：{}\n项目：{project_name}\nWorktree：{worktree_path}\n分支：{branch}\n议题：{}\n已有方案：\n{plans}\n最近对话：\n{recent}\n请在这个 Worktree 里直接实现讨论对齐后的改动，并汇报做了什么。",
        discussion.project_path, discussion.topic
    )
}

pub fn workspace_brief(discussion: &Discussion) -> String {
    let inspection = adapters::inspect_project(&discussion.project_path);
    if inspection.projects.is_empty() {
        return format!("工作空间：{}", discussion.project_path);
    }
    let projects = inspection
        .projects
        .iter()
        .map(|project| {
            let mounted = discussion.mounted_projects.get(&project.path).copied().unwrap_or(true);
            let focus = if mounted { "本次关注" } else { "未挂载，仍可读取" };
            let selected = discussion
                .selected_worktrees
                .get(&project.path)
                .cloned()
                .or_else(|| {
                    project
                        .worktrees
                        .iter()
                        .find(|item| item.is_main)
                        .map(|item| item.path.clone())
                })
                .unwrap_or_else(|| project.path.clone());
            let active = project
                .worktrees
                .iter()
                .find(|item| item.path == selected)
                .cloned()
                .or_else(|| project.worktrees.first().cloned());
            let branch = active.as_ref().map(|item| item.branch.as_str()).unwrap_or("HEAD");
            let dirty = active
                .as_ref()
                .and_then(|item| item.dirty_summary.clone())
                .unwrap_or_else(|| "—".into());
            let files = active
                .as_ref()
                .map(|item| item.changed_files.join("、"))
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| "无".into());
            format!(
                "- {} · {focus} · 当前 Worktree：{selected} · 分支 {branch} · {dirty} · 改动文件：{files}",
                project.name
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "工作空间：{}\n讨论可读整个工作空间。当前关注点：\n{projects}",
        discussion.project_path
    )
}

fn proposal_prompt(discussion: &Discussion) -> String {
    format!(
        "你正在 SparkBom 群聊中工作。这是只读讨论，禁止修改任何文件。你可以读取整个工作空间。\n{}\n议题：{}\n请独立给出方案，包含目标、建议改动、风险和验证方式。",
        workspace_brief(discussion),
        discussion.topic
    )
}

fn continue_work_prompt(discussion: &Discussion, human_message: &str) -> String {
    format!(
        "你正在 SparkBom 群聊中继续干活。\n工作空间：{}\nWorktree：{}\n分支：{}\n议题：{}\n主持人刚说：{human_message}\n请在这个 Worktree 里继续实现，并汇报做了什么。",
        discussion.project_path,
        discussion.work_worktree_path.clone().unwrap_or_default(),
        discussion.work_branch.clone().unwrap_or_default(),
        discussion.topic
    )
}

fn followup_prompt(discussion: &Discussion, human_message: &str) -> String {
    let plans = discussion
        .proposals
        .iter()
        .map(|item| format!("## {}\n{}", agent_name(&item.agent_id), item.content))
        .collect::<Vec<_>>()
        .join("\n\n");
    let recent = discussion
        .turns
        .iter()
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|turn| format!("{}：{}", agent_name(&turn.agent_id), turn.content))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "你正在 SparkBom 群聊中回复主持人。这是只读讨论，禁止修改任何文件。\n{}\n议题：{}\n已有方案：\n{plans}\n最近对话：\n{recent}\n主持人刚说：{human_message}\n请针对主持人的问题作答，并引用当前选中 Worktree 里看到的依据。",
        workspace_brief(discussion),
        discussion.topic
    )
}

pub fn reply_targets(human_message: &str, agent_ids: &[String]) -> Vec<String> {
    let mentioned = agent_ids
        .iter()
        .filter(|agent_id| message_mentions(human_message, agent_id))
        .cloned()
        .collect::<Vec<_>>();
    if mentioned.is_empty() {
        agent_ids.to_vec()
    } else {
        mentioned
    }
}

fn message_mentions(human_message: &str, agent_id: &str) -> bool {
    let aliases: &[&str] = match agent_id {
        "codex" => &["@Codex", "@codex"],
        "grok" => &["@Grok Build", "@Grok", "@grok"],
        "dsh" => &["@DeepSeek Harness", "@DeepSeek", "@deepseek", "@dsh"],
        "claude" => &["@Claude Code", "@Claude", "@claude"],
        "gemini" => &["@Gemini CLI", "@Gemini", "@gemini"],
        "mock-alpha" => &["@Mock Alpha", "@mock-alpha"],
        "mock-beta" => &["@Mock Beta", "@mock-beta"],
        _ => &[],
    };
    aliases.iter().any(|alias| human_message.contains(alias))
}

fn critique_prompt(discussion: &Discussion, self_id: &str, proposals: &[Proposal]) -> String {
    let others = proposals
        .iter()
        .filter(|item| item.agent_id != self_id)
        .map(|item| format!("## {}\n{}", agent_name(&item.agent_id), item.content))
        .collect::<Vec<_>>()
        .join("\n\n");
    format!(
        "你正在 SparkBom 群聊中做交叉验证。这是只读讨论，禁止修改任何文件。\n{}\n议题：{}\n其他方案：\n{others}\n请指出漏洞、遗漏和风险。",
        workspace_brief(discussion),
        discussion.topic
    )
}

async fn emit(
    db: &SharedDb,
    discussion_id: &str,
    on_update: &(dyn Fn(&Discussion) + Send + Sync),
) -> Result<()> {
    let discussion = db.lock().await.get_discussion(discussion_id)?;
    on_update(&discussion);
    Ok(())
}

fn validate(request: &StartDiscussionRequest) -> Result<()> {
    if !Path::new(&request.project_path).is_dir() {
        return Err(SparkError::msg("请选择一个存在的本地项目目录"));
    }
    if request.topic.trim().is_empty() {
        return Err(SparkError::msg("请填写讨论议题"));
    }
    if request.agent_ids.len() < 2 {
        return Err(SparkError::msg("至少选择两个 Agent"));
    }
    let detected = adapters::detect_agents();
    for agent_id in &request.agent_ids {
        let info = detected
            .iter()
            .find(|item| item.id == *agent_id)
            .ok_or_else(|| SparkError::msg(format!("未知 Agent：{agent_id}")))?;
        if !info.available {
            return Err(SparkError::msg(format!("{} 当前不可用", info.name)));
        }
    }
    Ok(())
}

#[cfg(test)]
fn init_git_project(project: &Path) {
    std::fs::create_dir_all(project).unwrap();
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
    std::fs::write(project.join("README.md"), "fixture").unwrap();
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[tokio::test]
    async fn mock_discussion_reaches_human_decision() {
        let project = tempdir().unwrap();
        fs::write(project.path().join("README.md"), "fixture").unwrap();
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let discussion = db
            .lock()
            .await
            .create_discussion(
                &project.path().display().to_string(),
                "下一步做什么",
                &["mock-alpha".into(), "mock-beta".into()],
            )
            .unwrap();
        run_rounds(db.clone(), &discussion.id, &|_| {}).await.unwrap();
        let finished = db.lock().await.get_discussion(&discussion.id).unwrap();
        assert_eq!(finished.status, "awaiting_decision");
        assert_eq!(finished.proposals.len(), 2);
        assert!(finished.turns.iter().any(|turn| turn.round == 2 && turn.content.contains("挑错")));
    }

    #[tokio::test]
    async fn human_followup_gets_read_only_replies() {
        let project = tempdir().unwrap();
        fs::write(project.path().join("README.md"), "fixture").unwrap();
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let discussion = db
            .lock()
            .await
            .create_discussion(
                &project.path().display().to_string(),
                "下一步做什么",
                &["mock-alpha".into(), "mock-beta".into()],
            )
            .unwrap();
        run_rounds(db.clone(), &discussion.id, &|_| {}).await.unwrap();
        db.lock()
            .await
            .add_human_message(&discussion.id, "先确认导出入口")
            .unwrap();
        run_replies(db.clone(), &discussion.id, "先确认导出入口", "awaiting_decision", &|_| {})
            .await
            .unwrap();
        let finished = db.lock().await.get_discussion(&discussion.id).unwrap();
        assert_eq!(finished.status, "awaiting_decision");
        assert!(finished.turns.iter().any(|turn| turn.agent_id == "mock-alpha" && turn.content.contains("回复")));
        assert!(finished.turns.iter().any(|turn| turn.agent_id == "mock-beta" && turn.content.contains("导出入口")));
        assert!(finished.turns.iter().all(|turn| turn.round != 1 || !turn.content.contains("回复：")));
    }

    #[test]
    fn mention_limits_who_replies() {
        let agents = vec!["mock-alpha".into(), "mock-beta".into()];
        assert_eq!(reply_targets("请 @Mock Alpha 先看", &agents), vec!["mock-alpha".to_string()]);
        assert_eq!(reply_targets("大家都看看", &agents), agents);
    }

    #[tokio::test]
    async fn assigned_agent_opens_worktree_and_starts_work() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("api");
        init_git_project(&project);
        fs::create_dir_all(workspace.path().join("web")).unwrap();
        fs::write(workspace.path().join("web").join("package.json"), "{}").unwrap();

        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let discussion = db
            .lock()
            .await
            .create_discussion(
                &workspace.path().display().to_string(),
                "加导出",
                &["mock-alpha".into(), "mock-beta".into()],
            )
            .unwrap();
        run_rounds(db.clone(), &discussion.id, &|_| {}).await.unwrap();

        let started = assign_work(
            db.clone(),
            AssignWorkRequest {
                discussion_id: discussion.id.clone(),
                agent_id: "mock-alpha".into(),
                project_path: project.display().to_string(),
                branch: Some("sparkbom/export".into()),
                use_current_worktree: false,
                worktree_path: None,
            },
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(started.status, "working");
        assert_eq!(started.assigned_agent_id.as_deref(), Some("mock-alpha"));

        let mut finished = started;
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            finished = db.lock().await.get_discussion(&discussion.id).unwrap();
            if finished.status == "worked" {
                break;
            }
        }
        assert_eq!(finished.status, "worked");
        let worktree = finished.work_worktree_path.clone().unwrap();
        assert!(Path::new(&worktree).join("SPARKBOM_WORK.md").is_file());
        assert!(finished.turns.iter().any(|turn| turn.agent_id == "mock-alpha" && turn.content.contains("开工")));

        db.lock()
            .await
            .add_human_message(&discussion.id, "把导出说明补全")
            .unwrap();
        run_continue_work(db.clone(), &discussion.id, "把导出说明补全", &|_| {})
            .await
            .unwrap();
        let continued = db.lock().await.get_discussion(&discussion.id).unwrap();
        assert_eq!(continued.status, "worked");
        let note = fs::read_to_string(Path::new(&worktree).join("SPARKBOM_WORK.md")).unwrap();
        assert!(note.contains("把导出说明补全"));
        assert!(continued
            .turns
            .iter()
            .any(|turn| turn.agent_id == "mock-alpha" && turn.content.contains("继续干活")));
    }

    #[test]
    fn mention_of_other_agent_does_not_continue_work() {
        let agents = vec!["mock-alpha".into(), "mock-beta".into()];
        assert!(should_continue_work("接着改导出", Some("mock-alpha"), &agents));
        assert!(should_continue_work("请 @Mock Alpha 接着改", Some("mock-alpha"), &agents));
        assert!(!should_continue_work("请 @Mock Beta 先看", Some("mock-alpha"), &agents));
    }

    #[test]
    fn discussion_brief_uses_selected_worktree_and_skips_unmounted_projects() {
        let workspace = tempdir().unwrap();
        let api = workspace.path().join("api");
        init_git_project(&api);
        fs::create_dir_all(workspace.path().join("web")).unwrap();
        fs::write(workspace.path().join("web").join("package.json"), "{}").unwrap();
        let feat = workspace.path().join("api-feat");
        assert!(std::process::Command::new("git")
            .args(["worktree", "add", feat.to_str().unwrap(), "-b", "feat"])
            .current_dir(&api)
            .output()
            .unwrap()
            .status
            .success());

        let mut discussion = Discussion {
            id: "d1".into(),
            project_path: workspace.path().display().to_string(),
            topic: "加导出".into(),
            status: "draft".into(),
            agent_ids: vec!["mock-alpha".into(), "mock-beta".into()],
            adopted_proposal_id: None,
            assigned_agent_id: None,
            work_project_path: None,
            work_worktree_path: None,
            work_branch: None,
            mounted_projects: Default::default(),
            selected_worktrees: Default::default(),
            error: None,
            created_at: "now".into(),
            turns: vec![],
            proposals: vec![],
        };
        discussion
            .selected_worktrees
            .insert(api.display().to_string(), feat.display().to_string());
        discussion
            .mounted_projects
            .insert(workspace.path().join("web").display().to_string(), false);
        let brief = workspace_brief(&discussion);
        assert!(brief.contains(&feat.display().to_string()));
        assert!(brief.contains("分支 feat"));
        assert!(brief.contains("讨论可读整个工作空间"));
        assert!(brief.contains("未挂载，仍可读取"));
        assert!(brief.contains("web"));
    }

    #[tokio::test]
    async fn assigned_agent_can_work_in_current_worktree() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("api");
        init_git_project(&project);
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let discussion = db
            .lock()
            .await
            .create_discussion(
                &workspace.path().display().to_string(),
                "加导出",
                &["mock-alpha".into(), "mock-beta".into()],
            )
            .unwrap();
        run_rounds(db.clone(), &discussion.id, &|_| {}).await.unwrap();
        let started = assign_work(
            db.clone(),
            AssignWorkRequest {
                discussion_id: discussion.id.clone(),
                agent_id: "mock-alpha".into(),
                project_path: project.display().to_string(),
                branch: None,
                use_current_worktree: true,
                worktree_path: Some(project.display().to_string()),
            },
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(started.work_worktree_path.as_deref(), Some(project.to_str().unwrap()));
        let mut finished = started;
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            finished = db.lock().await.get_discussion(&discussion.id).unwrap();
            if finished.status == "worked" {
                break;
            }
        }
        assert_eq!(finished.status, "worked");
        assert!(project.join("SPARKBOM_WORK.md").is_file());
    }

    #[tokio::test]
    async fn cannot_assign_work_before_discussion_aligns() {
        let workspace = tempdir().unwrap();
        let project = workspace.path().join("api");
        init_git_project(&project);
        let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
        let discussion = db
            .lock()
            .await
            .create_discussion(
                &workspace.path().display().to_string(),
                "加导出",
                &["mock-alpha".into(), "mock-beta".into()],
            )
            .unwrap();
        let err = assign_work(
            db,
            AssignWorkRequest {
                discussion_id: discussion.id,
                agent_id: "mock-alpha".into(),
                project_path: project.display().to_string(),
                branch: None,
                use_current_worktree: false,
                worktree_path: None,
            },
            |_| {},
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("讨论对齐后"));
    }
}
