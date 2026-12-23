import { create } from 'zustand'
import type { NsSchedulingConfig } from '../engine'
import { rules } from '../domain/rules/GameRules'
import { useSquadStore } from './useSquadStore'

const LS_KEY = 'abi-ns-scheduling'
type NsMode = NsSchedulingConfig['nsModes'][number]

export function defaultNsScheduling(slotCount: number): NsSchedulingConfig {
  return { enabled: false, ruleVersion: rules.nsScheduling.version, nsModes: Array(slotCount).fill('manual') }
}

/** Keeps a local preference usable while never making an empty slot automatic. */
export function alignNsScheduling(config: NsSchedulingConfig, studentIds: readonly (number | null)[]): NsSchedulingConfig {
  const validIds = new Set(studentIds.filter((id): id is number => id != null))
  const nsTargets = config.nsTargets
    ? studentIds.map((studentId, slot) => {
      if (studentId == null) return undefined
      const filtered = config.nsTargets?.[slot]?.filter(id => id === -1 || validIds.has(id))
      return filtered && filtered.length > 0 ? filtered : undefined
    })
    : undefined
  return {
    enabled: config.enabled,
    ruleVersion: config.ruleVersion,
    nsModes: studentIds.map((studentId, slot) => studentId == null ? 'manual' : config.nsModes[slot] ?? 'manual'),
    ...(nsTargets?.some(Boolean) ? { nsTargets } : {}),
  }
}

function load(): NsSchedulingConfig {
  try {
    const parsed = JSON.parse(localStorage.getItem(LS_KEY) ?? '') as Partial<NsSchedulingConfig>
    if (typeof parsed.enabled !== 'boolean' || ![1, rules.nsScheduling.version].includes(parsed.ruleVersion ?? -1) || !Array.isArray(parsed.nsModes)
      || parsed.nsModes.some(mode => mode !== 'manual' && mode !== 'automatic')) return defaultNsScheduling(6)
    const nsTargets = Array.isArray(parsed.nsTargets) && parsed.nsTargets.length === parsed.nsModes.length
      ? parsed.nsTargets.map(t => Array.isArray(t) && t.every(Number.isInteger) ? t : undefined)
      : undefined
    return {
      enabled: parsed.enabled,
      ruleVersion: parsed.ruleVersion!,
      nsModes: [...parsed.nsModes],
      ...(nsTargets?.some(Boolean) ? { nsTargets } : {}),
    }
  } catch { return defaultNsScheduling(6) }
}

interface NsSchedulingStore {
  config: NsSchedulingConfig
  setEnabled: (enabled: boolean) => void
  setMode: (slotIndex: number, mode: NsMode) => void
  setStudentMode: (slotIndex: number, mode: NsMode) => void
  setStudentTarget: (slotIndex: number, targetIds: number[]) => void
  clearSlot: (slotIndex: number) => void
  resize: (studentIds: readonly (number | null)[]) => void
  replaceConfig: (config: NsSchedulingConfig, studentIds: readonly (number | null)[]) => void
}

export const useNsSchedulingStore = create<NsSchedulingStore>((set) => ({
  config: load(),
  setEnabled: enabled => set(state => ({ config: { ...state.config, enabled } })),
  setMode: (slotIndex, mode) => set(state => {
    const nsModes = [...state.config.nsModes]
    nsModes[slotIndex] = mode
    return { config: { ...state.config, nsModes } }
  }),
  setStudentMode: (slotIndex, mode) => set(state => {
    // A paused imported plan must not activate other students when one opts in.
    const upgrading = mode === 'automatic' && state.config.ruleVersion !== rules.nsScheduling.version
    const slots = useSquadStore.getState().config.slots
    const nsModes = state.config.nsModes.map((value, index) => {
      if (!state.config.enabled) return 'manual'
      const slot = slots[index]
      // Upgrading must not wake a previously blocked automatic selection.
      if (upgrading && (!slot?.student || !rules.nsScheduling.eligibility(slot.student, slot.gearLevel, state.config.ruleVersion).eligible)) return 'manual'
      return value
    })
    nsModes[slotIndex] = mode
    return { config: { ...state.config, ruleVersion: upgrading ? rules.nsScheduling.version : state.config.ruleVersion, enabled: nsModes.includes('automatic'), nsModes } }
  }),
  setStudentTarget: (slotIndex, targetIds) => set(state => {
    const nsTargets = Array.from({ length: state.config.nsModes.length }, (_, i) => state.config.nsTargets?.[i])
    nsTargets[slotIndex] = targetIds.length > 0 ? [...targetIds] : undefined
    return { config: { ...state.config, ...(nsTargets.some(Boolean) ? { nsTargets } : { nsTargets: undefined }) } }
  }),
  clearSlot: slotIndex => set(state => {
    const nsModes = [...state.config.nsModes]
    nsModes[slotIndex] = 'manual'
    const nsTargets = state.config.nsTargets ? state.config.nsTargets.map((t, i) => i === slotIndex ? undefined : t) : undefined
    return { config: { ...state.config, nsModes, ...(nsTargets?.some(Boolean) ? { nsTargets } : { nsTargets: undefined }) } }
  }),
  resize: studentIds => set(state => ({ config: alignNsScheduling(state.config, studentIds) })),
  replaceConfig: (config, studentIds) => set({ config: alignNsScheduling(config, studentIds) }),
}))

useNsSchedulingStore.subscribe(state => {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state.config)) } catch { /* storage may be unavailable */ }
})
