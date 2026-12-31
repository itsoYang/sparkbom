import type {
  AgentAvailability,
  Discussion,
  DiscussionSummary,
  HubEvent,
  ProjectSnapshot,
} from "@sparkbom/shared";

async function readJson<T>(response: Response): Promise<T> {
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error ?? `请求失败 ${response.status}`);
  }
  return data;
}

export function fetchAgents(): Promise<AgentAvailability[]> {
  return fetch("/api/agents").then((response) => readJson(response));
}

export function inspectProject(path: string): Promise<ProjectSnapshot> {
  return fetch(`/api/project?path=${encodeURIComponent(path)}`).then((response) => readJson(response));
}

export function listDiscussions(): Promise<DiscussionSummary[]> {
  return fetch("/api/discussions").then((response) => readJson(response));
}

export function fetchDiscussion(id: string): Promise<Discussion> {
  return fetch(`/api/discussions/${id}`).then((response) => readJson(response));
}

export function createDiscussion(projectPath: string, topic: string): Promise<Discussion> {
  return fetch("/api/discussions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectPath, topic }),
  }).then((response) => readJson(response));
}

export function startDiscussion(id: string): Promise<Discussion> {
  return fetch(`/api/discussions/${id}/start`, { method: "POST" }).then((response) => readJson(response));
}

export function adoptProposal(id: string, proposalId: string): Promise<Discussion> {
  return fetch(`/api/discussions/${id}/adopt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proposalId }),
  }).then((response) => readJson(response));
}

export function connectHub(onEvent: (event: HubEvent) => void): () => void {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${location.host}/ws`);
  socket.addEventListener("message", (message) => {
    onEvent(JSON.parse(String(message.data)) as HubEvent);
  });
  return () => socket.close();
}
