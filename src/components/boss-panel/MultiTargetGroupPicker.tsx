/**
 * Generic Ordered Multi-Target Group Picker (Step 2B).
 *
 * Driven directly by the Step 1 15-boss / 118-difficulty catalog:
 * - Resolves active phase at `frame` via `useMultiTargetStore`
 * - Lists only legal targets in the current phase for `(action, interaction)`
 * - Appends ordered unmerged target segments (unique targets omit count; group targets edit positive int)
 * - Displays live cap errors, "数据待核" badges, and unverified-eligibility notices
 */

import { useMemo } from 'react'
import {
  findTargetInPhase,
  getBossPhaseCatalog,
  listSelectableTargets,
  resolvePhaseAtFrame,
  validateTargetGroups,
  type SkillActionKind,
  type SkillInteractionKind,
  type TargetGroupEntry,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { factionsForInteraction } from './multiTargetGroupUtils'

export interface MultiTargetGroupPickerProps {
  bossId: number
  difficulty: number
  frame: number
  action: SkillActionKind
  interaction: SkillInteractionKind
  /** Optional multi-interaction list for mixed skills (e.g. Koharu EX: ['attack', 'heal']). */
  interactions?: readonly SkillInteractionKind[]
  value: readonly TargetGroupEntry[]
  onChange: (groups: TargetGroupEntry[]) => void
  maxTotalHits?: number
  compact?: boolean
  label?: string
}

export function MultiTargetGroupPicker({
  bossId,
  difficulty,
  frame,
  action,
  interaction,
  interactions,
  value,
  onChange,
  maxTotalHits,
  compact = false,
  label = '有序目标序列',
}: MultiTargetGroupPickerProps) {
  const mtConfig = useMultiTargetStore((s) => s.config)

  const phaseIndex = useMemo(
    () => resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, frame),
    [mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, frame],
  )

  const phaseCatalog = useMemo(
    () => getBossPhaseCatalog(bossId, difficulty, phaseIndex),
    [bossId, difficulty, phaseIndex],
  )

  const effectiveInteractions = useMemo<readonly SkillInteractionKind[]>(
    () => (interactions && interactions.length > 0 ? interactions : [interaction]),
    [interactions, interaction],
  )

  const selectable = useMemo(() => {
    const byId = new Map<string, ReturnType<typeof listSelectableTargets>[number]>()
    for (const inter of effectiveInteractions) {
      const items = listSelectableTargets(bossId, difficulty, phaseIndex, {
        action,
        interaction: inter,
        factions: factionsForInteraction(inter),
        includeUnverifiedForManual: true,
        requireDirectSelectable: true,
      })
      for (const item of items) {
        const existing = byId.get(item.entry.id)
        if (!existing || (existing.eligibility.status !== 'allowed' && item.eligibility.status === 'allowed')) {
          byId.set(item.entry.id, item)
        }
      }
    }
    return [...byId.values()]
  }, [bossId, difficulty, phaseIndex, action, effectiveInteractions])

  const validation = useMemo(() => {
    if (value.length === 0) return null
    return validateTargetGroups(bossId, difficulty, phaseIndex, value, {
      action,
      interaction,
      interactions: effectiveInteractions,
      maxTotalHits,
    })
  }, [bossId, difficulty, phaseIndex, value, action, interaction, effectiveInteractions, maxTotalHits])

  if (!phaseCatalog || selectable.length === 0) return null

  const handleAppend = (targetId: string, isUnique: boolean) => {
    const nextEntry: TargetGroupEntry = isUnique ? { targetId } : { targetId, count: 1 }
    onChange([...value, nextEntry])
  }

  const handleCountChange = (index: number, raw: string) => {
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < 1) return
    onChange(value.map((item, i) => (i === index ? { ...item, count: parsed } : item)))
  }

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= value.length) return
    const next = [...value]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    onChange(next)
  }

  const handleRemove = (index: number) => {
    onChange(value.filter((_, i) => i !== index))
  }

  const errors = validation?.issues.filter((i) => i.severity === 'error') ?? []
  const warnings = validation?.issues.filter((i) => i.severity === 'warning') ?? []

  return (
    <div
      className={`rounded-lg border ${compact ? 'p-1.5 space-y-1' : 'p-2 space-y-1.5'}`}
      style={{
        background: 'var(--bg-surface)',
        borderColor: errors.length > 0 ? 'var(--danger)' : 'var(--border)',
      }}
      data-testid="multi-target-group-picker"
    >
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {label}
        </span>
        <div className="flex items-center gap-1 text-[9px]">
          <span
            className="px-1 py-px rounded font-mono font-semibold"
            style={{ background: 'var(--bg-control)', color: 'var(--text-secondary)' }}
          >
            {phaseCatalog.code} · {phaseCatalog.name}
          </span>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="px-1 py-px rounded border text-[9px]"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* 可选目标按钮（点击依次追加，不自动合并） */}
      <div className="flex flex-wrap gap-1" role="group" aria-label="添加目标">
        {selectable.map(({ entry, eligibility }) => {
          const isUnique = entry.cap.kind === 'unique'
          const capLabel =
            entry.cap.kind === 'known'
              ? `≤${entry.cap.maxOnScreen}`
              : entry.cap.kind === 'unknown'
                ? '待核'
                : null
          return (
            <button
              key={entry.id}
              type="button"
              data-target-id={entry.id}
              onClick={() => handleAppend(entry.id, isUnique)}
              title={`${entry.name}${eligibility.status === 'unverified' ? '（资格待核，仅手动试选）' : ''}`}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors hover:border-[var(--accent)]"
              style={{
                background: 'var(--bg-surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <span>+ {entry.name}</span>
              {capLabel && (
                <span className="text-[8.5px] font-mono opacity-75">{capLabel}</span>
              )}
            </button>
          )
        })}
      </div>

      {/* 已选有序分段列表 */}
      {value.length > 0 && (
        <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--border-light)' }}>
          {value.map((group, idx) => {
            const entry = findTargetInPhase(bossId, difficulty, phaseIndex, group.targetId)
            const isUnique = entry ? entry.cap.kind === 'unique' : group.count === undefined
            const isUnknownCap = entry?.cap.kind === 'unknown'
            return (
              <div
                key={`${group.targetId}-${idx}`}
                className="flex items-center gap-1 text-[10px] rounded px-1.5 py-0.5"
                style={{ background: 'var(--bg-control)' }}
              >
                <span className="font-mono text-[9px] w-4" style={{ color: 'var(--text-muted)' }}>
                  #{idx + 1}
                </span>
                <span className="flex-1 truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                  {entry?.name ?? group.targetId}
                </span>
                {!isUnique && (
                  <label className="inline-flex items-center gap-1">
                    <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>×</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`${entry?.name ?? group.targetId} 数量`}
                      value={group.count ?? 1}
                      onChange={(e) => handleCountChange(idx, e.target.value)}
                      className="w-12 rounded border px-1 py-px text-[10px] font-mono text-center"
                      style={{
                        background: 'var(--bg-surface)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border)',
                      }}
                    />
                  </label>
                )}
                {isUnknownCap && (
                  <span
                    className="text-[8.5px] px-1 rounded"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    数据待核
                  </span>
                )}
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => handleMove(idx, -1)}
                  className="px-1 text-[9px] disabled:opacity-30"
                  title="上移"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={idx === value.length - 1}
                  onClick={() => handleMove(idx, 1)}
                  className="px-1 text-[9px] disabled:opacity-30"
                  title="下移"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  className="px-1 text-[9px] text-red-400"
                  title="移除"
                >
                  ✕
                </button>
              </div>
            )
          })}
        </div>
      )}

      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded px-1.5 py-1 text-[10px] space-y-0.5"
          style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
        >
          {errors.map((err, i) => (
            <div key={i}>{err.message}</div>
          ))}
        </div>
      )}

      {errors.length === 0 && warnings.length > 0 && (
        <div
          className="rounded px-1.5 py-1 text-[9.5px] space-y-0.5"
          style={{ background: 'var(--accent-soft)', color: 'var(--text-secondary)' }}
        >
          {warnings.slice(0, 2).map((warn, i) => (
            <div key={i}>{warn.message}</div>
          ))}
        </div>
      )}
    </div>
  )
}
