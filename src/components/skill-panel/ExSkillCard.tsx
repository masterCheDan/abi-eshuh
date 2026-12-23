import { useState, useMemo } from 'react'
import type { Student } from '../../types/student'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID, type CrabPart } from '../../domain/oilCrab'
import {
  findTargetInPhase,
  inferSkillInteractions,
  isHarunaNewYearEx,
  resolvePhaseAtFrame,
  validateTargetGroups,
  type TargetGroupEntry,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { OilCrabPartPicker } from '../boss-panel/OilCrabPartPicker'
import { MultiTargetGroupPicker } from '../boss-panel/MultiTargetGroupPicker'
import { HarunaNySplashPicker } from '../boss-panel/HarunaNySplashPicker'
import { inferSkillInteraction, oilCrabTargetIdToPart } from '../boss-panel/multiTargetGroupUtils'
import { SkillIcon } from './SkillIcon'
import { useI18n } from '../../i18n'
import {
  canAffordSkillAtFrame,
  costBorrowLimitAtFrame,
  effectiveSkillCostAtFrame,
  COST_SCALE,
} from '../../utils/costCalc'
import { TargetPicker, type TargetOption } from './TargetPicker'
import { SummonTargetPicker } from './SummonTargetPicker'
import { rules, type SkillTargetPolicy } from '../../domain/rules/GameRules'
import { getExSkillView } from '../../domain/SkillViewService'
import { activeSummonsAtFrame } from '../../engine'

interface ExSkillCardProps { student: Student }

const EMPTY_TARGET_GROUPS: TargetGroupEntry[] = []

export function ExSkillCard({ student }: ExSkillCardProps) {
  const { t } = useI18n()
  const [vMin, setMin] = useState('0')
  const [vSec, setSec] = useState('0')
  const [vFrame, setFrame] = useState('0')
  const [vMs, setMs] = useState('0')
  const [targetIds, setTargetIds] = useState<number[]>([])
  const [targetSummonIds, setTargetSummonIds] = useState<string[]>([])
  const [scopedTargetGroups, setScopedTargetGroups] = useState<{ scope: string; groups: TargetGroupEntry[] }>({
    scope: '',
    groups: [],
  })
  const [scopedSplash, setScopedSplash] = useState<{ scope: string; splash: number[][] | undefined }>({
    scope: '',
    splash: undefined,
  })
  const [crabTarget, setCrabTarget] = useState<CrabPart | undefined>(undefined)
  const addSkillBlock = useTimelineStore((s) => s.addSkillBlock)
  const slots = useSquadStore((s) => s.config.slots)
  const selectedBossId = useBossStore((s) => s.selectedBossId)
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
  const targetScopeKey = `${selectedBossId}:${selectedDifficulty}`
  const targetGroups = scopedTargetGroups.scope === targetScopeKey ? scopedTargetGroups.groups : EMPTY_TARGET_GROUPS
  const setTargetGroups = (groups: TargetGroupEntry[]) => {
    setScopedTargetGroups({ scope: targetScopeKey, groups })
    setScopedSplash({ scope: '', splash: undefined })
  }
  const splashScopeKey = `${targetScopeKey}:${JSON.stringify(targetGroups)}`
  const shotSplashIndices = scopedSplash.scope === splashScopeKey ? scopedSplash.splash : undefined
  const setShotSplashIndices = (splash: number[][] | undefined) => setScopedSplash({ scope: splashScopeKey, splash })
  const isHarunaNy = isHarunaNewYearEx(student.Id, { kind: 'ex' })
  const mtConfig = useMultiTargetStore((s) => s.config)
  const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID

  const slot = useMemo(() => slots.find((s) => s.student?.Id === student.Id), [slots, student.Id])
  const slotIndex = slot?.index ?? -1
  const gearLevel = slot?.gearLevel ?? 1

  const allLanes = useTimelineStore((s) => s.lanes)
  const simulation = useSimulationStore((s) => s.result)
  const ex = student.Skills.E

  // ── EX 等级 ──
  const exLevel = slot?.exLevel ?? 5

  const skillView = useMemo(
    () => getExSkillView(student, slots, { kind: 'ex' }, exLevel, t.event_log.target_boss),
    [student, slots, exLevel, t.event_log.target_boss],
  )
  const targetPolicy = (skillView?.targeting.policy ?? 'self') as SkillTargetPolicy
  const isManualTarget = skillView?.isManualTarget ?? false
  const skillInteraction = useMemo(() => inferSkillInteraction(ex.Effects), [ex.Effects])
  const skillInteractions = useMemo(() => inferSkillInteractions(ex.Effects), [ex.Effects])
  const hasAllyInteraction = skillInteractions.some((i) => i === 'heal' || i === 'shield' || i === 'buff')
  const targetsEnemy = isManualTarget ? targetIds.includes(-1) : (targetPolicy === 'boss' || targetPolicy === 'mixed')
  const showOilCrabPicker = isOilCrab && targetsEnemy
  const groupCrabPart = isOilCrab && targetGroups.length > 0 ? oilCrabTargetIdToPart(targetGroups[0].targetId) : undefined
  const effectiveCrabTarget = showOilCrabPicker ? (crabTarget ?? groupCrabPart) : undefined
  const showMultiTargetPicker = selectedBossId > 0 && !isOilCrab && (
    targetsEnemy || hasAllyInteraction || skillInteractions.includes('cc')
  )

  // targetId: null=未选择, -1=Boss, other=学生ID；仅选友方装置时不强制要求同时勾选学生
  const targetOptions = useMemo<TargetOption<number>[]>(() => skillView?.availableTargets ?? [], [skillView])

  /* ── 工具：仅允许数字输入 ── */
  const digits = (v: string) => v.replace(/\D/g, '')
  const clamp = (v: string, lo: number, hi: number) => {
    const n = parseInt(v) || 0
    return String(Math.max(lo, Math.min(hi, n)))
  }

  /* ── 帧⇄毫秒 仅互推秒内部分 ── */
  const syncMsFromFrame = (fr: number) => {
    setMs(String(Math.round(Math.max(0, Math.min(29, fr)) * 1000 / 30)))
  }
  const syncFrameFromMs = (ms: number) => {
    const f = Math.round(Math.max(0, Math.min(999, ms)) * 30 / 1000)
    setFrame(String(Math.min(29, f)))
  }

  /* ── 安全值 ── */
  const min = parseInt(vMin) || 0
  const sec = Math.min(59, parseInt(vSec) || 0)
  const frame = Math.min(29, parseInt(vFrame) || 0)
  const msVal = Math.min(999, parseInt(vMs) || 0)
  const totalFrames = min * 1800 + sec * 30 + frame
  const activeSummons = useMemo(() => activeSummonsAtFrame(simulation?.effectAudit, totalFrames), [simulation?.effectAudit, totalFrames])

  // ── Cost 充足性检测 ──
  const baseSkillCost = ex.Cost[exLevel - 1]
  const effectiveSkillCost = effectiveSkillCostAtFrame(simulation, student.Id, totalFrames, baseSkillCost)
  const skillCost = effectiveSkillCost * COST_SCALE
  const availableCost = simulation?.costHistory[Math.max(0, Math.min(totalFrames, simulation.maxFrame))] ?? 0
  const borrowLimit = costBorrowLimitAtFrame(simulation, student.Id, totalFrames)
  const hasEnoughCost = canAffordSkillAtFrame(simulation, student.Id, totalFrames, skillCost)
  const borrowedCost = hasEnoughCost ? Math.max(0, skillCost - availableCost) : 0
  const formatCost = (value: number) => (value / COST_SCALE).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')

  // ── 合法性检测：时间冲突 + Cost 充足 ──
  const isTimeValid = useMemo(() => {
    if (slotIndex < 0) return false
    const footprint = ex.Duration
    const ownSkills = allLanes.find(l => l.slotIndex === slotIndex)?.skills ?? []

    // 同学生冲突
    for (const s of ownSkills) {
      let dur = 60
      const st = allLanes.find(l => l.slotIndex === slotIndex)?.student
      if (st) {
        if (s.type === 'ex') dur = st.Skills.E.Duration
        else if (s.type === 'ns') { const p = gearLevel > 0 && st.Skills.G ? st.Skills.G : st.Skills.P; dur = p?.Duration || 60 }
      }
      if (totalFrames < s.startFrame + dur && totalFrames + footprint > s.startFrame) return false
    }

    // 全局 EX 帧唯一
    const exSet = new Set<number>()
    for (const l of allLanes) {
      if (l.slotIndex === slotIndex) continue
      for (const s of l.skills) { if (s.type === 'ex') exSet.add(s.startFrame) }
    }
    if (exSet.has(totalFrames)) return false

    return true
  }, [totalFrames, ex.Duration, slotIndex, allLanes, gearLevel])

  const exPhaseAtFrame = resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, totalFrames)
  const isDeviceOnlyAllyCast =
    targetGroups.length > 0 &&
    hasAllyInteraction &&
    targetIds.length === 0 &&
    targetGroups.every((g) => {
      const entry = findTargetInPhase(selectedBossId, selectedDifficulty, exPhaseAtFrame, g.targetId)
      return Boolean(entry && (entry.faction === 'ally' || (entry.faction === 'device' && entry.eligibility.interactions.attack === 'forbidden')))
    })
  const selected = !isManualTarget || isDeviceOnlyAllyCast || (skillView?.targeting.min != null
    ? targetIds.length >= skillView.targeting.min && targetIds.length <= (skillView.targeting.max ?? Number.POSITIVE_INFINITY)
    : targetIds.length + targetSummonIds.length + targetGroups.length > 0)
  const effectiveTargetIds = (): number[] => {
    if (isDeviceOnlyAllyCast) return []
    return isManualTarget ? targetIds : rules.targeting.fixedTargetIds(targetPolicy as Exclude<SkillTargetPolicy, 'select-ally' | 'select-any'>, student.Id)
  }
  const exMaxTotalHits = skillView?.maxTargetHits ?? skillView?.targeting.max
  const targetGroupsValid = useMemo(() => {
    if (!showMultiTargetPicker || targetGroups.length === 0) return true
    return validateTargetGroups(selectedBossId, selectedDifficulty, exPhaseAtFrame, targetGroups, {
      action: 'EX',
      interaction: skillInteraction,
      interactions: skillInteractions,
      maxTotalHits: exMaxTotalHits,
    }).valid
  }, [showMultiTargetPicker, targetGroups, selectedBossId, selectedDifficulty, exPhaseAtFrame, skillInteraction, skillInteractions, exMaxTotalHits])

  const canAct = selected && isTimeValid && hasEnoughCost && targetGroupsValid
  const canDrag = selected && targetGroupsValid

  const handleAdd = () => {
    if (!canAct) return
    const resolvedIds = effectiveTargetIds()
    addSkillBlock(slotIndex, {
      type: 'ex', name: ex.Name, startFrame: totalFrames,
      studentId: student.Id,
      ...(isDeviceOnlyAllyCast ? {} : { targetId: resolvedIds[0] ?? student.Id }),
      targetIds: resolvedIds, targetSummonIds,
      ...(targetGroups.length > 0 ? { targetGroups: structuredClone(targetGroups), targetInteraction: skillInteraction, targetSelectionStatus: 'resolved' as const } : {}),
      ...(isHarunaNy && targetGroups.length > 0 && shotSplashIndices ? { shotSplashIndices: structuredClone(shotSplashIndices) } : {}),
      ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
      skillRef: { kind: 'ex' }, triggerSource: 'manual',
      skillCost: baseSkillCost, skillDuration: ex.Duration,
    })
  }

  return (
    <div className="rounded p-3 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}>
      {/* 技能图标 + 技能名 · COST 右上 */}
      <div className="flex items-start gap-2.5 mb-3">
        <SkillIcon icon={ex.Icon} bulletType={student.BulletType} size={28} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>{ex.Name}</div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-game text-base" style={{ color: 'var(--text-primary)' }}>
            COST {baseSkillCost}
          </span>
          {effectiveSkillCost !== baseSkillCost && (
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-xs font-game text-cyan-300">
              → {effectiveSkillCost}
            </span>
          )}
          <select
            value={exLevel}
            onChange={(e) => useSquadStore.getState().setSkillLevel(slotIndex, 'ex', Number(e.target.value))}
            className="text-[10px] px-1 py-0.5 rounded border"
            style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
          >
            {[1, 2, 3, 4, 5].map((l) => (
              <option key={l} value={l}>Lv.{l}</option>
            ))}
          </select>
        </div>
      </div>

      {/* 时间输入：一行 a m b s c ms / d f */}
      <div className="flex justify-center items-baseline gap-1 mb-1.5 flex-wrap text-sm font-mono">
        <input value={vMin}
          onChange={(e) => setMin(digits(e.target.value))}
          onBlur={() => setMin((v) => clamp(v, 0, 5))}
          className="w-8 text-center rounded px-0.5 py-0.5 border" style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }} />
        <span className="text-xs font-game" style={{ color: 'var(--text-muted)' }}>m</span>

        <input value={vSec}
          onChange={(e) => setSec(digits(e.target.value))}
          onBlur={() => setSec((v) => clamp(v, 0, 59))}
          className="w-8 text-center rounded px-0.5 py-0.5 border" style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }} />
        <span className="text-xs font-game" style={{ color: 'var(--text-muted)' }}>s</span>

        <input value={vMs}
          onChange={(e) => { const v = digits(e.target.value); setMs(v); syncFrameFromMs(parseInt(v) || 0) }}
          onBlur={() => setMs((v) => clamp(v, 0, 999))}
          className="w-10 text-center rounded px-0.5 py-0.5 border" style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }} />
        <span className="text-xs font-game" style={{ color: 'var(--text-muted)' }}>ms</span>

        <span className="text-xs mx-0.5" style={{ color: 'var(--text-muted)' }}>/</span>

        <input value={vFrame}
          onChange={(e) => { const v = digits(e.target.value); setFrame(v); syncMsFromFrame(parseInt(v) || 0) }}
          onBlur={() => setFrame((v) => clamp(v, 0, 29))}
          className="w-8 text-center rounded px-0.5 py-0.5 border" style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }} />
        <span className="text-xs font-game" style={{ color: 'var(--text-muted)' }}>f</span>
      </div>

      {/* 换算显示 */}
      <div className="mb-2 text-xs font-mono flex justify-center items-center gap-3">
        <span style={{ color: 'var(--text-secondary)' }}>
          {min}:{String(sec).padStart(2, '0')}.{String(msVal).padStart(3, '0')}
        </span>
        <span className="text-gray-500">=</span>
        <span style={{ color: 'var(--text-secondary)' }}>{totalFrames} {t.skill.frame}</span>
      </div>

      {/* 目标选择器 */}
      {isManualTarget ? (
        <div className="space-y-2">
          <TargetPicker options={targetOptions} selectedIds={targetIds} onChange={setTargetIds} label={t.skill.target} multiple={skillView?.targeting.max !== 1} />
          <SummonTargetPicker summons={activeSummons} selectedIds={targetSummonIds} onChange={setTargetSummonIds} />
          {showOilCrabPicker && (
            <OilCrabPartPicker
              value={crabTarget}
              onChange={setCrabTarget}
              frame={totalFrames}
              action="EX"
              studentId={student.Id}
            />
          )}
        </div>
      ) : showOilCrabPicker ? (
        <div className="space-y-1.5">
          {targetPolicy === 'mixed' && (
            <div className="flex items-center gap-2 text-xs">
              <span style={{ color: 'var(--text-muted)' }}>{t.skill.target}</span>
              <span className="font-game text-[11px] px-1.5 py-0.5 rounded" style={{ color: 'var(--ok)', background: 'color-mix(in srgb, var(--ok) 10%, transparent)' }}>
                {t.skill.target_self}
              </span>
            </div>
          )}
          <OilCrabPartPicker
            value={crabTarget}
            onChange={setCrabTarget}
            frame={totalFrames}
            action="EX"
            studentId={student.Id}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs">
          <span style={{ color: 'var(--text-muted)' }}>{t.skill.target}</span>
          <span className="font-game text-[11px] px-1.5 py-0.5 rounded" style={{ color: targetPolicy === 'boss' ? '#fff' : 'var(--ok)', background: targetPolicy === 'boss' ? 'var(--danger)' : 'color-mix(in srgb, var(--ok) 10%, transparent)' }}>
            {targetPolicy === 'self' ? t.skill.target_self : targetPolicy === 'boss' ? t.event_log.target_boss : targetPolicy === 'mixed' ? `${t.skill.target_self} / ${t.event_log.target_boss}` : '固定编队范围'}
          </span>
        </div>
      )}
      {showMultiTargetPicker && (
        <div className="mt-2 space-y-2">
          <MultiTargetGroupPicker
            bossId={selectedBossId}
            difficulty={selectedDifficulty}
            frame={totalFrames}
            action="EX"
            interaction={skillInteraction}
            interactions={skillInteractions}
            value={targetGroups}
            onChange={setTargetGroups}
            maxTotalHits={exMaxTotalHits}
          />
          {isHarunaNy && targetGroups.length > 0 && targetGroupsValid && (
            <HarunaNySplashPicker
              bossId={selectedBossId}
              difficulty={selectedDifficulty}
              phaseIndex={exPhaseAtFrame}
              groups={targetGroups}
              value={shotSplashIndices}
              onChange={setShotSplashIndices}
            />
          )}
        </div>
      )}
      {skillView?.hint && (
        <div className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
          {skillView.hint}
        </div>
      )}

      {/* 底部操作栏 */}
      <div className="flex items-center gap-2 mt-3 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{ex.Duration} {t.skill.frame}</span>
        {!isTimeValid && !isNaN(totalFrames) && (
          <span className="text-[11px] text-red-400">{t.skill.time_conflict}</span>
        )}
        {isTimeValid && !hasEnoughCost && !isNaN(totalFrames) && (
          <span className="text-[11px] text-red-400">
            {t.skill.cost_insufficient} ({formatCost(skillCost)}/{formatCost(availableCost)} COST)
          </span>
        )}
        {isTimeValid && borrowedCost > 0 && (
          <span className="text-[11px] text-amber-300">
            {t.skill.cost_overload} ({formatCost(borrowedCost)}/{borrowLimit} COST)
          </span>
        )}
        <div className="flex-1" />
        <button
          draggable={canDrag}
          onDragStart={canDrag ? (e) => {
            const resolvedIds = effectiveTargetIds()
            e.dataTransfer.setData('application/x-skill-block', JSON.stringify({
              type: 'ex', name: ex.Name, startFrame: 0,
              studentId: student.Id,
              ...(isDeviceOnlyAllyCast ? {} : { targetId: resolvedIds[0] ?? student.Id }),
              targetIds: resolvedIds, targetSummonIds,
              ...(targetGroups.length > 0 ? { targetGroups: structuredClone(targetGroups), targetInteraction: skillInteraction, targetSelectionStatus: 'resolved' as const } : {}),
              ...(isHarunaNy && targetGroups.length > 0 && shotSplashIndices ? { shotSplashIndices: structuredClone(shotSplashIndices) } : {}),
              ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
              skillRef: { kind: 'ex' }, triggerSource: 'manual', skillCost: baseSkillCost,
            }))
            e.dataTransfer.effectAllowed = 'copyMove'
          } : undefined}
          className={`text-xs px-2 py-0.5 rounded border ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-not-allowed opacity-40'}`}
          style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
        >
          {t.skill.drag}
        </button>
        <button
          onClick={handleAdd}
          disabled={!canAct}
          className={`text-xs rounded px-3 py-1 font-medium ${canAct ? 'skill-action' : 'skill-action-disabled'}`}
        >
          {t.skill.add}
        </button>
      </div>
    </div>
  )
}
