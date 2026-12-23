import { create } from 'zustand'
import {
  defaultDamageConfig,
  defaultDamageProbability,
  defaultDamageStats,
  defaultDamageTimeWindow,
  defaultStudentGrowth,
  isDamageConfig,
} from '../domain/damage'
import { resolveEffectiveStudentGrowth } from '../domain/characterStats'
import type {
  DamageConfig,
  DamageProbabilityConfig,
  DamageScopeMode,
  DamageStudentStats,
  DamageTimeWindowConfig,
  StudentGrowthConfig,
} from '../domain/damage'
import type { Student } from '../types/student'

const KEY = 'abi-damage-estimation'
function load(): DamageConfig {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '')
    return isDamageConfig(value) ? value : defaultDamageConfig()
  } catch {
    return defaultDamageConfig()
  }
}

export const useDamageStore = create<{
  config: DamageConfig
  replace: (config: DamageConfig) => void
  setEnabled: (enabled: boolean) => void
  setEnemy: (enemy: Partial<DamageConfig['enemy']>) => void
  setStudent: (studentId: number, stats: DamageStudentStats | undefined) => void
  setSyncBoss: (syncBoss: boolean) => void
  setBossPhaseIndex: (bossPhaseIndex: number) => void
  setIncludeSupportTransfer: (includeSupportTransfer: boolean) => void
  setScopeMode: (scopeMode: DamageScopeMode) => void
  setWeakTypeOnly: (weakTypeOnly: boolean) => void
  setTimeWindow: (patch: Partial<DamageTimeWindowConfig>) => void
  setProbability: (patch: Partial<DamageProbabilityConfig>) => void
  setStudentGrowth: (
    student: Student,
    starLevel: number,
    patch: Partial<StudentGrowthConfig>,
    fallbackManual?: DamageStudentStats,
  ) => void
  applyPresetToSquad: (
    slots: ReadonlyArray<{ studentId: number; starLevel: number }>,
    preset: 'standard_max' | 'whale_max',
  ) => void
}>((set) => ({
  config: load(),
  replace: config => {
    if (isDamageConfig(config)) set({ config: structuredClone(config) })
  },
  setEnabled: enabled => set(state => {
    const shouldInitAutoDefaults = enabled
      && state.config.syncBoss === undefined
      && Object.keys(state.config.students).length === 0
      && state.config.enemy.defense === 0
    const config: DamageConfig = {
      ...state.config,
      enabled,
      ...(shouldInitAutoDefaults ? { syncBoss: true, includeSupportTransfer: true } : {}),
    }
    return isDamageConfig(config) ? { config } : state
  }),
  setEnemy: enemy => set(state => {
    const config = { ...state.config, enemy: { ...state.config.enemy, ...enemy } }
    return isDamageConfig(config) ? { config } : state
  }),
  setStudent: (studentId, stats) => set(state => {
    const students = { ...state.config.students }
    if (stats) students[studentId] = { ...stats }
    else delete students[studentId]
    const config = { ...state.config, students }
    return isDamageConfig(config) ? { config } : state
  }),
  setSyncBoss: syncBoss => set(state => {
    const config: DamageConfig = { ...state.config, syncBoss, bossPhaseIndex: 0 }
    return isDamageConfig(config) ? { config } : state
  }),
  setBossPhaseIndex: bossPhaseIndex => set(state => {
    const config: DamageConfig = { ...state.config, bossPhaseIndex }
    return isDamageConfig(config) ? { config } : state
  }),
  setIncludeSupportTransfer: includeSupportTransfer => set(state => {
    const config: DamageConfig = { ...state.config, includeSupportTransfer }
    return isDamageConfig(config) ? { config } : state
  }),
  setScopeMode: scopeMode => set(state => {
    const config: DamageConfig = { ...state.config, scopeMode }
    return isDamageConfig(config) ? { config } : state
  }),
  setWeakTypeOnly: weakTypeOnly => set(state => {
    const config: DamageConfig = { ...state.config, weakTypeOnly }
    return isDamageConfig(config) ? { config } : state
  }),
  setTimeWindow: patch => set(state => {
    const current = state.config.timeWindow ?? defaultDamageTimeWindow()
    const config: DamageConfig = {
      ...state.config,
      timeWindow: { ...current, ...patch },
    }
    return isDamageConfig(config) ? { config } : state
  }),
  setProbability: patch => set(state => {
    const current = state.config.probability ?? defaultDamageProbability()
    const config: DamageConfig = {
      ...state.config,
      probability: { ...current, ...patch },
    }
    return isDamageConfig(config) ? { config } : state
  }),
  setStudentGrowth: (student, starLevel, patch, fallbackManual) => set(state => {
    const key = String(student.Id)
    const prev = resolveEffectiveStudentGrowth(student, starLevel, state.config).growth
    const nextGrowth: StudentGrowthConfig = {
      ...prev,
      ...patch,
      equipment: patch.equipment ? [...patch.equipment] as [number, number, number] : [...prev.equipment] as [number, number, number],
      potential: patch.potential ? { ...prev.potential, ...patch.potential } : { ...prev.potential },
    }
    const growth = { ...(state.config.growth ?? {}), [key]: nextGrowth }
    const students = { ...state.config.students }
    if (nextGrowth.mode === 'manual' && !students[key]) {
      students[key] = fallbackManual ?? defaultDamageStats(student)
    }
    const config: DamageConfig = { ...state.config, growth, students }
    return isDamageConfig(config) ? { config } : state
  }),
  applyPresetToSquad: (slots, preset) => set(state => {
    const growth = { ...(state.config.growth ?? {}) }
    const students = { ...state.config.students }
    for (const slot of slots) {
      const key = String(slot.studentId)
      growth[key] = defaultStudentGrowth(slot.starLevel, preset)
      delete students[key]
    }
    const config: DamageConfig = {
      ...state.config,
      includeSupportTransfer: state.config.includeSupportTransfer ?? true,
      growth,
      students,
    }
    return isDamageConfig(config) ? { config } : state
  }),
}))

useDamageStore.subscribe(({ config }) => {
  try { localStorage.setItem(KEY, JSON.stringify(config)) } catch { /* storage can be unavailable */ }
})
