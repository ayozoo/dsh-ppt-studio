interface StatusTagProps {
  label: string
  tone?: 'version' | 'pass' | 'warn' | 'fail'
  showDot?: boolean
  className?: string
}

const TONE_MAP = {
  version: {
    pill: 'bg-slate-100/90 text-slate-600 border-slate-200/90',
    dot: 'bg-slate-400',
  },
  pass: {
    pill: 'bg-emerald-50/95 text-emerald-700 border-emerald-200/90',
    dot: 'bg-emerald-500',
  },
  warn: {
    pill: 'bg-amber-50/95 text-amber-800 border-amber-200/90',
    dot: 'bg-amber-500',
  },
  fail: {
    pill: 'bg-rose-50/95 text-rose-700 border-rose-200/90',
    dot: 'bg-rose-500',
  },
} as const

export function toneFromStatus(status: string): 'version' | 'pass' | 'warn' | 'fail' {
  const s = status.toUpperCase()
  if (s === 'FAIL' || s === 'ERR' || s === 'ERROR') return 'fail'
  if (s === 'WARN' || s === 'WARNING') return 'warn'
  if (s === 'PASS' || s === 'AAA' || s === 'AA') return 'pass'
  return 'version'
}

export function StatusTag({
  label,
  tone,
  showDot,
  className = '',
}: StatusTagProps) {
  const resolvedTone = tone ?? toneFromStatus(label)
  const styles = TONE_MAP[resolvedTone]
  const displayDot = showDot ?? resolvedTone !== 'version'

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold leading-none tracking-tight whitespace-nowrap select-none shrink-0 ${styles.pill} ${className}`}
    >
      {displayDot && (
        <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${styles.dot}`} />
      )}
      <span>{label}</span>
    </span>
  )
}
