/**
 * Per-shot splash coverage picker for Haruna (New Year) 10057 EX (Step 6).
 *
 * - Displays the 5 independent shots cycled in player input order (AAAAA / ABABA / ABCAB / ABCDA / ABCDE).
 * - Each shot's explosion defaults to hitting only its center target; player can check other
 *   expanded individuals in the same cast to model overlapping splash coverage.
 * - Distinguishes same-type individuals by their 1-based expanded order (#1, #2, ...).
 */

import { useMemo } from 'react'
import {
  buildFiveShotCycle,
  findTargetInPhase,
  FIVE_SHOT_MAX_TARGETS,
  sanitizeHarunaNySplashIndices,
  type TargetGroupEntry,
} from '../../domain/multiTarget'

export interface HarunaNySplashPickerProps {
  bossId: number
  difficulty: number
  phaseIndex: number
  groups: readonly TargetGroupEntry[]
  value: number[][] | undefined
  onChange: (next: number[][] | undefined) => void
}

interface ExpandedSlot {
  readonly index: number
  readonly targetId: string
  readonly label: string
}

export function HarunaNySplashPicker({
  bossId,
  difficulty,
  phaseIndex,
  groups,
  value,
  onChange,
}: HarunaNySplashPickerProps) {
  const expanded = useMemo<ExpandedSlot[]>(() => {
    const out: ExpandedSlot[] = []
    for (const g of groups) {
      const count = g.count ?? 1
      if (!Number.isInteger(count) || count < 1) continue
      const entry = findTargetInPhase(bossId, difficulty, phaseIndex, g.targetId)
      const baseName = entry?.name ?? g.targetId
      for (let k = 0; k < count; k++) {
        const idx = out.length
        if (idx >= FIVE_SHOT_MAX_TARGETS) break
        out.push({
          index: idx,
          targetId: g.targetId,
          label: `#${idx + 1} ${baseName}`,
        })
      }
      if (out.length >= FIVE_SHOT_MAX_TARGETS) break
    }
    return out
  }, [bossId, difficulty, phaseIndex, groups])

  const cycle = useMemo(() => buildFiveShotCycle(expanded.length), [expanded.length])
  const effectiveSplash = useMemo(
    () => sanitizeHarunaNySplashIndices(value, expanded.length),
    [value, expanded.length],
  )

  if (expanded.length === 0) return null

  const hasCustomOverlap = effectiveSplash.some((row, shotIdx) => row.length > 1 || row[0] !== cycle[shotIdx])

  const toggleTargetInShot = (shotIdx: number, targetIdx: number) => {
    const center = cycle[shotIdx]
    if (targetIdx === center) return
    const next = effectiveSplash.map((row, idx) => {
      if (idx !== shotIdx) return [...row]
      const set = new Set(row)
      if (set.has(targetIdx)) set.delete(targetIdx)
      else set.add(targetIdx)
      set.add(center)
      return [...set].sort((a, b) => a - b)
    })
    onChange(next)
  }

  return (
    <div
      className="rounded border p-2 space-y-1.5"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      data-testid="haruna-ny-splash-picker"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          晴奈（正月）EX · 逐发爆炸波及指定
        </span>
        {hasCustomOverlap && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            className="text-[9.5px] underline"
            style={{ color: 'var(--accent)' }}
          >
            重置仅中心
          </button>
        )}
      </div>

      <div
        className="rounded px-1.5 py-1 text-[9.5px] leading-relaxed"
        style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
      >
        {expanded.length < FIVE_SHOT_MAX_TARGETS
          ? `少于 5 名目标按输入顺序循环（暂定估算：${cycle.map((i) => `#${i + 1}`).join(' → ')}），每发爆炸默认仅命中中心，重叠波及由玩家勾选指定。`
          : '5 发直击对应 #1 → #5，每发爆炸默认仅命中中心，可勾选其他目标以计入重叠波及。'}
      </div>

      <div className="space-y-1">
        {cycle.map((centerIdx, shotIdx) => {
          const covered = new Set(effectiveSplash[shotIdx] ?? [centerIdx])
          return (
            <div
              key={shotIdx}
              className="flex flex-wrap items-center gap-1.5 rounded px-1.5 py-1 text-[10px]"
              style={{ background: 'var(--bg-surface-alt)' }}
            >
              <span className="font-mono font-semibold shrink-0" style={{ color: 'var(--accent)' }}>
                第{shotIdx + 1}发
              </span>
              <span className="text-[9.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                直击 {expanded[centerIdx]?.label}
              </span>
              <span className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>| 爆炸波及:</span>
              <div className="flex flex-wrap items-center gap-1">
                {expanded.map((slot) => {
                  const isCenter = slot.index === centerIdx
                  const checked = covered.has(slot.index)
                  return (
                    <label
                      key={slot.index}
                      className={`inline-flex items-center gap-0.5 px-1.5 py-px rounded border text-[9.5px] ${
                        isCenter ? 'opacity-85 cursor-default' : 'cursor-pointer'
                      }`}
                      style={{
                        borderColor: checked ? 'var(--accent)' : 'var(--border)',
                        background: checked ? 'var(--accent-soft)' : 'transparent',
                        color: 'var(--text-primary)',
                      }}
                      title={isCenter ? '直击中心目标必然命中' : `勾选将 ${slot.label} 计入第 ${shotIdx + 1} 发爆炸波及`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isCenter}
                        aria-label={`第${shotIdx + 1}发爆炸波及 ${slot.label}`}
                        onChange={() => toggleTargetInShot(shotIdx, slot.index)}
                        className="accent-current"
                      />
                      <span>{slot.label}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
