import { useEffect, useState, type FormEvent } from 'react'
import type { AgentCLI, ChatMessage, DecisionRecord } from '../ui-types'
import { AgentAvatar, Icon } from './Icons'

interface DecisionModalProps {
  open: boolean
  groupTitle: string
  messages: ChatMessage[]
  agents: AgentCLI[]
  existingDecision?: DecisionRecord
  preselectedProposalId?: string | null
  onSubmit: (decision: DecisionRecord) => void
  onClose: () => void
}

export function DecisionModal({
  open,
  groupTitle,
  messages,
  agents,
  existingDecision,
  preselectedProposalId,
  onSubmit,
  onClose,
}: DecisionModalProps) {
  const proposals = messages.filter((m) => m.proposal)
  const critiques = messages.filter((m) => m.critique)

  const [selectedId, setSelectedId] = useState<string>('hybrid')
  const [absorbedIds, setAbsorbedIds] = useState<string[]>([])
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!open) return
    if (preselectedProposalId) {
      setSelectedId(preselectedProposalId)
    } else if (existingDecision) {
      setSelectedId(existingDecision.adoptedProposalId)
    } else if (proposals[0]?.proposal) {
      setSelectedId(proposals[0].proposal.id)
    } else {
      setSelectedId('hybrid')
    }
    setAbsorbedIds(
      existingDecision?.absorbedCritiqueIds ??
        critiques.filter((c) => c.critique?.severity === 'high').map((c) => c.critique!.id),
    )
    setNote(existingDecision?.note ?? '')
  }, [open, preselectedProposalId, existingDecision])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const toggleCritique = (id: string) => {
    setAbsorbedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    let adoptedLabel = '融合采纳多方方案'
    if (selectedId === 'deferred') {
      adoptedLabel = '暂缓采纳，待补充验证'
    } else if (selectedId !== 'hybrid') {
      const found = proposals.find((p) => p.proposal?.id === selectedId)?.proposal
      if (found) adoptedLabel = `采纳 ${found.code} · ${found.title}`
    }
    const now = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    onSubmit({
      adoptedProposalId: selectedId,
      adoptedLabel,
      absorbedCritiqueIds: absorbedIds,
      note: note.trim(),
      decidedAt: `今天 ${now}`,
    })
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="人工收口拍板"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[86dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-line bg-canvas shadow-2xl"
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold text-ink">
              {existingDecision ? '更新结论' : '记录讨论结论'}
            </h2>
          </div>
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
          <div className="text-[12.5px] text-secondary">
            为「<span className="font-medium text-ink">{groupTitle}</span>」确定最终采纳方向。此操作仅记录决议，不会改动任何代码文件。
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[12px] font-medium text-muted">选择采纳方案</legend>
            {proposals.map((msg) => {
              const prop = msg.proposal!
              const author = agents.find((a) => a.id === msg.sender)
              const checked = selectedId === prop.id
              return (
                <label
                  key={prop.id}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors ${
                    checked
                      ? 'border-ink bg-surface-subtle ring-1 ring-ink'
                      : 'border-line bg-card hover:border-line-strong'
                  }`}
                >
                  <input
                    type="radio"
                    name="proposal"
                    checked={checked}
                    onChange={() => setSelectedId(prop.id)}
                    className="sr-only"
                  />
                  {msg.sender !== 'user' && msg.sender !== 'hub' && (
                    <AgentAvatar id={msg.sender} size="sm" className="mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-secondary">{prop.code}</span>
                      <span className="truncate text-[13px] font-medium text-ink">{prop.title}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">
                      {author?.name}：{prop.summary}
                    </p>
                  </div>
                  <span
                    className={`mt-1 grid size-4 shrink-0 place-items-center rounded-full border ${
                      checked ? 'border-ink bg-ink text-canvas' : 'border-line-strong'
                    }`}
                  >
                    {checked && <Icon name="check" size={10} />}
                  </span>
                </label>
              )
            })}

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              {[
                { id: 'hybrid', label: '融合多方方案', desc: '取长补短形成组合落地路线' },
                { id: 'deferred', label: '暂缓本次迭代', desc: '保留讨论记录，暂不实施' },
              ].map((opt) => {
                const checked = selectedId === opt.id
                return (
                  <label
                    key={opt.id}
                    className={`cursor-pointer rounded-xl border p-2.5 transition-colors ${
                      checked
                        ? 'border-ink bg-surface-subtle ring-1 ring-ink'
                        : 'border-line bg-card hover:border-line-strong'
                    }`}
                  >
                    <input
                      type="radio"
                      name="proposal"
                      checked={checked}
                      onChange={() => setSelectedId(opt.id)}
                      className="sr-only"
                    />
                    <div className="text-[12.5px] font-medium text-ink">{opt.label}</div>
                    <div className="mt-0.5 text-[11.5px] text-muted">{opt.desc}</div>
                  </label>
                )
              })}
            </div>
          </fieldset>

          {critiques.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12px] font-medium text-muted">纳入交叉质询指出的风险项</legend>
              {critiques.map((msg) => {
                const crit = msg.critique!
                const author = agents.find((a) => a.id === msg.sender)
                const checked = absorbedIds.includes(crit.id)
                return (
                  <label
                    key={crit.id}
                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-card px-3 py-2 text-[12px] hover:bg-surface-hover"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCritique(crit.id)}
                      className="mt-0.5 accent-ink"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium text-ink">{crit.findingTitle}</span>
                      <span className="ml-1.5 text-muted">({author?.name})</span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
          )}

          <label className="block">
            <span className="text-[12px] font-medium text-muted">决策备注（选填）</span>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="记录取舍理由、拆分节奏或后续实现约束…"
              className="mt-1.5 w-full resize-none rounded-xl border border-line bg-card px-3 py-2.5 text-[13px] text-ink outline-none placeholder:text-muted focus:border-focus-ring"
            />
          </label>
        </div>

        <footer className="flex items-center justify-between border-t border-line bg-sidebar/60 px-5 py-3">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <Icon name="lock" size={13} />
            仅收口方案，不修改本地仓库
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
              className="h-8 rounded-lg bg-action px-3.5 text-[12.5px] font-medium text-action-ink transition-colors hover:bg-action-hover"
            >
              保存结论
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
