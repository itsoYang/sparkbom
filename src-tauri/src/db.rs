use std::path::Path;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::error::{Result, SparkError};
use crate::models::{Discussion, Proposal, Turn};

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<()> {
        self.conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS discussions (
                id TEXT PRIMARY KEY,
                project_path TEXT NOT NULL,
                topic TEXT NOT NULL,
                status TEXT NOT NULL,
                agent_ids TEXT NOT NULL,
                adopted_proposal_id TEXT,
                error TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS turns (
                id TEXT PRIMARY KEY,
                discussion_id TEXT NOT NULL,
                round INTEGER NOT NULL,
                agent_id TEXT NOT NULL,
                status TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY(discussion_id) REFERENCES discussions(id)
            );
            CREATE TABLE IF NOT EXISTS proposals (
                id TEXT PRIMARY KEY,
                discussion_id TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                content TEXT NOT NULL,
                FOREIGN KEY(discussion_id) REFERENCES discussions(id)
            );
            ",
        )?;
        Ok(())
    }

    pub fn create_discussion(&self, project_path: &str, topic: &str, agent_ids: &[String]) -> Result<Discussion> {
        let id = Uuid::new_v4().to_string();
        let now = now();
        self.conn.execute(
            "INSERT INTO discussions (id, project_path, topic, status, agent_ids, created_at)
             VALUES (?1, ?2, ?3, 'draft', ?4, ?5)",
            params![id, project_path, topic, serde_json::to_string(agent_ids)?, now],
        )?;
        self.add_turn(&id, 0, "hub", "已打开讨论室。讨论期只读，不会改代码。")?;
        self.get_discussion(&id)
    }

    pub fn list_discussions(&self) -> Result<Vec<Discussion>> {
        let mut stmt = self.conn.prepare("SELECT id FROM discussions ORDER BY created_at DESC")?;
        let ids = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        ids.into_iter().map(|id| self.get_discussion(&id)).collect()
    }

    pub fn get_discussion(&self, id: &str) -> Result<Discussion> {
        let row = self
            .conn
            .query_row(
                "SELECT id, project_path, topic, status, agent_ids, adopted_proposal_id, error, created_at
                 FROM discussions WHERE id = ?1",
                params![id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, String>(7)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| SparkError::msg("找不到这场讨论"))?;

        Ok(Discussion {
            id: row.0,
            project_path: row.1,
            topic: row.2,
            status: row.3,
            agent_ids: serde_json::from_str(&row.4)?,
            adopted_proposal_id: row.5,
            error: row.6,
            created_at: row.7,
            turns: self.list_turns(id)?,
            proposals: self.list_proposals(id)?,
        })
    }

    pub fn set_status(&self, id: &str, status: &str, error: Option<&str>) -> Result<()> {
        self.conn.execute(
            "UPDATE discussions SET status = ?1, error = ?2 WHERE id = ?3",
            params![status, error, id],
        )?;
        Ok(())
    }

    pub fn add_human_message(&self, discussion_id: &str, content: &str) -> Result<Discussion> {
        let text = content.trim();
        if text.is_empty() {
            return Err(SparkError::msg("消息不能为空"));
        }
        let discussion = self.get_discussion(discussion_id)?;
        let round = discussion.turns.last().map(|turn| turn.round).unwrap_or(0);
        self.add_turn(discussion_id, round, "human", text)?;
        self.get_discussion(discussion_id)
    }

    pub fn add_turn(&self, discussion_id: &str, round: i64, agent_id: &str, content: &str) -> Result<Turn> {
        let turn = Turn {
            id: Uuid::new_v4().to_string(),
            discussion_id: discussion_id.to_string(),
            round,
            agent_id: agent_id.to_string(),
            status: "done".into(),
            content: content.to_string(),
            created_at: now(),
        };
        self.conn.execute(
            "INSERT INTO turns (id, discussion_id, round, agent_id, status, content, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                turn.id,
                turn.discussion_id,
                turn.round,
                turn.agent_id,
                turn.status,
                turn.content,
                turn.created_at
            ],
        )?;
        Ok(turn)
    }

    pub fn add_proposal(&self, discussion_id: &str, agent_id: &str, content: &str) -> Result<Proposal> {
        let proposal = Proposal {
            id: Uuid::new_v4().to_string(),
            discussion_id: discussion_id.to_string(),
            agent_id: agent_id.to_string(),
            content: content.to_string(),
        };
        self.conn.execute(
            "INSERT INTO proposals (id, discussion_id, agent_id, content) VALUES (?1, ?2, ?3, ?4)",
            params![proposal.id, proposal.discussion_id, proposal.agent_id, proposal.content],
        )?;
        Ok(proposal)
    }

    pub fn adopt(&self, discussion_id: &str, proposal_id: &str) -> Result<Discussion> {
        let discussion = self.get_discussion(discussion_id)?;
        if discussion.status != "awaiting_decision" {
            return Err(SparkError::msg("只有交叉验证结束后才能收口"));
        }
        let proposal = discussion
            .proposals
            .iter()
            .find(|item| item.id == proposal_id)
            .ok_or_else(|| SparkError::msg("方案不存在"))?;
        self.conn.execute(
            "UPDATE discussions SET status = 'decided', adopted_proposal_id = ?1 WHERE id = ?2",
            params![proposal_id, discussion_id],
        )?;
        self.add_turn(
            discussion_id,
            3,
            "human",
            &format!("已采纳 {} 的方案。", crate::models::agent_name(&proposal.agent_id)),
        )?;
        self.get_discussion(discussion_id)
    }

    fn list_turns(&self, discussion_id: &str) -> Result<Vec<Turn>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, discussion_id, round, agent_id, status, content, created_at
             FROM turns WHERE discussion_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![discussion_id], |row| {
            Ok(Turn {
                id: row.get(0)?,
                discussion_id: row.get(1)?,
                round: row.get(2)?,
                agent_id: row.get(3)?,
                status: row.get(4)?,
                content: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(Into::into)
    }

    fn list_proposals(&self, discussion_id: &str) -> Result<Vec<Proposal>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, discussion_id, agent_id, content FROM proposals WHERE discussion_id = ?1",
        )?;
        let rows = stmt.query_map(params![discussion_id], |row| {
            Ok(Proposal {
                id: row.get(0)?,
                discussion_id: row.get(1)?,
                agent_id: row.get(2)?,
                content: row.get(3)?,
            })
        })?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(Into::into)
    }
}

fn now() -> String {
    Utc::now().to_rfc3339()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_and_adopts() {
        let db = Database::open_in_memory().unwrap();
        let discussion = db
            .create_discussion("/tmp/demo", "加导出", &["mock-alpha".into(), "mock-beta".into()])
            .unwrap();
        db.add_proposal(&discussion.id, "mock-alpha", "方案 A").unwrap();
        db.set_status(&discussion.id, "awaiting_decision", None).unwrap();
        let proposal_id = db.get_discussion(&discussion.id).unwrap().proposals[0].id.clone();
        let closed = db.adopt(&discussion.id, &proposal_id).unwrap();
        assert_eq!(closed.status, "decided");
    }

    #[test]
    fn stores_human_message() {
        let db = Database::open_in_memory().unwrap();
        let discussion = db
            .create_discussion("/tmp/demo", "加导出", &["mock-alpha".into(), "mock-beta".into()])
            .unwrap();
        let updated = db.add_human_message(&discussion.id, "  先看导出入口  ").unwrap();
        assert!(updated.turns.iter().any(|turn| turn.agent_id == "human" && turn.content == "先看导出入口"));
        assert!(db.add_human_message(&discussion.id, "   ").is_err());
    }
}
