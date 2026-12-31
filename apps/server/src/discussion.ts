import type { AgentKind, Discussion } from "@sparkbom/shared";
import { ADAPTERS, probeAgents, runAdapter } from "./adapters.ts";
import {
  addMessage,
  addProposal,
  createDiscussion,
  getDiscussion,
  updateDiscussion,
} from "./db.ts";
import { publish } from "./events.ts";
import { newId, nowIso } from "./ids.ts";
import { agentName, critiquePrompt, proposalPrompt } from "./prompts.ts";
import { inspectProject } from "./project.ts";

const running = new Set<string>();

function emit(id: string): Discussion {
  const discussion = getDiscussion(id);
  if (!discussion) throw new Error(`discussion ${id} not found`);
  publish({ type: "discussion.updated", discussion });
  return discussion;
}

function note(discussionId: string, content: string): void {
  addMessage({
    id: newId(),
    discussionId,
    agentId: "hub",
    phase: "system",
    content,
    createdAt: nowIso(),
  });
}

export async function openDiscussion(projectPath: string, topic: string): Promise<Discussion> {
  const snapshot = await inspectProject(projectPath);
  if (!snapshot.exists || !snapshot.isDirectory) {
    throw new Error("项目路径必须是本机上已存在的目录");
  }
  const trimmed = topic.trim();
  if (!trimmed) throw new Error("议题不能为空");

  const discussion = createDiscussion({
    id: newId(),
    projectPath: snapshot.path,
    topic: trimmed,
    now: nowIso(),
  });
  note(discussion.id, `已打开讨论室，工作区 ${snapshot.path}。讨论期只读，Hub 不会改代码。`);
  return emit(discussion.id);
}

export async function startDiscussion(id: string): Promise<Discussion> {
  const discussion = getDiscussion(id);
  if (!discussion) throw new Error("讨论不存在");
  if (discussion.status !== "draft") throw new Error("只有尚未开始的讨论可以启动");
  if (running.has(id)) throw new Error("讨论已在进行中");

  const agents = (await probeAgents()).filter((agent) => agent.available);
  if (agents.length < 2) {
    throw new Error("至少需要两个本机 Agent CLI 可用，才能开始交叉讨论");
  }

  running.add(id);
  updateDiscussion(id, { status: "proposing", error: null, now: nowIso() });
  note(id, `第一轮：${agents.map((agent) => agent.name).join("、")} 独立给出方案。`);
  emit(id);

  void runRounds(id, agents.map((agent) => agent.id)).finally(() => running.delete(id));
  return getDiscussion(id)!;
}

async function runRounds(id: string, agentIds: AgentKind[]): Promise<void> {
  const discussion = getDiscussion(id);
  if (!discussion) return;

  try {
    await Promise.all(agentIds.map((agentId) => collectProposal(discussion, agentId)));
    const afterProposals = getDiscussion(id);
    if (!afterProposals || afterProposals.proposals.length < 2) {
      throw new Error("成功提交的方案不足两份，无法交叉验证");
    }

    updateDiscussion(id, { status: "critiquing", now: nowIso() });
    note(id, "第二轮：各 Agent 阅读全部方案并互相挑漏洞。");
    emit(id);

    const speakers = afterProposals.proposals.map((proposal) => proposal.agentId);
    await Promise.all(speakers.map((agentId) => collectCritique(afterProposals, agentId)));

    updateDiscussion(id, { status: "awaiting_decision", now: nowIso() });
    note(id, "交叉验证结束。请由人收口，选择采纳哪一份方案。讨论过程没有改代码。");
    emit(id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateDiscussion(id, { status: "failed", error: message, now: nowIso() });
    note(id, `讨论失败：${message}`);
    emit(id);
  }
}

async function collectProposal(discussion: Discussion, agentId: AgentKind): Promise<void> {
  const adapter = ADAPTERS.find((item) => item.id === agentId);
  if (!adapter) return;
  try {
    const content = await runAdapter(
      adapter,
      proposalPrompt(discussion.topic, discussion.projectPath),
      discussion.projectPath,
    );
    addProposal({
      id: newId(),
      discussionId: discussion.id,
      agentId,
      content,
      createdAt: nowIso(),
    });
    addMessage({
      id: newId(),
      discussionId: discussion.id,
      agentId,
      phase: "proposal",
      content,
      createdAt: nowIso(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addMessage({
      id: newId(),
      discussionId: discussion.id,
      agentId,
      phase: "proposal",
      content: `${agentName(agentId)} 未能给出方案：${message}`,
      createdAt: nowIso(),
    });
  }
  emit(discussion.id);
}

async function collectCritique(discussion: Discussion, agentId: AgentKind): Promise<void> {
  const adapter = ADAPTERS.find((item) => item.id === agentId);
  if (!adapter) return;
  try {
    const content = await runAdapter(
      adapter,
      critiquePrompt(discussion.topic, discussion.projectPath, agentId, discussion.proposals),
      discussion.projectPath,
    );
    addMessage({
      id: newId(),
      discussionId: discussion.id,
      agentId,
      phase: "critique",
      content,
      createdAt: nowIso(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    addMessage({
      id: newId(),
      discussionId: discussion.id,
      agentId,
      phase: "critique",
      content: `${agentName(agentId)} 未能完成挑错：${message}`,
      createdAt: nowIso(),
    });
  }
  emit(discussion.id);
}

export function adoptProposal(id: string, proposalId: string): Discussion {
  const discussion = getDiscussion(id);
  if (!discussion) throw new Error("讨论不存在");
  if (discussion.status !== "awaiting_decision") {
    throw new Error("只有交叉验证结束后才能收口");
  }
  const proposal = discussion.proposals.find((item) => item.id === proposalId);
  if (!proposal) throw new Error("方案不存在");

  updateDiscussion(id, {
    status: "decided",
    adoptedProposalId: proposalId,
    now: nowIso(),
  });
  addMessage({
    id: newId(),
    discussionId: id,
    agentId: "human",
    phase: "decision",
    content: `已采纳 ${agentName(proposal.agentId)} 的方案。后续改代码不在本轮讨论范围内。`,
    createdAt: nowIso(),
  });
  return emit(id);
}
