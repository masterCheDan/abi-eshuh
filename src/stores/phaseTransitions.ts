/**
 * Unified Phase Transition Orchestration Layer.
 *
 * Single mutation path shared by:
 * - Timeline top "Adjust Transitions" button & PhaseTransitionDialog
 * - Left sidebar PhaseTargetPanel
 * - Left sidebar OilCrabPanel (Boss 14 p2Frame sync)
 *
 * Guarantees:
 * - Real multi-phase detection strictly follows `multiTarget` catalog (not raw DifficultyStats.phases).
 * - Strict range [0, totalFrames] and forward-order validation before mutating.
 * - Oil Crab (Boss 14) uses its existing `p2Frame` in `useOilCrabStore` and stays synced with `useMultiTargetStore`.
 * - Every transition add / edit / delete runs inside `simulationTransaction`, revalidating
 *   timeline skill `targetGroups` (invalid -> `pending_selection`, never silently switched)
 *   and `perCastOverrides` so undo/redo, refresh, v8 share codes, and plan switching stay atomic and valid.
 */

import {
  getBossDifficultyCatalog,
  validatePhaseTransitions,
  type PhaseTransitionEvent,
} from '../domain/multiTarget'
import type { CrabConfig } from '../domain/oilCrab'
import { simulationTransaction } from './simulationTransaction'
import { useMultiTargetStore, type MultiTargetPlanConfig } from './useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from './useOilCrabStore'
import { useTimelineStore } from './useTimelineStore'

export interface EffectivePhaseTransitions {
  startingPhaseIndex: number
  phaseTransitions: PhaseTransitionEvent[]
  /** Oil Crab only: optional transition-start frame prior to p2Frame. */
  oilCrabTransitionStart?: number
}

export type PhaseTransitionValidationError =
  | { code: 'not_multi_phase' }
  | { code: 'invalid_frame'; frame: number }
  | { code: 'out_of_range'; frame: number; totalFrames: number }
  | { code: 'invalid_order'; detail: string }
  | { code: 'transition_start_out_of_range'; minCompleteFrame: number; durationFrames: number }

/**
 * When Oil Crab already has `transitionStart`, editing only `p2Frame` from the timeline
 * shifts `transitionStart` to preserve the existing transition duration (`p2Frame - transitionStart`).
 * If shifting would make `transitionStart < 0` (or `<= existing transitionStart` when no prior p2Frame),
 * returns an error instead of silently clearing `transitionStart`.
 */
export function resolveShiftedOilCrabTransitionStart(
  existing: CrabConfig,
  newP2Frame: number,
): { ok: true; transitionStart: number | undefined } | { ok: false; error: PhaseTransitionValidationError } {
  if (existing.transitionStart === undefined) {
    return { ok: true, transitionStart: undefined }
  }
  if (existing.p2Frame !== undefined && existing.p2Frame > existing.transitionStart) {
    const durationFrames = existing.p2Frame - existing.transitionStart
    const shiftedStart = newP2Frame - durationFrames
    if (shiftedStart < 0) {
      return {
        ok: false,
        error: {
          code: 'transition_start_out_of_range',
          minCompleteFrame: durationFrames,
          durationFrames,
        },
      }
    }
    return { ok: true, transitionStart: shiftedStart }
  }
  if (newP2Frame <= existing.transitionStart) {
    return {
      ok: false,
      error: {
        code: 'transition_start_out_of_range',
        minCompleteFrame: existing.transitionStart + 1,
        durationFrames: 0,
      },
    }
  }
  return { ok: true, transitionStart: existing.transitionStart }
}

/**
 * Returns true iff the boss+difficulty has >1 real phase in the `multiTarget` catalog.
 * Single-phase bosses (e.g. Binah, Hieronymus, Perorodzilla, Kurokage) return false.
 */
export function isMultiPhaseBoss(bossId: number, difficulty: number): boolean {
  const catalog = getBossDifficultyCatalog(bossId, difficulty)
  return Boolean(catalog && catalog.phases.length > 1)
}

/**
 * Reads the canonical phase transition state for the active boss+difficulty.
 * - Boss 14 (Oil Crab): derives from `useOilCrabStore` (`p2Frame` / `transitionStart`).
 * - All other bosses: derives from `useMultiTargetStore`.
 */
export function getEffectivePhaseTransitions(
  bossId: number,
  difficulty: number,
  mtConfig: MultiTargetPlanConfig = useMultiTargetStore.getState().config,
  oilCrabConfig?: CrabConfig | null,
): EffectivePhaseTransitions {
  if (bossId === OIL_CRAB_BOSS_ID) {
    const cfg = oilCrabConfig ?? useOilCrabStore.getState().getConfig(difficulty)
    return {
      startingPhaseIndex: 0,
      phaseTransitions: cfg.p2Frame !== undefined ? [{ toPhaseIndex: 1, completeFrame: cfg.p2Frame }] : [],
      ...(cfg.transitionStart !== undefined ? { oilCrabTransitionStart: cfg.transitionStart } : {}),
    }
  }
  return {
    startingPhaseIndex: mtConfig.startingPhaseIndex,
    phaseTransitions: mtConfig.phaseTransitions,
  }
}

/**
 * Validates a candidate set of phase transitions against real catalog phase count,
 * frame bounds `[0, totalFrames]`, and strict forward order (phase index & frame).
 */
export function validatePhaseTransitionList(params: {
  bossId: number
  difficulty: number
  totalFrames: number
  startingPhaseIndex: number
  transitions: readonly PhaseTransitionEvent[]
}): PhaseTransitionValidationError | null {
  const catalog = getBossDifficultyCatalog(params.bossId, params.difficulty)
  if (!catalog || catalog.phases.length <= 1) {
    return { code: 'not_multi_phase' }
  }
  const safeMax = Math.max(0, Math.round(params.totalFrames))
  for (const tr of params.transitions) {
    if (!Number.isSafeInteger(tr.completeFrame) || tr.completeFrame < 0) {
      return { code: 'invalid_frame', frame: tr.completeFrame }
    }
    if (tr.completeFrame > safeMax) {
      return { code: 'out_of_range', frame: tr.completeFrame, totalFrames: safeMax }
    }
  }

  // Sort by toPhaseIndex first so order violations (earlier phase having >= later phase frame) are caught explicitly.
  const orderedByPhase = [...params.transitions].sort((a, b) => a.toPhaseIndex - b.toPhaseIndex)
  const issues = validatePhaseTransitions(catalog.phases.length, params.startingPhaseIndex, orderedByPhase)
  const firstErr = issues.find((i) => i.severity === 'error')
  if (firstErr) {
    return { code: 'invalid_order', detail: firstErr.message }
  }
  return null
}

/**
 * Atomically applies a validated phase transition update inside `simulationTransaction`,
 * synchronizing Oil Crab `p2Frame` when applicable and revalidating timeline targetGroups
 * and perCastOverrides (never silently switching invalidated targets).
 */
export function applyPhaseTransitionUpdate(params: {
  bossId: number
  difficulty: number
  startingPhaseIndex?: number
  phaseTransitions: readonly PhaseTransitionEvent[]
  /** Oil Crab only: explicit transitionStart override (`null` clears it; `undefined` preserves if still < p2Frame). */
  oilCrabTransitionStart?: number | null
}): void {
  const { bossId, difficulty } = params
  const sorted = [...params.phaseTransitions].sort(
    (a, b) => a.toPhaseIndex - b.toPhaseIndex || a.completeFrame - b.completeFrame,
  )

  simulationTransaction(() => {
    const mtStore = useMultiTargetStore.getState()
    const timelineStore = useTimelineStore.getState()

    if (bossId === OIL_CRAB_BOSS_ID) {
      const p2 = sorted.find((tr) => tr.toPhaseIndex === 1)?.completeFrame
      const existingCfg = useOilCrabStore.getState().getConfig(difficulty)
      let nextTransStart: number | undefined
      if (params.oilCrabTransitionStart !== undefined) {
        nextTransStart = params.oilCrabTransitionStart ?? undefined
      } else if (p2 !== undefined) {
        const shifted = resolveShiftedOilCrabTransitionStart(existingCfg, p2)
        nextTransStart = shifted.ok ? shifted.transitionStart : existingCfg.transitionStart
      } else {
        nextTransStart = undefined
      }

      useOilCrabStore.getState().setPhaseTiming(difficulty, p2, nextTransStart)
      if (mtStore.config.startingPhaseIndex !== 0) {
        mtStore.setStartingPhaseIndex(0)
      }
      const nextTransitions = p2 !== undefined ? [{ toPhaseIndex: 1, completeFrame: p2 }] : []
      mtStore.setPhaseTransitions(nextTransitions)
      mtStore.reconcileAutoTargetSwitches(bossId, difficulty)
      mtStore.reconcilePerCastOverrides(bossId, difficulty)
      timelineStore.reconcileTargetGroupsForBoss(bossId, difficulty, 0, nextTransitions)
      return
    }

    const nextStartingPhase = params.startingPhaseIndex ?? mtStore.config.startingPhaseIndex
    if (params.startingPhaseIndex !== undefined && params.startingPhaseIndex !== mtStore.config.startingPhaseIndex) {
      mtStore.setStartingPhaseIndex(params.startingPhaseIndex)
    }
    const filtered = sorted.filter((tr) => tr.toPhaseIndex > nextStartingPhase)
    mtStore.setPhaseTransitions(filtered)
    mtStore.reconcileAutoTargetSwitches(bossId, difficulty)
    mtStore.reconcilePerCastOverrides(bossId, difficulty)
    timelineStore.reconcileTargetGroupsForBoss(bossId, difficulty, nextStartingPhase, filtered)
  })
}

export function upsertBossPhaseTransition(params: {
  bossId: number
  difficulty: number
  totalFrames: number
  toPhaseIndex: number
  completeFrame: number
}): PhaseTransitionValidationError | null {
  const effective = getEffectivePhaseTransitions(params.bossId, params.difficulty)
  const candidate = [
    ...effective.phaseTransitions.filter((tr) => tr.toPhaseIndex !== params.toPhaseIndex),
    { toPhaseIndex: params.toPhaseIndex, completeFrame: params.completeFrame },
  ].sort((a, b) => a.toPhaseIndex - b.toPhaseIndex)

  const err = validatePhaseTransitionList({
    bossId: params.bossId,
    difficulty: params.difficulty,
    totalFrames: params.totalFrames,
    startingPhaseIndex: effective.startingPhaseIndex,
    transitions: candidate,
  })
  if (err) return err

  let oilCrabTransitionStart: number | null | undefined
  if (params.bossId === OIL_CRAB_BOSS_ID && params.toPhaseIndex === 1) {
    const existingCfg = useOilCrabStore.getState().getConfig(params.difficulty)
    const shifted = resolveShiftedOilCrabTransitionStart(existingCfg, params.completeFrame)
    if (!shifted.ok) return shifted.error
    oilCrabTransitionStart = shifted.transitionStart ?? null
  }

  applyPhaseTransitionUpdate({
    bossId: params.bossId,
    difficulty: params.difficulty,
    startingPhaseIndex: effective.startingPhaseIndex,
    phaseTransitions: candidate,
    ...(oilCrabTransitionStart !== undefined ? { oilCrabTransitionStart } : {}),
  })
  return null
}

export function removeBossPhaseTransition(params: {
  bossId: number
  difficulty: number
  toPhaseIndex: number
}): void {
  const effective = getEffectivePhaseTransitions(params.bossId, params.difficulty)
  const remaining = effective.phaseTransitions.filter((tr) => tr.toPhaseIndex !== params.toPhaseIndex)
  applyPhaseTransitionUpdate({
    bossId: params.bossId,
    difficulty: params.difficulty,
    startingPhaseIndex: effective.startingPhaseIndex,
    phaseTransitions: remaining,
    ...(params.bossId === OIL_CRAB_BOSS_ID && params.toPhaseIndex === 1
      ? { oilCrabTransitionStart: null }
      : {}),
  })
}

export function setBossStartingPhase(params: {
  bossId: number
  difficulty: number
  startingPhaseIndex: number
}): void {
  if (params.bossId === OIL_CRAB_BOSS_ID) return
  const effective = getEffectivePhaseTransitions(params.bossId, params.difficulty)
  const filtered = effective.phaseTransitions.filter((tr) => tr.toPhaseIndex > params.startingPhaseIndex)
  applyPhaseTransitionUpdate({
    bossId: params.bossId,
    difficulty: params.difficulty,
    startingPhaseIndex: params.startingPhaseIndex,
    phaseTransitions: filtered,
  })
}

/** Synced Oil Crab phase timing setter for OilCrabPanel (keeps p2Frame & multiTarget aligned). */
export function setOilCrabPhaseTimingSynced(
  difficulty: number,
  p2Frame?: number,
  transitionStart?: number,
): void {
  applyPhaseTransitionUpdate({
    bossId: OIL_CRAB_BOSS_ID,
    difficulty,
    startingPhaseIndex: 0,
    phaseTransitions: p2Frame !== undefined ? [{ toPhaseIndex: 1, completeFrame: p2Frame }] : [],
    oilCrabTransitionStart: transitionStart ?? null,
  })
}

/** Synced Oil Crab difficulty reset for OilCrabPanel. */
export function resetOilCrabDifficultySynced(difficulty: number): void {
  simulationTransaction(() => {
    useOilCrabStore.getState().resetDifficulty(difficulty)
    const mtStore = useMultiTargetStore.getState()
    if (mtStore.config.phaseTransitions.length > 0) {
      mtStore.setPhaseTransitions([])
    }
    mtStore.reconcilePerCastOverrides(OIL_CRAB_BOSS_ID, difficulty)
    useTimelineStore.getState().reconcileTargetGroupsForBoss(OIL_CRAB_BOSS_ID, difficulty, 0, [])
  })
}
