import { useMemo, useState } from 'react'
import type { SkillBlock, StudentLane } from '../../types/timeline'
import type { ManualTriggerReason } from '../../engine'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID, type CrabPart } from '../../domain/oilCrab'
import {
  inferSkillInteractions,
  isHarunaNewYearEx,
  resolvePhaseAtFrame,
  resolveSkillMaxTotalHits,
  validateHarunaNySplashIndices,
  validateTargetGroups,
  type SkillActionKind,
  type TargetGroupEntry,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { activeSummonsAtFrame, summonTargetLabel } from '../../engine'
import { resolveSkill } from '../../engine/system/SkillResolver'
import { requiredTriggerReasons } from '../../domain/triggerEvidence'
import { OilCrabPartPicker } from '../boss-panel/OilCrabPartPicker'
import { MultiTargetGroupPicker } from '../boss-panel/MultiTargetGroupPicker'
import { HarunaNySplashPicker } from '../boss-panel/HarunaNySplashPicker'
import { inferSkillInteraction } from '../boss-panel/multiTargetGroupUtils'
import {
  getSkillCrabTarget,
  skillTypeToCrabAction,
  type SkillBlockWithCrabTarget,
} from '../boss-panel/oilCrabTargetModel'
import { TimePointInput } from '../common/TimePointInput'

const REASONS: { value: ManualTriggerReason; label: string }[] = [
  { value: 'chance', label: '随机概率命中' }, { value: 'random_target', label: '随机目标指定' }, { value: 'hp_threshold', label: '生命比例达标' },
  { value: 'external_state', label: '外部状态成立' }, { value: 'action_event', label: '普攻/换弹计数达标' }, { value: 'interval', label: '周期冷却就绪' },
]

interface Props { lanes: StudentLane[]; skill: SkillBlock; onSave: (patch: Partial<SkillBlockWithCrabTarget>) => void; onClose: () => void }
/** 统一编辑器：所有手动事件在此维护多目标与用户确认事实。 */
export function SkillEventEditor({ lanes, skill, onSave, onClose }: Props) {
  const initialTargets = skill.targetIds ?? (skill.targetGroups && skill.targetGroups.length > 0 ? [] : [skill.targetId ?? skill.studentId])
  const [targets, setTargets] = useState<Set<number | string>>(new Set([...initialTargets, ...(skill.targetSummonIds ?? []), ...(skill.targetSummonRefs ?? []).map(ref => `summon-${ref.sourceEventId}-${ref.summonId}-${ref.spawnIndex}`)]))
  const [targetGroups, setTargetGroups] = useState<TargetGroupEntry[]>(() => structuredClone(skill.targetGroups ?? []))
  const [shotSplashIndices, setShotSplashIndices] = useState<number[][] | undefined>(() =>
    skill.shotSplashIndices ? structuredClone(skill.shotSplashIndices) : undefined,
  )
  const [crabTarget, setCrabTarget] = useState<CrabPart | undefined>(() => getSkillCrabTarget(skill))
  const simulation = useSimulationStore((state) => state.result)
  const selectedBossId = useBossStore((state) => state.selectedBossId)
  const selectedDifficulty = useBossStore((state) => state.selectedDifficulty)
  const mtConfig = useMultiTargetStore((state) => state.config)
  const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID
  const crabAction = skillTypeToCrabAction(skill.type, skill.skillRef?.kind)
  const actionKind: SkillActionKind = skill.type === 'ex' ? 'EX' : skill.type === 'ns' ? 'NS' : 'SS'
  const studentForSkill = lanes.find(lane => lane.studentId === skill.studentId)?.student
  const effectiveSkillRef = skill.skillRef ?? { kind: skill.type === 'ex' ? 'ex' as const : skill.type === 'ns' ? 'public' as const : 'extra_passive' as const }
  const isHarunaNy = isHarunaNewYearEx(skill.studentId, effectiveSkillRef)
  const handleTargetGroupsChange = (next: TargetGroupEntry[]) => {
    setTargetGroups(next)
    setShotSplashIndices(undefined)
  }
  const resolvedForSkill = studentForSkill ? resolveSkill(studentForSkill, effectiveSkillRef) : null
  const skillMaxTotalHits = resolveSkillMaxTotalHits(studentForSkill, effectiveSkillRef)
  const interactionKind = skill.targetInteraction ?? inferSkillInteraction(resolvedForSkill?.effects)
  const interactionKinds = useMemo(() => inferSkillInteractions(resolvedForSkill?.effects), [resolvedForSkill?.effects])
  const [reasons, setReasons] = useState<ManualTriggerReason[]>(skill.trigger?.reasons ?? [])
  const [endFrame, setEndFrame] = useState<number | null>(skill.trigger?.conditionEndFrame ?? null)
  const [frame, setFrame] = useState(skill.startFrame)
  const [error, setError] = useState('')
  const options = useMemo(() => [
    { id: -1 as number | string, name: '敌方目标' },
    ...lanes.flatMap(lane => lane.student ? [{ id: lane.student.Id as number | string, name: lane.student.Name }] : []),
    ...activeSummonsAtFrame(simulation?.effectAudit, frame).map(summon => ({ id: summon.instanceId as number | string, name: summonTargetLabel(summon) })),
  ], [lanes, simulation?.effectAudit, frame])
  const toggleTarget = (id: number | string) => setTargets(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const toggleReason = (reason: ManualTriggerReason) => setReasons(prev => prev.includes(reason) ? prev.filter(value => value !== reason) : [...prev, reason])
  const save = () => {
    if (!Number.isInteger(frame) || frame < 0) { setError('施放帧必须为非负整数'); return }
    const student = lanes.find(lane => lane.studentId === skill.studentId)?.student
    const resolved = student ? resolveSkill(student, skill.skillRef ?? { kind: 'public' }) : null
    const required = requiredTriggerReasons(resolved?.effects ?? [], student?.Id, skill.skillRef ?? { kind: 'public' })
    if (required.some(reason => !reasons.includes(reason))) { setError(`需勾选触发前提：${required.filter(reason => !reasons.includes(reason)).map(reason => REASONS.find(item => item.value === reason)?.label ?? reason).join('、')}`); return }
    if (endFrame !== null && (!Number.isInteger(endFrame) || endFrame < frame)) { setError('效果失效帧不得早于施放帧'); return }
    if (selectedBossId > 0 && !isOilCrab && targetGroups.length > 0) {
      const phaseAtFrame = resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, frame)
      const groupCheck = validateTargetGroups(selectedBossId, selectedDifficulty, phaseAtFrame, targetGroups, {
        action: actionKind,
        interaction: interactionKind,
        interactions: interactionKinds,
        maxTotalHits: skillMaxTotalHits,
      })
      if (!groupCheck.valid) {
        const firstErr = groupCheck.issues.find((i) => i.severity === 'error')
        setError(firstErr?.message ?? '目标分组在当前阶段或技能限制下不合法')
        return
      }
      if (isHarunaNy && shotSplashIndices !== undefined) {
        const splashCheck = validateHarunaNySplashIndices(shotSplashIndices, groupCheck.totalHits)
        if (!splashCheck.valid) {
          setError(splashCheck.reason ?? '爆炸波及配置不合法')
          return
        }
      }
    }
    const targetIds = [...targets].filter((target): target is number => typeof target === 'number')
    const targetSummonIds = [...targets].filter((target): target is string => typeof target === 'string')
    const nextCrabTarget = targets.has(-1)
      ? (isOilCrab ? crabTarget : getSkillCrabTarget(skill))
      : undefined
    onSave({
      startFrame: frame,
      targetIds,
      targetId: targetIds[0] ?? (targetGroups.length > 0 ? undefined : skill.studentId),
      targetSummonIds,
      targetSummonRefs: undefined,
      crabTarget: nextCrabTarget,
      targetGroups: targetGroups.length > 0 ? structuredClone(targetGroups) : undefined,
      shotSplashIndices: isHarunaNy && targetGroups.length > 0 && shotSplashIndices ? structuredClone(shotSplashIndices) : undefined,
      targetInteraction: targetGroups.length > 0 ? interactionKind : undefined,
      targetSelectionStatus:
        targetGroups.length > 0 || (isOilCrab && targets.has(-1))
          ? 'resolved'
          : skill.targetSelectionStatus,
      targetSelectionReason:
        targetGroups.length > 0 || (isOilCrab && targets.has(-1))
          ? undefined
          : skill.targetSelectionReason,
      triggerSource: 'manual',
      trigger: { source: 'manual', reasons, conditionEndFrame: endFrame ?? undefined },
    })
    onClose()
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
    <div className="w-[min(420px,94vw)] max-h-[90vh] overflow-y-auto rounded-xl border p-4 shadow-2xl" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }} onMouseDown={event => event.stopPropagation()}>
      <div className="flex items-center justify-between mb-3"><b className="text-sm">编辑技能事件</b><button onClick={onClose}>✕</button></div>
      {skill.trigger?.source === 'automatic' && <p className="text-xs text-amber-300 mb-2">保存后该事件将转为手动固定帧事件。</p>}
      <div className="mb-3 space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span>施放时间</span>
          <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>{frame}F</span>
        </div>
        <TimePointInput
          layout="wide"
          size="sm"
          value={frame}
          onChange={(f) => { setFrame(f ?? 0); setError('') }}
          minFrame={0}
          ariaLabelPrefix="施放时间"
          dataTestId="skill-editor-cast-time"
        />
      </div>
      {error && <p role="alert" className="text-xs text-red-400 mb-2">{error}</p>}
      <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>作用目标</div>
      <div className="flex flex-wrap gap-1.5 mb-3">{options.map(option => <label key={option.id} className="text-[11px] px-2 py-1 rounded border cursor-pointer" style={{ borderColor: targets.has(option.id) ? 'var(--accent)' : 'var(--border)' }}><input className="mr-1" type="checkbox" checked={targets.has(option.id)} onChange={() => toggleTarget(option.id)} />{option.name}</label>)}</div>
      {selectedBossId > 0 && !isOilCrab && (
        <div className="mb-3 space-y-2">
          <MultiTargetGroupPicker
            bossId={selectedBossId}
            difficulty={selectedDifficulty}
            frame={Number.isInteger(frame) && frame >= 0 ? frame : 0}
            action={actionKind}
            interaction={interactionKind}
            interactions={interactionKinds}
            value={targetGroups}
            onChange={handleTargetGroupsChange}
            maxTotalHits={skillMaxTotalHits}
          />
          {isHarunaNy && targetGroups.length > 0 && (
            <HarunaNySplashPicker
              bossId={selectedBossId}
              difficulty={selectedDifficulty}
              phaseIndex={resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, Number.isInteger(frame) && frame >= 0 ? frame : 0)}
              groups={targetGroups}
              value={shotSplashIndices}
              onChange={setShotSplashIndices}
            />
          )}
        </div>
      )}
      {isOilCrab && targets.has(-1) && (
        <div className="mb-3">
          <OilCrabPartPicker
            value={crabTarget}
            onChange={setCrabTarget}
            frame={Number.isInteger(frame) && frame >= 0 ? frame : 0}
            action={crabAction}
            studentId={skill.studentId}
          />
        </div>
      )}
      <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>触发前提确认</div>
      <div className="flex flex-wrap gap-1.5 mb-3">{REASONS.map(reason => <label key={reason.value} className="text-[11px]"><input className="mr-1" type="checkbox" checked={reasons.includes(reason.value)} onChange={() => toggleReason(reason.value)} />{reason.label}</label>)}</div>
      <div className="mb-4 space-y-1">
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span>效果失效时间（可选）</span>
          <div className="flex items-center gap-2">
            {endFrame !== null && (
              <>
                <span className="font-mono text-[10px]">{endFrame}F</span>
                <button
                  type="button"
                  onClick={() => { setEndFrame(null); setError('') }}
                  className="text-[10px] underline hover:opacity-80"
                  style={{ color: 'var(--text-muted)' }}
                >
                  清除
                </button>
              </>
            )}
          </div>
        </div>
        <TimePointInput
          layout="wide"
          size="sm"
          value={endFrame}
          onChange={(f) => { setEndFrame(f); setError('') }}
          allowEmpty
          minFrame={0}
          ariaLabelPrefix="效果失效时间"
          dataTestId="skill-editor-end-time"
        />
      </div>
      <div className="flex justify-end gap-2"><button onClick={onClose} className="text-xs px-2 py-1">取消</button><button onClick={save} className="text-xs px-3 py-1 rounded text-white" style={{ background: 'var(--accent)' }}>保存</button></div>
    </div>
  </div>
}
