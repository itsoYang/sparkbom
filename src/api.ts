import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AgentInfo, Discussion, ProjectInspection, WorktreeInfo } from "./types";

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function detectAgents(): Promise<AgentInfo[]> {
  return invoke("detect_agents");
}

export function setAgentPath(agentId: string, path: string): Promise<AgentInfo[]> {
  return invoke("set_agent_path", { agentId, path });
}

export function startAgentLogin(agentId: string): Promise<string> {
  return invoke("start_agent_login", { agentId });
}

export function disabledAgents(): Promise<string[]> {
  return invoke("disabled_agents");
}

export function setAgentEnabled(agentId: string, enabled: boolean): Promise<string[]> {
  return invoke("set_agent_enabled", { agentId, enabled });
}

export function openPath(path: string): Promise<void> {
  return invoke("open_path", { path });
}

export function stopDiscussion(discussionId: string): Promise<Discussion> {
  return invoke("stop_discussion", { discussionId });
}

export function retryDiscussion(discussionId: string): Promise<Discussion> {
  return invoke("retry_discussion", { discussionId });
}

export function inspectProject(path: string): Promise<ProjectInspection> {
  return invoke("inspect_project", { path });
}

export function pickProjectDir(): Promise<string | null> {
  return invoke("pick_project_dir");
}

export function listDiscussions(): Promise<Discussion[]> {
  return invoke("list_discussions");
}

export function startDiscussion(projectPath: string, topic: string, agentIds: string[]): Promise<Discussion> {
  return invoke("start_discussion", {
    request: { projectPath, topic, agentIds },
  });
}

export function sendHumanMessage(discussionId: string, content: string): Promise<Discussion> {
  return invoke("send_human_message", { discussionId, content });
}

export function adoptProposal(discussionId: string, proposalId: string): Promise<Discussion> {
  return invoke("adopt_proposal", { discussionId, proposalId });
}

export function createWorktree(projectPath: string, branch: string): Promise<WorktreeInfo> {
  return invoke("create_worktree", { projectPath, branch });
}

export function worktreeDiff(worktreePath: string): Promise<string> {
  return invoke("worktree_diff", { worktreePath });
}

export function setDiscussionContext(
  discussionId: string,
  mountedProjects: Record<string, boolean>,
  selectedWorktrees: Record<string, string>,
): Promise<Discussion> {
  return invoke("set_discussion_context", {
    discussionId,
    context: { mountedProjects, selectedWorktrees },
  });
}

export function assignWork(
  discussionId: string,
  agentId: string,
  projectPath: string,
  branch?: string,
  useCurrentWorktree = false,
  worktreePath?: string,
): Promise<Discussion> {
  return invoke("assign_work", {
    request: {
      discussionId,
      agentId,
      projectPath,
      branch: branch ?? null,
      useCurrentWorktree,
      worktreePath: worktreePath ?? null,
    },
  });
}

export function onDiscussionUpdated(handler: (discussion: Discussion) => void): Promise<UnlistenFn> {
  return listen<Discussion>("discussion-updated", (event) => handler(event.payload));
}
