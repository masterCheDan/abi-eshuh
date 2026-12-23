import { useState, useMemo } from 'react'
import type { SimulationError } from '../../engine'
import { useStudentStore } from '../../stores/useStudentStore'
import { useI18n, tpl } from '../../i18n'
import { IconChevron } from '../common/Icons'

interface SimulationErrorPanelProps {
  errors: SimulationError[]
  pxPerFrame: number
  scrollRef: React.RefObject<HTMLDivElement | null>
  onJumpToFrame: (frame: number) => void
}

const ERROR_TYPE_COLORS: Record<string, string> = {
  COST_EXCEEDED: 'var(--danger)',
  OUT_OF_WINDOW: 'var(--warn)',
  COOLDOWN: 'var(--accent-2)',
  INVALID_TARGET: 'var(--type-purple)',
  INVALID_TRIGGER: 'var(--warn)',
}

function frameToTime(totalFrames: number): string {
  const f = totalFrames % 30
  const totalSeconds = Math.floor(totalFrames / 30)
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${String(s).padStart(2, '0')}.${String(f).padStart(2, '0')}`
}

export function SimulationErrorPanel({
  errors,
  pxPerFrame,
  scrollRef,
  onJumpToFrame,
}: SimulationErrorPanelProps) {
  const { t } = useI18n()
  const getStudent = useStudentStore((s) => s.getStudent)
  const [collapsed, setCollapsed] = useState(false)

  const grouped = useMemo(() => {
    const cost = errors.filter((e) => e.type === 'COST_EXCEEDED')
    const window = errors.filter((e) => e.type === 'OUT_OF_WINDOW')
    return { cost, window }
  }, [errors])

  if (errors.length === 0) return null

  const handleJump = (frame: number) => {
    onJumpToFrame(frame)
    setTimeout(() => {
      const el = scrollRef.current
      if (!el) return
      const targetX = frame * pxPerFrame - 200
      el.scrollTo({ left: Math.max(0, targetX), behavior: 'smooth' })
    }, 50)
  }

  return (
    <div
      className="shrink-0 border-t rounded-b-xl overflow-hidden"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
    >
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors"
        style={{ background: 'var(--bg-control)' }}
      >
        <IconChevron expanded={!collapsed} size={12} style={{ color: 'var(--text-muted)' }} />
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          {t.sim_error.panel_title}
        </span>
        <span
          className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
          style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
        >
          {errors.length}
        </span>
        {grouped.cost.length > 0 && (
          <span className="text-[10px]" style={{ color: 'var(--danger)' }}>
            {grouped.cost.length} COST
          </span>
        )}
        {grouped.window.length > 0 && (
          <span className="text-[10px]" style={{ color: 'var(--warn)' }}>
            {grouped.window.length} {t.sim_error.out_of_window}
          </span>
        )}
      </button>

      {!collapsed && (
        <div className="overflow-y-auto" style={{ maxHeight: 112 }}>
          {errors.map((err, i) => {
            const color = ERROR_TYPE_COLORS[err.type] ?? 'var(--danger)'
            const issuer = err.issuerId > 0 ? getStudent(err.issuerId) : undefined
            const label =
              err.type === 'COST_EXCEEDED'
                ? t.sim_error.cost_exceeded
                : err.type === 'OUT_OF_WINDOW'
                  ? t.sim_error.out_of_window
                  : err.type === 'COOLDOWN'
                    ? t.sim_error.cooldown
                    : err.type === 'INVALID_TARGET'
                      ? t.sim_error.invalid_target
                      : err.type
            const desc =
              err.type === 'COST_EXCEEDED'
                ? tpl(t.sim_error.cost_exceeded_msg, { frame: String(err.frame) })
                : err.type === 'OUT_OF_WINDOW'
                  ? tpl(t.sim_error.out_of_window_msg, { frame: String(err.frame) })
                  : err.message
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleJump(err.frame)}
                className="w-full flex items-center gap-2 px-3 py-1 text-left transition-colors border-b last:border-b-0 hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-light)' }}
                title={`${frameToTime(err.frame)} — ${desc}`}
              >
                <span className="text-[10px] font-mono shrink-0 w-14 font-semibold" style={{ color }}>
                  {frameToTime(err.frame)}
                </span>
                <span className="text-[10px] font-mono shrink-0" style={{ color: 'var(--text-muted)' }}>
                  F{err.frame}
                </span>
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded shrink-0 font-semibold"
                  style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}
                >
                  {label}
                </span>
                {issuer && (
                  <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-medium" style={{ color: 'var(--text-primary)' }}>
                    <img
                      src={`${import.meta.env.BASE_URL}icons/${issuer.Icon}.webp`}
                      alt=""
                      className="w-4 h-4 rounded-full object-cover"
                      style={{ background: 'var(--bg-surface-alt)' }}
                    />
                    {issuer.Name}
                  </span>
                )}
                <span className="text-[10px] truncate flex-1" style={{ color: 'var(--text-secondary)' }}>
                  {desc}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
