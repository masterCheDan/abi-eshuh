/**
 * Pure 30fps time-point conversion, carry, and draft normalization helpers.
 *
 * All engine and store persistence uses total integer frames at 30fps.
 * The UI exposes 4 independent segments:
 * - MM: minutes (00+)
 * - SS: seconds within minute (00..59)
 * - mmm: milliseconds within second (000..999)
 * - ff: sub-second frames within second (00..29, NEVER total frames)
 */

export const TIME_POINT_FPS = 30
export const FRAMES_PER_MINUTE = 60 * TIME_POINT_FPS // 1800

export interface TimePointParts {
  min: number
  sec: number
  ms: number
  /** Sub-second frame within the current second (0..29). */
  frame: number
  totalFrames: number
}

export interface TimePointDraft {
  min: string
  sec: string
  ms: string
  /** Sub-second frame draft (00..29). */
  frame: string
}

export type SubSecondSource = 'ms' | 'frame'

export interface ResolveDraftOptions {
  allowEmpty?: boolean
  minFrame?: number
  maxFrame?: number
  clampToRange?: boolean
}

export type TimePointParseResult =
  | { ok: true; frame: number | null }
  | { ok: false; reason: 'empty' | 'invalid' | 'out_of_range'; rawFrame?: number }

/**
 * Convert a sub-second frame (0..29) to milliseconds (0..967) using 30fps rounding.
 * Guarantees exact round-trip via `msToSubSecondFrame` for every integer in 0..29.
 */
export function subSecondFrameToMs(subFrame: number): number {
  const safe = Number.isFinite(subFrame) ? Math.max(0, Math.trunc(subFrame)) : 0
  const normalized = safe % TIME_POINT_FPS
  return Math.round((normalized * 1000) / TIME_POINT_FPS)
}

/**
 * Convert milliseconds to sub-second frames (0..29) using nearest-frame 30fps rounding,
 * carrying into whole seconds whenever `Math.round(ms * 30 / 1000) >= 30` (e.g. 984..999ms).
 */
export function msToSubSecondFrame(ms: number): {
  carrySec: number
  frame: number
  normalizedMs: number
} {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0
  const totalSubFrames = Math.round((safeMs * TIME_POINT_FPS) / 1000)
  const carrySec = Math.floor(totalSubFrames / TIME_POINT_FPS)
  const frame = totalSubFrames % TIME_POINT_FPS
  return {
    carrySec,
    frame,
    normalizedMs: subSecondFrameToMs(frame),
  }
}

/**
 * Decompose total integer frames (30fps) into MM, SS, mmm, and sub-second ff (0..29).
 */
export function framesToTimePointParts(totalFrames: number): TimePointParts {
  const safe = Number.isFinite(totalFrames) ? Math.max(0, Math.round(totalFrames)) : 0
  const min = Math.floor(safe / FRAMES_PER_MINUTE)
  const remAfterMin = safe % FRAMES_PER_MINUTE
  const sec = Math.floor(remAfterMin / TIME_POINT_FPS)
  const frame = remAfterMin % TIME_POINT_FPS
  const ms = subSecondFrameToMs(frame)
  return { min, sec, ms, frame, totalFrames: safe }
}

/**
 * Format total frames into zero-padded 4-segment strings (`MM`, `SS`, `mmm`, `ff`).
 * Returns empty strings when `totalFrames` is null/undefined.
 */
export function formatTimePointDraft(totalFrames: number | null | undefined): TimePointDraft {
  if (totalFrames == null || !Number.isFinite(totalFrames)) {
    return { min: '', sec: '', ms: '', frame: '' }
  }
  const { min, sec, ms, frame } = framesToTimePointParts(totalFrames)
  return {
    min: String(min).padStart(2, '0'),
    sec: String(sec).padStart(2, '0'),
    ms: String(ms).padStart(3, '0'),
    frame: String(frame).padStart(2, '0'),
  }
}

/**
 * Check whether all 4 draft segments are blank.
 */
export function isTimePointDraftEmpty(draft: TimePointDraft): boolean {
  return (
    draft.min.trim() === '' &&
    draft.sec.trim() === '' &&
    draft.ms.trim() === '' &&
    draft.frame.trim() === ''
  )
}

/**
 * Sanitize raw input to ASCII digits only, enforcing a maximum character length.
 */
export function sanitizeSegmentDigits(raw: string, maxLength: number): string {
  return raw.replace(/\D/g, '').slice(0, maxLength)
}

/**
 * Apply a single-segment edit to a draft while preserving user-typed digits (no digit swallowing),
 * keeping `ms` and `frame` bidirectionally synced for live preview.
 */
export function updateTimePointDraftSegment(
  draft: TimePointDraft,
  segment: keyof TimePointDraft,
  rawValue: string,
): { nextDraft: TimePointDraft; source: SubSecondSource | null } {
  const maxLen = segment === 'ms' || segment === 'min' ? 3 : 2
  const cleaned = sanitizeSegmentDigits(rawValue, maxLen)

  if (segment === 'ms') {
    if (cleaned === '') {
      return {
        nextDraft: { ...draft, ms: '', frame: '' },
        source: 'ms',
      }
    }
    const { frame } = msToSubSecondFrame(parseInt(cleaned, 10))
    return {
      nextDraft: {
        ...draft,
        ms: cleaned,
        frame: String(frame).padStart(2, '0'),
      },
      source: 'ms',
    }
  }

  if (segment === 'frame') {
    if (cleaned === '') {
      return {
        nextDraft: { ...draft, frame: '', ms: '' },
        source: 'frame',
      }
    }
    const fVal = parseInt(cleaned, 10)
    const syncedMs = subSecondFrameToMs(fVal % TIME_POINT_FPS)
    return {
      nextDraft: {
        ...draft,
        frame: cleaned,
        ms: String(syncedMs).padStart(3, '0'),
      },
      source: 'frame',
    }
  }

  return {
    nextDraft: { ...draft, [segment]: cleaned },
    source: null,
  }
}

/**
 * Resolve a 4-segment draft into total integer frames (30fps), handling carry across
 * `ms -> ff -> ss -> mm` and optional min/max clamping or range rejection.
 */
export function resolveDraftToTotalFrames(
  draft: TimePointDraft,
  subSecondSource: SubSecondSource = 'frame',
  options: ResolveDraftOptions = {},
): TimePointParseResult {
  const {
    allowEmpty = false,
    minFrame = 0,
    maxFrame,
    clampToRange = true,
  } = options

  if (isTimePointDraftEmpty(draft)) {
    return allowEmpty ? { ok: true, frame: null } : { ok: false, reason: 'empty' }
  }

  const fields = [draft.min, draft.sec, draft.ms, draft.frame]
  for (const field of fields) {
    const trimmed = field.trim()
    if (trimmed !== '' && !/^\d+$/.test(trimmed)) {
      return { ok: false, reason: 'invalid' }
    }
  }

  const minVal = draft.min.trim() ? parseInt(draft.min.trim(), 10) : 0
  const secVal = draft.sec.trim() ? parseInt(draft.sec.trim(), 10) : 0

  let rawTotal: number
  if (subSecondSource === 'ms') {
    const msVal = draft.ms.trim() ? parseInt(draft.ms.trim(), 10) : 0
    const { carrySec, frame } = msToSubSecondFrame(msVal)
    rawTotal = minVal * FRAMES_PER_MINUTE + (secVal + carrySec) * TIME_POINT_FPS + frame
  } else {
    const frameVal = draft.frame.trim() ? parseInt(draft.frame.trim(), 10) : 0
    rawTotal = minVal * FRAMES_PER_MINUTE + secVal * TIME_POINT_FPS + frameVal
  }

  if (!Number.isSafeInteger(rawTotal) || rawTotal < 0) {
    return { ok: false, reason: 'invalid' }
  }

  const effectiveMin = Math.max(0, Math.round(minFrame))
  const effectiveMax = maxFrame != null && Number.isFinite(maxFrame) ? Math.max(effectiveMin, Math.round(maxFrame)) : undefined

  if (clampToRange) {
    let clamped = Math.max(effectiveMin, rawTotal)
    if (effectiveMax != null) clamped = Math.min(effectiveMax, clamped)
    return { ok: true, frame: clamped }
  }

  if (rawTotal < effectiveMin || (effectiveMax != null && rawTotal > effectiveMax)) {
    return { ok: false, reason: 'out_of_range', rawFrame: rawTotal }
  }

  return { ok: true, frame: rawTotal }
}
