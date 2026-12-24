/**
 * Generic Phase Transition & Phase Default Focus Panel (Step 2B).
 *
 * Rendered inside BossPanel for any boss in the 15-boss catalog:
 * - Starting phase selector (for multi-phase bosses)
 * - Strictly monotonic one-way phase transition completion frames (e.g. Hovercraft P2 @ F900)
 * - Per-phase default focus selector for AA / auto-NS free targeting
 */

import { useMemo, useState } from 'react'
import {
  findTargetInPhase,
  getBossDifficultyCatalog,
  listSelectableTargets,
  resolvePhaseAtFrame,
  validatePhaseTransitions,
  type SkillActionKind,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import {
  getEffectivePhaseTransitions,
  removeBossPhaseTransition,
  setBossStartingPhase,
  upsertBossPhaseTransition,
} from '../../stores/phaseTransitions'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useStudentStore } from '../../stores/useStudentStore'
import type { SimulationResult } from '../../engine/model/types'
import type { StudentDB } from '../../types/student'

const PENDING_AUTO_TARGET_REASONS: ReadonlySet<string> = new Set([
  'pending_selection',
  'ambiguous_candidates',
  'missing_condition_data',
  'focus_invalid_for_phase_or_skill',
  'override_binding_mismatch',
  'override_target_illegal',
  'no_legal_target',
])

export interface PhaseTargetPanelProps {
  bossId: number
  difficulty: number
  totalFrames: number
  /** Optional injection for SSR/tests; defaults to live useSimulationStore result. */
  simulationResult?: SimulationResult | null
  /** Optional injection for SSR/tests; defaults to live useStudentStore students. */
  studentsOverride?: StudentDB | null
}

export function PhaseTargetPanel({
  bossId,
  difficulty,
  totalFrames,
  simulationResult,
  studentsOverride,
}: PhaseTargetPanelProps) {
  const config = useMultiTargetStore((s) => s.config)
  const importNotices = useMultiTargetStore((s) => s.importNotices)
  const setPhaseDefaultFocus = useMultiTargetStore((s) => s.setPhaseDefaultFocus)
  const upsertPerCastOverride = useMultiTargetStore((s) => s.upsertPerCastOverride)
  const removePerCastOverride = useMultiTargetStore((s) => s.removePerCastOverride)
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)
  const storeSimulation = useSimulationStore((s) => s.result)
  const storeStudents = useStudentStore((s) => s.students)
  const simulation = simulationResult !== undefined ? simulationResult : storeSimulation
  const students = studentsOverride !== undefined ? studentsOverride : storeStudents

  const isOilCrab = bossId === OIL_CRAB_BOSS_ID
  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return isOilCrab ? getOilCrabConfig(difficulty) : null
  }, [isOilCrab, difficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])

  const effective = useMemo(
    () => getEffectivePhaseTransitions(bossId, difficulty, config, oilCrabConfig),
    [bossId, difficulty, config, oilCrabConfig],
  )

  const [newFrame, setNewFrame] = useState('900')
  const [transitionError, setTransitionError] = useState<string | null>(null)
  const [showAllPending, setShowAllPending] = useState(false)

  const pendingAutoCasts = useMemo(() => {
    if (!simulation) return []
    const items: Array<{
      castId: string
      studentId: number
      action: SkillActionKind
      frame: number
      phaseIndex: number
      reason: string
    }> = []
    const seen = new Set<string>()
    for (const aa of simulation.normalAttackLedger ?? []) {
      if (!aa.damageIncompleteReason || !PENDING_AUTO_TARGET_REASONS.has(aa.damageIncompleteReason)) continue
      const castId = aa.castId ?? `aa_${aa.issuerId}_f${aa.frame}`
      if (seen.has(castId)) continue
      seen.add(castId)
      items.push({
        castId,
        studentId: aa.issuerId,
        action: 'AA',
        frame: aa.frame,
        phaseIndex: aa.lockedPhaseIndex ?? resolvePhaseAtFrame(effective.startingPhaseIndex, effective.phaseTransitions, aa.frame),
        reason: aa.damageIncompleteReason,
      })
    }
    for (const eff of simulation.effectLedger) {
      if (!eff.damageIncompleteReason || !PENDING_AUTO_TARGET_REASONS.has(eff.damageIncompleteReason)) continue
      if (eff.skillRef.kind !== 'public' && eff.skillRef.kind !== 'gear_public') continue
      const actionLog = eff.actionId
        ? simulation.actionLogs.find((log) => log.recordId === eff.actionId)
        : undefined
      const castId = eff.castId ?? actionLog?.sourceEventId
      if (!castId || seen.has(castId)) continue
      seen.add(castId)
      const castFrame = actionLog?.startFrame ?? eff.frame
      items.push({
        castId,
        studentId: eff.issuerId,
        action: 'NS',
        frame: castFrame,
        phaseIndex: eff.lockedPhaseIndex ?? resolvePhaseAtFrame(effective.startingPhaseIndex, effective.phaseTransitions, castFrame),
        reason: eff.damageIncompleteReason,
      })
    }
    return items.sort((a, b) => a.frame - b.frame)
  }, [simulation, effective.startingPhaseIndex, effective.phaseTransitions])

  const visiblePendingAutoCasts = showAllPending ? pendingAutoCasts : pendingAutoCasts.slice(0, 20)

  const catalog = useMemo(
    () => getBossDifficultyCatalog(bossId, difficulty),
    [bossId, difficulty],
  )

  const transitionIssues = useMemo(() => {
    if (!catalog) return []
    return validatePhaseTransitions(
      catalog.phases.length,
      effective.startingPhaseIndex,
      effective.phaseTransitions,
    )
  }, [catalog, effective.startingPhaseIndex, effective.phaseTransitions])

  if (!catalog) return null

  const isMultiPhase = catalog.phases.length > 1
  const nextAvailablePhase = catalog.phases.find(
    (p) =>
      p.phaseIndex > effective.startingPhaseIndex &&
      !effective.phaseTransitions.some((tr) => tr.toPhaseIndex === p.phaseIndex),
  )

  const handleAddTransition = () => {
    if (!nextAvailablePhase) return
    const trimmed = newFrame.trim()
    if (!/^\d+$/.test(trimmed)) {
      setTransitionError('转场完成帧必须为非负整数')
      return
    }
    const frame = Number(trimmed)
    const err = upsertBossPhaseTransition({
      bossId,
      difficulty,
      totalFrames,
      toPhaseIndex: nextAvailablePhase.phaseIndex,
      completeFrame: frame,
    })
    if (err) {
      setTransitionError(
        err.code === 'out_of_range'
          ? `转场完成帧需在 0 — ${totalFrames} 范围内`
          : err.code === 'transition_start_out_of_range'
            ? err.durationFrames > 0
              ? `已保留原转场时长 ${err.durationFrames}F，完成帧不能早于 ${err.minCompleteFrame}F（否则开始帧早于 0）`
              : `转场完成帧必须晚于已设转场开始帧（≥ ${err.minCompleteFrame}F）`
            : err.code === 'invalid_order'
              ? err.detail
              : '转场完成帧无效',
      )
      return
    }
    setTransitionError(null)
  }

  return (
    <div
      className="rounded-lg border p-2.5 space-y-2"
      style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
      data-testid="phase-target-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          阶段转场与普攻焦点
        </span>
        <span className="text-[9px] font-mono" style={{ color: 'var(--text-muted)' }}>
          {catalog.phases.length} 阶段
        </span>
      </div>

      {importNotices.length > 0 && (
        <div
          className="rounded px-2 py-1 text-[10px] space-y-0.5"
          style={{ background: 'var(--accent-soft)', color: 'var(--text-secondary)' }}
        >
          {importNotices.map((msg, idx) => (
            <div key={idx}>{msg}</div>
          ))}
        </div>
      )}

      {isMultiPhase && (
        <div className="space-y-1.5">
          {!isOilCrab && (
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span style={{ color: 'var(--text-muted)' }}>起始阶段</span>
              <select
                aria-label="起始阶段"
                value={Math.min(effective.startingPhaseIndex, catalog.phases.length - 1)}
                onChange={(e) => {
                  setBossStartingPhase({
                    bossId,
                    difficulty,
                    startingPhaseIndex: Number(e.target.value),
                  })
                  setTransitionError(null)
                }}
                className="rounded border px-1.5 py-0.5 text-[10px]"
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border)',
                }}
              >
                {catalog.phases.map((p) => (
                  <option key={p.phaseIndex} value={p.phaseIndex}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* 已有单向转场完成帧 */}
          {effective.phaseTransitions.length > 0 && (
            <div className="space-y-1">
              {effective.phaseTransitions.map((tr) => {
                const phaseDef = catalog.phases.find((p) => p.phaseIndex === tr.toPhaseIndex)
                return (
                  <div
                    key={tr.toPhaseIndex}
                    className="flex items-center justify-between gap-1.5 text-[10px] rounded px-1.5 py-0.5"
                    style={{ background: 'var(--bg-control)' }}
                  >
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      → {phaseDef ? `${phaseDef.code} ${phaseDef.name}` : `P${tr.toPhaseIndex + 1}`}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={totalFrames}
                        aria-label={`进入 P${tr.toPhaseIndex + 1} 完成帧`}
                        value={tr.completeFrame}
                        onChange={(e) => {
                          const f = Math.trunc(Number(e.target.value))
                          if (Number.isInteger(f) && f >= 0) {
                            const err = upsertBossPhaseTransition({
                              bossId,
                              difficulty,
                              totalFrames,
                              toPhaseIndex: tr.toPhaseIndex,
                              completeFrame: f,
                            })
                            if (err) {
                              setTransitionError(
                                err.code === 'out_of_range'
                                  ? `转场完成帧需在 0 — ${totalFrames} 范围内`
                                  : err.code === 'transition_start_out_of_range'
                                    ? err.durationFrames > 0
                                      ? `已保留原转场时长 ${err.durationFrames}F，完成帧不能早于 ${err.minCompleteFrame}F（否则开始帧早于 0）`
                                      : `转场完成帧必须晚于已设转场开始帧（≥ ${err.minCompleteFrame}F）`
                                    : err.code === 'invalid_order'
                                      ? err.detail
                                      : '转场完成帧无效',
                              )
                            } else {
                              setTransitionError(null)
                            }
                          }
                        }}
                        className="w-16 rounded border px-1 py-px text-[10px] font-mono text-center"
                        style={{
                          background: 'var(--bg-surface)',
                          color: 'var(--text-primary)',
                          borderColor: 'var(--border)',
                        }}
                      />
                      <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>f</span>
                      <button
                        type="button"
                        onClick={() => {
                          removeBossPhaseTransition({
                            bossId,
                            difficulty,
                            toPhaseIndex: tr.toPhaseIndex,
                          })
                          setTransitionError(null)
                        }}
                        className="text-red-400 px-1"
                        title="移除转场"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {nextAvailablePhase && (
            <div className="flex items-center gap-1.5 text-[10px]">
              <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                转入 {nextAvailablePhase.code} 完成帧
              </span>
              <input
                type="number"
                min={0}
                max={totalFrames}
                aria-label="新增转场完成帧"
                value={newFrame}
                onChange={(e) => setNewFrame(e.target.value)}
                className="w-16 rounded border px-1 py-0.5 text-[10px] font-mono text-center"
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border)',
                }}
              />
              <button
                type="button"
                onClick={handleAddTransition}
                className="rounded border px-2 py-0.5 text-[10px] font-medium"
                style={{
                  background: 'var(--accent-soft)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                + 添加转场
              </button>
            </div>
          )}

          {(transitionError || transitionIssues.length > 0) && (
            <div
              role="alert"
              className="rounded px-1.5 py-1 text-[10px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              {transitionError && <div>{transitionError}</div>}
              {transitionIssues.map((i, idx) => (
                <div key={idx}>{i.message}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 各阶段默认普攻/自动NS焦点 */}
      <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--border-light)' }}>
        <div className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
          阶段默认焦点（普攻 / 自动 NS 自由选敌）
        </div>
        {catalog.phases.map((phase) => {
          const aaCandidates = listSelectableTargets(bossId, difficulty, phase.phaseIndex, {
            action: 'AA',
            interaction: 'attack',
            factions: ['enemy', 'device'],
            includeUnverifiedForManual: false,
            requireDirectSelectable: true,
          })
          const currentFocus = config.phaseDefaultFocus[phase.phaseIndex] ?? ''
          return (
            <div key={phase.phaseIndex} className="flex items-center justify-between gap-2 text-[10px]">
              <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                {phase.code} · {phase.name}
              </span>
              <select
                aria-label={`${phase.code} 默认焦点`}
                value={currentFocus}
                onChange={(e) => setPhaseDefaultFocus(phase.phaseIndex, e.target.value || undefined)}
                className="rounded border px-1.5 py-0.5 text-[10px] max-w-[160px]"
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border)',
                }}
              >
                <option value="">自动（唯一/主目标）</option>
                {aaCandidates.map(({ entry }) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>
          )
        })}
      </div>

      {/* 待指定普攻 / 自动 NS 逐次纠正渠道 */}
      {(pendingAutoCasts.length > 0 || config.perCastOverrides.length > 0) && (
        <div
          className="space-y-1.5 pt-1.5 border-t"
          style={{ borderColor: 'var(--border-light)' }}
          data-testid="pending-auto-target-overrides"
        >
          <div className="flex items-center justify-between gap-2 text-[9.5px]">
            <span style={{ color: 'var(--text-muted)' }}>
              普攻 / 自动 NS 逐次目标指定
            </span>
            {pendingAutoCasts.length > 0 && (
              <span
                className="px-1 py-px rounded font-semibold"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
              >
                {pendingAutoCasts.length} 项待指定
              </span>
            )}
          </div>

          {visiblePendingAutoCasts.map((item) => {
            const candidates = listSelectableTargets(bossId, difficulty, item.phaseIndex, {
              action: item.action,
              interaction: 'attack',
              factions: ['enemy', 'device'],
              includeUnverifiedForManual: true,
              requireDirectSelectable: true,
            })
            const studentName = students?.[String(item.studentId)]?.Name ?? `#${item.studentId}`
            return (
              <div
                key={item.castId}
                className="flex items-center justify-between gap-1.5 rounded px-1.5 py-1 text-[10px]"
                style={{ background: 'var(--bg-control)' }}
              >
                <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                  <span className="font-mono text-[9.5px]" style={{ color: 'var(--accent)' }}>
                    F{item.frame}
                  </span>{' '}
                  {studentName} · {item.action} (P{item.phaseIndex + 1})
                </span>
                <select
                  aria-label={`指定 ${studentName} F${item.frame} ${item.action} 目标`}
                  value=""
                  onChange={(e) => {
                    const targetId = e.target.value
                    if (!targetId) return
                    upsertPerCastOverride({
                      castId: item.castId,
                      studentId: item.studentId,
                      action: item.action,
                      interaction: 'attack',
                      frame: item.frame,
                      phaseIndex: item.phaseIndex,
                      groups: [{ targetId }],
                    })
                  }}
                  className="rounded border px-1 py-0.5 text-[10px] max-w-[130px]"
                  style={{
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <option value="">选择目标...</option>
                  {candidates.map(({ entry }) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </div>
            )
          })}

          {pendingAutoCasts.length > 20 && (
            <button
              type="button"
              onClick={() => setShowAllPending((prev) => !prev)}
              className="w-full rounded border py-0.5 text-[10px] font-medium"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border)',
                color: 'var(--accent)',
              }}
            >
              {showAllPending
                ? `收起（仅显示前 20 / 共 ${pendingAutoCasts.length} 项）`
                : `展开全部待指定项（剩余 ${pendingAutoCasts.length - 20} / 共 ${pendingAutoCasts.length} 项）`}
            </button>
          )}

          {config.perCastOverrides.length > 0 && (
            <div className="space-y-1">
              {config.perCastOverrides.map((ov) => {
                const studentName = students?.[String(ov.studentId)]?.Name ?? `#${ov.studentId}`
                const targetId = ov.groups[0]?.targetId ?? ''
                const targetName =
                  findTargetInPhase(bossId, difficulty, ov.phaseIndex, targetId)?.name ?? targetId
                return (
                  <div
                    key={ov.castId}
                    className="flex items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-[10px]"
                    style={{ background: 'var(--accent-soft)' }}
                  >
                    <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                      F{ov.frame} {studentName} {ov.action} → <strong>{targetName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => removePerCastOverride(ov.castId)}
                      className="text-red-400 px-1"
                      title="移除此逐次指定"
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
