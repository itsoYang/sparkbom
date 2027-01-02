import type { AgentId } from '../ui-types'

const strokeProps = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

const iconPaths = {
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 4.5 4.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="2.75" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.7 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.8 7.5-9.5V6L12 3Z" />
      <path d="m9.25 12 1.85 1.85L15 9.95" />
    </>
  ),
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l1.8 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9Z" />,
  branch: (
    <>
      <circle cx="6.5" cy="5.5" r="2" />
      <circle cx="6.5" cy="18.5" r="2" />
      <circle cx="17.5" cy="7.5" r="2" />
      <path d="M6.5 7.5v9M17.5 9.5c0 4-3 5-6 5H6.5" />
    </>
  ),
  commit: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M3 12h6m6 0h6" />
    </>
  ),
  file: (
    <>
      <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8L14 3.5Z" />
      <path d="M14 3.5V8h4.5" />
    </>
  ),
  terminal: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="m7.5 9.5 3 2.5-3 2.5m5 0h4" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M15 4.5v15" />
    </>
  ),
  send: <path d="M12 19V5m0 0-5.5 5.5M12 5l5.5 5.5" />,
  close: <path d="m6.5 6.5 11 11m0-11-11 11" />,
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.6-4.5L3.5 8.5m0-4.5v4.5H8" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5l1.9-2m0 4.5v-4.5H16" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  chevronRight: <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />,
  sparkles: <path d="M12 3.5c.8 4.8 3.7 7.7 8.5 8.5-4.8.8-7.7 3.7-8.5 8.5-.8-4.8-3.7-7.7-8.5-8.5 4.8-.8 7.7-3.7 8.5-8.5Z" />,
  gavel: (
    <>
      <path d="m14 5 5 5-2 2-5-5 2-2Z" />
      <path d="m9 10 5 5-2.5 2.5-5-5L9 10Z" />
      <path d="m11.5 12.5-6 6" />
      <path d="M14 20h7" />
    </>
  ),
  alert: (
    <>
      <path d="M12 9v4m0 3.5h.01" />
      <path d="M10.3 4.8 3.6 16.5a2 2 0 0 0 1.7 3h13.4a2 2 0 0 0 1.7-3L13.7 4.8a2 2 0 0 0-3.4 0Z" />
    </>
  ),
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M9 20h6m-3-3.5V20" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="3.75" />
      <path d="M12 3v1.5m0 15V21M3 12h1.5m15 0H21M5.6 5.6l1.1 1.1m10.6 10.6 1.1 1.1M5.6 18.4l1.1-1.1m10.6-10.6 1.1-1.1" />
    </>
  ),
  moon: <path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.5 8.5 0 1 0 11 11Z" />,
  sliders: (
    <>
      <path d="M4 7h8m4 0h4M4 12h4m4 0h8M4 17h10m4 0h2" />
      <circle cx="14" cy="7" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="16" cy="17" r="2" />
    </>
  ),
  at: (
    <>
      <circle cx="12" cy="12" r="3.5" />
      <path d="M15.5 12v1a2.5 2.5 0 0 0 5 0v-1a8.5 8.5 0 1 0-3.4 6.8" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8 12 3.5Z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5" />
      <path d="m3.5 16 8.5 4.5 8.5-4.5" />
    </>
  ),
  worktree: (
    <>
      <circle cx="6" cy="5.5" r="2" />
      <circle cx="6" cy="18.5" r="2" />
      <circle cx="18" cy="8.5" r="2" />
      <circle cx="18" cy="16.5" r="2" />
      <path d="M6 7.5v9M6 12h6c2.5 0 4-1 4-3.5M12 12c2.5 0 4 1 4 2.5" />
    </>
  ),
}

export type IconName = keyof typeof iconPaths

export function Icon({
  name,
  size = 16,
  className = '',
}: {
  name: IconName
  size?: number
  className?: string
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      {...strokeProps}
    >
      {iconPaths[name]}
    </svg>
  )
}

const agentStyles: Record<AgentId, { bg: string; fg: string; ring: string }> = {
  codex: {
    bg: 'bg-agent-codex-bg',
    fg: 'text-agent-codex-fg',
    ring: 'ring-agent-codex-ring',
  },
  grok: {
    bg: 'bg-agent-grok-bg',
    fg: 'text-agent-grok-fg',
    ring: 'ring-agent-grok-ring',
  },
  deepseek: {
    bg: 'bg-agent-deepseek-bg',
    fg: 'text-agent-deepseek-fg',
    ring: 'ring-agent-deepseek-ring',
  },
  claude: {
    bg: 'bg-agent-claude-bg',
    fg: 'text-agent-claude-fg',
    ring: 'ring-agent-claude-ring',
  },
  gemini: {
    bg: 'bg-agent-grok-bg',
    fg: 'text-agent-grok-fg',
    ring: 'ring-agent-grok-ring',
  },
  'mock-alpha': {
    bg: 'bg-agent-codex-bg',
    fg: 'text-agent-codex-fg',
    ring: 'ring-agent-codex-ring',
  },
  'mock-beta': {
    bg: 'bg-agent-grok-bg',
    fg: 'text-agent-grok-fg',
    ring: 'ring-agent-grok-ring',
  },
}

export function AgentAvatar({
  id,
  size = 'md',
  status,
  className = '',
}: {
  id: AgentId
  size?: 'xs' | 'sm' | 'md' | 'lg'
  status?: 'ready' | 'offline' | 'auth_required'
  className?: string
}) {
  const dims =
    size === 'xs'
      ? 'size-5 rounded-[6px]'
      : size === 'sm'
        ? 'size-6 rounded-[7px]'
        : size === 'lg'
          ? 'size-9 rounded-[10px]'
          : 'size-7 rounded-[8px]'
  const svgSize = size === 'xs' ? 12 : size === 'sm' ? 13 : size === 'lg' ? 18 : 15
  const style = agentStyles[id]

  const dotColor =
    status === 'ready'
      ? 'bg-emerald-500'
      : status === 'auth_required'
        ? 'bg-amber-500'
        : 'bg-zinc-400 dark:bg-zinc-600'

  return (
    <span
      className={`relative inline-grid shrink-0 place-items-center ring-1 ring-inset ${dims} ${style.bg} ${style.fg} ${style.ring} ${className}`}
    >
      <svg
        aria-hidden="true"
        width={svgSize}
        height={svgSize}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {id === 'codex' && (
          <>
            <path d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8L12 3.5Z" />
            <path d="M12 12 19.5 7.8M12 12v8.5M12 12 4.5 7.8" />
          </>
        )}
        {id === 'grok' && (
          <>
            <path d="M5.5 18.5 18.5 5.5" />
            <path d="M17.2 10.6a6.5 6.5 0 1 1-3.8-3.8" />
          </>
        )}
        {id === 'deepseek' && (
          <>
            <path d="M4 13.5c2.2-3.5 5.2-5 8.8-4.5 2.7.4 5 1.8 7.2 4.2-2.2 2.8-5.1 4.3-8.6 4.3-3.1 0-5.6-1.4-7.4-4Z" />
            <circle cx="14.5" cy="12.2" r="1.2" fill="currentColor" stroke="none" />
          </>
        )}
        {id === 'gemini' && (
          <span className="text-[10px] font-semibold">G</span>
        )}
        {id === 'claude' && (
          <>
            <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18" />
          </>
        )}
        {(id === 'mock-alpha' || id === 'mock-beta') && (
          <>
            <rect x="5" y="6" width="14" height="12" rx="2.5" />
            <path d="M9 10h6M9 14h4" />
          </>
        )}
      </svg>
      {status && (
        <span
          className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-[1.5px] ring-canvas ${dotColor}`}
        />
      )}
    </span>
  )
}
