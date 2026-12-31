import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const stubs = fileURLToPath(new URL("./stubs", import.meta.url));

async function waitForStatus(id: string, status: string, getDiscussion: (id: string) => { status: string } | null) {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const discussion = getDiscussion(id);
    if (discussion?.status === status) return discussion;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${status}`);
}

describe("discussion flow", () => {
  const originalPath = process.env.PATH;
  const dataDir = mkdtempSync(join(tmpdir(), "sparkbom-test-"));

  afterEach(() => {
    process.env.PATH = originalPath;
  });

  it("runs independent proposals, critiques, and a human decision without writing the project", async () => {
    process.env.SPARKBOM_DATA_DIR = dataDir;
    process.env.PATH = `${stubs}:${originalPath}`;
    chmodSync(join(stubs, "codex"), 0o755);
    chmodSync(join(stubs, "grok"), 0o755);
    chmodSync(join(stubs, "dsh"), 0o755);

    const project = mkdtempSync(join(tmpdir(), "sparkbom-project-"));
    writeFileSync(join(project, "README.md"), "demo project\n");

    const { openDiscussion, startDiscussion, adoptProposal } = await import("../src/discussion.ts");
    const { getDiscussion } = await import("../src/db.ts");

    const opened = await openDiscussion(project, "下一期先做什么");
    expect(opened.status).toBe("draft");

    await startDiscussion(opened.id);
    const ready = await waitForStatus(opened.id, "awaiting_decision", getDiscussion);
    const discussion = getDiscussion(opened.id)!;
    expect(discussion.proposals).toHaveLength(3);
    expect(discussion.messages.some((message) => message.phase === "critique")).toBe(true);
    expect(ready.status).toBe("awaiting_decision");

    const decided = adoptProposal(opened.id, discussion.proposals[0]!.id);
    expect(decided.status).toBe("decided");
    expect(decided.adoptedProposalId).toBe(discussion.proposals[0]!.id);
  });
});
