import { useState } from 'react'
import type { AgentCLI, GroupChat } from '../ui-types'
import { AgentAvatar, Icon } from './Icons'

interface ContextDrawerProps {
  open: boolean
  group: GroupChat
  agents: AgentCLI[]
  worktreeDiffs: Record<string, string>
  onToggleProjectMount: (projectId: string) => void
  onChangeWorktree: (projectId: string, worktreeId: string) => void
  onAddWorktree: (projectId: string, branchName: string) => void
  onAdoptProposal: (proposalId: string) => void
  onOpenAgentSettings: () => void
  onOpenWorktree: (path: string) => void
  onClose: () => void
}

export function ContextDrawer({
  open,
  group,
  agents,
  worktreeDiffs,
  onToggleProjectMount,
  onChangeWorktree,
  onAddWorktree,
  onAdoptProposal,
  onOpenAgentSettings,
  onOpenWorktree,
  onClose,
}: ContextDrawerProps) {
  const [addingWtFor, setAddingWtFor] = useState<string | null>(null)
  const [branchDraft, setBranchDraft] = useState('')

  if (!open) return null

  const proposals = group.messages.filter((m) => m.proposal)
  const critiques = group.messages.filter((m) => m.critique)
  const groupAgents = agents.filter((a) => group.participantIds.includes(a.id))
  const mountedCount = group.projects.filter((p) => p.mounted).length

  return (
    <aside
      aria-label="工作空间与 Worktree 上下文"
      className="flex w-[320px] shrink-0 flex-col border-l border-line bg-sidebar/60 backdrop-blur-sm max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:bg-canvas max-lg:shadow-2xl"
    >
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[13px] font-semibold text-ink">工作空间与上下文</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起侧栏"
          className="inline-grid size-7 place-items-center rounded-md text-muted hover:bg-surface-hover hover:text-ink"
        >
          <Icon name="close" size={14} />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        {/* Workspace Root */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11.5px] font-medium text-muted">工作空间范围</h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-sem-green-bg px-1.5 py-0.5 text-[10.5px] font-medium text-sem-green-fg">
              <Icon name="lock" size={10} />
              工作空间
            </span>
          </div>
          <div className="rounded-xl border border-line bg-card p-3">
            <div className="flex items-center gap-1.5 font-mono text-[12.5px] font-medium text-ink">
              <Icon name="layers" size={13.5} className="text-muted" />
              <span className="truncate">{group.workspaceName}</span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted">{group.workspacePath}</div>
          </div>
        </section>

        {/* Projects & Git Worktrees */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11.5px] font-medium text-muted">
              项目与 Git Worktree ({mountedCount}/{group.projects.length})
            </h3>
          </div>
          <div className="space-y-2">
            {group.projects.map((proj) => {
              const activeWt =
                proj.worktrees.find((w) => w.id === proj.activeWorktreeId) ?? proj.worktrees[0]
              const isAdding = addingWtFor === proj.projectId

              return (
                <div
                  key={proj.projectId}
                  className={`rounded-xl border p-3 transition-opacity ${
                    proj.mounted ? 'border-line bg-card' : 'border-line/70 bg-card/50 opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Icon name="folder" size={13} className="text-muted" />
                      <span className="truncate font-mono text-[12.5px] font-medium text-ink">
                        {proj.projectName}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={proj.mounted}
                      aria-label={`共享 ${proj.projectName} 上下文`}
                      onClick={() => onToggleProjectMount(proj.projectId)}
                      className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full transition-colors ${
                        proj.mounted ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block size-3 rounded-full bg-white shadow-xs transition-transform ${
                          proj.mounted ? 'translate-x-4' : 'translate-x-0.75'
                        }`}
                      />
                    </button>
                  </div>

                  {proj.mounted && activeWt && (
                    <div className="mt-2.5 space-y-2 border-t border-line pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                          <Icon name="worktree" size={11.5} />
                          Worktree
                        </span>
                        <div className="flex items-center gap-1.5">
                          <div
                            role="listbox"
                            aria-label={`切换 ${proj.projectName} 的 Worktree`}
                            className="flex max-w-[170px] flex-wrap justify-end gap-1"
                          >
                            {proj.worktrees.map((wt) => {
                              const active = wt.id === proj.activeWorktreeId
                              return (
                                <button
                                  key={wt.id}
                                  type="button"
                                  role="option"
                                  aria-selected={active}
                                  onClick={() => onChangeWorktree(proj.projectId, wt.id)}
                                  className={`h-6.5 rounded-md border px-1.5 font-mono text-[11px] transition-colors ${
                                    active
                                      ? 'border-ink bg-surface-active text-ink'
                                      : 'border-line bg-canvas text-muted hover:border-line-strong hover:text-ink'
                                  }`}
                                >
                                  {wt.isMain ? 'main' : wt.branch}
                                </button>
                              )
                            })}
                          </div>
                          <button
                            type="button"
                            title="关联只读 Worktree"
                            onClick={() => {
                              setAddingWtFor(isAdding ? null : proj.projectId)
                              setBranchDraft('')
                            }}
                            className="inline-grid size-6.5 place-items-center rounded-md border border-line bg-canvas text-muted transition-colors hover:bg-surface-hover hover:text-ink"
                          >
                            <Icon name="plus" size={12} />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10.5px] text-muted">
                        <span className="inline-flex items-center gap-1">
                          <Icon name="branch" size={10.5} />
                          {activeWt.branch}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Icon name="commit" size={10.5} />
                          {activeWt.head}
                        </span>
                        {activeWt.dirtySummary && (
                          <span className={activeWt.dirtySummary === '干净' ? 'text-muted' : 'text-sem-amber-fg'}>
                            {activeWt.dirtySummary}
                          </span>
                        )}
                      </div>
                      {activeWt.changedFiles && activeWt.changedFiles.length > 0 && (
                        <ul className="space-y-0.5 font-mono text-[10.5px] text-muted">
                          {activeWt.changedFiles.slice(0, 4).map((file) => (
                            <li key={file} className="truncate">
                              {file}
                            </li>
                          ))}
                        </ul>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenWorktree(activeWt.path)}
                        className="text-left text-[11px] text-muted transition-colors hover:text-ink"
                      >
                        打开这个 Worktree 目录
                      </button>
                      {worktreeDiffs[activeWt.path] && (
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-subtle px-2 py-1.5 font-mono text-[10.5px] leading-relaxed text-secondary">
                          {worktreeDiffs[activeWt.path]}
                        </pre>
                      )}

                      {isAdding && (
                        <form
                          className="flex items-center gap-1.5 pt-1"
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (!branchDraft.trim()) return
                            onAddWorktree(proj.projectId, branchDraft.trim())
                            setAddingWtFor(null)
                            setBranchDraft('')
                          }}
                        >
                          <input
                            autoFocus
                            value={branchDraft}
                            onChange={(e) => setBranchDraft(e.target.value)}
                            placeholder="分支名，如 sparkbom/work"
                            className="h-7 min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 font-mono text-[11px] text-ink outline-none placeholder:text-muted focus:border-focus-ring"
                          />
                          <button
                            type="submit"
                            className="h-7 shrink-0 rounded-md bg-action px-2 text-[11px] font-medium text-action-ink hover:bg-action-hover"
                          >
                            创建
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>

        {/* Proposal Overview */}
        {proposals.length > 0 && (
          <section>
            <h3 className="mb-2 text-[11.5px] font-medium text-muted">
              群内方案速览 ({proposals.length})
            </h3>
            <div className="space-y-2">
              {proposals.map((msg) => {
                const prop = msg.proposal!
                const author = agents.find((a) => a.id === msg.sender)
                const relatedCritiques = critiques.filter(
                  (c) => c.critique?.targetProposalId === prop.id,
                )
                const isAdopted = group.decision?.adoptedProposalId === prop.id
                return (
                  <div
                    key={prop.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      isAdopted
                        ? 'border-sem-green-border bg-sem-green-bg/50'
                        : 'border-line bg-card'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-secondary">
                        {prop.code} · {author?.name}
                      </span>
                      {isAdopted ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sem-green-fg">
                          <Icon name="check" size={11} />
                          已采纳
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onAdoptProposal(prop.id)}
                          className="text-[11px] font-medium text-secondary transition-colors hover:text-ink"
                        >
                          指定干活 →
                        </button>
                      )}
                    </div>
                    <div className="mt-1 text-[12.5px] font-medium leading-snug text-ink">
                      {prop.title}
                    </div>
                    {relatedCritiques.length > 0 && (
                      <div className="mt-1.5 flex items-center gap-1 text-[11px] text-sem-amber-fg">
                        <Icon name="alert" size={11} />
                        <span>收到 {relatedCritiques.length} 条交叉验证意见</span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Participating CLIs */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[11.5px] font-medium text-muted">群内 Agent CLI</h3>
            <button
              type="button"
              onClick={onOpenAgentSettings}
              className="text-[11.5px] text-muted transition-colors hover:text-ink"
            >
              配置
            </button>
          </div>
          <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
            {groupAgents.map((item) => (
              <div key={item.id} className="flex items-center gap-2.5 px-3 py-2.5">
                <AgentAvatar id={item.id} size="sm" status={item.status} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium text-ink">{item.name}</div>
                  <div className="truncate font-mono text-[10.5px] text-muted">
                    {item.cliName} {item.version !== '—' ? item.version : ''}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-medium ${
                    item.status === 'ready'
                      ? 'text-sem-green-fg'
                      : item.status === 'auth_required'
                        ? 'text-sem-amber-fg'
                        : 'text-muted'
                  }`}
                >
                  {item.status === 'ready' ? '可用' : item.status === 'auth_required' ? '需鉴权' : '离线'}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  )
}
