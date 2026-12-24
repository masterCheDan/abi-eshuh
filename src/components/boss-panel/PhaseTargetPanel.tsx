/**
 * Generic Phase Transition & Per-Student Auto-Target Panel.
 *
 * Rendered inside BossPanel for any boss in the 15-boss catalog:
 * - Starting phase selector & strictly monotonic one-way phase transitions (for multi-phase bosses)
 * - Per-student per-phase primary attack target for AA / auto-NS / automatic offensive SS:
 *   - 1 legal target -> auto-locked with display name, no per-student dropdown needed
 *   - >1 legal targets -> lists each assigned auto-attacking student (all STRIKER + auto-attacking SPECIAL)
 *     with independent phase-start target selector (allows pre-configuring P2)
 * - Per-student time-endpoint target switch points (m:ss / seconds / exact 30fps frame):
 *   - Different students may switch on the same frame; same student on the same frame is rejected
 *   - Phase start frame (F0 / transition completeFrame) and single-target phases are rejected
 *   - Resets to each student's starting target on phase transition
 * - Backward compatible with legacy v8 team-wide focus/switches and perCastOverrides (one-click clear)
 * - Oil Crab (Boss 14) reuses its own OilCrabPanel per-student part rules without duplicating settings
 */

import { useMemo, useState } from 'react'
import type { Student } from '../../types/student'
import {
  canStudentAutoAttackEnemy,
  findTargetInPhase,
  getBossDifficultyCatalog,
  listTeamAutoTargetCandidates,
  resolvePhaseAtFrame,
  resolvePhaseDefaultAutoTarget,
  validateAutoTargetSwitchPoint,
  validatePhaseTransitions,
  type AutoTargetSwitchPoint,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import {
  getEffectivePhaseTransitions,
  removeBossPhaseTransition,
  setBossStartingPhase,
  upsertBossPhaseTransition,
} from '../../stores/phaseTransitions'
import {
  formatFramesToTime,
  parseTimeInputToFrames,
} from '../timeline/bossMechanicsModel'

function parseExactFrameText(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) && num >= 0 ? num : null
}

export interface PhaseTargetPanelProps {
  bossId: number
  difficulty: number
  totalFrames: number
}

export function PhaseTargetPanel({
  bossId,
  difficulty,
  totalFrames,
}: PhaseTargetPanelProps) {
  const config = useMultiTargetStore((s) => s.config)
  const importNotices = useMultiTargetStore((s) => s.importNotices)
  const setStudentPhaseDefaultFocus = useMultiTargetStore((s) => s.setStudentPhaseDefaultFocus)
  const upsertAutoTargetSwitch = useMultiTargetStore((s) => s.upsertAutoTargetSwitch)
  const removeAutoTargetSwitch = useMultiTargetStore((s) => s.removeAutoTargetSwitch)
  const clearLegacyTeamFocus = useMultiTargetStore((s) => s.clearLegacyTeamFocus)
  const clearPerCastOverrides = useMultiTargetStore((s) => s.clearPerCastOverrides)

  const squadSlots = useSquadStore((s) => s.config.slots)
  const eligibleStudents = useMemo(
    () =>
      squadSlots
        .map((slot) => slot.student)
        .filter((st): st is Student => st != null && canStudentAutoAttackEnemy(st)),
    [squadSlots],
  )
  const studentNameMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const slot of squadSlots) {
      if (slot.student) map.set(slot.student.Id, slot.student.Name)
    }
    return map
  }, [squadSlots])

  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)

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

  const safeTotalFrames = Math.max(0, Math.round(totalFrames))

  // Phase transition add form
  const [newFrame, setNewFrame] = useState('900')
  const [transitionError, setTransitionError] = useState<string | null>(null)

  // Per-student auto-target switch point add/edit form
  const [switchStudentId, setSwitchStudentId] = useState<string>('')
  const [switchTimeText, setSwitchTimeText] = useState('')
  const [switchFrameText, setSwitchFrameText] = useState('')
  const [switchLastEdited, setSwitchLastEdited] = useState<'time' | 'frame'>('time')
  const [switchTargetId, setSwitchTargetId] = useState('')
  const [editingSwitchKey, setEditingSwitchKey] = useState<{ frame: number; studentId?: number } | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)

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

  const phaseAutoTargetInfo = useMemo(() => {
    if (!catalog || isOilCrab) return []
    return catalog.phases.map((phase) => ({
      phase,
      defaultInfo: resolvePhaseDefaultAutoTarget(bossId, difficulty, phase.phaseIndex),
    }))
  }, [catalog, isOilCrab, bossId, difficulty])

  const hasAnyMultiTargetPhase = useMemo(
    () => phaseAutoTargetInfo.some((item) => (item.defaultInfo?.legalEntries.length ?? 0) > 1),
    [phaseAutoTargetInfo],
  )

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
      totalFrames: safeTotalFrames,
      toPhaseIndex: nextAvailablePhase.phaseIndex,
      completeFrame: frame,
    })
    if (err) {
      setTransitionError(
        err.code === 'out_of_range'
          ? `转场完成帧需在 0 — ${safeTotalFrames} 范围内`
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

  // Draft student, frame, and legal targets for switch point form
  const effectiveSwitchStudentId = (() => {
    const parsed = Number(switchStudentId)
    if (Number.isSafeInteger(parsed) && eligibleStudents.some((st) => st.Id === parsed)) {
      return parsed
    }
    return eligibleStudents[0]?.Id ?? null
  })()

  const parsedDraftFrame =
    switchLastEdited === 'frame'
      ? parseExactFrameText(switchFrameText)
      : parseTimeInputToFrames(switchTimeText)
  const previewPhaseIndex = resolvePhaseAtFrame(
    effective.startingPhaseIndex,
    effective.phaseTransitions,
    parsedDraftFrame ?? 0,
  )
  const previewPhaseDef = catalog.phases.find((p) => p.phaseIndex === previewPhaseIndex) ?? catalog.phases[0]
  const previewCandidates = isOilCrab
    ? []
    : listTeamAutoTargetCandidates(bossId, difficulty, previewPhaseIndex)
  const effectiveSwitchTargetId = previewCandidates.some((c) => c.id === switchTargetId)
    ? switchTargetId
    : (previewCandidates[0]?.id ?? '')

  const handleSwitchTimeChange = (value: string) => {
    const parsed = parseTimeInputToFrames(value)
    setSwitchTimeText(value)
    setSwitchFrameText(parsed != null ? String(parsed) : (value.trim() === '' ? '' : switchFrameText))
    setSwitchLastEdited('time')
    setSwitchError(null)
  }

  const handleSwitchFrameChange = (value: string) => {
    const parsed = parseExactFrameText(value)
    setSwitchFrameText(value)
    setSwitchTimeText(parsed != null ? formatFramesToTime(parsed) : (value.trim() === '' ? '' : switchTimeText))
    setSwitchLastEdited('frame')
    setSwitchError(null)
  }

  const resetSwitchForm = () => {
    setSwitchTimeText('')
    setSwitchFrameText('')
    setSwitchLastEdited('time')
    setSwitchTargetId('')
    setEditingSwitchKey(null)
    setSwitchError(null)
  }

  const handleSubmitSwitch = () => {
    if (effectiveSwitchStudentId == null) {
      setSwitchError('请先在编队中添加可自动攻击的学生')
      return
    }

    const frame =
      switchLastEdited === 'frame'
        ? parseExactFrameText(switchFrameText)
        : parseTimeInputToFrames(switchTimeText)
    if (frame == null) {
      setSwitchError(
        switchLastEdited === 'frame'
          ? '切换帧必须为非负整数（30fps）'
          : '请输入有效时间（分:秒 或 秒）',
      )
      return
    }

    const targetId = effectiveSwitchTargetId
    const studentName = studentNameMap.get(effectiveSwitchStudentId) ?? `#${effectiveSwitchStudentId}`

    const err = validateAutoTargetSwitchPoint({
      bossId,
      difficulty,
      totalFrames: safeTotalFrames,
      startingPhaseIndex: effective.startingPhaseIndex,
      phaseTransitions: effective.phaseTransitions,
      existingSwitches: config.autoTargetSwitches,
      frame,
      targetId,
      studentId: effectiveSwitchStudentId,
      editingOriginalKey: editingSwitchKey,
    })

    if (err) {
      if (err.code === 'out_of_range') {
        setSwitchError(`切换时间需在 0:00 — ${formatFramesToTime(err.totalFrames)}（0 — ${err.totalFrames}F）范围内`)
      } else if (err.code === 'phase_start_frame') {
        const phaseCode = catalog.phases.find((p) => p.phaseIndex === err.phaseIndex)?.code ?? `P${err.phaseIndex + 1}`
        setSwitchError(`F${err.frame}（${formatFramesToTime(err.frame)}）与 ${phaseCode} 阶段起点同帧，请直接修改上方 ${studentName} 的「${phaseCode} 起点目标」`)
      } else if (err.code === 'single_target_phase') {
        const phaseCode = catalog.phases.find((p) => p.phaseIndex === err.phaseIndex)?.code ?? `P${err.phaseIndex + 1}`
        setSwitchError(`${phaseCode} 仅 1 个合法目标（已自动锁定：${err.lockedTargetName}），无需新增切换端点`)
      } else if (err.code === 'duplicate_frame') {
        setSwitchError(`${studentName} 在 F${err.frame}（${formatFramesToTime(err.frame)}）已存在切换端点，同人同帧不能重复`)
      } else if (err.code === 'illegal_target') {
        const phaseCode = catalog.phases.find((p) => p.phaseIndex === err.phaseIndex)?.code ?? `P${err.phaseIndex + 1}`
        setSwitchError(`所选目标在 ${phaseCode} 中不是合法的自动攻击目标`)
      } else {
        setSwitchError('切换时间无效')
      }
      return
    }

    upsertAutoTargetSwitch(
      { frame, targetId, studentId: effectiveSwitchStudentId },
      editingSwitchKey ?? undefined,
    )
    resetSwitchForm()
  }

  const handleStartEditSwitch = (sw: AutoTargetSwitchPoint) => {
    setEditingSwitchKey({ frame: sw.frame, studentId: sw.studentId })
    if (sw.studentId !== undefined) {
      setSwitchStudentId(String(sw.studentId))
    }
    setSwitchFrameText(String(sw.frame))
    setSwitchTimeText(formatFramesToTime(sw.frame))
    setSwitchLastEdited('frame')
    setSwitchTargetId(sw.targetId)
    setSwitchError(null)
  }

  const hasLegacyTeamConfig =
    Object.keys(config.phaseDefaultFocus).length > 0 ||
    config.autoTargetSwitches.some((sw) => sw.studentId === undefined)

  return (
    <div
      className="rounded-lg border p-2.5 space-y-2"
      style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
      data-testid="phase-target-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          阶段转场与学生自动攻击目标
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
                        max={safeTotalFrames}
                        aria-label={`进入 P${tr.toPhaseIndex + 1} 完成帧`}
                        value={tr.completeFrame}
                        onChange={(e) => {
                          const f = Math.trunc(Number(e.target.value))
                          if (Number.isInteger(f) && f >= 0) {
                            const err = upsertBossPhaseTransition({
                              bossId,
                              difficulty,
                              totalFrames: safeTotalFrames,
                              toPhaseIndex: tr.toPhaseIndex,
                              completeFrame: f,
                            })
                            if (err) {
                              setTransitionError(
                                err.code === 'out_of_range'
                                  ? `转场完成帧需在 0 — ${safeTotalFrames} 范围内`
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
                max={safeTotalFrames}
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

      {/* 油桶蟹沿用已有合法部位规则（已支持按学生独立指定），不产生重复设置 */}
      {isOilCrab ? (
        <div
          className="pt-1 border-t text-[10px]"
          style={{ borderColor: 'var(--border-light)', color: 'var(--text-muted)' }}
          data-testid="oil-crab-auto-target-note"
        >
          普攻、自动 NS 与自动 SS 目标沿用下方油桶蟹机制面板中的合法部位规则（支持按学生分别指定）。
        </div>
      ) : (
        <>
          {/* 各阶段按学生独立设置起点目标（普攻 / 自动 NS / 自动 SS） */}
          <div
            className="space-y-1.5 pt-1 border-t"
            style={{ borderColor: 'var(--border-light)' }}
            data-testid="phase-start-targets"
          >
            <div className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
              阶段起点首要目标（按学生独立 · 普攻 / 自动 NS / 自动 SS）
            </div>
            {phaseAutoTargetInfo.map(({ phase, defaultInfo }) => {
              if (!defaultInfo) {
                return (
                  <div key={phase.phaseIndex} className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                      {phase.code} · {phase.name}
                    </span>
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      无合法目标
                    </span>
                  </div>
                )
              }

              // 唯一合法目标：自动锁定并显示名称，无需操作
              if (defaultInfo.legalEntries.length === 1) {
                return (
                  <div
                    key={phase.phaseIndex}
                    className="flex items-center justify-between gap-2 text-[10px]"
                    data-testid={`phase-single-lock-${phase.phaseIndex}`}
                  >
                    <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                      {phase.code} · {phase.name}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium truncate max-w-[170px]"
                      style={{ background: 'var(--bg-control)', color: 'var(--text-primary)' }}
                    >
                      自动锁定：{defaultInfo.entry.name}
                    </span>
                  </div>
                )
              }

              const legacyPhaseFocusId = config.phaseDefaultFocus[phase.phaseIndex]
              const legacyFocusName = legacyPhaseFocusId
                ? (findTargetInPhase(bossId, difficulty, phase.phaseIndex, legacyPhaseFocusId)?.name ?? legacyPhaseFocusId)
                : null

              return (
                <div
                  key={phase.phaseIndex}
                  className="rounded border p-1.5 space-y-1"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                  data-testid={`phase-multi-targets-${phase.phaseIndex}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {phase.code} · {phase.name}
                    </span>
                    <span className="text-[9px] truncate" style={{ color: 'var(--text-muted)' }}>
                      默认：{legacyFocusName ? `旧全队 ${legacyFocusName}` : defaultInfo.entry.name}
                    </span>
                  </div>

                  {eligibleStudents.length === 0 ? (
                    <div className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                      请先编队学生（未选时默认：{defaultInfo.entry.name}）
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {eligibleStudents.map((student) => {
                        const studentFocus =
                          config.studentPhaseDefaultFocus?.[student.Id]?.[phase.phaseIndex] ?? ''
                        return (
                          <div
                            key={student.Id}
                            className="flex items-center justify-between gap-2 text-[10px]"
                            data-testid={`phase-${phase.phaseIndex}-student-${student.Id}`}
                          >
                            <span className="truncate flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                              <span className="truncate">{student.Name}</span>
                              {student.SquadType === 'Support' && (
                                <span
                                  className="text-[8.5px] font-mono px-1 rounded shrink-0"
                                  style={{ background: 'var(--bg-control)', color: 'var(--text-muted)' }}
                                >
                                  SP
                                </span>
                              )}
                            </span>
                            <select
                              aria-label={`${phase.code} ${student.Name} 起点目标`}
                              value={studentFocus}
                              onChange={(e) =>
                                setStudentPhaseDefaultFocus(
                                  student.Id,
                                  phase.phaseIndex,
                                  e.target.value || undefined,
                                )
                              }
                              className="rounded border px-1.5 py-0.5 text-[10px] max-w-[165px]"
                              style={{
                                background: 'var(--bg-surface-alt)',
                                color: 'var(--text-primary)',
                                borderColor: 'var(--border)',
                              }}
                            >
                              <option value="">
                                {legacyFocusName
                                  ? `沿用旧全队（${legacyFocusName}）`
                                  : `自动（${defaultInfo.entry.name}）`}
                              </option>
                              {defaultInfo.legalEntries.map((entry) => (
                                <option key={entry.id} value={entry.id}>
                                  {entry.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* 按学生独立的时间端点目标切换（仅在存在多合法目标阶段或已有端点时展示） */}
          {(hasAnyMultiTargetPhase || config.autoTargetSwitches.length > 0) && (
            <div
              className="space-y-1.5 pt-1.5 border-t"
              style={{ borderColor: 'var(--border-light)' }}
              data-testid="auto-target-switches"
            >
              <div className="flex items-center justify-between gap-2 text-[9.5px]">
                <span style={{ color: 'var(--text-muted)' }}>
                  时间端点目标切换（按学生独立 · 当帧生效，转场重置）
                </span>
                <span className="font-mono text-[9px]" style={{ color: 'var(--text-muted)' }}>
                  {config.autoTargetSwitches.length} 个端点
                </span>
              </div>

              {/* 添加 / 编辑切换端点表单 */}
              <div
                className="rounded border p-1.5 space-y-1.5"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[9.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                    学生
                  </span>
                  <select
                    aria-label="切换端点学生"
                    value={effectiveSwitchStudentId != null ? String(effectiveSwitchStudentId) : ''}
                    onChange={(e) => {
                      setSwitchStudentId(e.target.value)
                      setSwitchError(null)
                    }}
                    disabled={eligibleStudents.length === 0}
                    className="flex-1 min-w-0 rounded border px-1.5 py-0.5 text-[10px]"
                    style={{
                      background: 'var(--bg-surface-alt)',
                      color: 'var(--text-primary)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    {eligibleStudents.length === 0 ? (
                      <option value="">请先编队学生</option>
                    ) : (
                      eligibleStudents.map((st) => (
                        <option key={st.Id} value={String(st.Id)}>
                          {st.Name}
                          {st.SquadType === 'Support' ? ' (SP)' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex flex-col gap-0.5 text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>时间（分:秒 / 秒）</span>
                    <input
                      type="text"
                      aria-label="切换端点时间"
                      value={switchTimeText}
                      placeholder="0:10 / 10"
                      onChange={(e) => handleSwitchTimeChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSubmitSwitch()
                      }}
                      className="rounded border px-1.5 py-0.5 text-[10px] font-mono"
                      style={{
                        background: 'var(--bg-surface-alt)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border)',
                      }}
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                    <span>精确帧（30fps）</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="切换端点帧"
                      value={switchFrameText}
                      placeholder="300"
                      onChange={(e) => handleSwitchFrameChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSubmitSwitch()
                      }}
                      className="rounded border px-1.5 py-0.5 text-[10px] font-mono"
                      style={{
                        background: 'var(--bg-surface-alt)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border)',
                      }}
                    />
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[9.5px] font-mono px-1.5 py-0.5 rounded shrink-0"
                    style={{ background: 'var(--bg-control)', color: 'var(--text-secondary)' }}
                  >
                    {previewPhaseDef?.code ?? `P${previewPhaseIndex + 1}`}
                  </span>
                  {previewCandidates.length === 1 ? (
                    <span
                      className="flex-1 min-w-0 text-[10px] truncate"
                      style={{ color: 'var(--text-muted)' }}
                      data-testid="switch-single-target-hint"
                    >
                      已自动锁定：{previewCandidates[0].name}（无需新增端点，可输入多目标阶段时间）
                    </span>
                  ) : (
                    <select
                      aria-label="切换端点目标"
                      value={effectiveSwitchTargetId}
                      onChange={(e) => {
                        setSwitchTargetId(e.target.value)
                        setSwitchError(null)
                      }}
                      disabled={previewCandidates.length === 0}
                      className="flex-1 min-w-0 rounded border px-1.5 py-0.5 text-[10px]"
                      style={{
                        background: 'var(--bg-surface-alt)',
                        color: 'var(--text-primary)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      {previewCandidates.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {editingSwitchKey !== null && (
                    <button
                      type="button"
                      onClick={resetSwitchForm}
                      className="rounded border px-1.5 py-0.5 text-[10px]"
                      style={{
                        background: 'var(--bg-control)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      取消
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSubmitSwitch}
                    disabled={previewCandidates.length <= 1 || effectiveSwitchStudentId == null}
                    className="rounded border px-2 py-0.5 text-[10px] font-medium shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                    style={{
                      background: 'var(--accent-soft)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    {editingSwitchKey !== null ? '保存端点' : '+ 添加端点'}
                  </button>
                </div>

                {switchError && (
                  <div
                    role="alert"
                    className="rounded px-1.5 py-1 text-[10px]"
                    style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                  >
                    {switchError}
                  </div>
                )}
              </div>

              {/* 仅展示用户添加的切换端点（标明学生名字） */}
              {config.autoTargetSwitches.length > 0 && (
                <div className="space-y-1">
                  {config.autoTargetSwitches.map((sw) => {
                    const phaseIdx = resolvePhaseAtFrame(
                      effective.startingPhaseIndex,
                      effective.phaseTransitions,
                      sw.frame,
                    )
                    const phaseCode = catalog.phases.find((p) => p.phaseIndex === phaseIdx)?.code ?? `P${phaseIdx + 1}`
                    const targetName =
                      findTargetInPhase(bossId, difficulty, phaseIdx, sw.targetId)?.name ?? sw.targetId
                    const ownerLabel =
                      sw.studentId !== undefined
                        ? (studentNameMap.get(sw.studentId) ?? `#${sw.studentId}`)
                        : '旧全队'
                    const isEditing =
                      editingSwitchKey !== null &&
                      editingSwitchKey.frame === sw.frame &&
                      editingSwitchKey.studentId === sw.studentId
                    return (
                      <div
                        key={`${sw.studentId ?? 'team'}:${sw.frame}`}
                        className="flex items-center justify-between gap-1.5 rounded px-1.5 py-1 text-[10px]"
                        style={{
                          background: isEditing ? 'var(--accent-soft)' : 'var(--bg-control)',
                        }}
                      >
                        <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                          <span
                            className="px-1 py-px rounded mr-1 text-[9.5px] font-medium"
                            style={{ background: 'var(--bg-surface)', color: 'var(--text-secondary)' }}
                          >
                            {ownerLabel}
                          </span>
                          <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                            {formatFramesToTime(sw.frame)}
                          </span>{' '}
                          <span className="font-mono text-[9px]" style={{ color: 'var(--text-muted)' }}>
                            (F{sw.frame} · {phaseCode})
                          </span>{' '}
                          → <strong>{targetName}</strong>
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {sw.studentId !== undefined && (
                            <button
                              type="button"
                              onClick={() => handleStartEditSwitch(sw)}
                              className="px-1 text-[10px]"
                              style={{ color: 'var(--accent)' }}
                              title="编辑此端点"
                            >
                              编辑
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) resetSwitchForm()
                              removeAutoTargetSwitch(sw.frame, sw.studentId)
                            }}
                            className="text-red-400 px-1"
                            title="删除此端点"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* 兼容旧版全队配置：个人设置优先覆盖，提供一键清除 */}
          {hasLegacyTeamConfig && (
            <div
              className="flex items-center justify-between gap-2 pt-1.5 border-t text-[10px]"
              style={{ borderColor: 'var(--border-light)' }}
              data-testid="legacy-team-focus-banner"
            >
              <span style={{ color: 'var(--text-muted)' }}>
                含旧版全队默认配置（个人设置优先）
              </span>
              <button
                type="button"
                onClick={clearLegacyTeamFocus}
                className="rounded border px-1.5 py-0.5 text-[10px] shrink-0"
                style={{
                  background: 'var(--bg-control)',
                  borderColor: 'var(--border)',
                  color: 'var(--danger)',
                }}
              >
                清除旧全队默认
              </button>
            </div>
          )}
        </>
      )}

      {/* 兼容旧 v8 分享码历史逐次覆盖：仅提供一键清除，不逐条列出 */}
      {config.perCastOverrides.length > 0 && (
        <div
          className="flex items-center justify-between gap-2 pt-1.5 border-t text-[10px]"
          style={{ borderColor: 'var(--border-light)' }}
          data-testid="legacy-per-cast-overrides-banner"
        >
          <span style={{ color: 'var(--text-muted)' }}>
            含 {config.perCastOverrides.length} 条历史逐次覆盖
          </span>
          <button
            type="button"
            onClick={clearPerCastOverrides}
            className="rounded border px-1.5 py-0.5 text-[10px] shrink-0"
            style={{
              background: 'var(--bg-control)',
              borderColor: 'var(--border)',
              color: 'var(--danger)',
            }}
          >
            清除历史覆盖
          </button>
        </div>
      )}
    </div>
  )
}
