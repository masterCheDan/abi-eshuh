/**
 * Multi-Target Plan Store (v8+ local & share-code facts).
 *
 * Stores per-plan phase starting index, strictly monotonic one-way phase transitions,
 * per-phase default focus (for AA / auto-NS), and per-cast overrides.
 * Persisted to localStorage for refresh durability and synchronized with
 * usePlanHistoryStore / usePlansStore / useSimulationStore.
 */

import { create } from 'zustand'
import type { CrabConfig } from '../domain/oilCrab'
import {
  evaluateTargetEligibility,
  findTargetInPhase,
  getBossDifficultyCatalog,
  listTeamAutoTargetCandidates,
  resolveActivePhaseStartFrame,
  resolvePhaseAtFrame,
  validateTargetGroups,
  type AutoTargetSwitchPoint,
  type PerCastTargetOverride,
  type PhaseTransitionEvent,
} from '../domain/multiTarget'

export const MULTI_TARGET_LS_KEY = 'abi-multi-target-v1'

export interface MultiTargetPlanConfig {
  startingPhaseIndex: number
  phaseTransitions: PhaseTransitionEvent[]
  phaseDefaultFocus: Record<number, string>
  autoTargetSwitches: AutoTargetSwitchPoint[]
  perCastOverrides: PerCastTargetOverride[]
  crabConfig?: CrabConfig
}

export function defaultMultiTargetPlanConfig(): MultiTargetPlanConfig {
  return {
    startingPhaseIndex: 0,
    phaseTransitions: [],
    phaseDefaultFocus: {},
    autoTargetSwitches: [],
    perCastOverrides: [],
  }
}

export function isMultiTargetConfigDefault(config: MultiTargetPlanConfig | null | undefined): boolean {
  if (!config) return true
  return (
    config.startingPhaseIndex === 0 &&
    config.phaseTransitions.length === 0 &&
    Object.keys(config.phaseDefaultFocus).length === 0 &&
    (config.autoTargetSwitches?.length ?? 0) === 0 &&
    config.perCastOverrides.length === 0
  )
}

export function sanitizeMultiTargetPlanConfig(raw: unknown): MultiTargetPlanConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaultMultiTargetPlanConfig()
  }
  const obj = raw as Record<string, unknown>
  const startingPhaseIndex =
    typeof obj.startingPhaseIndex === 'number' && Number.isInteger(obj.startingPhaseIndex) && obj.startingPhaseIndex >= 0
      ? obj.startingPhaseIndex
      : 0

  const phaseTransitions: PhaseTransitionEvent[] = []
  if (Array.isArray(obj.phaseTransitions)) {
    for (const item of obj.phaseTransitions) {
      if (!item || typeof item !== 'object') continue
      const tr = item as Record<string, unknown>
      if (
        typeof tr.toPhaseIndex === 'number' &&
        Number.isInteger(tr.toPhaseIndex) &&
        tr.toPhaseIndex >= 0 &&
        typeof tr.completeFrame === 'number' &&
        Number.isInteger(tr.completeFrame) &&
        tr.completeFrame >= 0
      ) {
        phaseTransitions.push({
          toPhaseIndex: tr.toPhaseIndex,
          completeFrame: tr.completeFrame,
        })
      }
    }
    phaseTransitions.sort((a, b) => a.completeFrame - b.completeFrame || a.toPhaseIndex - b.toPhaseIndex)
  }

  const phaseDefaultFocus: Record<number, string> = {}
  if (obj.phaseDefaultFocus && typeof obj.phaseDefaultFocus === 'object' && !Array.isArray(obj.phaseDefaultFocus)) {
    for (const [key, value] of Object.entries(obj.phaseDefaultFocus as Record<string, unknown>)) {
      const idx = Number(key)
      if (Number.isInteger(idx) && idx >= 0 && typeof value === 'string' && value.length > 0) {
        phaseDefaultFocus[idx] = value
      }
    }
  }

  const perCastOverrides: PerCastTargetOverride[] = []
  if (Array.isArray(obj.perCastOverrides)) {
    for (const item of obj.perCastOverrides) {
      if (!item || typeof item !== 'object') continue
      const ov = item as Partial<PerCastTargetOverride>
      if (
        typeof ov.castId === 'string' &&
        ov.castId.length > 0 &&
        typeof ov.studentId === 'number' &&
        Number.isInteger(ov.studentId) &&
        ov.studentId > 0 &&
        typeof ov.action === 'string' &&
        typeof ov.interaction === 'string' &&
        typeof ov.frame === 'number' &&
        Number.isInteger(ov.frame) &&
        ov.frame >= 0 &&
        typeof ov.phaseIndex === 'number' &&
        Number.isInteger(ov.phaseIndex) &&
        ov.phaseIndex >= 0 &&
        Array.isArray(ov.groups)
      ) {
        perCastOverrides.push(structuredClone(ov as PerCastTargetOverride))
      }
    }
  }

  const autoTargetSwitchesByFrame = new Map<number, string>()
  if (Array.isArray(obj.autoTargetSwitches)) {
    for (const item of obj.autoTargetSwitches) {
      if (!item || typeof item !== 'object') continue
      const sw = item as Partial<AutoTargetSwitchPoint>
      if (
        typeof sw.frame === 'number' &&
        Number.isSafeInteger(sw.frame) &&
        sw.frame >= 0 &&
        typeof sw.targetId === 'string' &&
        sw.targetId.length > 0
      ) {
        autoTargetSwitchesByFrame.set(sw.frame, sw.targetId)
      }
    }
  }
  const autoTargetSwitches: AutoTargetSwitchPoint[] = [...autoTargetSwitchesByFrame.entries()]
    .map(([frame, targetId]) => ({ frame, targetId }))
    .sort((a, b) => a.frame - b.frame)

  return {
    startingPhaseIndex,
    phaseTransitions,
    phaseDefaultFocus,
    autoTargetSwitches,
    perCastOverrides,
  }
}

function loadFromStorage(): MultiTargetPlanConfig {
  try {
    if (typeof localStorage === 'undefined') return defaultMultiTargetPlanConfig()
    const raw = localStorage.getItem(MULTI_TARGET_LS_KEY)
    if (!raw) return defaultMultiTargetPlanConfig()
    return sanitizeMultiTargetPlanConfig(JSON.parse(raw))
  } catch {
    return defaultMultiTargetPlanConfig()
  }
}

function saveToStorage(config: MultiTargetPlanConfig): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(MULTI_TARGET_LS_KEY, JSON.stringify(config))
  } catch {
    // storage may be unavailable
  }
}

interface MultiTargetStoreState {
  config: MultiTargetPlanConfig
  importNotices: string[]
  replace: (config: MultiTargetPlanConfig, notices?: string[]) => void
  reset: () => void
  setStartingPhaseIndex: (phaseIndex: number) => void
  setPhaseTransitions: (transitions: PhaseTransitionEvent[]) => void
  upsertPhaseTransition: (toPhaseIndex: number, completeFrame: number) => void
  removePhaseTransition: (toPhaseIndex: number) => void
  setPhaseDefaultFocus: (phaseIndex: number, targetId: string | undefined) => void
  upsertAutoTargetSwitch: (point: AutoTargetSwitchPoint, replaceFrame?: number) => void
  removeAutoTargetSwitch: (frame: number) => void
  reconcileAutoTargetSwitches: (bossId: number, difficulty: number, totalFrames?: number) => void
  upsertPerCastOverride: (override: PerCastTargetOverride) => void
  removePerCastOverride: (castId: string) => void
  clearPerCastOverrides: () => void
  reconcilePerCastOverrides: (bossId: number, difficulty: number) => void
  pruneForCatalog: (bossId: number, difficulty: number) => void
  clearImportNotices: () => void
}

export const useMultiTargetStore = create<MultiTargetStoreState>((set) => ({
  config: loadFromStorage(),
  importNotices: [],

  replace: (config, notices = []) =>
    set({
      config: sanitizeMultiTargetPlanConfig(config),
      importNotices: [...notices],
    }),

  reset: () =>
    set({
      config: defaultMultiTargetPlanConfig(),
      importNotices: [],
    }),

  setStartingPhaseIndex: (phaseIndex) =>
    set((state) => {
      const safe = Math.max(0, Math.trunc(phaseIndex))
      const filtered = state.config.phaseTransitions.filter((tr) => tr.toPhaseIndex > safe)
      return {
        config: {
          ...state.config,
          startingPhaseIndex: safe,
          phaseTransitions: filtered,
        },
      }
    }),

  setPhaseTransitions: (transitions) =>
    set((state) => ({
      config: {
        ...state.config,
        phaseTransitions: [...transitions].sort((a, b) => a.completeFrame - b.completeFrame || a.toPhaseIndex - b.toPhaseIndex),
      },
    })),

  upsertPhaseTransition: (toPhaseIndex, completeFrame) =>
    set((state) => {
      const safePhase = Math.max(1, Math.trunc(toPhaseIndex))
      const safeFrame = Math.max(0, Math.trunc(completeFrame))
      const without = state.config.phaseTransitions.filter((tr) => tr.toPhaseIndex !== safePhase)
      const next = [...without, { toPhaseIndex: safePhase, completeFrame: safeFrame }].sort(
        (a, b) => a.completeFrame - b.completeFrame || a.toPhaseIndex - b.toPhaseIndex,
      )
      return {
        config: {
          ...state.config,
          phaseTransitions: next,
        },
      }
    }),

  removePhaseTransition: (toPhaseIndex) =>
    set((state) => ({
      config: {
        ...state.config,
        phaseTransitions: state.config.phaseTransitions.filter((tr) => tr.toPhaseIndex !== toPhaseIndex),
      },
    })),

  setPhaseDefaultFocus: (phaseIndex, targetId) =>
    set((state) => {
      const next = { ...state.config.phaseDefaultFocus }
      if (!targetId) delete next[phaseIndex]
      else next[phaseIndex] = targetId
      return {
        config: {
          ...state.config,
          phaseDefaultFocus: next,
        },
      }
    }),

  upsertAutoTargetSwitch: (point, replaceFrame) =>
    set((state) => {
      const safeFrame = Math.max(0, Math.trunc(point.frame))
      if (!point.targetId) return state
      const filtered = state.config.autoTargetSwitches.filter(
        (sw) => sw.frame !== safeFrame && (replaceFrame === undefined || sw.frame !== replaceFrame),
      )
      const next = [...filtered, { frame: safeFrame, targetId: point.targetId }].sort(
        (a, b) => a.frame - b.frame,
      )
      return {
        config: {
          ...state.config,
          autoTargetSwitches: next,
        },
      }
    }),

  removeAutoTargetSwitch: (frame) =>
    set((state) => ({
      config: {
        ...state.config,
        autoTargetSwitches: state.config.autoTargetSwitches.filter((sw) => sw.frame !== frame),
      },
    })),

  reconcileAutoTargetSwitches: (bossId, difficulty, totalFrames) =>
    set((state) => {
      if (state.config.autoTargetSwitches.length === 0) return state
      const catalog = getBossDifficultyCatalog(bossId, difficulty)
      if (!catalog) {
        return {
          config: {
            ...state.config,
            autoTargetSwitches: [],
          },
        }
      }
      const next = state.config.autoTargetSwitches.filter((sw) => {
        if (totalFrames !== undefined && sw.frame > totalFrames) return false
        const phase = resolvePhaseAtFrame(
          state.config.startingPhaseIndex,
          state.config.phaseTransitions,
          sw.frame,
        )
        const phaseStartFrame = resolveActivePhaseStartFrame(
          state.config.startingPhaseIndex,
          state.config.phaseTransitions,
          phase,
        )
        if (sw.frame <= phaseStartFrame) return false
        const legalCandidates = listTeamAutoTargetCandidates(bossId, difficulty, phase)
        if (legalCandidates.length <= 1) return false
        const entry = findTargetInPhase(bossId, difficulty, phase, sw.targetId)
        if (!entry) return false
        return evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true }).autoSelectable
      })
      if (next.length === state.config.autoTargetSwitches.length) return state
      return {
        config: {
          ...state.config,
          autoTargetSwitches: next,
        },
      }
    }),

  upsertPerCastOverride: (override) =>
    set((state) => {
      const next = state.config.perCastOverrides.filter((ov) => ov.castId !== override.castId)
      next.push(structuredClone(override))
      return {
        config: {
          ...state.config,
          perCastOverrides: next,
        },
      }
    }),

  removePerCastOverride: (castId) =>
    set((state) => ({
      config: {
        ...state.config,
        perCastOverrides: state.config.perCastOverrides.filter((ov) => ov.castId !== castId),
      },
    })),

  clearPerCastOverrides: () =>
    set((state) => {
      if (state.config.perCastOverrides.length === 0) return state
      return {
        config: {
          ...state.config,
          perCastOverrides: [],
        },
      }
    }),

  reconcilePerCastOverrides: (bossId, difficulty) =>
    set((state) => {
      if (state.config.perCastOverrides.length === 0) return state
      const catalog = getBossDifficultyCatalog(bossId, difficulty)
      if (!catalog) {
        return {
          config: {
            ...state.config,
            perCastOverrides: [],
          },
        }
      }
      const next = state.config.perCastOverrides.filter((ov) => {
        const expectedPhase = resolvePhaseAtFrame(
          state.config.startingPhaseIndex,
          state.config.phaseTransitions,
          ov.frame,
        )
        if (ov.phaseIndex !== expectedPhase) return false
        const check = validateTargetGroups(bossId, difficulty, expectedPhase, ov.groups, {
          action: ov.action,
          interaction: ov.interaction,
        })
        return check.valid
      })
      if (next.length === state.config.perCastOverrides.length) return state
      return {
        config: {
          ...state.config,
          perCastOverrides: next,
        },
      }
    }),

  pruneForCatalog: (bossId, difficulty) =>
    set((state) => {
      const catalog = getBossDifficultyCatalog(bossId, difficulty)
      if (!catalog) {
        return { config: defaultMultiTargetPlanConfig(), importNotices: [] }
      }
      const maxPhase = Math.max(0, catalog.phases.length - 1)
      const startingPhaseIndex = Math.min(state.config.startingPhaseIndex, maxPhase)
      const phaseTransitions = state.config.phaseTransitions.filter(
        (tr) => tr.toPhaseIndex > startingPhaseIndex && tr.toPhaseIndex <= maxPhase,
      )
      const phaseDefaultFocus: Record<number, string> = {}
      for (const [key, targetId] of Object.entries(state.config.phaseDefaultFocus)) {
        const phaseIdx = Number(key)
        if (Number.isInteger(phaseIdx) && phaseIdx >= 0 && phaseIdx <= maxPhase) {
          const entry = findTargetInPhase(bossId, difficulty, phaseIdx, targetId)
          if (entry && evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true }).autoSelectable) {
            phaseDefaultFocus[phaseIdx] = targetId
          }
        }
      }
      const autoTargetSwitches = state.config.autoTargetSwitches.filter((sw) => {
        const phaseIdx = resolvePhaseAtFrame(startingPhaseIndex, phaseTransitions, sw.frame)
        const phaseStartFrame = resolveActivePhaseStartFrame(startingPhaseIndex, phaseTransitions, phaseIdx)
        if (sw.frame <= phaseStartFrame) return false
        const legalCandidates = listTeamAutoTargetCandidates(bossId, difficulty, phaseIdx)
        if (legalCandidates.length <= 1) return false
        const entry = findTargetInPhase(bossId, difficulty, phaseIdx, sw.targetId)
        return Boolean(
          entry &&
          evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true }).autoSelectable,
        )
      })
      const perCastOverrides = state.config.perCastOverrides.filter(
        (ov) =>
          ov.phaseIndex >= 0 &&
          ov.phaseIndex <= maxPhase &&
          ov.groups.every((g) => Boolean(findTargetInPhase(bossId, difficulty, ov.phaseIndex, g.targetId))),
      )
      return {
        config: {
          ...state.config,
          startingPhaseIndex,
          phaseTransitions,
          phaseDefaultFocus,
          autoTargetSwitches,
          perCastOverrides,
        },
      }
    }),

  clearImportNotices: () => set({ importNotices: [] }),
}))

useMultiTargetStore.subscribe(({ config }) => {
  saveToStorage(config)
})
