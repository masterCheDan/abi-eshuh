import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'
import { useBossStore } from './useBossStore'
import { simulationTransaction } from './simulationTransaction'
import { useNsSchedulingStore } from './useNsSchedulingStore'
import { preparePlanImport, type PreparedPlan } from '../utils/planTransfer'
import { decodeShareCode } from '../utils/shareCode'
import type { Student } from '../types/student'
import type { NsSuggestion } from '../types/timeline'
import { useDamageStore } from './useDamageStore'
import { useMultiTargetStore } from './useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from './useOilCrabStore'
import { defaultDamageConfig } from '../domain/damage'

export interface ApplyPlanOptions {
  frameLimit?: number | null
  suggestions?: NsSuggestion[]
}

export function applyPreparedPlanToStores(
  plan: PreparedPlan,
  options?: ApplyPlanOptions,
): void {
  simulationTransaction(() => {
    const squad = useSquadStore.getState()
    squad.replaceAllSlots(plan.slots)
    squad.setDeckOrder(plan.deckOrder.length ? plan.deckOrder : null)
    const boss = useBossStore.getState()
    boss.selectBoss(plan.env.bossId)
    boss.selectDifficulty(plan.env.difficulty)
    boss.selectArmorType(plan.env.armorType as Parameters<typeof boss.selectArmorType>[0])
    boss.selectTerrain((['Street', 'Outdoor', 'Indoor'] as const)[plan.env.terrain])
    const frameLimit = options && 'frameLimit' in options ? (options.frameLimit ?? null) : plan.env.maxFrame
    if (plan.env.bossId === OIL_CRAB_BOSS_ID) {
      const p2FromCrab = plan.multiTarget.crabConfig?.p2Frame
      const p2FromMt = plan.multiTarget.phaseTransitions.find((tr) => tr.toPhaseIndex === 1)?.completeFrame
      const effectiveP2 = p2FromCrab ?? p2FromMt
      const syncedMultiTarget = {
        ...plan.multiTarget,
        startingPhaseIndex: 0,
        phaseTransitions: effectiveP2 !== undefined ? [{ toPhaseIndex: 1, completeFrame: effectiveP2 }] : [],
      }
      const syncedCrabConfig =
        effectiveP2 !== undefined && p2FromCrab === undefined
          ? { ...(plan.multiTarget.crabConfig ?? {}), p2Frame: effectiveP2 }
          : plan.multiTarget.crabConfig
      useMultiTargetStore.getState().replace(syncedMultiTarget, plan.warnings)
      // Cross-device import: replace/clear local Oil Crab calibration so stale local state never leaks in
      useOilCrabStore.getState().replaceDifficultyConfig(plan.env.difficulty, syncedCrabConfig)
    } else {
      useMultiTargetStore.getState().replace(plan.multiTarget, plan.warnings)
    }
    useTimelineStore.getState().setTotalFrames(frameLimit)
    useTimelineStore.getState().replaceAllLanes(plan.lanes)
    useTimelineStore.getState().replaceSuggestions(options?.suggestions ? structuredClone(options.suggestions) : [])
    useNsSchedulingStore.getState().replaceConfig(plan.nsScheduling, plan.lanes.map(lane => lane.student?.Id ?? null))
    useDamageStore.getState().replace(plan.env.damage ?? defaultDamageConfig())
  })
}

export function importPlanIntoStores(decoded: { version: string; data: unknown }, students: ReadonlyMap<number, Student>) {
  const result = preparePlanImport(decoded, students, useBossStore.getState().bosses)
  if ('error' in result) return result
  applyPreparedPlanToStores(result.plan)
  return result
}

export function restorePlanCodeIntoStores(
  code: string,
  students: ReadonlyMap<number, Student>,
  options?: ApplyPlanOptions,
): { plan: PreparedPlan } | { error: string } {
  const decoded = decodeShareCode(code)
  if (!decoded) return { error: '方案数据损坏或版本不受支持' }
  const result = preparePlanImport(decoded, students, useBossStore.getState().bosses)
  if ('error' in result) return result
  applyPreparedPlanToStores(result.plan, options)
  return result
}
