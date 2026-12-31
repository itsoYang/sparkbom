use std::path::Path;
use std::sync::Arc;

use tokio::sync::Mutex;

use crate::adapters;
use crate::db::Database;
use crate::error::{Result, SparkError};
use crate::models::{agent_name, Discussion, Proposal, StartDiscussionRequest};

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
        let prompt = proposal_prompt(&snapshot.topic, &snapshot.project_path);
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
        let prompt = critique_prompt(&snapshot.topic, &snapshot.project_path, &proposal.agent_id, &after.proposals);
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
        db.add_turn(discussion_id, 2, "hub", "交叉验证结束，请由人收口。")?;
    }
    emit(&db, discussion_id, on_update).await?;
    Ok(())
}

fn proposal_prompt(topic: &str, project_path: &str) -> String {
    format!(
        "你正在 SparkBom 讨论室中工作。这是只读讨论，禁止修改任何文件。\n工作区：{project_path}\n议题：{topic}\n请独立给出方案，包含目标、建议改动、风险和验证方式。"
    )
}

fn critique_prompt(topic: &str, project_path: &str, self_id: &str, proposals: &[Proposal]) -> String {
    let others = proposals
        .iter()
        .filter(|item| item.agent_id != self_id)
        .map(|item| format!("## {}\n{}", agent_name(&item.agent_id), item.content))
        .collect::<Vec<_>>()
        .join("\n\n");
    format!(
        "你正在 SparkBom 讨论室中做交叉验证。这是只读讨论，禁止修改任何文件。\n工作区：{project_path}\n议题：{topic}\n其他方案：\n{others}\n请指出漏洞、遗漏和风险。"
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
}
