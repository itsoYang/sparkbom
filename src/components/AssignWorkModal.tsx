import { useEffect, useState, type FormEvent } from 'react'
import type { AgentCLI, AgentId, MountedProjectScope } from '../ui-types'
import { AgentAvatar, Icon } from './Icons'

interface AssignWorkModalProps {
  open: boolean
  groupTitle: string
  agents: AgentCLI[]
  projects: MountedProjectScope[]
  busy: boolean
  preselectedAgentId?: AgentId | null
  onSubmit: (payload: {
    agentId: AgentId
    projectPath: string
    branch: string
    useCurrentWorktree: boolean
    worktreePath?: string
  }) => void
  onClose: () => void
}

export function AssignWorkModal({
  open,
  groupTitle,
  agents,
  projects,
  busy,
  preselectedAgentId,
  onSubmit,
  onClose,
}: AssignWorkModalProps) {
  const gitProjects = projects.filter((project) => project.isGit)
  const readyAgents = agents.filter((agent) => agent.status === 'ready' && agent.enabled)
  const [agentId, setAgentId] = useState<AgentId | ''>('')
  const [projectPath, setProjectPath] = useState('')
  const [branch, setBranch] = useState('sparkbom/work')
  const [useCurrentWorktree, setUseCurrentWorktree] = useState(true)

  useEffect(() => {
    if (!open) return
    const nextAgent = preselectedAgentId && readyAgents.some((agent) => agent.id === preselectedAgentId)
      ? preselectedAgentId
      : (readyAgents[0]?.id ?? '')
    setAgentId(nextAgent)
    setProjectPath(gitProjects[0]?.projectId ?? '')
    setBranch('sparkbom/work')
    setUseCurrentWorktree(true)
  }, [open, preselectedAgentId])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const selectedProject = gitProjects.find((project) => project.projectId === projectPath)
  const currentWorktree = selectedProject?.worktrees.find((item) => item.id === selectedProject.activeWorktreeId)
  const canSubmit = Boolean(agentId && projectPath && (useCurrentWorktree || branch.trim()) && !busy)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit || !agentId) return
    onSubmit({
      agentId,
      projectPath,
      branch: branch.trim(),
      useCurrentWorktree,
      worktreePath: currentWorktree?.path,
    })
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="指定 Agent 开 Worktree 干活"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[86dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
          <h2 className="truncate text-[14px] font-semibold text-ink">指定 Agent 干活</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="inline-grid size-7 place-items-center rounded-md text-muted hover:bg-surface-hover hover:text-ink"
          >
            <Icon name="close" size={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <p className="text-[12.5px] text-secondary">
            「<span className="font-medium text-ink">{groupTitle}</span>」讨论对齐后，指定一个 Agent 干活。可以在当前选中的 Worktree 里干，也可以新开一个。
          </p>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[12px] font-medium text-muted">指定 Agent</legend>
            {readyAgents.map((agent) => {
              const checked = agentId === agent.id
              return (
                <label
                  key={agent.id}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 transition-colors ${
                    checked ? 'border-ink bg-surface-subtle ring-1 ring-ink' : 'border-line bg-card hover:border-line-strong'
                  }`}
                >
                  <input
                    type="radio"
                    name="agent"
                    checked={checked}
                    onChange={() => setAgentId(agent.id)}
                    className="sr-only"
                  />
                  <AgentAvatar id={agent.id} size="sm" status={agent.status} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{agent.name}</span>
                </label>
              )
            })}
            {readyAgents.length === 0 && (
              <p className="text-[12.5px] text-muted">当前没有可指定的本机 Agent。</p>
            )}
          </fieldset>

          <label className="block">
            <span className="text-[12px] font-medium text-muted">选择项目</span>
            <select
              value={projectPath}
              onChange={(event) => setProjectPath(event.target.value)}
              className="mt-1.5 h-9 w-full rounded-lg border border-line bg-card px-3 text-[13px] text-ink outline-none focus:border-focus-ring"
            >
              {gitProjects.map((project) => (
                <option key={project.projectId} value={project.projectId}>
                  {project.projectName}
                </option>
              ))}
            </select>
            {gitProjects.length === 0 && (
              <p className="mt-1.5 text-[12px] text-muted">当前工作空间里没有可开 Worktree 的 Git 项目。</p>
            )}
          </label>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[12px] font-medium text-muted">干活位置</legend>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
              <input
                type="radio"
                checked={useCurrentWorktree}
                onChange={() => setUseCurrentWorktree(true)}
              />
              在当前选中的 Worktree 干活
              {currentWorktree && <span className="font-mono text-[12px] text-muted">{currentWorktree.branch}</span>}
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
              <input
                type="radio"
                checked={!useCurrentWorktree}
                onChange={() => setUseCurrentWorktree(false)}
              />
              新开一个 Worktree
            </label>
          </fieldset>

          {!useCurrentWorktree && (
          <label className="block">
            <span className="text-[12px] font-medium text-muted">Worktree 分支</span>
            <input
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder="sparkbom/work"
              className="mt-1.5 h-9 w-full rounded-lg border border-line bg-card px-3 font-mono text-[13px] text-ink outline-none placeholder:text-muted focus:border-focus-ring"
            />
          </label>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-line bg-sidebar/60 px-5 py-3">
          <span className="text-[11.5px] text-muted">讨论阶段只读，干活发生在指定的 Worktree</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-line bg-card px-3 text-[12.5px] font-medium text-secondary hover:bg-surface-hover hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!canSubmit || gitProjects.length === 0}
              className="h-8 rounded-lg bg-action px-3.5 text-[12.5px] font-medium text-action-ink transition-colors hover:bg-action-hover disabled:opacity-40"
            >
              {busy ? '正在开工…' : '开始干活'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
