import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentAvailability,
  Discussion,
  DiscussionMessage,
  DiscussionSummary,
  ProjectSnapshot,
} from "@sparkbom/shared";
import {
  adoptProposal,
  connectHub,
  createDiscussion,
  fetchAgents,
  fetchDiscussion,
  inspectProject,
  listDiscussions,
  startDiscussion,
} from "./api";

const STATUS_LABEL: Record<Discussion["status"], string> = {
  draft: "待开始",
  proposing: "独立发言",
  critiquing: "交叉挑错",
  awaiting_decision: "等人收口",
  decided: "已采纳",
  failed: "失败",
};

const AGENT_LABEL: Record<string, string> = {
  codex: "Codex",
  grok: "Grok Build",
  dsh: "DeepSeek Harness",
  human: "主持人",
  hub: "Hub",
};

const AGENT_MARK: Record<string, string> = {
  codex: "C",
  grok: "G",
  dsh: "D",
  human: "我",
  hub: "H",
};

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function preview(text: string): string {
  return text.replace(/\s+/g, " ").slice(0, 28);
}

export function App() {
  const [agents, setAgents] = useState<AgentAvailability[]>([]);
  const [history, setHistory] = useState<DiscussionSummary[]>([]);
  const [query, setQuery] = useState("");
  const [projectPath, setProjectPath] = useState("/workspace");
  const [topic, setTopic] = useState("");
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [discussion, setDiscussion] = useState<Discussion | null>(null);
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const availableCount = agents.filter((agent) => agent.available).length;
  const rooms = history.filter((item) => item.topic.toLowerCase().includes(query.trim().toLowerCase()));

  async function refreshHistory() {
    setHistory(await listDiscussions());
  }

  useEffect(() => {
    void fetchAgents().then(setAgents).catch((err: Error) => setError(err.message));
    void refreshHistory().catch((err: Error) => setError(err.message));
    return connectHub((event) => {
      if (event.type === "discussion.updated") {
        setDiscussion((current) => (current?.id === event.discussion.id ? event.discussion : current));
        void refreshHistory();
      }
      if (event.type === "agents.updated") setAgents(event.agents);
    });
  }, []);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [discussion?.messages.length, discussion?.status]);

  async function onInspect() {
    setError(null);
    try {
      setSnapshot(await inspectProject(projectPath));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function onCreate() {
    setBusy(true);
    setError(null);
    try {
      const created = await createDiscussion(projectPath, topic);
      setDiscussion(created);
      setComposing(false);
      setTopic("");
      await refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onStart() {
    if (!discussion) return;
    setBusy(true);
    setError(null);
    try {
      setDiscussion(await startDiscussion(discussion.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onAdopt(proposalId: string) {
    if (!discussion) return;
    setBusy(true);
    setError(null);
    try {
      setDiscussion(await adoptProposal(discussion.id, proposalId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onOpen(id: string) {
    setError(null);
    setComposing(false);
    setDiscussion(await fetchDiscussion(id));
  }

  const adopted = useMemo(
    () => discussion?.proposals.find((proposal) => proposal.id === discussion.adoptedProposalId),
    [discussion],
  );

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="brand">
            <span className="brand-mark">S</span>
            <div>
              <strong>SparkBom</strong>
              <small>本机讨论室</small>
            </div>
          </div>
          <div className="sidebar-actions">
            <label className="search">
              <span>⌕</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索讨论室"
              />
            </label>
            <button type="button" className="icon-btn" onClick={() => setComposing(true)} aria-label="新建讨论室">
              +
            </button>
          </div>
        </div>

        <section className="side-block">
          <p className="side-label">本机 Agent</p>
          {agents.map((agent) => (
            <div key={agent.id} className="side-item agent">
              <span className={`avatar ${agent.id}`}>{AGENT_MARK[agent.id]}</span>
              <div>
                <strong>{agent.name}</strong>
                <small>{agent.available ? "已接入" : "未安装"}</small>
              </div>
              <i className={agent.available ? "dot on" : "dot"} />
            </div>
          ))}
        </section>

        <section className="side-block grow">
          <p className="side-label">讨论室</p>
          {rooms.length === 0 && <p className="side-empty">还没有讨论室</p>}
          {rooms.map((item) => (
            <button
              key={item.id}
              type="button"
              className={discussion?.id === item.id ? "side-item room active" : "side-item room"}
              onClick={() => void onOpen(item.id)}
            >
              <span className="avatar room-avatar">{item.topic.slice(0, 1)}</span>
              <div>
                <strong>{item.topic}</strong>
                <small>
                  {STATUS_LABEL[item.status]} · {preview(item.projectPath)}
                </small>
              </div>
            </button>
          ))}
        </section>

        <footer className="sidebar-foot">
          <span className="avatar human">我</span>
          <div>
            <strong>主持人</strong>
            <small>可用 Agent {availableCount} 个</small>
          </div>
        </footer>
      </aside>

      <main className="chat">
        <header className="chat-head">
          {discussion ? (
            <>
              <div>
                <h1>{discussion.topic}</h1>
                <p>
                  {STATUS_LABEL[discussion.status]} · {discussion.projectPath}
                </p>
              </div>
              {discussion.status === "draft" && (
                <button type="button" className="primary" disabled={busy} onClick={() => void onStart()}>
                  开始讨论
                </button>
              )}
            </>
          ) : (
            <div>
              <h1>{composing ? "新建讨论室" : "选择一个讨论室"}</h1>
              <p>多个 Agent 在同一会话里独立发言、交叉挑错，最后由你收口。</p>
            </div>
          )}
        </header>

        <div className="thread" ref={threadRef}>
          {composing && (
            <div className="composer-card">
              <label>
                本地项目目录
                <input value={projectPath} onChange={(event) => setProjectPath(event.target.value)} />
              </label>
              <button type="button" className="ghost" onClick={() => void onInspect()}>
                查看项目
              </button>
              {snapshot && (
                <p className="snapshot">
                  {snapshot.isDirectory ? snapshot.path : "路径不可用"}
                  {snapshot.git.available ? ` · ${snapshot.git.branch}` : ""}
                  {snapshot.entries.length > 0 ? ` · ${snapshot.entries.slice(0, 4).join(" ")}` : ""}
                </p>
              )}
              <label>
                议题
                <textarea
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  rows={3}
                  placeholder="例如：下一期先做讨论室的哪一块"
                />
              </label>
              <div className="composer-actions">
                <button type="button" className="ghost" onClick={() => setComposing(false)}>
                  取消
                </button>
                <button type="button" className="primary" disabled={busy} onClick={() => void onCreate()}>
                  打开讨论室
                </button>
              </div>
            </div>
          )}

          {!discussion && !composing && (
            <div className="empty-chat">
              <p>从左侧打开讨论室，或点 + 新建。</p>
            </div>
          )}

          {discussion?.messages.map((message) => (
            <MessageBubble key={message.id} message={message} />
          ))}

          {adopted && <p className="adopted-banner">已采纳 {AGENT_LABEL[adopted.agentId]} 的方案</p>}
          {discussion?.error && <p className="error">{discussion.error}</p>}
        </div>

        <footer className="chat-foot">
          {discussion?.status === "awaiting_decision" ? (
            <div className="decide">
              <span>由你收口</span>
              {discussion.proposals.map((proposal) => (
                <button
                  key={proposal.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void onAdopt(proposal.id)}
                >
                  采纳 {AGENT_LABEL[proposal.agentId]}
                </button>
              ))}
            </div>
          ) : (
            <div className="input-bar">
              <button type="button" className="icon-btn" onClick={() => setComposing(true)} aria-label="新建讨论室">
                +
              </button>
              <input
                readOnly
                value={
                  discussion
                    ? discussion.status === "draft"
                      ? "讨论室已打开，点右上角开始讨论"
                      : `给 ${discussion.topic} 发消息`
                    : "先新建或选择一个讨论室"
                }
              />
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </footer>
      </main>
    </div>
  );
}

function MessageBubble({ message }: { message: DiscussionMessage }) {
  const mine = message.agentId === "human";
  const system = message.agentId === "hub" || message.phase === "system";

  if (system) {
    return (
      <div className="system-msg">
        <span>{message.content}</span>
      </div>
    );
  }

  return (
    <article className={mine ? "bubble-row mine" : "bubble-row"}>
      {!mine && <span className={`avatar ${message.agentId}`}>{AGENT_MARK[message.agentId] ?? "?"}</span>}
      <div className="bubble-wrap">
        <header>
          <strong>{AGENT_LABEL[message.agentId] ?? message.agentId}</strong>
          <time>{formatTime(message.createdAt)}</time>
        </header>
        <div className="bubble">
          <pre>{message.content}</pre>
        </div>
      </div>
      {mine && <span className="avatar human">我</span>}
    </article>
  );
}
