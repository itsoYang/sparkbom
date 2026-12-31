import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { WebSocketServer } from "ws";
import { probeAgents } from "./adapters.ts";
import { HOST, PORT } from "./config.ts";
import { getDiscussion, listDiscussions } from "./db.ts";
import { adoptProposal, openDiscussion, startDiscussion } from "./discussion.ts";
import { subscribe } from "./events.ts";
import { inspectProject } from "./project.ts";

const app = new Hono();
app.use("/api/*", cors());

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/agents", async (c) => c.json(await probeAgents()));

app.get("/api/project", async (c) => {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "缺少 path" }, 400);
  return c.json(await inspectProject(path));
});

app.get("/api/discussions", (c) => c.json(listDiscussions()));

app.get("/api/discussions/:id", (c) => {
  const discussion = getDiscussion(c.req.param("id"));
  if (!discussion) return c.json({ error: "讨论不存在" }, 404);
  return c.json(discussion);
});

app.post("/api/discussions", async (c) => {
  try {
    const body = await c.req.json<{ projectPath?: string; topic?: string }>();
    const discussion = await openDiscussion(body.projectPath ?? "", body.topic ?? "");
    return c.json(discussion, 201);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

app.post("/api/discussions/:id/start", async (c) => {
  try {
    return c.json(await startDiscussion(c.req.param("id")));
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

app.post("/api/discussions/:id/adopt", async (c) => {
  try {
    const body = await c.req.json<{ proposalId?: string }>();
    return c.json(adoptProposal(c.req.param("id"), body.proposalId ?? ""));
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

const server = createServer(getRequestListener(app.fetch));
server.listen(PORT, HOST, () => {
  console.log(`SparkBom Hub http://${HOST}:${PORT}`);
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (socket) => {
  const unsubscribe = subscribe((event) => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(event));
    }
  });
  socket.on("close", unsubscribe);
});
