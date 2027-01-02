import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  assignWork,
  createWorktree,
  detectAgents,
  disabledAgents,
  inspectProject,
  isTauri,
  listDiscussions,
  onDiscussionUpdated,
  openPath,
  pickProjectDir,
  retryDiscussion,
  sendHumanMessage,
  setAgentEnabled,
  setAgentPath,
  setDiscussionContext,
  startAgentLogin,
  startDiscussion,
  stopDiscussion,
  worktreeDiff,
} from './api'
import { AssignWorkModal } from './components/AssignWorkModal'
import { ContextDrawer } from './components/ContextDrawer'
import { AgentAvatar, Icon } from './components/Icons'
import { NewGroupModal } from './components/NewGroupModal'
import { SettingsModal } from './components/SettingsModal'
import type { AgentInfo, Discussion, ProjectInspection } from './types'
import type {
  AgentCLI,
  AgentId,
  ChatMessage,
  GroupChat,
  ProposalData,
  SettingsTab,
  ThemeMode,
} from './ui-types'

const STATUS_LABEL: Record<string, string> = {
  draft: '待开始',
  proposing: '独立发言',
  critiquing: '交叉挑错',
  awaiting_decision: '讨论对齐',
  decided: '已指定',
  working: '干活中',
  worked: '已开工',
  failed: '失败',
  replying: '回复中',
}

const AGENT_META: Record<string, { uiId: AgentId; cliName: string; model: string; specialty: string; sandboxFlags: string }> = {
  codex: {
    uiId: 'codex',
    cliName: 'codex',
    model: 'codex',
    specialty: '方案与重构',
    sandboxFlags: '--sandbox read-only',
  },
  grok: {
    uiId: 'grok',
    cliName: 'grok',
    model: 'grok',
    specialty: '交叉验证',
    sandboxFlags: '--sandbox read-only',
  },
  dsh: {
    uiId: 'deepseek',
    cliName: 'dsh',
    model: 'deepseek',
    specialty: '边界推理',
    sandboxFlags: '--permission-mode read-only',
  },
  claude: {
    uiId: 'claude',
    cliName: 'claude',
    model: 'claude',
    specialty: '代码修改',
    sandboxFlags: '--permission-mode plan',
  },
  gemini: {
    uiId: 'gemini',
    cliName: 'gemini',
    model: 'gemini',
    specialty: '仓库理解',
    sandboxFlags: '-p',
  },
  'mock-alpha': {
    uiId: 'mock-alpha',
    cliName: 'mock-alpha',
    model: 'mock',
    specialty: '本地演示',
    sandboxFlags: 'read-only',
  },
  'mock-beta': {
    uiId: 'mock-beta',
    cliName: 'mock-beta',
    model: 'mock',
    specialty: '本地演示',
    sandboxFlags: 'read-only',
  },
}

function toUiAgentId(id: string): AgentId | null {
  return AGENT_META[id]?.uiId ?? null
}

function toBackendAgentId(id: AgentId): string {
  if (id === 'deepseek') return 'dsh'
  return id
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatStamp(value: string): string {
  const date = new Date(value)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return formatTime(value)
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function detectedName(agentId: string): string {
  if (agentId === 'dsh') return 'DeepSeek Harness'
  if (agentId === 'codex') return 'Codex'
  if (agentId === 'grok') return 'Grok Build'
  if (agentId === 'claude') return 'Claude Code'
  if (agentId === 'gemini') return 'Gemini CLI'
  if (agentId === 'mock-alpha') return 'Mock Alpha'
  if (agentId === 'mock-beta') return 'Mock Beta'
  return agentId
}

function folderName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}

function proposalCode(index: number): string {
  return `方案 ${String.fromCharCode(65 + index)}`
}

function firstLine(text: string): string {
  return text.split('\n').map((line) => line.trim()).find(Boolean) ?? text
}

function isFresherDiscussion(current: Discussion | undefined, next: Discussion): boolean {
  if (!current) return true
  if (next.turns.length !== current.turns.length) return next.turns.length > current.turns.length
  if (
    JSON.stringify(next.mountedProjects ?? {}) !== JSON.stringify(current.mountedProjects ?? {}) ||
    JSON.stringify(next.selectedWorktrees ?? {}) !== JSON.stringify(current.selectedWorktrees ?? {})
  ) {
    return true
  }
  const busy = (status: string) =>
    status === 'draft' || status === 'proposing' || status === 'critiquing' || status === 'replying' || status === 'working'
  return !(busy(next.status) && !busy(current.status))
}

function upsertDiscussion(prev: Discussion[], next: Discussion): Discussion[] {
  const current = prev.find((item) => item.id === next.id)
  if (!isFresherDiscussion(current, next)) return prev
  return [next, ...prev.filter((item) => item.id !== next.id)]
}

function toAgentCli(agent: AgentInfo, enabled: boolean): AgentCLI {
  const meta = AGENT_META[agent.id]
  return {
    id: meta?.uiId ?? 'codex',
    name: agent.name,
    cliName: meta?.cliName ?? agent.id,
    binaryPath: agent.binaryPath ?? (agent.available ? agent.detail : '未检测到'),
    version: agent.version ?? '—',
    model: meta?.model ?? agent.id,
    status: agent.authRequired ? 'auth_required' : agent.available ? 'ready' : 'offline',
    enabled: agent.available && !agent.authRequired && enabled,
    sandboxFlags: meta?.sandboxFlags ?? 'read-only',
    statusNote: agent.detail,
    specialty: meta?.specialty ?? '',
    installHint: agent.authRequired ? (agent.loginHint || agent.installHint || '') : (agent.installHint ?? ''),
  }
}

function discussionToGroup(
  discussion: Discussion,
  inspection: ProjectInspection | null,
): GroupChat {
  const proposals = discussion.proposals
  const proposalByAgent = new Map(proposals.map((proposal, index) => [proposal.agentId, { proposal, index }]))
  const messages: ChatMessage[] = discussion.turns.map((turn, index) => {
    const time = formatTime(turn.createdAt)
    const dateGroup = index === 0 ? formatStamp(turn.createdAt) : undefined
    if (turn.agentId === 'hub') {
      return { id: turn.id, sender: 'hub', dateGroup, time, text: turn.content }
    }
    if (turn.agentId === 'human') {
      return { id: turn.id, sender: 'user', dateGroup, time, text: turn.content }
    }
    const uiId = toUiAgentId(turn.agentId) ?? 'codex'
    const matched = turn.round === 1 ? proposalByAgent.get(turn.agentId) : undefined
    const proposal: ProposalData | undefined = matched
      ? {
          id: matched.proposal.id,
          code: proposalCode(matched.index),
          title: firstLine(matched.proposal.content).slice(0, 42),
          summary: matched.proposal.content.slice(0, 120),
          points: matched.proposal.content
            .split('\n')
            .map((line) => line.replace(/^[-*]\s*/, '').trim())
            .filter(Boolean)
            .slice(0, 4),
          tradeoff: '只读讨论，不改本地代码。',
          refs: [],
        }
      : undefined
    const critique =
      turn.round === 2
        ? {
            id: `crit-${turn.id}`,
            targetProposalId: proposals[0]?.id ?? '',
            targetCode: proposals[0] ? proposalCode(0) : '方案',
            targetAuthorName: proposals[0]
              ? (detectedName(proposals[0].agentId))
              : '方案',
            quotedExcerpt: firstLine(proposals[0]?.content ?? turn.content).slice(0, 48),
            severity: 'medium' as const,
            severityLabel: '交叉挑错',
            findingTitle: firstLine(turn.content).slice(0, 42),
            refs: [],
          }
        : undefined
    return {
      id: turn.id,
      sender: uiId,
      dateGroup,
      time,
      text: turn.content,
      proposal,
      critique,
    }
  })

  const adopted = proposals.find((proposal) => proposal.id === discussion.adoptedProposalId)
  const adoptedIndex = adopted ? proposals.findIndex((proposal) => proposal.id === adopted.id) : -1
  const projectName = folderName(discussion.projectPath)
  const discovered = inspection?.projects?.length
    ? inspection.projects
    : [
        {
          name: projectName,
          path: discussion.projectPath,
          relativePath: '.',
          isGit: Boolean(inspection?.isGit),
          worktrees: [
            {
              path: discussion.projectPath,
              branch: inspection?.isGit ? 'HEAD' : 'local',
              head: inspection?.isGit ? 'HEAD' : '—',
              isMain: true,
              dirtySummary: null,
              changedFiles: [],
            },
          ],
        },
      ]

  return {
    id: discussion.id,
    title: discussion.topic,
    workspaceName: projectName,
    workspacePath: discussion.projectPath,
    projects: discovered.map((project) => {
      const worktrees = project.worktrees.map((worktree) => ({
        id: worktree.path,
        name: worktree.isMain ? '主 Worktree' : worktree.branch,
        branch: worktree.branch,
        path: worktree.path,
        head: worktree.head,
        isMain: worktree.isMain,
        dirtySummary: worktree.dirtySummary ?? undefined,
        changedFiles: worktree.changedFiles ?? [],
      }))
      const fallbackWorktreeId = worktrees.find((item) => item.isMain)?.id ?? worktrees[0]?.id ?? project.path
      return {
        projectId: project.path,
        projectName: project.name,
        relativePath: project.relativePath,
        isGit: project.isGit,
        activeWorktreeId: discussion.selectedWorktrees?.[project.path]
          ?? (discussion.workProjectPath === project.path && discussion.workWorktreePath
            ? discussion.workWorktreePath
            : fallbackWorktreeId),
        mounted: discussion.mountedProjects?.[project.path] ?? true,
        worktrees,
      }
    }),
    updatedAt: formatStamp(discussion.turns[discussion.turns.length - 1]?.createdAt ?? discussion.createdAt),
    participantIds: discussion.agentIds.map((id) => toUiAgentId(id)).filter((id): id is AgentId => Boolean(id)),
    messages,
    decision: adopted
      ? {
          adoptedProposalId: adopted.id,
          adoptedLabel: `采纳 ${proposalCode(adoptedIndex)} · ${firstLine(adopted.content).slice(0, 28)}`,
          absorbedCritiqueIds: [],
          note: '',
          decidedAt: formatStamp(discussion.turns[discussion.turns.length - 1]?.createdAt ?? discussion.createdAt),
        }
      : undefined,
    assignment:
      discussion.assignedAgentId && discussion.workWorktreePath && discussion.workBranch
        ? {
            agentId: toUiAgentId(discussion.assignedAgentId) ?? 'codex',
            agentName: detectedName(discussion.assignedAgentId),
            projectPath: discussion.workProjectPath ?? discussion.projectPath,
            worktreePath: discussion.workWorktreePath,
            branch: discussion.workBranch,
          }
        : undefined,
  }
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('sparkbom-theme')
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  })
  const [autoSyncWorktree, setAutoSyncWorktree] = useState(true)
  const [enterToSend, setEnterToSend] = useState(true)
  const [enabledAgents, setEnabledAgents] = useState<Record<string, boolean>>({})
  const [detected, setDetected] = useState<AgentInfo[]>([])
  const [discussions, setDiscussions] = useState<Discussion[]>([])
  const [activeGroupId, setActiveGroupId] = useState<string>('')
  const [inspection, setInspection] = useState<ProjectInspection | null>(null)
  const [search, setSearch] = useState('')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const [agentPopoverOpen, setAgentPopoverOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('agents')
  const [scanningAgents, setScanningAgents] = useState(false)
  const [newGroupOpen, setNewGroupOpen] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [preselectedAgentId, setPreselectedAgentId] = useState<AgentId | null>(null)
  const [projectPath, setProjectPath] = useState('')
  const [projectInspection, setProjectInspection] = useState<ProjectInspection | null>(null)
  const [worktreeDiffs, setWorktreeDiffs] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const streamRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const agents = useMemo(
    () => detected.filter((agent) => AGENT_META[agent.id]).map((agent) => toAgentCli(agent, enabledAgents[agent.id] ?? true)),
    [detected, enabledAgents],
  )

  const groups = useMemo(
    () =>
      discussions.map((discussion) =>
        discussionToGroup(discussion, discussion.id === activeGroupId ? inspection : null),
      ),
    [discussions, activeGroupId, inspection],
  )

  const activeDiscussion = discussions.find((item) => item.id === activeGroupId) ?? null
  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? groups[0] ?? null

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return groups
    return groups.filter((group) => `${group.title} ${group.workspaceName} ${group.workspacePath}`.toLowerCase().includes(query))
  }, [groups, search])

  const readyAgents = useMemo(() => agents.filter((agent) => agent.status === 'ready' && agent.enabled), [agents])
  const groupAgents = useMemo(
    () => (activeGroup?.participantIds ?? []).map((id) => agents.find((agent) => agent.id === id)).filter((agent): agent is AgentCLI => Boolean(agent)),
    [activeGroup, agents],
  )
  const onlineGroupAgents = useMemo(
    () => groupAgents.filter((agent) => agent.status === 'ready' && agent.enabled),
    [groupAgents],
  )
  const draft = activeGroup ? (drafts[activeGroup.id] ?? '') : ''
  const discussing =
    activeDiscussion?.status === 'proposing' ||
    activeDiscussion?.status === 'critiquing' ||
    activeDiscussion?.status === 'draft' ||
    activeDiscussion?.status === 'replying' ||
    activeDiscussion?.status === 'working'
  const canAssignWork =
    activeDiscussion?.status === 'awaiting_decision' ||
    activeDiscussion?.status === 'decided' ||
    activeDiscussion?.status === 'worked'

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('sparkbom-theme', theme)
  }, [theme])

  useEffect(() => {
    if (!isTauri()) {
      setError('请用桌面应用启动 SparkBom。')
      return
    }
    void refreshAgents()
    void disabledAgents().then((ids) => {
      setEnabledAgents(Object.fromEntries(ids.map((id) => [id, false])))
    }).catch(() => undefined)
    void listDiscussions().then((items) => {
      setDiscussions(items)
      setActiveGroupId((current) => current || items[0]?.id || '')
    })
    let unlisten: (() => void) | undefined
    void onDiscussionUpdated((next) => {
      setDiscussions((prev) => upsertDiscussion(prev, next))
      setActiveGroupId((current) => current || next.id)
    }).then((fn) => {
      unlisten = fn
    })
    return () => unlisten?.()
  }, [])

  useEffect(() => {
    if (!activeDiscussion) {
      setInspection(null)
      return
    }
    void inspectProject(activeDiscussion.projectPath).then(setInspection).catch(() => setInspection(null))
  }, [activeDiscussion?.id, activeDiscussion?.projectPath, activeDiscussion?.workWorktreePath, activeDiscussion?.status])

  useEffect(() => {
    if (!autoSyncWorktree || !activeDiscussion) return
    const timer = window.setInterval(() => {
      void inspectProject(activeDiscussion.projectPath).then(setInspection).catch(() => undefined)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [autoSyncWorktree, activeDiscussion?.id, activeDiscussion?.projectPath])

  useEffect(() => {
    if (!contextOpen || !activeGroup) return
    const paths = activeGroup.projects
      .filter((project) => project.mounted && project.isGit)
      .map((project) => project.activeWorktreeId)
    void Promise.all(paths.map(async (path) => [path, await worktreeDiff(path)] as const))
      .then((entries) => setWorktreeDiffs(Object.fromEntries(entries)))
      .catch(() => undefined)
  }, [contextOpen, activeGroup, inspection])

  useEffect(() => {
    streamRef.current?.scrollTo({ top: streamRef.current.scrollHeight })
  }, [activeGroup?.messages.length, activeDiscussion?.status])

  useEffect(() => {
    if (!agentPopoverOpen) return
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) setAgentPopoverOpen(false)
    }
    window.addEventListener('mousedown', handleClickOutside)
    return () => window.removeEventListener('mousedown', handleClickOutside)
  }, [agentPopoverOpen])

  async function refreshAgents() {
    setScanningAgents(true)
    try {
      setDetected(await detectAgents())
    } catch (err) {
      setError(String(err))
    } finally {
      setScanningAgents(false)
    }
  }

  const openSettings = (tab: SettingsTab) => {
    setAgentPopoverOpen(false)
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  async function inspectWorkspace(path: string) {
    const trimmed = path.trim()
    setProjectPath(trimmed)
    if (!trimmed) {
      setProjectInspection(null)
      return
    }
    try {
      setProjectInspection(await inspectProject(trimmed))
    } catch (err) {
      setProjectInspection(null)
      setError(String(err))
    }
  }

  async function chooseProject() {
    const path = await pickProjectDir()
    if (!path) return
    await inspectWorkspace(path)
  }

  async function handleCreateGroup(payload: {
    title: string
    projectPath: string
    participantIds: AgentId[]
    openingPrompt: string
  }) {
    setBusy(true)
    setError(null)
    try {
      const topic = payload.openingPrompt ? `${payload.title}\n${payload.openingPrompt}` : payload.title
      const created = await startDiscussion(
        payload.projectPath,
        topic,
        payload.participantIds.map(toBackendAgentId),
      )
      setDiscussions((prev) => upsertDiscussion(prev, created))
      setActiveGroupId(created.id)
      setNewGroupOpen(false)
      setMobileSidebarOpen(false)
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleAssignWork(payload: {
    agentId: AgentId
    projectPath: string
    branch: string
    useCurrentWorktree: boolean
    worktreePath?: string
  }) {
    if (!activeDiscussion) return
    setBusy(true)
    setError(null)
    try {
      const next = await assignWork(
        activeDiscussion.id,
        toBackendAgentId(payload.agentId),
        payload.projectPath,
        payload.branch,
        payload.useCurrentWorktree,
        payload.worktreePath,
      )
      setDiscussions((prev) => upsertDiscussion(prev, next))
      setAssignOpen(false)
      setPreselectedAgentId(null)
      setContextOpen(true)
      void inspectProject(next.projectPath).then(setInspection).catch(() => undefined)
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  const openAssignFor = (agentId: AgentId | null = null) => {
    if (!canAssignWork) {
      setError('讨论对齐后才能指定 Agent 干活。')
      return
    }
    setPreselectedAgentId(agentId)
    setAssignOpen(true)
  }

  const insertMention = (name: string) => {
    if (!activeGroup) return
    const current = drafts[activeGroup.id] ?? ''
    const prefix = current.length > 0 && !current.endsWith(' ') ? `${current} ` : current
    setDrafts((prev) => ({ ...prev, [activeGroup.id]: `${prefix}@${name} ` }))
    composerRef.current?.focus()
  }

  const handleSend = (event?: FormEvent) => {
    event?.preventDefault()
    if (!activeDiscussion || !draft.trim() || busy || discussing) return
    const discussionId = activeDiscussion.id
    const content = draft.trim()
    setBusy(true)
    setError(null)
    void sendHumanMessage(discussionId, content)
      .then((next) => {
        setDiscussions((prev) => upsertDiscussion(prev, next))
        setDrafts((prev) => ({ ...prev, [discussionId]: '' }))
      })
      .catch((err) => setError(String(err)))
      .finally(() => setBusy(false))
  }

  const getLastPreview = (group: GroupChat) => {
    if (group.assignment) return `${group.assignment.agentName} 在 ${group.assignment.branch} 干活`
    const last = group.messages[group.messages.length - 1]
    if (!last) return STATUS_LABEL[discussions.find((item) => item.id === group.id)?.status ?? ''] ?? '等待发起讨论'
    const who = last.sender === 'user' ? '你' : last.sender === 'hub' ? '系统' : (agents.find((agent) => agent.id === last.sender)?.name ?? last.sender)
    return `${who}：${last.text}`
  }

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-canvas text-ink select-none">
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/35 md:hidden" onClick={() => setMobileSidebarOpen(false)} />
      )}

      <aside
        aria-label="群聊列表"
        className={`flex w-[264px] shrink-0 flex-col border-r border-line bg-sidebar max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:transition-transform ${
          mobileSidebarOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full'
        }`}
      >
        <div className="shrink-0 px-3 pt-3 pb-2.5">
          <div className="group mb-3 hidden items-center gap-1.5 px-0.5 md:flex" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-zinc-400/35 transition-colors group-hover:bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-zinc-400/35 transition-colors group-hover:bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-zinc-400/35 transition-colors group-hover:bg-[#28c840]" />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="relative flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-muted">
                <Icon name="search" size={14} />
              </span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索群聊、工作空间"
                aria-label="搜索群聊或工作空间"
                className="h-8 w-full rounded-lg border border-transparent bg-surface-subtle pr-2.5 pl-8 text-[12.5px] text-ink outline-none placeholder:text-muted focus:border-line-strong focus:bg-canvas"
              />
            </label>
            <button
              type="button"
              onClick={() => setNewGroupOpen(true)}
              title="新建群聊"
              aria-label="新建群聊"
              className="inline-grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-canvas text-secondary transition-colors hover:bg-surface-hover hover:text-ink"
            >
              <Icon name="plus" size={15} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {filteredGroups.map((group) => {
            const isActive = group.id === activeGroup?.id
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  setActiveGroupId(group.id)
                  setMobileSidebarOpen(false)
                  setAgentPopoverOpen(false)
                }}
                aria-current={isActive ? 'true' : undefined}
                className={`flex w-full flex-col rounded-xl px-2.5 py-2.5 text-left transition-colors ${
                  isActive ? 'bg-surface-active' : 'hover:bg-surface-hover'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-medium text-ink">{group.title}</span>
                  <span className="shrink-0 text-[11px] text-muted tabular-nums">{group.updatedAt}</span>
                </div>
                <p className="mt-0.5 truncate text-[12px] text-muted">{getLastPreview(group)}</p>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex min-w-0 items-center gap-1 font-mono text-muted">
                    <Icon name="layers" size={11} className="opacity-75" />
                    <span className="truncate">{group.workspaceName}</span>
                  </span>
                  {group.assignment && <span className="shrink-0 font-medium text-sem-green-fg">已开工</span>}
                </div>
              </button>
            )
          })}
          {filteredGroups.length === 0 && (
            <div className="px-3 py-8 text-center text-[12px] text-muted">没有匹配的群聊</div>
          )}
        </div>

        <footer className="flex h-11 shrink-0 items-center justify-between border-t border-line px-2">
          <button
            type="button"
            onClick={() => openSettings('agents')}
            className="flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-surface-hover"
          >
            <span className="flex items-center -space-x-1">
              {agents.slice(0, 3).map((agent) => (
                <span
                  key={agent.id}
                  className={`size-2 rounded-full ring-2 ring-sidebar ${
                    agent.status === 'ready' && agent.enabled ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                  }`}
                />
              ))}
            </span>
            <span className="truncate text-[12px] font-medium text-secondary">本机 Agent</span>
            <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] text-muted tabular-nums">
              {readyAgents.length}/{agents.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => openSettings('appearance')}
            title="设置"
            aria-label="打开设置"
            className="inline-grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-hover hover:text-ink"
          >
            <Icon name="settings" size={15} />
          </button>
        </footer>
      </aside>

      <main aria-label="群聊主窗口" className="flex min-w-0 flex-1 flex-col bg-canvas">
        <header className="flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-line px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label="展开群聊列表"
              onClick={() => setMobileSidebarOpen(true)}
              className="inline-grid size-8 shrink-0 place-items-center rounded-lg text-secondary hover:bg-surface-hover md:hidden"
            >
              <Icon name="menu" size={16} />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-ink">
                  {activeGroup?.title ?? '选择或新建群聊'}
                </h1>
                <span
                  title={activeDiscussion?.status === 'working' || activeDiscussion?.status === 'worked'
                    ? '指定 Agent 正在独立 Worktree 里干活'
                    : '讨论阶段只读：读取工作空间里的项目、目录结构与 Git 历史'}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sem-green-border bg-sem-green-bg px-2 py-0.5 text-[11px] font-medium text-sem-green-fg"
                >
                  <Icon name={activeDiscussion?.status === 'working' || activeDiscussion?.status === 'worked' ? 'worktree' : 'lock'} size={10.5} />
                  {activeDiscussion?.status === 'working' ? '干活中' : activeDiscussion?.status === 'worked' ? '已开工' : '只读'}
                </span>
              </div>
              {activeGroup && (
                <button
                  type="button"
                  onClick={() => setContextOpen(true)}
                  title="查看本地项目上下文"
                  className="mt-0.5 flex max-w-full items-center gap-1.5 font-mono text-[11.5px] text-muted transition-colors hover:text-secondary"
                >
                  <span className="truncate">{activeGroup.workspaceName}</span>
                  <span className="opacity-50">/</span>
                  <span className="truncate">{activeGroup.workspacePath}</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative flex shrink-0 items-center gap-1.5" ref={popoverRef}>
            <button
              type="button"
              onClick={() => setAgentPopoverOpen((value) => !value)}
              aria-expanded={agentPopoverOpen}
              aria-label="查看群内 Agent CLI 状态"
              className="flex h-8 items-center gap-2 rounded-lg border border-line bg-card px-2 transition-colors hover:bg-surface-hover"
            >
              <span className="flex items-center -space-x-1.5">
                {groupAgents.map((agent) => (
                  <AgentAvatar key={agent.id} id={agent.id} size="xs" status={agent.status} className="ring-2 ring-card" />
                ))}
              </span>
              <span className="hidden text-[12px] font-medium text-secondary sm:inline tabular-nums">
                {onlineGroupAgents.length}/{groupAgents.length || 0} 可用
              </span>
            </button>
            <button
              type="button"
              onClick={() => setContextOpen((value) => !value)}
              aria-expanded={contextOpen}
              title="工作空间与上下文"
              aria-label="切换工作空间上下文面板"
              className={`inline-grid size-8 place-items-center rounded-lg transition-colors ${
                contextOpen ? 'bg-surface-active text-ink' : 'text-muted hover:bg-surface-hover hover:text-ink'
              }`}
            >
              <Icon name="panelRight" size={16} />
            </button>

            {agentPopoverOpen && (
              <div className="absolute top-10 right-0 z-30 w-[304px] overflow-hidden rounded-xl border border-line bg-canvas shadow-xl">
                <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
                  <span className="text-[12px] font-semibold text-ink">群内本机 Agent CLI</span>
                  <span className="text-[11px] text-muted">共享只读上下文</span>
                </div>
                <div className="divide-y divide-line">
                  {groupAgents.map((item) => (
                    <div key={item.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
                      <AgentAvatar id={item.id} size="sm" status={item.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12.5px] font-medium text-ink">{item.name}</span>
                          <span className={`text-[11px] font-medium ${item.status === 'ready' && item.enabled ? 'text-sem-green-fg' : 'text-muted'}`}>
                            {item.status === 'ready' && item.enabled ? '就绪' : '离线'}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                          {item.cliName} · {item.model}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-line bg-sidebar/70 p-2">
                  <button
                    type="button"
                    onClick={() => openSettings('agents')}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-secondary transition-colors hover:bg-surface-hover hover:text-ink"
                  >
                    <span>查看全部 CLI 路径与接入配置</span>
                    <Icon name="chevronRight" size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        <div ref={streamRef} className="min-h-0 flex-1 overflow-y-auto select-text">
          <div className="mx-auto max-w-[760px] space-y-5 px-4 py-6 sm:px-6">
            {!activeGroup && (
              <div className="rounded-2xl border border-line bg-card px-4 py-8 text-center text-[13px] text-secondary">
                从左侧新建群聊，选择本地工作空间后开始讨论。讨论对齐后，指定 Agent 开 Worktree 干活。
              </div>
            )}

            {activeGroup?.messages.map((msg) => {
              if (msg.sender === 'hub') {
                return (
                  <div key={msg.id} className="flex items-center gap-3 text-[11px] text-muted">
                    <span className="h-px flex-1 bg-line" />
                    <span>{msg.text}</span>
                    <span className="h-px flex-1 bg-line" />
                  </div>
                )
              }
              const senderAgent = msg.sender === 'user' ? null : agents.find((agent) => agent.id === msg.sender)
              return (
                <div key={msg.id}>
                  {msg.dateGroup && (
                    <div className="mb-5 flex items-center gap-3 text-[11px] text-muted">
                      <span className="h-px flex-1 bg-line" />
                      <span>{msg.dateGroup}</span>
                      <span className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  {msg.sender === 'user' ? (
                    <article className="flex justify-end">
                      <div className="max-w-[82%] sm:max-w-[74%]">
                        <div className="mb-1 flex items-center justify-end gap-2 text-[11.5px] text-muted">
                          <span>你</span>
                          <time className="tabular-nums">{msg.time}</time>
                        </div>
                        <div className="rounded-2xl rounded-tr-sm bg-bubble-user px-4 py-2.5 text-[13.5px] leading-[1.65] whitespace-pre-wrap text-bubble-user-ink">
                          {msg.text}
                        </div>
                      </div>
                    </article>
                  ) : (
                    <article className="flex items-start gap-3">
                      <AgentAvatar id={msg.sender} size="md" status={senderAgent?.status} className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[13px] font-semibold text-ink">{senderAgent?.name ?? msg.sender}</span>
                          {msg.proposal && (
                            <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-secondary">
                              {msg.proposal.code}
                            </span>
                          )}
                          {msg.critique && (
                            <span className="rounded bg-sem-amber-bg px-1.5 py-0.5 text-[10.5px] font-medium text-sem-amber-fg">
                              {msg.critique.severityLabel}
                            </span>
                          )}
                          <time className="text-[11px] text-muted tabular-nums">{msg.time}</time>
                        </div>
                        <div className="rounded-2xl rounded-tl-sm border border-line bg-card px-4 py-3 text-[13.5px] leading-[1.68] text-ink">
                          {msg.critique && (
                            <div className="mb-2.5 rounded-lg border-l-2 border-line-strong bg-surface-subtle/75 px-3 py-2 text-[12px]">
                              <div className="font-medium text-secondary">
                                回复 {msg.critique.targetAuthorName} · {msg.critique.targetCode}
                              </div>
                              <p className="mt-0.5 line-clamp-1 text-muted">「{msg.critique.quotedExcerpt}」</p>
                            </div>
                          )}
                          <p className="whitespace-pre-wrap">{msg.text}</p>
                          {msg.proposal && (
                            <div className="mt-3 overflow-hidden rounded-xl border border-line bg-canvas">
                              <div className="flex items-start justify-between gap-3 border-b border-line px-3.5 py-2.5">
                                <div className="min-w-0">
                                  <div className="text-[13px] font-semibold text-ink">{msg.proposal.title}</div>
                                  <p className="mt-0.5 text-[12px] text-secondary">{msg.proposal.summary}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {activeGroup.decision?.adoptedProposalId === msg.proposal.id ? (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-sem-green-bg px-2 py-1 text-[11px] font-medium text-sem-green-fg">
                                      <Icon name="check" size={11} />
                                      已采纳
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openAssignFor(msg.sender === 'user' || msg.sender === 'hub' ? null : msg.sender)}
                                      className="rounded-md border border-line bg-card px-2 py-1 text-[11.5px] font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
                                    >
                                      指定干活
                                    </button>
                                  )}
                                </div>
                              </div>
                              <ul className="space-y-1.5 px-3.5 py-2.5 text-[12.5px] text-ink/90">
                                {msg.proposal.points.map((point, index) => (
                                  <li key={index} className="flex items-start gap-2">
                                    <span className="mt-2 size-1 shrink-0 rounded-full bg-muted" />
                                    <span>{point}</span>
                                  </li>
                                ))}
                              </ul>
                              <div className="border-t border-line bg-surface-subtle/40 px-3.5 py-2 text-[12px] text-secondary">
                                <span className="font-medium text-muted">权衡：</span>
                                {msg.proposal.tradeoff}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </article>
                  )}
                </div>
              )
            })}

            {discussing && activeGroup && (
              <div className="flex items-center gap-3">
                <AgentAvatar id={onlineGroupAgents[0]?.id ?? 'codex'} size="md" status="ready" />
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-sm border border-line bg-card px-3.5 py-2 text-[12.5px] text-secondary">
                  <span className="inline-flex gap-1">
                    <span className="size-1.5 animate-pulse rounded-full bg-muted" />
                    <span className="size-1.5 animate-pulse rounded-full bg-muted [animation-delay:150ms]" />
                    <span className="size-1.5 animate-pulse rounded-full bg-muted [animation-delay:300ms]" />
                  </span>
                  <span>{STATUS_LABEL[activeDiscussion?.status ?? ''] ?? '讨论进行中'} · 只读检索本地项目…</span>
                </div>
              </div>
            )}

            {activeGroup?.assignment && (
              <div className="pt-1">
                <article className="overflow-hidden rounded-2xl border border-sem-green-border bg-card">
                  <div className="flex items-center justify-between gap-3 border-b border-line bg-sem-green-bg/50 px-4 py-2.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold text-sem-green-fg">
                      <Icon name="worktree" size={14} />
                      <span>
                        已指定 {activeGroup.assignment.agentName} 在 {activeGroup.assignment.branch} 干活
                      </span>
                    </div>
                  </div>
                  <div className="px-4 py-3 font-mono text-[11.5px] text-muted">
                    {activeGroup.assignment.worktreePath}
                  </div>
                </article>
              </div>
            )}

            {(error || activeDiscussion?.error) && (
              <p className="text-center text-[12.5px] text-sem-rose-fg">{error ?? activeDiscussion?.error}</p>
            )}
          </div>
        </div>

        <div className="shrink-0 px-4 pt-2 pb-4 sm:px-6">
          <form
            onSubmit={handleSend}
            className="mx-auto max-w-[760px] rounded-2xl border border-line bg-card transition-colors focus-within:border-line-strong"
          >
            <textarea
              ref={composerRef}
              rows={2}
              value={draft}
              onChange={(event) => {
                if (!activeGroup) return
                setDrafts((prev) => ({ ...prev, [activeGroup.id]: event.target.value }))
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (enterToSend && event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  handleSend()
                } else if (!enterToSend && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  handleSend()
                }
              }}
              placeholder={
                discussing
                  ? '群成员正在处理，稍后再发…'
                  : activeDiscussion?.status === 'worked'
                    ? '继续让指定 Agent 在 Worktree 里干活，或 @其他成员只读回复…'
                    : '围绕当前工作空间提问、让 Agent 交叉验证，或 @指定成员…'
              }
              aria-label="输入群聊消息"
              disabled={!activeGroup || discussing}
              className="block max-h-32 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[13.5px] leading-relaxed text-ink outline-none placeholder:text-muted"
            />
            <div className="flex items-center justify-between gap-2 px-3 pt-1 pb-2.5">
              <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                {onlineGroupAgents.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => insertMention(agent.name)}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-muted transition-colors hover:bg-surface-hover hover:text-ink"
                  >
                    <span>@{agent.name}</span>
                  </button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {discussing && activeDiscussion && (
                  <button
                    type="button"
                    onClick={() => {
                      void stopDiscussion(activeDiscussion.id)
                        .then((next) => setDiscussions((prev) => upsertDiscussion(prev, next)))
                        .catch((err) => setError(String(err)))
                    }}
                    className="hidden h-7 items-center rounded-lg px-2 text-[12px] font-medium text-secondary transition-colors hover:bg-surface-hover hover:text-ink sm:inline-flex"
                  >
                    停止
                  </button>
                )}
                {(activeDiscussion?.status === 'failed' || activeDiscussion?.error) && activeDiscussion && (
                  <button
                    type="button"
                    onClick={() => {
                      void retryDiscussion(activeDiscussion.id)
                        .then((next) => setDiscussions((prev) => upsertDiscussion(prev, next)))
                        .catch((err) => setError(String(err)))
                    }}
                    className="hidden h-7 items-center rounded-lg px-2 text-[12px] font-medium text-secondary transition-colors hover:bg-surface-hover hover:text-ink sm:inline-flex"
                  >
                    重试
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openAssignFor(null)}
                  disabled={!canAssignWork}
                  className="hidden h-7 items-center rounded-lg px-2 text-[12px] font-medium text-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40 sm:inline-flex"
                >
                  {activeGroup?.assignment ? '再指定干活' : '指定 Agent 干活'}
                </button>
                <button
                  type="submit"
                  disabled={!draft.trim() || discussing}
                  aria-label="发送消息"
                  className="inline-grid size-7.5 place-items-center rounded-lg bg-action text-action-ink transition-colors hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Icon name="send" size={14} />
                </button>
              </div>
            </div>
          </form>
        </div>
      </main>

      {activeGroup && (
        <ContextDrawer
          open={contextOpen}
          group={activeGroup}
          agents={agents}
          worktreeDiffs={worktreeDiffs}
          onToggleProjectMount={(projectId) => {
            if (!activeDiscussion) return
            const mounted = {
              ...(activeDiscussion.mountedProjects ?? {}),
              [projectId]: !(activeDiscussion.mountedProjects?.[projectId] ?? true),
            }
            void setDiscussionContext(activeDiscussion.id, mounted, activeDiscussion.selectedWorktrees ?? {})
              .then((next) => setDiscussions((prev) => upsertDiscussion(prev, next)))
              .catch((err) => setError(String(err)))
          }}
          onChangeWorktree={(projectId, worktreeId) => {
            if (!activeDiscussion) return
            const selected = { ...(activeDiscussion.selectedWorktrees ?? {}), [projectId]: worktreeId }
            void setDiscussionContext(activeDiscussion.id, activeDiscussion.mountedProjects ?? {}, selected)
              .then((next) => setDiscussions((prev) => upsertDiscussion(prev, next)))
              .catch((err) => setError(String(err)))
          }}
          onAddWorktree={(projectId, branchName) => {
            void createWorktree(projectId, branchName)
              .then(async (created) => {
                const nextInspection = await inspectProject(activeDiscussion?.projectPath ?? '')
                setInspection(nextInspection)
                if (!activeDiscussion) return
                const selected = { ...(activeDiscussion.selectedWorktrees ?? {}), [projectId]: created.path }
                const next = await setDiscussionContext(
                  activeDiscussion.id,
                  activeDiscussion.mountedProjects ?? {},
                  selected,
                )
                setDiscussions((prev) => upsertDiscussion(prev, next))
              })
              .catch((err) => setError(String(err)))
          }}
          onAdoptProposal={(proposalId) => {
            const proposal = activeDiscussion?.proposals.find((item) => item.id === proposalId)
            openAssignFor(proposal ? toUiAgentId(proposal.agentId) : null)
          }}
          onOpenAgentSettings={() => openSettings('agents')}
          onOpenWorktree={(path) => {
            void openPath(path).catch((err) => setError(String(err)))
          }}
          onClose={() => setContextOpen(false)}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        theme={theme}
        onThemeChange={setTheme}
        autoSyncWorktree={autoSyncWorktree}
        onAutoSyncWorktreeChange={setAutoSyncWorktree}
        enterToSend={enterToSend}
        onEnterToSendChange={setEnterToSend}
        agents={agents}
        onToggleAgent={(id) => {
          const backendId = toBackendAgentId(id)
          const nextEnabled = !(enabledAgents[backendId] ?? true)
          setEnabledAgents((prev) => ({ ...prev, [backendId]: nextEnabled }))
          void setAgentEnabled(backendId, nextEnabled).catch((err) => setError(String(err)))
        }}
        onLoginAgent={(id) => {
          void startAgentLogin(toBackendAgentId(id))
            .then(() => refreshAgents())
            .catch((err) => setError(String(err)))
        }}
        onUpdateAgentPath={(id, path) => {
          void setAgentPath(toBackendAgentId(id), path)
            .then(setDetected)
            .catch((err) => setError(String(err)))
        }}
        onRescanAgents={() => void refreshAgents()}
        onReconnectAgent={() => void refreshAgents()}
        scanning={scanningAgents}
        onClose={() => setSettingsOpen(false)}
      />

      <NewGroupModal
        open={newGroupOpen}
        agents={agents}
        projectPath={projectPath}
        inspection={projectInspection}
        busy={busy}
        onPickDirectory={() => void chooseProject()}
        onPathChange={setProjectPath}
        onInspectPath={() => void inspectWorkspace(projectPath)}
        onCreate={(payload) => void handleCreateGroup(payload)}
        onOpenAgentSettings={() => openSettings('agents')}
        onClose={() => setNewGroupOpen(false)}
      />

      {activeGroup && (
        <AssignWorkModal
          open={assignOpen}
          groupTitle={activeGroup.title}
          agents={groupAgents}
          projects={activeGroup.projects}
          busy={busy}
          preselectedAgentId={preselectedAgentId}
          onSubmit={(payload) => void handleAssignWork(payload)}
          onClose={() => {
            setAssignOpen(false)
            setPreselectedAgentId(null)
          }}
        />
      )}
    </div>
  )
}
