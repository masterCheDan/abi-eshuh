import type { Student, SkillEffect } from '../../types/student'
import type { SkillRef } from '../types'
import { catalog } from './catalog'
import { inspectNsScheduling } from './nsSchedulingData.mjs'

export interface NsSchedulingConfig {
  enabled: boolean
  ruleVersion: number
  nsModes: Array<'manual' | 'automatic'>
  nsTargets?: Array<number[] | undefined>
}
export interface NsSchedulingEligibility {
  eligible: boolean
  skillRef: SkillRef
  periodFrames?: number
  cooldownFrames?: number
  trigger?: NsScheduleTrigger
  maxCasts?: number
  inheritExTarget?: boolean
  firstFrame?: number
  friendMarker?: boolean
  allMain?: boolean
  selfOnly?: boolean
  reasons: string[]
}

export type NsScheduleTrigger =
  | { kind: 'interval'; seconds: number }
  | { kind: 'attack_count'; count: number; formOnly?: boolean }
  | { kind: 'ammo'; threshold: number; formOnly?: boolean }
  | { kind: 'summon_age'; frames: number }
  | { kind: 'effect_event'; effect: 'shield_end' | 'amplifier_end' | 'slow_applied' | 'dispel' | 'regen_end' | 'form_end'; cooldownSeconds?: number }
  | { kind: 'ex_count'; count: number; phase: 'started' | 'completed'; scope: 'self' | 'other_allies'; regularOnly: boolean; cooldownSeconds?: number }

/** Explicit inputs only; unknown versions cannot silently change replay semantics. */
export function validateNsSchedulingConfig(config: NsSchedulingConfig | undefined, slots: readonly (number | null)[]): void {
  if (config === undefined) return
  if (!config || typeof config.enabled !== 'boolean' || ![1, catalog.nsScheduling.version].includes(config.ruleVersion)
    || !Array.isArray(config.nsModes) || config.nsModes.length !== slots.length
    || Array.from(config.nsModes).some((mode, slot) => !['manual', 'automatic'].includes(mode) || slots[slot] == null && mode !== 'manual')
    || (config.nsTargets !== undefined && (!Array.isArray(config.nsTargets) || config.nsTargets.length !== slots.length
      || config.nsTargets.some(targets => targets !== undefined && targets !== null
        && (!Array.isArray(targets) || targets.some(id => !Number.isInteger(id))))))) {
    throw new Error('INVALID_SCHEDULING_CONFIG: 调度版本或逐槽位模式非法')
  }
}

export function nsSchedulingEligibility(student: Student, gearLevel: number, version = catalog.nsScheduling.version): NsSchedulingEligibility {
  return inspectNsScheduling(student, gearLevel, catalog, version)
}

interface ReviewedNsRule {
  durationByLevel?: Record<string, readonly number[]>
}

/** Level overrides apply equally to manual and automatic casts; raw data stays immutable. */
export function resolveNsEffects(student: Student, ref: SkillRef, level: number): SkillEffect[] {
  const path = ref.kind === 'gear_public' ? 'G' : 'P'
  const effects = student.Skills[path]?.Effects ?? []
  if (student.Id === 10066 || student.Id === 10117) {
    const Duration = (student.Id === 10066 ? (level === 10 ? 40 : 30) : (level === 10 ? 25 : 20)) * 1000
    return effects.map(effect => ({ ...effect, Duration }))
  }
  const skillRules = catalog.nsScheduling.skills as Record<string, Partial<Record<'P' | 'G', ReviewedNsRule>>>
  const durations = skillRules[student.Id]?.[path]?.durationByLevel
  if (!durations) return effects
  return effects.map((effect, index) => {
    const duration = durations[index]?.[level - 1]
    return duration == null ? effect : { ...effect, Duration: duration }
  })
}
