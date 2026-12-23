import { useTimelineStore } from './useTimelineStore'
import { useSquadStore } from './useSquadStore'
import { useBossStore } from './useBossStore'
import { durationFrames, exportPlanSnapshot } from '../utils/planTransfer'
import { alignNsScheduling, defaultNsScheduling, useNsSchedulingStore } from './useNsSchedulingStore'
import { useDamageStore } from './useDamageStore'
import { useMultiTargetStore } from './useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, isOilCrabConfigEmpty, useOilCrabStore } from './useOilCrabStore'
import { defaultDamageConfig } from '../domain/damage'
import { inferSkillInteractions, resolvePhaseAtFrame, resolveSkillMaxTotalHits, validateTargetGroups, type SkillActionKind } from '../domain/multiTarget'
import { resolveSkill } from '../engine/system/SkillResolver'
import type { SquadSlot } from '../types/squad'
import type { NsSuggestion, StudentLane } from '../types/timeline'

/** Serialized plan facts only (never derived simulation results). */
export interface PlanSnapshotRecord {
  code: string
  frameLimit: number | null
  /** Preserved locally so pending NS suggestions are never silently dropped on switch/reload/undo. */
  suggestions?: NsSuggestion[]
}

export type CapturePlanResult =
  | { ok: true; record: PlanSnapshotRecord }
  | { ok: false; error: string }

export function currentPlanSnapshot() {
  const timeline = useTimelineStore.getState(), squad = useSquadStore.getState(), boss = useBossStore.getState()
  const baseMt = useMultiTargetStore.getState().config
  const crabCfg = boss.selectedBossId === OIL_CRAB_BOSS_ID
    ? useOilCrabStore.getState().getConfig(boss.selectedDifficulty)
    : undefined
  const multiTarget = crabCfg && !isOilCrabConfigEmpty(crabCfg)
    ? { ...baseMt, crabConfig: crabCfg }
    : baseMt
  // 防御性清理：若已放事件携带与当前 Boss/难度/阶段冲突的旧 targetGroups，导出前转为 pending_selection，绝不生成无法再导入的分享码
  const safeLanes: StudentLane[] =
    boss.selectedBossId > 0 && boss.selectedBossId !== OIL_CRAB_BOSS_ID
      ? timeline.lanes.map((lane) => ({
          ...lane,
          skills: lane.skills.map((skill) => {
            if (!skill.targetGroups || skill.targetGroups.length === 0) return skill
            const phase = resolvePhaseAtFrame(
              multiTarget.startingPhaseIndex,
              multiTarget.phaseTransitions,
              skill.startFrame,
            )
            const action: SkillActionKind = skill.type === 'ex' ? 'EX' : skill.type === 'ns' ? 'NS' : 'SS'
            const skillRef = skill.skillRef ?? { kind: skill.type === 'ex' ? 'ex' as const : skill.type === 'ns' ? 'public' as const : 'extra_passive' as const }
            const maxTotalHits = resolveSkillMaxTotalHits(lane.student, skillRef)
            const resolvedEffects = lane.student ? resolveSkill(lane.student, skillRef)?.effects : undefined
            const check = validateTargetGroups(
              boss.selectedBossId,
              boss.selectedDifficulty,
              phase,
              skill.targetGroups,
              {
                action,
                interaction: skill.targetInteraction ?? 'attack',
                ...(resolvedEffects ? { interactions: inferSkillInteractions(resolvedEffects) } : {}),
                maxTotalHits,
              },
            )
            if (check.valid) return skill
            return {
              ...skill,
              targetGroups: undefined,
              shotSplashIndices: undefined,
              targetSelectionStatus: 'pending_selection' as const,
              targetSelectionReason: '原目标在当前战斗/阶段已失效，请重选目标',
            }
          }),
        }))
      : timeline.lanes
  return { lanes: safeLanes, slots: squad.config.slots, deckOrder: squad.deckOrder, pendingSuggestions: timeline.suggestions.length,
    nsScheduling: alignNsScheduling(useNsSchedulingStore.getState().config, timeline.lanes.map(lane => lane.student?.Id ?? null)),
    multiTarget,
    env: { damage: useDamageStore.getState().config, bossId: boss.selectedBossId, difficulty: boss.selectedDifficulty, armorType: boss.selectedArmorType, terrain: ['Street', 'Outdoor', 'Indoor'].indexOf(boss.selectedTerrain), maxFrame: timeline.frameLimit ?? durationFrames(boss.bosses, boss.selectedBossId, boss.selectedDifficulty) } }
}

export function isSamePlanRecord(a: PlanSnapshotRecord | null, b: PlanSnapshotRecord | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.code !== b.code || a.frameLimit !== b.frameLimit) return false
  const aSugg = a.suggestions ?? []
  const bSugg = b.suggestions ?? []
  if (aSugg.length !== bSugg.length) return false
  if (aSugg.length === 0) return true
  return JSON.stringify(aSugg) === JSON.stringify(bSugg)
}

/**
 * Captures the current live stores without silently repairing or mutating invalid facts.
 * Returns `{ ok: false, error }` when encoding fails so callers can alert the user and preserve raw facts.
 */
export function captureCurrentPlanRecord(): CapturePlanResult {
  const snapshot = currentPlanSnapshot()
  const timeline = useTimelineStore.getState()
  try {
    const { code } = exportPlanSnapshot({ ...snapshot, pendingSuggestions: 0 })
    const suggestions = timeline.suggestions.length > 0 ? structuredClone(timeline.suggestions) : undefined
    return {
      ok: true,
      record: {
        code,
        frameLimit: timeline.frameLimit,
        ...(suggestions ? { suggestions } : {}),
      },
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : '当前排轴无法序列化保存',
    }
  }
}

export function tryCaptureCurrentPlanRecord(): PlanSnapshotRecord | null {
  const captured = captureCurrentPlanRecord()
  return captured.ok ? captured.record : null
}

export function createEmptyPlanRecord(): PlanSnapshotRecord {
  const slots: SquadSlot[] = [
    ...Array.from({ length: 4 }, (_, i): SquadSlot => ({
      index: i,
      slotType: 'Main',
      label: `STRIKER ${i + 1}`,
      student: null,
      locked: false,
      exLevel: 5,
      nsLevel: 10,
      ssLevel: 10,
      starLevel: 0,
      uniqueWeaponLevel: 0,
      gearLevel: 1,
    })),
    ...Array.from({ length: 2 }, (_, i): SquadSlot => ({
      index: 4 + i,
      slotType: 'Support',
      label: `SPECIAL ${i + 1}`,
      student: null,
      locked: false,
      exLevel: 5,
      nsLevel: 10,
      ssLevel: 10,
      starLevel: 0,
      uniqueWeaponLevel: 0,
      gearLevel: 1,
    })),
  ]
  const lanes: StudentLane[] = slots.map((slot) => ({
    slotIndex: slot.index,
    label: slot.label,
    student: null,
    studentId: null,
    skills: [],
  }))
  return {
    code: exportPlanSnapshot({
      lanes,
      slots,
      deckOrder: null,
      pendingSuggestions: 0,
      nsScheduling: defaultNsScheduling(6),
      env: {
        bossId: 0,
        difficulty: 4,
        armorType: 'HeavyArmor',
        terrain: 0,
        maxFrame: 5400,
        damage: defaultDamageConfig(),
      },
    }).code,
    frameLimit: null,
  }
}
