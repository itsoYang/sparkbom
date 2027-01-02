import { useEffect, useState } from 'react'
import type { AgentCLI, AgentId, SettingsTab, ThemeMode } from '../ui-types'
import { AgentAvatar, Icon, type IconName } from './Icons'

interface SettingsModalProps {
  open: boolean
  initialTab: SettingsTab
  theme: ThemeMode
  onThemeChange: (theme: ThemeMode) => void
  autoSyncWorktree: boolean
  onAutoSyncWorktreeChange: (value: boolean) => void
  enterToSend: boolean
  onEnterToSendChange: (value: boolean) => void
  agents: AgentCLI[]
  onToggleAgent: (id: AgentId) => void
  onUpdateAgentPath: (id: AgentId, path: string) => void
  onLoginAgent: (id: AgentId) => void
  onRescanAgents: () => void
  onReconnectAgent: (id: AgentId) => void
  scanning: boolean
  onClose: () => void
}

const navItems: { id: SettingsTab; label: string; icon: IconName }[] = [
  { id: 'agents', label: '本机 Agent CLI', icon: 'terminal' },
  { id: 'appearance', label: '外观与通用', icon: 'sliders' },
  { id: 'readonly', label: '只读边界', icon: 'shield' },
]

const statusMeta = {
  ready: {
    label: '就绪',
    dot: 'bg-emerald-500',
    pill: 'bg-sem-green-bg text-sem-green-fg',
  },
  auth_required: {
    label: '需刷新鉴权',
    dot: 'bg-amber-500',
    pill: 'bg-sem-amber-bg text-sem-amber-fg',
  },
  offline: {
    label: '未检测到',
    dot: 'bg-zinc-400 dark:bg-zinc-600',
    pill: 'bg-surface-hover text-muted',
  },
} as const

export function SettingsModal({
  open,
  initialTab,
  theme,
  onThemeChange,
  autoSyncWorktree,
  onAutoSyncWorktreeChange,
  enterToSend,
  onEnterToSendChange,
  agents,
  onToggleAgent,
  onUpdateAgentPath,
  onLoginAgent,
  onRescanAgents,
  onReconnectAgent,
  scanning,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [editingId, setEditingId] = useState<AgentId | null>(null)
  const [pathDraft, setPathDraft] = useState('')

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      setEditingId(null)
    }
  }, [open, initialTab])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const readyCount = agents.filter((a) => a.status === 'ready' && a.enabled).length

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="应用设置"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex h-[min(560px,86dvh)] w-full max-w-[700px] overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl">
        {/* Settings Left Rail */}
        <nav
          aria-label="设置分类"
          className="flex w-[184px] shrink-0 flex-col border-r border-line bg-sidebar p-3"
        >
          <div className="px-2.5 pt-1 pb-3 text-[12px] font-medium text-muted">设置</div>
          <div className="space-y-0.5">
            {navItems.map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                    active
                      ? 'bg-surface-active font-medium text-ink'
                      : 'text-secondary hover:bg-surface-hover hover:text-ink'
                  }`}
                >
                  <Icon name={item.icon} size={15} className={active ? 'text-ink' : 'text-muted'} />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>
          <div className="mt-auto px-2.5 pt-4 text-[11px] text-muted">
            SparkBom Desktop · v0.4
          </div>
        </nav>

        {/* Settings Content */}
        <div className="flex min-w-0 flex-1 flex-col bg-canvas">
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
            <h2 className="text-[14px] font-semibold text-ink">
              {navItems.find((i) => i.id === tab)?.label}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭设置"
              className="inline-grid size-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-ink"
            >
              <Icon name="close" size={15} />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {tab === 'agents' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[12.5px] text-secondary">
                    当前 <span className="font-medium text-ink tabular-nums">{readyCount}/{agents.length}</span> 个本机编码 Agent 可用。检测失败时，按下方安装说明安装，或手动指定已安装的 CLI 路径。
                  </p>
                  <button
                    type="button"
                    onClick={onRescanAgents}
                    disabled={scanning}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-60"
                  >
                    <Icon name="refresh" size={13} className={scanning ? 'animate-spin' : ''} />
                    {scanning ? '检测中…' : '重新扫描'}
                  </button>
                </div>

                <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
                  {agents.map((item) => {
                    const meta = statusMeta[item.status]
                    const isEditing = editingId === item.id
                    return (
                      <div key={item.id} className="p-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <AgentAvatar id={item.id} size="md" status={item.status} />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[13.5px] font-semibold text-ink">{item.name}</span>
                                <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${meta.pill}`}>
                                  <span className={`size-1.5 rounded-full ${meta.dot}`} />
                                  {meta.label}
                                </span>
                                <span className="font-mono text-[11px] text-muted">{item.version}</span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-muted">
                                <span className="truncate">{item.binaryPath}</span>
                                <span>·</span>
                                <span>{item.model}</span>
                                {item.latencyMs && item.status === 'ready' && (
                                  <>
                                    <span>·</span>
                                    <span className="tabular-nums">{item.latencyMs}ms</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {item.status !== 'ready' && (
                              <button
                                type="button"
                                onClick={() => item.status === 'auth_required' ? onLoginAgent(item.id) : onReconnectAgent(item.id)}
                                className="h-7 rounded-md border border-line bg-canvas px-2 text-[11.5px] font-medium text-ink transition-colors hover:bg-surface-hover"
                              >
                                {item.status === 'auth_required' ? '去登录' : '尝试连接'}
                              </button>
                            )}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={item.enabled && item.status === 'ready'}
                              aria-label={`启用 ${item.name}`}
                              disabled={item.status !== 'ready'}
                              onClick={() => onToggleAgent(item.id)}
                              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                                item.enabled && item.status === 'ready'
                                  ? 'bg-emerald-500'
                                  : 'bg-zinc-300 dark:bg-zinc-700'
                              }`}
                            >
                              <span
                                className={`inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                                  item.enabled && item.status === 'ready' ? 'translate-x-4.5' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>
                        </div>

                        {item.status !== 'ready' && item.installHint && (
                          <pre className="mt-2.5 ml-9.5 whitespace-pre-wrap rounded-lg bg-surface-subtle px-2.5 py-2 font-mono text-[11px] leading-relaxed text-secondary">
                            {item.installHint}
                          </pre>
                        )}

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pl-9.5 text-[11.5px]">
                          <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-secondary">
                            {item.cliName} {item.sandboxFlags}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingId(null)
                              } else {
                                setEditingId(item.id)
                                setPathDraft(item.binaryPath.startsWith('未') ? `/usr/local/bin/${item.cliName}` : item.binaryPath)
                              }
                            }}
                            className="text-[11.5px] text-muted transition-colors hover:text-ink"
                          >
                            {isEditing ? '取消' : '路径配置'}
                          </button>
                        </div>

                        {isEditing && (
                          <form
                            className="mt-2.5 flex items-center gap-2 pl-9.5"
                            onSubmit={(e) => {
                              e.preventDefault()
                              if (!pathDraft.trim()) return
                              onUpdateAgentPath(item.id, pathDraft.trim())
                              setEditingId(null)
                            }}
                          >
                            <input
                              value={pathDraft}
                              onChange={(e) => setPathDraft(e.target.value)}
                              placeholder="/usr/local/bin/..."
                              className="h-7.5 flex-1 rounded-lg border border-line bg-canvas px-2.5 font-mono text-[12px] text-ink outline-none focus:border-focus-ring"
                            />
                            <button
                              type="submit"
                              className="h-7.5 rounded-lg bg-action px-3 text-[12px] font-medium text-action-ink transition-colors hover:bg-action-hover"
                            >
                              保存并检测
                            </button>
                          </form>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-6">
                <section>
                  <div className="text-[13px] font-medium text-ink">外观主题</div>
                  <p className="mt-0.5 text-[12px] text-muted">默认跟随操作系统外观自动切换浅色或深色。</p>
                  <div className="mt-3 grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { value: 'system', label: '跟随系统', icon: 'monitor' },
                        { value: 'light', label: '浅色模式', icon: 'sun' },
                        { value: 'dark', label: '深色模式', icon: 'moon' },
                      ] as const
                    ).map((opt) => {
                      const active = theme === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onThemeChange(opt.value)}
                          className={`group flex flex-col items-start rounded-xl border p-2.5 text-left transition-all ${
                            active
                              ? 'border-ink bg-surface-subtle ring-1 ring-ink'
                              : 'border-line bg-card hover:border-line-strong'
                          }`}
                        >
                          {/* Mini desktop window theme preview */}
                          <div className="mb-2.5 flex h-12 w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10">
                            {opt.value === 'system' ? (
                              <>
                                <div className="flex w-1/2 bg-[#F4F4F6] p-1.5">
                                  <div className="h-full w-3 rounded-[3px] bg-[#E2E2E7]" />
                                  <div className="ml-1 flex-1 rounded-[3px] bg-white" />
                                </div>
                                <div className="flex w-1/2 bg-[#141416] p-1.5">
                                  <div className="h-full w-3 rounded-[3px] bg-[#242429]" />
                                  <div className="ml-1 flex-1 rounded-[3px] bg-[#1C1C20]" />
                                </div>
                              </>
                            ) : opt.value === 'light' ? (
                              <div className="flex w-full bg-[#F4F4F6] p-1.5">
                                <div className="h-full w-5 rounded-[3px] bg-[#E4E4E9]" />
                                <div className="ml-1.5 flex-1 rounded-[3px] bg-white" />
                              </div>
                            ) : (
                              <div className="flex w-full bg-[#141416] p-1.5">
                                <div className="h-full w-5 rounded-[3px] bg-[#232328]" />
                                <div className="ml-1.5 flex-1 rounded-[3px] bg-[#0D0D0F]" />
                              </div>
                            )}
                          </div>
                          <div className="flex w-full items-center justify-between">
                            <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                              <Icon name={opt.icon} size={13} className="text-muted" />
                              {opt.label}
                            </span>
                            {active && <Icon name="check" size={13} className="text-ink" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </section>

                <section className="divide-y divide-line rounded-xl border border-line bg-card">
                  <div className="flex items-center justify-between gap-4 p-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">自动同步 Worktree 索引</div>
                      <div className="mt-0.5 text-[12px] text-muted">
                        当挂载的 Git Worktree HEAD 或未提交差异变化时，自动刷新只读上下文。
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoSyncWorktree}
                      onClick={() => onAutoSyncWorktreeChange(!autoSyncWorktree)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        autoSyncWorktree ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                          autoSyncWorktree ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-4 p-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">按 Enter 直接发送消息</div>
                      <div className="mt-0.5 text-[12px] text-muted">
                        开启后按 Enter 发送，Shift + Enter 换行；关闭则使用 ⌘ + Enter 发送。
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enterToSend}
                      onClick={() => onEnterToSendChange(!enterToSend)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        enterToSend ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform ${
                          enterToSend ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </section>
              </div>
            )}

            {tab === 'readonly' && (
              <div className="space-y-4">
                <div className="flex items-start gap-3 rounded-xl border border-sem-green-border bg-sem-green-bg p-3.5">
                  <Icon name="lock" size={16} className="mt-0.5 text-sem-green-fg" />
                  <div>
                    <div className="text-[13px] font-semibold text-sem-green-fg">讨论阶段保持只读</div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-sem-green-fg/85">
                      群聊讨论和交叉验证期间，Agent 只读取工作空间。讨论对齐后，指定的 Agent 会在独立 Worktree 里干活。
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card text-[12.5px]">
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-ink">跨项目读取工作空间源码与符号索引</span>
                    <span className="font-medium text-sem-green-fg">允许</span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-ink">读取 Git 历史及多 Worktree 差异对比（worktree list / diff / log）</span>
                    <span className="font-medium text-sem-green-fg">允许</span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-ink">讨论阶段写入、删除文件或应用代码补丁</span>
                    <span className="text-muted">已禁止</span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-ink">讨论对齐后，指定 Agent 开 Worktree 干活</span>
                    <span className="font-medium text-sem-green-fg">允许</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
