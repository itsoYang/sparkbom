import { DatabaseSync } from "node:sqlite";
import type {
  AgentKind,
  Discussion,
  DiscussionMessage,
  DiscussionStatus,
  DiscussionSummary,
  MessagePhase,
  Proposal,
} from "@sparkbom/shared";
import { dbPath } from "./config.ts";

const db = new DatabaseSync(dbPath());

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS discussions (
    id TEXT PRIMARY KEY,
    project_path TEXT NOT NULL,
    topic TEXT NOT NULL,
    status TEXT NOT NULL,
    adopted_proposal_id TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    discussion_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (discussion_id) REFERENCES discussions(id)
  );

  CREATE TABLE IF NOT EXISTS proposals (
    id TEXT PRIMARY KEY,
    discussion_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (discussion_id) REFERENCES discussions(id)
  );
`);

type DiscussionRow = {
  id: string;
  project_path: string;
  topic: string;
  status: DiscussionStatus;
  adopted_proposal_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  discussion_id: string;
  agent_id: DiscussionMessage["agentId"];
  phase: MessagePhase;
  content: string;
  created_at: string;
};

type ProposalRow = {
  id: string;
  discussion_id: string;
  agent_id: AgentKind;
  content: string;
  created_at: string;
};

function mapSummary(row: DiscussionRow): DiscussionSummary {
  return {
    id: row.id,
    projectPath: row.project_path,
    topic: row.topic,
    status: row.status,
    adoptedProposalId: row.adopted_proposal_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): DiscussionMessage {
  return {
    id: row.id,
    discussionId: row.discussion_id,
    agentId: row.agent_id,
    phase: row.phase,
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapProposal(row: ProposalRow): Proposal {
  return {
    id: row.id,
    discussionId: row.discussion_id,
    agentId: row.agent_id,
    content: row.content,
    createdAt: row.created_at,
  };
}

export function createDiscussion(input: {
  id: string;
  projectPath: string;
  topic: string;
  now: string;
}): Discussion {
  db.prepare(
    `INSERT INTO discussions (id, project_path, topic, status, adopted_proposal_id, error, created_at, updated_at)
     VALUES (?, ?, ?, 'draft', NULL, NULL, ?, ?)`,
  ).run(input.id, input.projectPath, input.topic, input.now, input.now);
  return getDiscussion(input.id)!;
}

export function listDiscussions(): DiscussionSummary[] {
  const rows = db
    .prepare(`SELECT * FROM discussions ORDER BY created_at DESC`)
    .all() as DiscussionRow[];
  return rows.map(mapSummary);
}

export function getDiscussion(id: string): Discussion | null {
  const row = db.prepare(`SELECT * FROM discussions WHERE id = ?`).get(id) as DiscussionRow | undefined;
  if (!row) return null;
  const messages = db
    .prepare(`SELECT * FROM messages WHERE discussion_id = ? ORDER BY created_at ASC`)
    .all(id) as MessageRow[];
  const proposals = db
    .prepare(`SELECT * FROM proposals WHERE discussion_id = ? ORDER BY created_at ASC`)
    .all(id) as ProposalRow[];
  return {
    ...mapSummary(row),
    messages: messages.map(mapMessage),
    proposals: proposals.map(mapProposal),
  };
}

export function updateDiscussion(
  id: string,
  patch: {
    status?: DiscussionStatus;
    adoptedProposalId?: string | null;
    error?: string | null;
    now: string;
  },
): void {
  const current = getDiscussion(id);
  if (!current) throw new Error(`discussion ${id} not found`);
  db.prepare(
    `UPDATE discussions
     SET status = ?, adopted_proposal_id = ?, error = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.status ?? current.status,
    patch.adoptedProposalId === undefined ? current.adoptedProposalId : patch.adoptedProposalId,
    patch.error === undefined ? current.error : patch.error,
    patch.now,
    id,
  );
}

export function addMessage(message: DiscussionMessage): void {
  db.prepare(
    `INSERT INTO messages (id, discussion_id, agent_id, phase, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    message.id,
    message.discussionId,
    message.agentId,
    message.phase,
    message.content,
    message.createdAt,
  );
}

export function addProposal(proposal: Proposal): void {
  db.prepare(
    `INSERT INTO proposals (id, discussion_id, agent_id, content, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(proposal.id, proposal.discussionId, proposal.agentId, proposal.content, proposal.createdAt);
}
