export type AgentInfo = {
  id: string;
  name: string;
  available: boolean;
  authRequired: boolean;
  detail: string;
  binaryPath: string | null;
  version: string | null;
  installHint: string;
  loginHint: string;
};

export type WorktreeInfo = {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  dirtySummary: string | null;
  changedFiles: string[];
};

export type WorkspaceProject = {
  name: string;
  path: string;
  relativePath: string;
  isGit: boolean;
  worktrees: WorktreeInfo[];
};

export type ProjectInspection = {
  path: string;
  exists: boolean;
  isDir: boolean;
  isGit: boolean;
  entries: string[];
  projects: WorkspaceProject[];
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
  assignedAgentId: string | null;
  workProjectPath: string | null;
  workWorktreePath: string | null;
  workBranch: string | null;
  mountedProjects: Record<string, boolean>;
  selectedWorktrees: Record<string, string>;
  error: string | null;
  createdAt: string;
  turns: Turn[];
  proposals: Proposal[];
};
