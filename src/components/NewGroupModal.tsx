import { useEffect, useState, type FormEvent } from 'react'
import type { AgentCLI, AgentId } from '../ui-types'
import type { ProjectInspection } from '../types'
import { AgentAvatar, Icon } from './Icons'

interface NewGroupModalProps {
  open: boolean
  agents: AgentCLI[]
  projectPath: string
  inspection: ProjectInspection | null
  busy: boolean
  onPickDirectory: () => void
  onPathChange: (path: string) => void
  onInspectPath: () => void
  onCreate: (payload: {
    title: string
    projectPath: string
    participantIds: AgentId[]
    openingPrompt: string
  }) => void
  onOpenAgentSettings: () => void
  onClose: () => void
}

export function NewGroupModal({
  open,
  agents,
  projectPath,
  inspection,
  busy,
  onPickDirectory,
  onPathChange,
  onInspectPath,
  onCreate,
  onOpenAgentSettings,
  onClose,
}: NewGroupModalProps) {
  const [title, setTitle] = useState('')
  const [selectedAgents, setSelectedAgents] = useState<AgentId[]>([])
  const [openingPrompt, setOpeningPrompt] = useState('')

  useEffect(() => {
    if (!open) return
    setTitle('')
    setOpeningPrompt('')
    setSelectedAgents(agents.filter((agent) => agent.status === 'ready' && agent.enabled).map((agent) => agent.id))
  }, [open, agents])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const toggleAgent = (id: AgentId) => {
    setSelectedAgents((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const canSubmit =
    title.trim().length > 0 &&
    projectPath.trim().length > 0 &&
    Boolean(inspection?.isDir) &&
    selectedAgents.length >= 2 &&
    !busy

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    onCreate({
      title: title.trim(),
      projectPath,
      participantIds: selectedAgents,
      openingPrompt: openingPrompt.trim(),
    })
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="新建工作空间群聊"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[88dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
          <h2 className="text-[14px] font-semibold text-ink">新建群聊</h2>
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
          <label className="block">
            <span className="text-[12px] font-medium text-muted">群聊主题</span>
            <input
              required
              autoFocus
              maxLength={50}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：鉴权协议升级与网关兼容验证"
              className="mt-1.5 h-9 w-full rounded-lg border border-line bg-card px-3 text-[13px] text-ink outline-none placeholder:text-muted focus:border-focus-ring"
            />
          </label>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-muted">选择本地工作空间</span>
              <button
                type="button"
                onClick={onPickDirectory}
                className="text-[11.5px] text-muted transition-colors hover:text-ink"
              >
                选择目录
              </button>
            </div>
            <div className="mt-1.5 rounded-xl border border-line bg-card p-3">
              <label className="flex items-center gap-1.5 font-mono text-[12.5px] font-medium text-ink">
                <Icon name="folder" size={13} className="text-muted" />
                <input
                  value={projectPath}
                  onChange={(event) => onPathChange(event.target.value)}
                  onBlur={onInspectPath}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      onInspectPath()
                    }
                  }}
                  placeholder="选择目录，或粘贴本地工作空间路径"
                  aria-label="本地工作空间路径"
                  className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:font-sans placeholder:text-muted"
                />
              </label>
              {inspection && (
                <div className="mt-1.5 text-[11.5px] text-muted">
                  {inspection.isDir ? '目录可用' : '路径不可用'}
                  {inspection.projects.length > 0 ? ` · ${inspection.projects.length} 个项目` : ''}
                </div>
              )}
              {inspection && inspection.projects.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {inspection.projects.map((project) => (
                    <li key={project.path} className="flex items-center justify-between gap-2 font-mono text-[11.5px] text-secondary">
                      <span className="truncate">{project.name}</span>
                      <span className="shrink-0 text-muted">
                        {project.worktrees.length} 个 Worktree
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-muted">拉入群聊的本机 Agent</span>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenAgentSettings()
                }}
                className="text-[11.5px] text-muted transition-colors hover:text-ink"
              >
                管理 CLI 接入 →
              </button>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {agents.map((item) => {
                const available = item.status === 'ready' && item.enabled
                const checked = selectedAgents.includes(item.id)
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!available}
                    onClick={() => toggleAgent(item.id)}
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      checked
                        ? 'border-ink bg-surface-subtle ring-1 ring-ink'
                        : 'border-line bg-card hover:border-line-strong'
                    }`}
                  >
                    <AgentAvatar id={item.id} size="sm" status={item.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-ink">{item.name}</span>
                      <span className="block truncate font-mono text-[10.5px] text-muted">
                        {available ? item.cliName : item.status === 'auth_required' ? '需刷新鉴权' : '未就绪'}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <label className="block">
            <span className="text-[12px] font-medium text-muted">开场问题或上下文说明（选填）</span>
            <textarea
              rows={2}
              value={openingPrompt}
              onChange={(event) => setOpeningPrompt(event.target.value)}
              placeholder="直接描述要探讨的改造想法，或让 Agent 围绕当前工作空间做交叉验证…"
              className="mt-1.5 w-full resize-none rounded-lg border border-line bg-card px-3 py-2 text-[12.5px] text-ink outline-none placeholder:text-muted focus:border-focus-ring"
            />
          </label>
        </div>

        <footer className="flex items-center justify-between border-t border-line bg-sidebar/60 px-5 py-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <Icon name="lock" size={13} />
            只读挂载工作空间
          </span>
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
              disabled={!canSubmit}
              className="h-8 rounded-lg bg-action px-3.5 text-[12.5px] font-medium text-action-ink transition-colors hover:bg-action-hover disabled:opacity-40"
            >
              {busy ? '创建中…' : '创建群聊'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
