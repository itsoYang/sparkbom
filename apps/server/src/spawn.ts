import { spawn } from "node:child_process";
import { AGENT_TIMEOUT_MS } from "./config.ts";

export type CommandResult = {
  stdout: string;
  stderr: string;
  code: number | null;
};

export function commandExists(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", `command -v ${JSON.stringify(command)}`], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

export function runCommand(options: {
  command: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
}): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? AGENT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${options.command} 超时（${timeoutMs}ms）`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}
