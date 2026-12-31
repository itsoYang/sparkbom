import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { promisify } from "node:util";
import type { ProjectSnapshot } from "@sparkbom/shared";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: 8000,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
}

export async function inspectProject(inputPath: string): Promise<ProjectSnapshot> {
  const path = resolve(inputPath);
  const snapshot: ProjectSnapshot = {
    path,
    name: basename(path),
    exists: false,
    isDirectory: false,
    entries: [],
    git: { available: false, branch: null, recentCommits: [] },
  };

  try {
    const info = await stat(path);
    snapshot.exists = true;
    snapshot.isDirectory = info.isDirectory();
  } catch {
    return snapshot;
  }

  if (!snapshot.isDirectory) return snapshot;

  const hidden = new Set([".git", "node_modules", "dist", "data"]);
  const entries = await readdir(path, { withFileTypes: true });
  snapshot.entries = entries
    .filter((entry) => !hidden.has(entry.name))
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 40);

  try {
    const branch = await git(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const log = await git(path, ["log", "-8", "--oneline"]);
    snapshot.git = {
      available: true,
      branch,
      recentCommits: log ? log.split("\n") : [],
    };
  } catch {
    snapshot.git = { available: false, branch: null, recentCommits: [] };
  }

  return snapshot;
}
