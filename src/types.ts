export type AgentInfo = {
  id: string;
  name: string;
  available: boolean;
  detail: string;
};

export type ProjectInspection = {
  path: string;
  exists: boolean;
  isDir: boolean;
  isGit: boolean;
  entries: string[];
};

export type Turn = {
  id: string;
  discussionId: string;
  round: number;
  agentId: string;
  status: string;
  content: string;
  createdAt: string;
};

export type Proposal = {
  id: string;
  discussionId: string;
  agentId: string;
  content: string;
};

export type Discussion = {
  id: string;
  projectPath: string;
  topic: string;
  status: string;
  agentIds: string[];
  adoptedProposalId: string | null;
  error: string | null;
  createdAt: string;
  turns: Turn[];
  proposals: Proposal[];
};
