export type AgentKind = "codex" | "grok" | "dsh";

export type AgentAvailability = {
  id: AgentKind;
  name: string;
  command: string;
  available: boolean;
  detail: string;
};

export type DiscussionStatus =
  | "draft"
  | "proposing"
  | "critiquing"
  | "awaiting_decision"
  | "decided"
  | "failed";

export type MessagePhase = "system" | "proposal" | "critique" | "decision";

export type ProjectSnapshot = {
  path: string;
  name: string;
  exists: boolean;
  isDirectory: boolean;
  entries: string[];
  git: {
    available: boolean;
    branch: string | null;
    recentCommits: string[];
  };
};

export type DiscussionMessage = {
  id: string;
  discussionId: string;
  agentId: AgentKind | "human" | "hub";
  phase: MessagePhase;
  content: string;
  createdAt: string;
};

export type Proposal = {
  id: string;
  discussionId: string;
  agentId: AgentKind;
  content: string;
  createdAt: string;
};

export type Discussion = {
  id: string;
  projectPath: string;
  topic: string;
  status: DiscussionStatus;
  adoptedProposalId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  messages: DiscussionMessage[];
  proposals: Proposal[];
};

export type DiscussionSummary = Omit<Discussion, "messages" | "proposals">;

export type HubEvent =
  | { type: "discussion.updated"; discussion: Discussion }
  | { type: "agents.updated"; agents: AgentAvailability[] };
