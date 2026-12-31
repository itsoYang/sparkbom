import { useEffect, useMemo, useState } from "react";
import type {
  AgentAvailability,
  Discussion,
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

export function App() {
  const [agents, setAgents] = useState<AgentAvailability[]>([]);
  const [history, setHistory] = useState<DiscussionSummary[]>([]);
  const [projectPath, setProjectPath] = useState("/workspace");
  const [topic, setTopic] = useState("下一期先做讨论室的哪一块");
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [discussion, setDiscussion] = useState<Discussion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const availableCount = agents.filter((agent) => agent.available).length;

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
    setDiscussion(await fetchDiscussion(id));
  }

  const adopted = useMemo(
    () => discussion?.proposals.find((proposal) => proposal.id === discussion.adoptedProposalId),
    [discussion],
  );

  return (
    <div className="shell">
      <header className="top">
        <div>
          <p className="eyebrow">本机讨论室</p>
          <h1>SparkBom</h1>
        </div>
        <p className="lede">多个编码 Agent 只读同一个本地项目，先独立给方案，再互相挑漏洞，最后由人收口。</p>
      </header>

      <section className="agents">
        {agents.map((agent) => (
          <article key={agent.id} className={agent.available ? "chip on" : "chip"}>
            <strong>{agent.name}</strong>
            <span>{agent.detail}</span>
          </article>
        ))}
        <p className="hint">当前可用 {availableCount} 个。开始讨论至少需要 2 个。</p>
      </section>

      <main className="layout">
        <aside className="panel">
          <h2>新讨论</h2>
          <label>
            本地项目目录
            <input value={projectPath} onChange={(event) => setProjectPath(event.target.value)} />
          </label>
          <button type="button" onClick={() => void onInspect()}>
            查看项目
          </button>
          {snapshot && (
            <div className="snapshot">
              <p>
                {snapshot.isDirectory ? snapshot.path : "路径不可用"}
                {snapshot.git.available ? ` · ${snapshot.git.branch}` : ""}
              </p>
              <ul>
                {snapshot.entries.slice(0, 8).map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
              {snapshot.git.recentCommits.length > 0 && (
                <ol>
                  {snapshot.git.recentCommits.map((commit) => (
                    <li key={commit}>{commit}</li>
                  ))}
                </ol>
              )}
            </div>
          )}
          <label>
            议题
            <textarea value={topic} onChange={(event) => setTopic(event.target.value)} rows={4} />
          </label>
          <button type="button" className="primary" disabled={busy} onClick={() => void onCreate()}>
            打开讨论室
          </button>

          <h2>历史</h2>
          <ul className="history">
            {history.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => void onOpen(item.id)}>
                  <span>{item.topic}</span>
                  <small>{STATUS_LABEL[item.status]}</small>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="room panel">
          {!discussion ? (
            <p className="empty">打开一个讨论室后，发言会按时间出现在这里。</p>
          ) : (
            <>
              <div className="room-head">
                <div>
                  <p className="eyebrow">{STATUS_LABEL[discussion.status]}</p>
                  <h2>{discussion.topic}</h2>
                  <p className="path">{discussion.projectPath}</p>
                </div>
                {discussion.status === "draft" && (
                  <button type="button" className="primary" disabled={busy} onClick={() => void onStart()}>
                    开始两轮讨论
                  </button>
                )}
              </div>

              {discussion.error && <p className="error">{discussion.error}</p>}
              {adopted && <p className="adopted">已采纳 {AGENT_LABEL[adopted.agentId]} 的方案</p>}

              <ol className="thread">
                {discussion.messages.map((message) => (
                  <li key={message.id} className={`msg ${message.phase}`}>
                    <header>
                      <strong>{AGENT_LABEL[message.agentId] ?? message.agentId}</strong>
                      <span>{message.phase}</span>
                    </header>
                    <pre>{message.content}</pre>
                  </li>
                ))}
              </ol>

              {discussion.status === "awaiting_decision" && (
                <div className="decide">
                  <h3>由人收口</h3>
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
              )}
            </>
          )}
        </section>
      </main>

      {error && <p className="error banner">{error}</p>}
    </div>
  );
}
