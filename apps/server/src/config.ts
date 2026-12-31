import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const HOST = process.env.SPARKBOM_HOST ?? "127.0.0.1";
export const PORT = Number(process.env.SPARKBOM_PORT ?? "8787");
export const AGENT_TIMEOUT_MS = Number(process.env.SPARKBOM_AGENT_TIMEOUT_MS ?? "180000");

export function dataDir(): string {
  const dir = resolve(process.env.SPARKBOM_DATA_DIR ?? join(homedir(), ".sparkbom"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function dbPath(): string {
  return join(dataDir(), "sparkbom.db");
}
