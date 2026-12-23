import { useId } from 'react'
import {
  formatFrameTimestamp,
  frameToMs,
  msToFrame,
  type TimeSliceDisplayUnit,
} from '../../domain/damage'

interface DualRangeSliderProps {
  maxFrame: number
  startFrame: number
  endFrame: number
  displayUnit: TimeSliceDisplayUnit
  markers?: readonly number[]
  onChangeRange: (startFrame: number, endFrame: number) => void
  onChangeUnit: (unit: TimeSliceDisplayUnit) => void
  onReset: () => void
}

function formatSecTick(frame: number): string {
  const sec = Math.floor(frame / 30)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function DualRangeSlider({
  maxFrame,
  startFrame,
  endFrame,
  displayUnit,
  markers = [],
  onChangeRange,
  onChangeUnit,
  onReset,
}: DualRangeSliderProps) {
  const startInputId = useId()
  const endInputId = useId()
  const safeMax = Math.max(1, maxFrame)
  const clampedStart = Math.min(safeMax, Math.max(0, startFrame))
  const clampedEnd = Math.min(safeMax, Math.max(clampedStart, endFrame))

  const leftPct = (clampedStart / safeMax) * 100
  const rightPct = (clampedEnd / safeMax) * 100
  const spanFrames = clampedEnd - clampedStart
  const spanMs = frameToMs(spanFrames)

  const startThumbOnTop = clampedStart >= safeMax * 0.5

  const maxDisplayValue = displayUnit === 'ms' ? frameToMs(safeMax) : safeMax
  const startDisplayValue = displayUnit === 'ms' ? frameToMs(clampedStart) : clampedStart
  const endDisplayValue = displayUnit === 'ms' ? frameToMs(clampedEnd) : clampedEnd
  const unitLabel = displayUnit === 'ms' ? 'ms' : 'F'

  const handleStartInput = (raw: string) => {
    if (!raw.trim()) return
    const num = Number(raw)
    if (!Number.isFinite(num) || num < 0) return
    const nextFrame = displayUnit === 'ms' ? msToFrame(num, safeMax) : Math.min(safeMax, Math.trunc(num))
    onChangeRange(Math.min(nextFrame, clampedEnd), clampedEnd)
  }

  const handleEndInput = (raw: string) => {
    if (!raw.trim()) return
    const num = Number(raw)
    if (!Number.isFinite(num) || num < 0) return
    const nextFrame = displayUnit === 'ms' ? msToFrame(num, safeMax) : Math.min(safeMax, Math.trunc(num))
    onChangeRange(clampedStart, Math.max(nextFrame, clampedStart))
  }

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
            <span key={i}>
              {displayUnit === 'ms' ? formatSecTick(f) : `${f}F`}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <label htmlFor={startInputId}>起始时间 ({unitLabel})</label>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {formatFrameTimestamp(clampedStart)} · {displayUnit === 'ms' ? `${clampedStart}F` : `${frameToMs(clampedStart).toLocaleString()} ms`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              id={startInputId}
              type="number"
              aria-label={`起始时间 (${unitLabel})`}
              min={0}
              max={endDisplayValue}
              step={1}
              value={startDisplayValue}
              onChange={e => handleStartInput(e.target.value)}
              className="w-full min-w-0 rounded border px-2 py-1 text-xs font-mono"
              style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
            />
            <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--text-muted)' }}>{unitLabel}</span>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 px-1">
          <div className="ba-segmented" role="group" aria-label="时间单位">
            <button
              type="button"
              className="ba-segmented-item"
              data-active={displayUnit === 'ms'}
              onClick={() => onChangeUnit('ms')}
            >
              毫秒 (ms)
            </button>
            <button
              type="button"
              className="ba-segmented-item"
              data-active={displayUnit === 'frame'}
              onClick={() => onChangeUnit('frame')}
            >
              帧 (F)
            </button>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            <span>
              跨度 {displayUnit === 'ms' ? `${spanMs.toLocaleString()} ms` : `${spanFrames}F`} ({(spanFrames / 30).toFixed(2)}s)
            </span>
            {(clampedStart > 0 || clampedEnd < safeMax) && (
              <button
                type="button"
                onClick={onReset}
                className="underline hover:opacity-80"
                style={{ color: 'var(--accent)' }}
              >
                重置范围
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <label htmlFor={endInputId}>终止时间 ({unitLabel})</label>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
              {formatFrameTimestamp(clampedEnd)} · {displayUnit === 'ms' ? `${clampedEnd}F` : `${frameToMs(clampedEnd).toLocaleString()} ms`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              id={endInputId}
              type="number"
              aria-label={`终止时间 (${unitLabel})`}
              min={startDisplayValue}
              max={maxDisplayValue}
              step={1}
              value={endDisplayValue}
              onChange={e => handleEndInput(e.target.value)}
              className="w-full min-w-0 rounded border px-2 py-1 text-xs font-mono"
              style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
            />
            <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--text-muted)' }}>{unitLabel}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
