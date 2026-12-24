import { TimePointInput } from '../common/TimePointInput'
import { formatTimePointDraft } from '../common/timePointModel'

interface DualRangeSliderProps {
  maxFrame: number
  startFrame: number
  endFrame: number
  markers?: readonly number[]
  onChangeRange: (startFrame: number, endFrame: number) => void
  onReset: () => void
}

function formatSecTick(frame: number): string {
  const sec = Math.floor(frame / 30)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function formatSegmentedPoint(frame: number): string {
  const { min, sec, ms, frame: subFrame } = formatTimePointDraft(frame)
  return `${min}:${sec}.${ms} / ${subFrame}f`
}

export function DualRangeSlider({
  maxFrame,
  startFrame,
  endFrame,
  markers = [],
  onChangeRange,
  onReset,
}: DualRangeSliderProps) {
  const safeMax = Math.max(1, maxFrame)
  const clampedStart = Math.min(safeMax, Math.max(0, startFrame))
  const clampedEnd = Math.min(safeMax, Math.max(clampedStart, endFrame))

  const leftPct = (clampedStart / safeMax) * 100
  const rightPct = (clampedEnd / safeMax) * 100
  const spanFrames = clampedEnd - clampedStart

  const startThumbOnTop = clampedStart >= safeMax * 0.5

  const tickFrames = [0, 0.25, 0.5, 0.75, 1].map(ratio => Math.round(safeMax * ratio))

  return (
    <div className="space-y-3">
      <div className="pt-1 pb-0.5 select-none">
        <div className="relative h-6 flex items-center">
          <div
            className="w-full h-1.5 rounded-full relative overflow-hidden"
            style={{ background: 'var(--bg-surface-alt)', border: '1px solid var(--border)' }}
          >
            {markers.map((f, idx) => {
              const pct = (Math.min(safeMax, Math.max(0, f)) / safeMax) * 100
              return (
                <span
                  key={idx}
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 w-[2px] opacity-45"
                  style={{ left: `${pct}%`, background: 'var(--warn)' }}
                />
              )
            })}
            <div
              className="absolute top-0 bottom-0"
              style={{
                left: `${leftPct}%`,
                width: `${Math.max(0, rightPct - leftPct)}%`,
                background: 'var(--accent)',
                opacity: 0.75,
              }}
            />
          </div>

          <input
            type="range"
            aria-label="起始位置"
            min={0}
            max={safeMax}
            step={1}
            value={clampedStart}
            onChange={e => {
              const next = Math.min(Number(e.target.value), clampedEnd)
              onChangeRange(next, clampedEnd)
            }}
            className="ba-dual-range-input"
            style={{ zIndex: startThumbOnTop ? 4 : 3 }}
          />

          <input
            type="range"
            aria-label="终止位置"
            min={0}
            max={safeMax}
            step={1}
            value={clampedEnd}
            onChange={e => {
              const next = Math.max(Number(e.target.value), clampedStart)
              onChangeRange(clampedStart, next)
            }}
            className="ba-dual-range-input"
            style={{ zIndex: startThumbOnTop ? 3 : 4 }}
          />
        </div>

        <div className="flex justify-between text-[10px] font-mono mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {tickFrames.map((f, i) => (
            <span key={i}>{formatSecTick(f)}</span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>起始时间</span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {formatSegmentedPoint(clampedStart)} · {clampedStart}F
            </span>
          </div>
          <TimePointInput
            layout="wide"
            size="sm"
            value={clampedStart}
            onCommit={(f) => {
              if (f != null) onChangeRange(Math.min(f, clampedEnd), clampedEnd)
            }}
            minFrame={0}
            maxFrame={clampedEnd}
            ariaLabelPrefix="起始时间"
            dataTestId="damage-range-start-time"
          />
        </div>

        <div className="flex flex-col items-center gap-1 px-1 pb-0.5">
          <span className="text-[10px] font-mono text-center" style={{ color: 'var(--text-secondary)' }}>
            跨度 {formatSegmentedPoint(spanFrames)} ({spanFrames}F)
          </span>
          {(clampedStart > 0 || clampedEnd < safeMax) && (
            <button
              type="button"
              onClick={onReset}
              className="text-[10px] font-mono underline hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              重置范围
            </button>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>终止时间</span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {formatSegmentedPoint(clampedEnd)} · {clampedEnd}F
            </span>
          </div>
          <TimePointInput
            layout="wide"
            size="sm"
            value={clampedEnd}
            onCommit={(f) => {
              if (f != null) onChangeRange(clampedStart, Math.max(f, clampedStart))
            }}
            minFrame={clampedStart}
            maxFrame={safeMax}
            ariaLabelPrefix="终止时间"
            dataTestId="damage-range-end-time"
          />
        </div>
      </div>
    </div>
  )
}
