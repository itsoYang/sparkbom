import type { AgentAvailability, AgentKind } from "@sparkbom/shared";
import { agentName } from "./prompts.ts";
import { commandExists, runCommand } from "./spawn.ts";

export type AgentAdapter = {
  id: AgentKind;
  command: string;
  args: (prompt: string, projectPath: string) => string[];
};

export const ADAPTERS: AgentAdapter[] = [
  {
    id: "codex",
    command: "codex",
    args: (prompt, projectPath) => ["exec", "--sandbox", "read-only", "-C", projectPath, prompt],
  },
  {
    id: "grok",
    command: "grok",
    args: (prompt, projectPath) => [
      "--cwd",
      projectPath,
      "--sandbox",
      "read-only",
      "--tools",
      "read_file,grep,list_dir",
      "-p",
      prompt,
    ],
  },
  {
    id: "dsh",
    command: "dsh",
    args: (prompt) => ["--profile", "headless", "--approval-policy", "never", prompt],
  },
];

export async function probeAgents(): Promise<AgentAvailability[]> {
  return Promise.all(
    ADAPTERS.map(async (adapter) => {
      const available = await commandExists(adapter.command);
      return {
        id: adapter.id,
        name: agentName(adapter.id),
        command: adapter.command,
        available,
        detail: available ? `已找到 ${adapter.command}` : `未找到 ${adapter.command}，请先在本机安装并登录`,
      };
    }),
  );
}

export async function runAdapter(
  adapter: AgentAdapter,
  prompt: string,
  projectPath: string,
): Promise<string> {
  const result = await runCommand({
    command: adapter.command,
    args: adapter.args(prompt, projectPath),
    cwd: projectPath,
  });
  const output = result.stdout.trim() || result.stderr.trim();
  if (result.code !== 0) {
    throw new Error(output || `${adapter.command} 退出码 ${result.code}`);
  }
  if (!output) {
    throw new Error(`${adapter.command} 没有返回内容`);
  }
  return output;
}
