export type ThemeMode = 'system' | 'light' | 'dark'

export type AgentId = 'codex' | 'grok' | 'deepseek' | 'claude' | 'gemini' | 'mock-alpha' | 'mock-beta'

export type AgentStatus = 'ready' | 'offline' | 'auth_required'

export interface AgentCLI {
  id: AgentId
  name: string
  cliName: string
  binaryPath: string
  version: string
  model: string
  status: AgentStatus
  enabled: boolean
  sandboxFlags: string
  latencyMs?: number
  statusNote: string
  specialty: string
  installHint: string
}

export interface GitWorktree {
  id: string
  name: string
  branch: string
  path: string
  head: string
  isMain?: boolean
  dirtySummary?: string
  changedFiles?: string[]
}

export interface WorkspaceProject {
  id: string
  name: string
  relativePath: string
  worktrees: GitWorktree[]
}

export interface WorkspacePreset {
  id: string
  name: string
  rootPath: string
  projects: WorkspaceProject[]
}

export interface MountedProjectScope {
  projectId: string
  projectName: string
  relativePath: string
  isGit: boolean
  activeWorktreeId: string
  worktrees: GitWorktree[]
  mounted: boolean
}

export interface CodeRef {
  id: string
  kind: 'file' | 'git' | 'worktree'
  projectName: string
  worktreeBranch?: string
  label: string
  path: string
  meta: string
  snippet: string
}

export interface ProposalData {
  id: string
  code: string
  title: string
  summary: string
  points: string[]
  tradeoff: string
  refs: string[]
}

export interface CritiqueData {
  id: string
  targetProposalId: string
  targetCode: string
  targetAuthorName: string
  quotedExcerpt: string
  severity: 'high' | 'medium' | 'info'
  severityLabel: string
  findingTitle: string
  refs: string[]
}

export interface ChatMessage {
  id: string
  sender: 'user' | 'hub' | AgentId
  dateGroup?: string
  time: string
  text: string
  proposal?: ProposalData
  critique?: CritiqueData
  refs?: string[]
}

export interface DecisionRecord {
  adoptedProposalId: string | 'hybrid' | 'deferred'
  adoptedLabel: string
  absorbedCritiqueIds: string[]
  note: string
  decidedAt: string
}

export interface GroupChat {
  id: string
  title: string
  workspaceName: string
  workspacePath: string
  projects: MountedProjectScope[]
  updatedAt: string
  participantIds: AgentId[]
  messages: ChatMessage[]
  decision?: DecisionRecord
  assignment?: {
    agentId: AgentId
    agentName: string
    projectPath: string
    worktreePath: string
    branch: string
  }
}

export type SettingsTab = 'agents' | 'appearance' | 'readonly'
