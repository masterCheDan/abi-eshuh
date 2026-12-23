/**
 * Ordered Multi-Target Hit Policy (Step 4).
 *
 * Maps a skill's effect index to which expanded hit indices (`hitOrder` 0..N-1)
 * it applies to, and any per-hit scale attenuation across the entire cast.
 *
 * Uses raw unrounded skill scales from local student data; never fabricates numbers.
 */

import type { SkillEffect, Student } from '../../types/student'
import type { SkillRef } from '../../engine/model/types'
import type { LockedHitTarget, SkillInteractionKind } from './types'

export type EffectHitFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'primary_only' }
  | { readonly kind: 'secondary_only' }

export interface OrderedHitEffectRule {
  readonly filter: EffectHitFilter
  /** Optional multiplier applied to raw effect scale by 0-based `hitOrder`. */
  readonly scaleMultiplier?: (hitOrder: number) => number
  /** Optional data-conflict or mechanic warning appended to estimated damage warnings. */
  readonly warning?: string
}

const HARUNA_EX_CONFLICT_WARNING =
  '晴奈 EX 衰减暂按本地中文描述（每贯穿 1 名目标减少 10%，最多减少 30% 即最低保留 70%）；外文资料载最低剩余 30%，第 5 目标起数据待核。'

export const HARUNA_NY_STUDENT_ID = 10057
export const MIDORI_STUDENT_ID = 10016
export const MOMOI_STUDENT_IDS: ReadonlySet<number> = new Set([13011, 10094])
export const FIVE_SHOT_MAX_TARGETS = 5
export const FIVE_SHOT_COUNT = 5

export const HARUNA_NY_CYCLE_ESTIMATE_WARNING =
  '晴奈（正月）少于 5 名目标按输入顺序循环分配（暂定估算），爆炸波及重叠由玩家逐发指定。'

export function isHarunaNewYearEx(studentId: number, skillRef: SkillRef | undefined): boolean {
  return studentId === HARUNA_NY_STUDENT_ID && (skillRef == null || skillRef.kind === 'ex')
}

export function isMidoriEx(studentId: number, skillRef: SkillRef | undefined): boolean {
  return studentId === MIDORI_STUDENT_ID && (skillRef == null || skillRef.kind === 'ex')
}

export function hasMomoiInFormation(slots: readonly (number | null)[]): boolean {
  return slots.some((id) => id != null && MOMOI_STUDENT_IDS.has(id))
}

/**
 * Builds the 5-shot target index sequence (0-based into expanded targets) in input order:
 * 1 -> [0,0,0,0,0] (AAAAA)
 * 2 -> [0,1,0,1,0] (ABABA)
 * 3 -> [0,1,2,0,1] (ABCAB)
 * 4 -> [0,1,2,3,0] (ABCDA)
 * 5 -> [0,1,2,3,4] (ABCDE)
 */
export function buildFiveShotCycle(expandedCount: number): number[] {
  if (!Number.isInteger(expandedCount) || expandedCount <= 0) return []
  const count = Math.min(expandedCount, FIVE_SHOT_MAX_TARGETS)
  return Array.from({ length: FIVE_SHOT_COUNT }, (_, shotIdx) => shotIdx % count)
}

/**
 * Default per-shot splash coverage for Haruna NY EX: each of the 5 explosions
 * hits only its own shot center target (`[centerIndex]`).
 */
export function defaultHarunaNySplashIndices(expandedCount: number): number[][] {
  return buildFiveShotCycle(expandedCount).map((centerIdx) => [centerIdx])
}

export interface SplashValidationResult {
  readonly valid: boolean
  readonly reason?: string
}

/**
 * Strictly validates Haruna NY EX per-shot splash coverage:
 * - Must be a 5-element array (one per shot).
 * - Each shot's list must contain unique valid 0-based expanded target indices `0 <= idx < expandedCount`.
 * - Each shot's list must include that shot's own center target (`cycle[shotIdx]`).
 */
export function validateHarunaNySplashIndices(
  splash: unknown,
  expandedCount: number,
): SplashValidationResult {
  if (!Number.isInteger(expandedCount) || expandedCount < 1 || expandedCount > FIVE_SHOT_MAX_TARGETS) {
    return { valid: false, reason: `晴奈（正月）EX 直击目标数须为 1–${FIVE_SHOT_MAX_TARGETS} 名` }
  }
  if (!Array.isArray(splash) || splash.length !== FIVE_SHOT_COUNT) {
    return { valid: false, reason: `爆炸波及配置须包含 ${FIVE_SHOT_COUNT} 发的覆盖列表` }
  }
  const cycle = buildFiveShotCycle(expandedCount)
  for (let shotIdx = 0; shotIdx < FIVE_SHOT_COUNT; shotIdx++) {
    const row = splash[shotIdx]
    if (!Array.isArray(row) || row.length === 0) {
      return { valid: false, reason: `第 ${shotIdx + 1} 发爆炸波及列表不能为空` }
    }
    const seen = new Set<number>()
    for (const raw of row) {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw >= expandedCount) {
        return { valid: false, reason: `第 ${shotIdx + 1} 发爆炸波及包含越界目标序号 ${String(raw)}` }
      }
      if (seen.has(raw)) {
        return { valid: false, reason: `第 ${shotIdx + 1} 发爆炸波及重复包含同一目标 #${raw + 1}` }
      }
      seen.add(raw)
    }
    const center = cycle[shotIdx]
    if (!seen.has(center)) {
      return { valid: false, reason: `第 ${shotIdx + 1} 发爆炸波及必须包含直击中心目标 #${center + 1}` }
    }
  }
  return { valid: true }
}

/**
 * Sanitizes or resets per-shot splash coverage when expanded targets change.
 * Drops out-of-range indices and ensures each shot's center target is included.
 */
export function sanitizeHarunaNySplashIndices(
  splash: readonly (readonly number[])[] | undefined,
  expandedCount: number,
): number[][] {
  if (!Number.isInteger(expandedCount) || expandedCount < 1) return []
  const cycle = buildFiveShotCycle(expandedCount)
  if (!splash || splash.length !== FIVE_SHOT_COUNT) {
    return cycle.map((c) => [c])
  }
  return cycle.map((center, shotIdx) => {
    const raw = splash[shotIdx] ?? []
    const set = new Set<number>([center])
    for (const idx of raw) {
      if (Number.isInteger(idx) && idx >= 0 && idx < expandedCount) {
        set.add(idx)
      }
    }
    return [...set].sort((a, b) => a - b)
  })
}

/**
 * Resolves how a single skill effect applies across an ordered list of expanded targets.
 *
 * Verified student rules (against public/data/students.min.json):
 * - 10002 晴奈 (Haruna) EX: piercing decay -10% per subsequent target, floor 70% (Chinese text; conflict flagged).
 * - 10097 萌绘（泳装）(Moe Swimsuit) EX: Effects[0] primary only (1892% @ Lv5), Effects[1] secondary only (378% @ Lv5).
 * - 10101 纱织（泳装）(Saori Swimsuit) EX: Effects[0] primary only (1083% @ Lv5), Effects[1] secondary only (159% @ Lv5), Effects[2] Chill DoT primary only (577% @ Lv5).
 * - 10118 望 (Nozomi) EX: Effects[0] primary only, Effects[1] secondary only.
 * - 10000 阿露 (Aru) EX/NS: Effects[0] primary only (direct), Effects[1] all targets (circle splash).
 * - 10099 星野（临战·进攻）EX: Effects[0]/[2] primary only, Effects[1]/[3] all targets (circle splash).
 */
export function resolveOrderedHitEffectRule(
  studentId: number,
  skillRef: SkillRef,
  effectIndex: number,
  effect: SkillEffect,
): OrderedHitEffectRule {
  // 10002 晴奈（普通）EX：直线贯穿，每后一个目标 -10%，暂按中文描述最多减 30%（最低保留 70%）
  if (studentId === 10002 && skillRef.kind === 'ex' && effectIndex === 0 && effect.Type === 'Damage') {
    return {
      filter: { kind: 'all' },
      scaleMultiplier: (hitOrder) => Math.max(0.7, 1 - 0.1 * Math.max(0, hitOrder)),
      warning: HARUNA_EX_CONFLICT_WARNING,
    }
  }

  // 10097 萌绘（泳装）EX：主目标 1892%（Effects[0]），周围其他目标 378%（Effects[1]），互斥
  if (studentId === 10097 && skillRef.kind === 'ex') {
    if (effectIndex === 0) return { filter: { kind: 'primary_only' } }
    if (effectIndex === 1) return { filter: { kind: 'secondary_only' } }
  }

  // 10101 纱织（泳装）EX：主目标 1083%（Effects[0]）+ 仅主目标寒冷 577%（Effects[2]），其他目标 159%（Effects[1]）
  if (studentId === 10101 && skillRef.kind === 'ex') {
    if (effectIndex === 0) return { filter: { kind: 'primary_only' } }
    if (effectIndex === 1) return { filter: { kind: 'secondary_only' } }
    if (effectIndex === 2) return { filter: { kind: 'primary_only' } }
  }

  // 10118 望 EX：主目标（Effects[0]）与其他目标（Effects[1]）互斥
  if (studentId === 10118 && skillRef.kind === 'ex') {
    if (effectIndex === 0) return { filter: { kind: 'primary_only' } }
    if (effectIndex === 1) return { filter: { kind: 'secondary_only' } }
  }

  // 10000 阿露 EX / NS：Effects[0] 仅主目标直击，Effects[1] 主目标+周围圆形溅射
  if (studentId === 10000 && (skillRef.kind === 'ex' || skillRef.kind === 'public' || skillRef.kind === 'gear_public')) {
    if (effectIndex === 0) return { filter: { kind: 'primary_only' } }
    if (effectIndex === 1) return { filter: { kind: 'all' } }
  }

  // 10099 星野（临战·进攻）EX：Effects[0]/[2] 仅主目标直击，Effects[1]/[3] 主目标+周围圆形溅射
  if (studentId === 10099 && skillRef.kind === 'ex') {
    if (effectIndex === 0 || effectIndex === 2) return { filter: { kind: 'primary_only' } }
    if (effectIndex === 1 || effectIndex === 3) return { filter: { kind: 'all' } }
  }

  // 通用规则：显式标记 SingleTarget 的持续伤害（如寒冷/中毒单体附加）仅作用于主目标
  if (
    effect.Type === 'DamageDebuff' &&
    (effect as SkillEffect & { TargetCount?: string }).TargetCount === 'SingleTarget'
  ) {
    return { filter: { kind: 'primary_only' } }
  }

  return { filter: { kind: 'all' } }
}

export function filterLockedTargetsByRule(
  targets: readonly LockedHitTarget[],
  filter: EffectHitFilter,
): readonly LockedHitTarget[] {
  if (filter.kind === 'all') return targets
  if (filter.kind === 'primary_only') return targets.filter((t) => t.hitOrder === 0)
  return targets.filter((t) => t.hitOrder > 0)
}

function isSelfOnlyEffect(effect: SkillEffect): boolean {
  const t = effect.Target
  if (!t) return false
  if (typeof t === 'string') return t === 'Self'
  return t.length > 0 && t.every((item) => item === 'Self')
}

function isEnemyTargetEffect(effect: SkillEffect): boolean {
  const t = effect.Target
  if (!t) return false
  if (typeof t === 'string') return t === 'Enemy'
  return t.includes('Enemy')
}

/**
 * Infers ALL distinct interaction kinds from a skill's non-Self effects.
 *
 * Preserves mixed attack+heal skills (e.g. Koharu 10020 EX: Damage + Heal -> ['attack', 'heal'])
 * while ignoring Self-only buffs (e.g. Maki 10007 EX: Damage + Self ATK Buff -> ['attack'])
 * and treating Enemy-targeting Buffs (DEF/ATK debuffs) as 'attack' rather than ally 'buff'.
 */
export function inferSkillInteractions(
  effects: readonly SkillEffect[] | undefined,
): SkillInteractionKind[] {
  if (!effects || effects.length === 0) return ['attack']
  const out: SkillInteractionKind[] = []
  const add = (kind: SkillInteractionKind) => {
    if (!out.includes(kind)) out.push(kind)
  }
  for (const eff of effects) {
    if (isSelfOnlyEffect(eff)) continue
    if (eff.Type === 'Damage' || eff.Type === 'DamageDebuff') add('attack')
    else if (eff.Type === 'Heal' || eff.Type === 'Regen') add('heal')
    else if (eff.Type === 'Shield') add('shield')
    else if (eff.Type === 'CrowdControl' || eff.Type === 'Knockback') add('cc')
    else if (eff.Type === 'Buff') add(isEnemyTargetEffect(eff) ? 'attack' : 'buff')
  }
  if (out.length === 0) {
    for (const eff of effects) {
      if (eff.Type === 'Heal' || eff.Type === 'Regen') add('heal')
      else if (eff.Type === 'Shield') add('shield')
      else if (eff.Type === 'Buff') add(isEnemyTargetEffect(eff) ? 'attack' : 'buff')
    }
  }
  return out.length > 0 ? out : ['attack']
}

/**
 * Resolves the skill-level maximum total target hits (`maxTotalHits`) from real student skill metadata.
 *
 * - Explicitly returns `1` when the skill has `TargetCount === 'SingleTarget'` (e.g. Maki EX, Haruna NS),
 *   even when the skill also contains a Self buff alongside the single enemy hit.
 * - Returns `undefined` for `MultiTarget`, AoE skills with `Radius`, or special multi-hit skills.
 * - Falls back to non-Self effect-level `TargetCount === 'SingleTarget'` only when skill-level `TargetCount`
 *   is omitted and the skill has no AoE `Radius`.
 */
export function resolveSkillMaxTotalHits(
  student: Student | null | undefined,
  skillRef?: SkillRef,
): number | undefined {
  if (!student) return undefined
  const ref = skillRef ?? { kind: 'ex' as const }
  const skillObj = (() => {
    switch (ref.kind) {
      case 'ex':
        return student.Skills.E
      case 'extra_ex': {
        const extras = student.Skills.E.ExtraSkills ?? []
        return extras.find((e) => (ref.extraSkillId ? e.Id === ref.extraSkillId : e === extras[ref.extraSkillIndex ?? 0])) ?? null
      }
      case 'public':
        return student.Skills.P
      case 'gear_public':
        return student.Skills.G ?? student.Skills.P
      case 'passive':
        return student.Skills.PS
      case 'weapon_passive':
        return student.Skills.WP ?? student.Skills.PS
      case 'extra_passive':
        return student.Skills.EP
      default:
        return null
    }
  })()

  if (!skillObj) return undefined
  if (isHarunaNewYearEx(student.Id, ref) || isMidoriEx(student.Id, ref)) {
    return FIVE_SHOT_MAX_TARGETS
  }
  if (skillObj.TargetCount === 'SingleTarget') return 1
  if (skillObj.TargetCount === 'MultiTarget') return undefined

  const hasRadius = 'Radius' in skillObj && Array.isArray(skillObj.Radius) && skillObj.Radius.length > 0
  if (hasRadius) return undefined

  const nonSelfEffects = skillObj.Effects.filter((e) => !isSelfOnlyEffect(e))
  if (
    nonSelfEffects.length > 0 &&
    nonSelfEffects.every((e) => e.TargetCount === 'SingleTarget')
  ) {
    return 1
  }
  return undefined
}
