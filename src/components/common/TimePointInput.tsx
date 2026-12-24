/**
 * Unified reusable segmented time-point input component (30fps).
 *
 * Two compact layouts matching the project design specification:
 * - Plan A (`layout="wide"`):   `[MM]:[SS].[mmm] / [ff]f` (single horizontal row)
 * - Plan B (`layout="narrow"`): `[MM]:[SS]` on left, stacked `[mmm]ms` and `[ff]f` on right
 *
 * Features:
 * - 4 independent zero-padded tabular-nums numeric inputs (`ff` is sub-second 00..29, never total frames)
 * - Bidirectional `ms` <-> `ff` sync with nearest-frame 30fps rounding and cross-second carry
 * - Preserves live draft while typing without swallowing digits; normalizes on blur/Enter
 * - Tab navigation across segments, Enter to confirm, Escape to cancel edit
 * - Optional empty/null value (`allowEmpty`), accessible per-segment `aria-label`s
 * - Theme-aware CSS variables (light & dark), no layout shift on blur, no per-keystroke history commits
 */

import { useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import {
  formatTimePointDraft,
  resolveDraftToTotalFrames,
  updateTimePointDraftSegment,
  type SubSecondSource,
  type TimePointDraft,
} from './timePointModel'

export type TimePointLayout = 'wide' | 'narrow'
export type TimePointSize = 'xs' | 'sm' | 'md'

export interface TimePointInputProps {
  /** Total integer frames (30fps), or `null` when empty (`allowEmpty` mode). */
  value: number | null
  /** Fired on live valid edits (for local form drafts). Omit when using `onCommit` only. */
  onChange?: (frame: number | null) => void
  /** Fired only on explicit confirm (Enter or blur leaving all 4 boxes). Use for store/history writes. */
  onCommit?: (frame: number | null) => void
  /** Fired when Enter is pressed, receiving the freshly resolved frame value. */
  onEnter?: (frame: number | null) => void
  /** Fired when Escape cancels an active edit. */
  onCancel?: () => void
  /** Plan A (`wide`) or Plan B (`narrow`). Defaults to `wide`. */
  layout?: TimePointLayout
  /** Visual density preset. Defaults to `sm`. */
  size?: TimePointSize
  /** Allow clearing all 4 segments to represent `null` (empty/unset). */
  allowEmpty?: boolean
  /** Minimum total frame (default `0`). */
  minFrame?: number
  /** Optional maximum total frame. */
  maxFrame?: number
  /** Whether to clamp out-of-range values to `[minFrame, maxFrame]` (default `true`). */
  clampToRange?: boolean
  disabled?: boolean
  /** Accessible prefix for the group and its 4 segment inputs. */
  ariaLabelPrefix?: string
  /** Optional `data-testid` for the root group element. */
  dataTestId?: string
  className?: string
}

const SIZE_STYLES: Record<
  TimePointSize,
  {
    input: string
    minW: string
    secW: string
    msW: string
    frameW: string
    sep: string
    unit: string
  }
> = {
  xs: {
    input: 'text-[10px] py-0.5 px-0.5 leading-tight',
    minW: 'w-[1.65rem]',
    secW: 'w-[1.65rem]',
    msW: 'w-[2.15rem]',
    frameW: 'w-[1.65rem]',
    sep: 'text-[10px]',
    unit: 'text-[9px]',
  },
  sm: {
    input: 'text-[11px] py-0.5 px-1 leading-tight',
    minW: 'w-[1.9rem]',
    secW: 'w-[1.9rem]',
    msW: 'w-[2.45rem]',
    frameW: 'w-[1.9rem]',
    sep: 'text-[11px]',
    unit: 'text-[10px]',
  },
  md: {
    input: 'text-xs py-1 px-1 leading-tight',
    minW: 'w-[2.15rem]',
    secW: 'w-[2.15rem]',
    msW: 'w-[2.75rem]',
    frameW: 'w-[2.15rem]',
    sep: 'text-xs',
    unit: 'text-[11px]',
  },
}

export function TimePointInput({
  value,
  onChange,
  onCommit,
  onEnter,
  onCancel,
  layout = 'wide',
  size = 'sm',
  allowEmpty = false,
  minFrame = 0,
  maxFrame,
  clampToRange = true,
  disabled = false,
  ariaLabelPrefix = '时间点',
  dataTestId,
  className = '',
}: TimePointInputProps) {
  const [localDraft, setLocalDraft] = useState<TimePointDraft | null>(null)
  const [lastSubSecondSource, setLastSubSecondSource] = useState<SubSecondSource>('frame')
  const sessionActiveRef = useRef(false)
  const baselineValueRef = useRef<number | null>(value)
  const dirtyRef = useRef(false)
  const justCancelledRef = useRef(false)

  const displayDraft = localDraft ?? formatTimePointDraft(value)
  const styles = SIZE_STYLES[size]

  const resolveCurrent = (
    draft: TimePointDraft,
    source: SubSecondSource,
  ) =>
    resolveDraftToTotalFrames(draft, source, {
      allowEmpty,
      minFrame,
      maxFrame,
      clampToRange,
    })

  const handleSegmentFocus = (e: FocusEvent<HTMLInputElement>) => {
    if (!sessionActiveRef.current) {
      sessionActiveRef.current = true
      baselineValueRef.current = value
      dirtyRef.current = false
      justCancelledRef.current = false
      setLocalDraft(formatTimePointDraft(value))
      setLastSubSecondSource('frame')
    }
    e.currentTarget.select()
  }

  const handleSegmentChange = (segment: keyof TimePointDraft, rawValue: string) => {
    if (!sessionActiveRef.current) {
      sessionActiveRef.current = true
      baselineValueRef.current = value
      justCancelledRef.current = false
    }
    const baseDraft = localDraft ?? formatTimePointDraft(value)
    const { nextDraft, source } = updateTimePointDraftSegment(baseDraft, segment, rawValue)
    const nextSource = source ?? lastSubSecondSource
    setLocalDraft(nextDraft)
    if (source) setLastSubSecondSource(source)
    dirtyRef.current = true

    if (onChange) {
      const resolved = resolveCurrent(nextDraft, nextSource)
      if (resolved.ok) {
        onChange(resolved.frame)
      }
    }
  }

  const commitDraft = (triggerEnter = false) => {
    const activeDraft = localDraft
    const wasDirty = dirtyRef.current
    setLocalDraft(null)
    dirtyRef.current = false
    sessionActiveRef.current = false
    justCancelledRef.current = false

    if (activeDraft === null) {
      baselineValueRef.current = value
      if (triggerEnter) onEnter?.(value)
      return
    }

    const resolved = resolveCurrent(activeDraft, lastSubSecondSource)
    if (resolved.ok) {
      baselineValueRef.current = resolved.frame
      if (wasDirty && onChange && resolved.frame !== value) {
        onChange(resolved.frame)
      }
      if (wasDirty && onCommit) {
        onCommit(resolved.frame)
      }
      if (triggerEnter) {
        onEnter?.(resolved.frame)
      }
    } else if (triggerEnter) {
      onEnter?.(value)
    }
  }

  const handleGroupBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) {
      return
    }
    if (justCancelledRef.current) {
      justCancelledRef.current = false
      sessionActiveRef.current = false
      dirtyRef.current = false
      setLocalDraft(null)
      return
    }
    commitDraft(false)
  }

  const handleSegmentKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitDraft(true)
      return
    }
    if (e.key === 'Escape') {
      if (sessionActiveRef.current || localDraft !== null || dirtyRef.current) {
        e.preventDefault()
        e.stopPropagation()
        const rollbackValue = baselineValueRef.current
        const wasDirty = dirtyRef.current
        setLocalDraft(null)
        dirtyRef.current = false
        sessionActiveRef.current = false
        justCancelledRef.current = true
        if (wasDirty && onChange && value !== rollbackValue) {
          onChange(rollbackValue)
        }
        onCancel?.()
      }
    }
  }

  const sharedInputClass = `font-mono text-center rounded border outline-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:border-[var(--accent)] ${styles.input}`
  const sharedInputStyle = {
    background: 'var(--bg-surface)',
    color: 'var(--text-primary)',
    borderColor: 'var(--border)',
    fontVariantNumeric: 'tabular-nums',
  } as const

  const prefix = ariaLabelPrefix.trim()
  const labelFor = (part: string) => (prefix ? `${prefix} ${part}` : part)

  const minInput = (
    <input
      type="text"
      inputMode="numeric"
      maxLength={3}
      disabled={disabled}
      aria-label={labelFor('分钟')}
      placeholder={allowEmpty ? 'MM' : '00'}
      value={displayDraft.min}
      onFocus={handleSegmentFocus}
      onChange={(e) => handleSegmentChange('min', e.target.value)}
      onKeyDown={handleSegmentKeyDown}
      className={`${sharedInputClass} ${styles.minW}`}
      style={sharedInputStyle}
    />
  )

  const secInput = (
    <input
      type="text"
      inputMode="numeric"
      maxLength={2}
      disabled={disabled}
      aria-label={labelFor('秒')}
      placeholder={allowEmpty ? 'SS' : '00'}
      value={displayDraft.sec}
      onFocus={handleSegmentFocus}
      onChange={(e) => handleSegmentChange('sec', e.target.value)}
      onKeyDown={handleSegmentKeyDown}
      className={`${sharedInputClass} ${styles.secW}`}
      style={sharedInputStyle}
    />
  )

  const msInput = (
    <input
      type="text"
      inputMode="numeric"
      maxLength={3}
      disabled={disabled}
      aria-label={labelFor('毫秒')}
      placeholder={allowEmpty ? 'mmm' : '000'}
      value={displayDraft.ms}
      onFocus={handleSegmentFocus}
      onChange={(e) => handleSegmentChange('ms', e.target.value)}
      onKeyDown={handleSegmentKeyDown}
      className={`${sharedInputClass} ${styles.msW}`}
      style={sharedInputStyle}
    />
  )

  const frameInput = (
    <input
      type="text"
      inputMode="numeric"
      maxLength={2}
      disabled={disabled}
      aria-label={labelFor('秒内帧')}
      placeholder={allowEmpty ? 'ff' : '00'}
      value={displayDraft.frame}
      onFocus={handleSegmentFocus}
      onChange={(e) => handleSegmentChange('frame', e.target.value)}
      onKeyDown={handleSegmentKeyDown}
      className={`${sharedInputClass} ${styles.frameW}`}
      style={sharedInputStyle}
    />
  )

  if (layout === 'narrow') {
    // Plan B: [MM]:[SS] on left + stacked [mmm]ms and [ff]f on right
    return (
      <div
        role="group"
        aria-label={ariaLabelPrefix}
        data-layout="narrow"
        data-testid={dataTestId}
        onBlur={handleGroupBlur}
        className={`inline-flex items-center gap-1 max-w-full ${className}`}
      >
        <div className="inline-flex items-center gap-0.5 shrink-0">
          {minInput}
          <span
            aria-hidden="true"
            className={`font-mono font-semibold select-none ${styles.sep}`}
            style={{ color: 'var(--text-muted)' }}
          >
            :
          </span>
          {secInput}
        </div>
        <div className="flex flex-col gap-0.5 shrink-0">
          <div className="inline-flex items-center gap-0.5">
            {msInput}
            <span
              aria-hidden="true"
              className={`font-mono select-none ${styles.unit}`}
              style={{ color: 'var(--text-muted)' }}
            >
              ms
            </span>
          </div>
          <div className="inline-flex items-center gap-0.5">
            {frameInput}
            <span
              aria-hidden="true"
              className={`font-mono select-none ${styles.unit}`}
              style={{ color: 'var(--text-muted)' }}
            >
              f
            </span>
          </div>
        </div>
      </div>
    )
  }

  // Plan A: [MM]:[SS].[mmm] / [ff]f
  return (
    <div
      role="group"
      aria-label={ariaLabelPrefix}
      data-layout="wide"
      data-testid={dataTestId}
      onBlur={handleGroupBlur}
      className={`inline-flex items-center gap-0.5 flex-wrap max-w-full ${className}`}
    >
      {minInput}
      <span
        aria-hidden="true"
        className={`font-mono font-semibold select-none ${styles.sep}`}
        style={{ color: 'var(--text-muted)' }}
      >
        :
      </span>
      {secInput}
      <span
        aria-hidden="true"
        className={`font-mono font-semibold select-none ${styles.sep}`}
        style={{ color: 'var(--text-muted)' }}
      >
        .
      </span>
      {msInput}
      <span
        aria-hidden="true"
        className={`font-mono select-none mx-0.5 ${styles.sep}`}
        style={{ color: 'var(--text-muted)' }}
      >
        /
      </span>
      {frameInput}
      <span
        aria-hidden="true"
        className={`font-mono select-none ${styles.unit}`}
        style={{ color: 'var(--text-muted)' }}
      >
        f
      </span>
    </div>
  )
}
