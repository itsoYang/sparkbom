import type { AgentKind, Proposal } from "@sparkbom/shared";

const AGENT_NAMES: Record<AgentKind, string> = {
  codex: "Codex",
  grok: "Grok Build",
  dsh: "DeepSeek Harness",
};

export function agentName(id: AgentKind): string {
  return AGENT_NAMES[id];
}

export function proposalPrompt(topic: string, projectPath: string): string {
  return [
    "你正在 SparkBom 讨论室中工作。这是只读讨论，禁止修改任何文件、创建分支、提交或执行会写入磁盘的命令。",
    `工作区：${projectPath}`,
    "请自行阅读该目录中的代码、目录结构和 Git 历史。",
    `议题：${topic}`,
    "请独立给出一份后续功能迭代方案，包含：目标、建议改动、风险、验证方式。",
    "不要迎合其他参与者，此时你看不到他们的发言。",
  ].join("\n");
}

export function critiquePrompt(
  topic: string,
  projectPath: string,
  selfId: AgentKind,
  proposals: Proposal[],
): string {
  const others = proposals
    .filter((proposal) => proposal.agentId !== selfId)
    .map((proposal) => `## ${agentName(proposal.agentId)}\n${proposal.content}`)
    .join("\n\n");
  const own = proposals.find((proposal) => proposal.agentId === selfId);

  return [
    "你正在 SparkBom 讨论室中做交叉验证。这是只读讨论，禁止修改任何文件、创建分支或提交。",
    `工作区：${projectPath}`,
    `议题：${topic}`,
    own ? `你先前的方案：\n${own.content}` : "你先前没有成功提交方案。",
    "其他参与者的方案：",
    others || "（没有其他方案）",
    "请指出这些方案里的漏洞、遗漏和风险，并说明哪些判断站得住。不要改代码。",
  ].join("\n\n");
}
