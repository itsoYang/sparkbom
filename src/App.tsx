import { useEffect, useMemo, useRef, useState } from "react";
import {
  adoptProposal,
  detectAgents,
  inspectProject,
  isTauri,
  listDiscussions,
  onDiscussionUpdated,
  pickProjectDir,
  startDiscussion,
} from "./api";
import type { AgentInfo, Discussion, ProjectInspection, Turn } from "./types";

const STATUS_LABEL: Record<string, string> = {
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
  "mock-alpha": "Mock Alpha",
  "mock-beta": "Mock Beta",
  human: "主持人",
  hub: "Hub",
};

const AGENT_MARK: Record<string, string> = {
  codex: "C",
  grok: "G",
  dsh: "D",
  "mock-alpha": "A",
  "mock-beta": "B",
  human: "我",
  hub: "H",
};

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

export default function App() {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [selected, setSelected] = useState<string[]>(["mock-alpha", "mock-beta"]);
  const [history, setHistory] = useState<Discussion[]>([]);
  const [query, setQuery] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [topic, setTopic] = useState("");
  const [snapshot, setSnapshot] = useState<ProjectInspection | null>(null);
  const [discussion, setDiscussion] = useState<Discussion | null>(null);
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const rooms = history.filter((item) => item.topic.toLowerCase().includes(query.trim().toLowerCase()));
  const availableSelected = selected.filter((id) => agents.find((agent) => agent.id === id)?.available);

  useEffect(() => {
    if (!isTauri()) {
      setError("请用桌面应用启动 SparkBom。");
      return;
    }
    void detectAgents().then((items) => {
      setAgents(items);
      const real = items.filter((item) => item.available && !item.id.startsWith("mock-")).map((item) => item.id);
      setSelected(real.length >= 2 ? real : ["mock-alpha", "mock-beta"]);
    });
    void listDiscussions().then(setHistory);
    let unlisten: (() => void) | undefined;
    void onDiscussionUpdated((next) => {
      setDiscussion((current) => (current?.id === next.id ? next : current));
      setHistory((prev) => [next, ...prev.filter((item) => item.id !== next.id)]);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [discussion?.turns.length, discussion?.status]);

  async function chooseProject() {
    const path = await pickProjectDir();
    if (!path) return;
    setProjectPath(path);
    setSnapshot(await inspectProject(path));
  }

  async function onCreate() {
    setBusy(true);
    setError(null);
    try {
      const created = await startDiscussion(projectPath, topic, availableSelected);
      setDiscussion(created);
      setComposing(false);
      setTopic("");
      setHistory(await listDiscussions());
    } catch (err) {
      setError(String(err));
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
      setError(String(err));
    } finally {
      setBusy(false);
    }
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
              <small>桌面讨论室</small>
            </div>
          </div>
          <div className="sidebar-actions">
            <label className="search">
              <span>⌕</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索讨论室" />
            </label>
            <button type="button" className="icon-btn" onClick={() => setComposing(true)} aria-label="新建讨论室">
              +
            </button>
          </div>
        </div>

        <section className="side-block">
          <p className="side-label">本机 Agent</p>
          {agents.map((agent) => (
            <label key={agent.id} className="side-item agent">
              <span className={`avatar ${agent.id}`}>{AGENT_MARK[agent.id]}</span>
              <div>
                <strong>{agent.name}</strong>
                <small>{agent.available ? agent.detail : "未安装"}</small>
              </div>
              <input
                type="checkbox"
                checked={selected.includes(agent.id)}
                disabled={!agent.available}
                onChange={() =>
                  setSelected((prev) =>
                    prev.includes(agent.id) ? prev.filter((id) => id !== agent.id) : [...prev, agent.id],
                  )
                }
              />
            </label>
          ))}
        </section>

        <section className="side-block grow">
          <p className="side-label">讨论室</p>
          {rooms.map((item) => (
            <button
              key={item.id}
              type="button"
              className={discussion?.id === item.id ? "side-item room active" : "side-item room"}
              onClick={() => {
                setComposing(false);
                setDiscussion(item);
              }}
            >
              <span className="avatar room-avatar">{item.topic.slice(0, 1)}</span>
              <div>
                <strong>{item.topic}</strong>
                <small>{STATUS_LABEL[item.status] ?? item.status}</small>
              </div>
            </button>
          ))}
        </section>

        <footer className="sidebar-foot">
          <span className="avatar human">我</span>
          <div>
            <strong>主持人</strong>
            <small>已选 {availableSelected.length} 个 Agent</small>
          </div>
        </footer>
      </aside>

      <main className="chat">
        <header className="chat-head">
          <div>
            <h1>{discussion?.topic ?? (composing ? "新建讨论室" : "选择一个讨论室")}</h1>
            <p>
              {discussion
                ? `${STATUS_LABEL[discussion.status] ?? discussion.status} · ${discussion.projectPath}`
                : "多个本机 Agent 在同一窗口里讨论方案。"}
            </p>
          </div>
        </header>

        <div className="thread" ref={threadRef}>
          {composing && (
            <div className="composer-card">
              <label>
                本地项目目录
                <input value={projectPath} onChange={(event) => setProjectPath(event.target.value)} />
              </label>
              <button type="button" className="ghost" onClick={() => void chooseProject()}>
                选择目录
              </button>
              {snapshot && (
                <p className="snapshot">
                  {snapshot.isDir ? snapshot.path : "路径不可用"}
                  {snapshot.isGit ? " · Git" : ""}
                  {snapshot.entries.length > 0 ? ` · ${snapshot.entries.slice(0, 4).join(" ")}` : ""}
                </p>
              )}
              <label>
                议题
                <textarea value={topic} onChange={(event) => setTopic(event.target.value)} rows={3} />
              </label>
              <div className="composer-actions">
                <button type="button" className="ghost" onClick={() => setComposing(false)}>
                  取消
                </button>
                <button type="button" className="primary" disabled={busy} onClick={() => void onCreate()}>
                  开始讨论
                </button>
              </div>
            </div>
          )}

          {!discussion && !composing && (
            <div className="empty-chat">
              <p>从左侧打开讨论室，或点 + 新建。</p>
            </div>
          )}

          {discussion?.turns.map((turn) => <MessageBubble key={turn.id} turn={turn} />)}
          {adopted && <p className="adopted-banner">已采纳 {AGENT_LABEL[adopted.agentId]} 的方案</p>}
          {discussion?.error && <p className="error">{discussion.error}</p>}
        </div>

        <footer className="chat-foot">
          {discussion?.status === "awaiting_decision" ? (
            <div className="decide">
              <span>由你收口</span>
              {discussion.proposals.map((proposal) => (
                <button key={proposal.id} type="button" disabled={busy} onClick={() => void onAdopt(proposal.id)}>
                  采纳 {AGENT_LABEL[proposal.agentId]}
                </button>
              ))}
            </div>
          ) : (
            <div className="input-bar">
              <button type="button" className="icon-btn" onClick={() => setComposing(true)} aria-label="新建讨论室">
                +
              </button>
              <input readOnly value={discussion ? `给 ${discussion.topic} 发消息` : "先新建或选择一个讨论室"} />
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </footer>
      </main>
    </div>
  );
}

function MessageBubble({ turn }: { turn: Turn }) {
  const mine = turn.agentId === "human";
  const system = turn.agentId === "hub";
  if (system) {
    return (
      <div className="system-msg">
        <span>{turn.content}</span>
      </div>
    );
  }
  return (
    <article className={mine ? "bubble-row mine" : "bubble-row"}>
      {!mine && <span className={`avatar ${turn.agentId}`}>{AGENT_MARK[turn.agentId] ?? "?"}</span>}
      <div className="bubble-wrap">
        <header>
          <strong>{AGENT_LABEL[turn.agentId] ?? turn.agentId}</strong>
          <time>{formatTime(turn.createdAt)}</time>
        </header>
        <div className="bubble">
          <pre>{turn.content}</pre>
        </div>
      </div>
      {mine && <span className="avatar human">我</span>}
    </article>
  );
}
