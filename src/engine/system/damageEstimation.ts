import bossesJson from '../../data/bosses.min.json'
import type { BossData } from '../../types/boss'
import type { DamageConfig, DamageEstimate, DamageFactors } from '../../domain/damage'
import { resolveBossEnemyInfo } from '../../domain/damage'
import {
  evalStatTuple,
  synthesizeSinglePreBattleStats,
  type PreBattleStudentStats,
  type StatTuple,
} from '../../domain/characterStats'
import type { Student } from '../../types/student'
import {
  OIL_CRAB_DRUM_ASPD_BUFF_COEFF,
  OIL_CRAB_DRUM_ATK_BUFF_COEFF,
  type CrabPart,
} from '../../domain/oilCrab'
import type { ResolvedTargetStats } from '../../domain/multiTarget'
import type { BattleEnv } from '../model/types'
import type { ActiveEffect, PendingEffect } from './effectRuntime'
import { crabActionForSkill, isOilCrabEnv, resolveOilCrabState, type CrabState } from './oilCrabRuntime'

// Formula reference: SchaleDB common.js (CharacterStats, SupportStats, SkillDamageInfo).
// This estimator uses continuous expectation, not the game's per-hit integer rounding.
const ARMOR: Record<string, Record<string, number>> = {
  Explosion: { LightArmor: 2, HeavyArmor: 1, Unarmed: 0.5, ElasticArmor: 0.5, CompositeArmor: 1, Structure: 0.5 },
  Pierce: { LightArmor: 0.5, HeavyArmor: 2, Unarmed: 1, ElasticArmor: 1, CompositeArmor: 1, Structure: 0.5 },
  Mystic: { LightArmor: 1, HeavyArmor: 0.5, Unarmed: 2, ElasticArmor: 1, CompositeArmor: 0.5, Structure: 0.5 },
  Sonic: { LightArmor: 1, HeavyArmor: 0.5, Unarmed: 1.5, ElasticArmor: 2, CompositeArmor: 0.5, Structure: 0.5 },
}
const WEAK: Record<string, string> = {
  Explosion: 'LightArmor',
  Pierce: 'HeavyArmor',
  Mystic: 'Unarmed',
  Sonic: 'ElasticArmor',
}
const BOSS_DB = bossesJson as unknown as Record<string, BossData>
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Snapshot only effects currently alive at this precise application point. */
export function snapshotDamageStats(
  active: readonly ActiveEffect[],
  targetId: number,
  part?: CrabPart,
  targetEntityKey?: string,
): Record<string, number> {
  const stats: Record<string, number> = {}
  for (const item of active) {
    if (item.targetId !== targetId) continue
    if (part != null && item.part != null && item.part !== part) continue
    if (targetEntityKey == null) {
      if (item.targetEntityKey != null) continue
    } else if (item.targetEntityKey != null && item.targetEntityKey !== targetEntityKey) {
      continue
    }
    if (item.effect.Type === 'Buff' && item.effect.Stat) {
      // SchaleDB common.js L7771: WeaponPassive CriticalPoint_Base uses separatedFlat (outerFlat / _BaseOuter).
      const statKey = item.skillRef.kind === 'weapon_passive' && item.effect.Stat === 'CriticalPoint_Base'
        ? 'CriticalPoint_BaseOuter'
        : item.effect.Stat
      stats[statKey] = (stats[statKey] ?? 0) + item.amount * item.stacks
    }
    if (item.effect.Type === 'Special') {
      if (item.key === 'Dummy_Wakamo_Swimsuit_GearPublic_Lv3') {
        if (item.amount > 0) stats.$GuaranteedCritical = 1
      } else if (item.key === 'GuaranteedCritical') {
        if (item.amount > 0 || (item.effect.Value == null && item.effect.Scale == null)) stats.$GuaranteedCritical = 1
      } else if (['FormChange', 'AllDamageCountsAsEx', 'AmplifyDoTReducePeriod_Chill', 'AmplifyDoTAdditionalTick_Poison'].includes(item.key)) {
        stats['$' + item.key] = 1
      } else if (item.key === 'IgnoreDefense') {
        stats.$IgnoreDefense = Math.max(stats.$IgnoreDefense ?? 0, item.amount)
      }
    }
  }
  return stats
}

/** Merge pre-battle StatTuple [base, flat, coeff, outerFlat] with live in-battle Buffs. */
export function resolveCombatStat(
  preBattleTuple: StatTuple,
  key: string,
  buffs: Record<string, number>,
  allowUncapped = false,
): number {
  const merged: StatTuple = [
    preBattleTuple[0],
    preBattleTuple[1] + (buffs[key + '_Base'] ?? 0),
    preBattleTuple[2] + (buffs[key + '_Coefficient'] ?? 0) / 10000,
    preBattleTuple[3] + (buffs[key + '_BaseOuter'] ?? 0),
  ]
  return evalStatTuple(merged, allowUncapped)
}

function enemyStat(base: number, key: string, buffs: Record<string, number>): number {
  return resolveCombatStat([base, 0, 1, 0], key, buffs)
}

/** Public pure arithmetic entry point, separately testable from effect scheduling. */
export function calculateDamage(f: DamageFactors): Omit<Extract<DamageEstimate, { status: 'estimated' }>, 'status' | 'factors' | 'warnings'> {
  const peak = f.attack * f.scale * f.hitWeight * f.defenseMultiplier * f.armorMultiplier
    * f.terrainMultiplier * f.levelMultiplier * f.hpMultiplier * f.damageMultiplier
  const normal = peak * (1 + f.stabilityMin) / 2
  const critical = normal * f.criticalMultiplier
  const expected = (normal * (1 - f.criticalChance) + critical * f.criticalChance) * f.hitChance
  const criticalFactors = f.criticalChance === 0 ? [1] : f.criticalChance === 1 ? [f.criticalMultiplier] : [1, f.criticalMultiplier]
  return { normal, critical, expected, minimum: peak * f.stabilityMin * Math.min(...criticalFactors), maximum: peak * Math.max(...criticalFactors) }
}

const DAMAGE_FIELDS = new Set(['Type', 'Target', 'ApplyFrame', 'Duration', 'Period', 'Icon', 'Scale', 'Hits', 'Block',
  'CriticalCheck', 'Critical', 'DescParamId', 'Condition', 'Chance', 'IgnoreDef', 'SourceStat', 'TargetHpRateModifier',
  'ApplyStability', 'OverrideSkillDamageType', 'StatModifier', 'ExcludeDesc', 'AdditionalDamage'])

const TERRAIN_KEYS = ['Street', 'Outdoor', 'Indoor'] as const

export function estimateDamage(input: {
  student: Student
  env: BattleEnv
  config: DamageConfig
  pending: PendingEffect
  scale: number
  attackerBuffs: Record<string, number>
  enemyBuffs: Record<string, number>
  preBattle?: PreBattleStudentStats
  isNormalAttack?: boolean
  crab?: CrabState
  /** 释放时锁定的子单位/阶段真实面板（由多目标目录解析，缺失时不补零）。 */
  targetStatsOverride?: ResolvedTargetStats
  /** 释放时锁定的目标目录 ID（用于已确认机制特例，如 Yesod P2 右柱低难 EX +900% 承伤）。 */
  targetCatalogId?: string
}): DamageEstimate {
  const { student, env, config, pending, scale, enemyBuffs: b } = input
  const crab = input.crab ?? (isOilCrabEnv(env)
    ? resolveOilCrabState(
        env,
        pending.frame,
        pending.crabAction ?? crabActionForSkill(pending.skillRef, input.isNormalAttack),
        student.Id,
        pending.crabPart,
      )
    : undefined)
  if (crab?.blocked) return { status: 'unsupported', reasons: [crab.blocked] }
  const a = crab?.drumBuff
    ? {
        ...input.attackerBuffs,
        AttackPower_Coefficient: (input.attackerBuffs.AttackPower_Coefficient ?? 0) + OIL_CRAB_DRUM_ATK_BUFF_COEFF,
        AttackSpeed_Coefficient: (input.attackerBuffs.AttackSpeed_Coefficient ?? 0) + OIL_CRAB_DRUM_ASPD_BUFF_COEFF,
      }
    : input.attackerBuffs
  const effect = pending.effect
  const reasons: string[] = []
  if (pending.damageTimingUnverified) reasons.push('动作被打断，后续命中未纳入统计')
  const warnings: string[] = []
  if (a.$FormChange && !input.isNormalAttack && ['public', 'gear_public', 'extra_passive'].includes(pending.skillRef.kind)) reasons.push('形态切换后的 NS/SS 派生分支未纳入统计')
  if (effect.Type === 'DamageDebuff' && (effect.Icon === 'Chill' && b.$AmplifyDoTReducePeriod_Chill || effect.Icon === 'Poison' && b.$AmplifyDoTAdditionalTick_Poison)) reasons.push('持续伤害的增幅或额外跳数机制尚未计入')
  if (b.ReduceWeakDamagedRate_Base || effect.Icon === 'Chill' && b.ChillDamagedIncrease_Coefficient) reasons.push('目标特殊减伤或寒冷增伤尚未计入')
  const unhandled = Object.keys(effect).filter(key => !DAMAGE_FIELDS.has(key))
  if (unhandled.length) reasons.push(`未支持的伤害机制：${unhandled.join('、')}`)
  if (!effect.Scale?.length || !Number.isFinite(scale) || scale < 0) reasons.push('缺少有效伤害倍率')
  if (effect.SourceStat != null && !['AttackPower', 'DefensePower'].includes(effect.SourceStat)) reasons.push('未支持的伤害来源属性')
  if (effect.CriticalCheck != null && !['Check', 'Always', 'Never'].includes(effect.CriticalCheck)) reasons.push('未支持的暴击规则')
  const effectiveArmor = crab ? crab.armor : (input.targetStatsOverride?.armorType ?? env.armorType)
  const armor = ARMOR[student.BulletType]?.[effectiveArmor]
  if (armor == null) reasons.push('未知攻击或护甲类型')
  const terrainKey = TERRAIN_KEYS[env.terrain]
  const preBattle = input.preBattle ?? synthesizeSinglePreBattleStats(
    student,
    {
      studentId: student.Id,
      slotType: student.SquadType === 'Support' ? 'Support' : 'Main',
      starLevel: student.StarGrade || 3,
      uniqueWeaponLevel: 0,
      gearLevel: student.HasGear ? 1 : 0,
    },
    config,
  )
  const terrain = terrainKey ? preBattle.terrain[terrainKey] : undefined
  if (terrain == null) reasons.push('未知地形')
  const hitWeights = effect.Hits ?? [10000]
  if (!hitWeights.length || hitWeights.some(v => !Number.isFinite(v) || v < 0)) reasons.push('无效的分段权重')
  if (reasons.length) return { status: 'unsupported', reasons }

  if (effect.ApplyFrame == null && !pending.isTick) warnings.push('原始数据无命中帧，按施放起始帧属性结算')
  if (hitWeights.length > 1) warnings.push('多段命中共用同一时点属性快照')
  if (effect.Condition || effect.Chance != null) warnings.push('按触发前提已成立结算，不重复折算触发概率')
  if (effect.Type === 'DamageDebuff') warnings.push('持续伤害按各跳生效帧实时结算属性')

  const boss = env.bossId > 0
    ? BOSS_DB[String(env.bossId)] ?? Object.values(BOSS_DB).find(item => item.Id === env.bossId) ?? null
    : null
  const baseEnemy = resolveBossEnemyInfo(config, boss, env.difficulty).enemy
  const override = input.targetStatsOverride
  const enemy = override
    ? {
        ...baseEnemy,
        ...(override.level !== undefined ? { level: override.level } : {}),
        ...(override.defense !== undefined ? { defense: override.defense } : {}),
        ...(override.evasion !== undefined ? { evasion: override.evasion } : {}),
        ...(override.criticalResistance !== undefined ? { criticalResistance: override.criticalResistance } : {}),
        ...(override.criticalDamageResistance !== undefined ? { criticalDamageResistance: override.criticalDamageResistance } : {}),
      }
    : baseEnemy

  const source = effect.SourceStat ?? 'AttackPower'
  const attack = resolveCombatStat(
    source === 'DefensePower' ? preBattle.tuples.DefensePower : preBattle.tuples.AttackPower,
    source,
    a,
  )
  // The source already embeds Hoshino's passive in IgnoreDef; never multiply it twice.
  const ignoreDef = Math.min(effect.IgnoreDef?.[pending.skillLevel - 1] ?? effect.IgnoreDef?.at(-1) ?? 10000, 10000 - (a.$IgnoreDefense ?? 0))
  if (!Number.isFinite(ignoreDef) || ignoreDef < 0 || ignoreDef > 10000) return { status: 'unsupported', reasons: ['无效的防御无视倍率'] }
  const penetration = resolveCombatStat(preBattle.tuples.DefensePenetration, 'DefensePenetration', a)
  const baseDefense = crab ? crab.defense : enemy.defense
  const rawDefense = enemyStat(baseDefense, 'DefensePower', b) * (crab ? crab.defenseMultiplier : 1)
  const defense = Math.max(0, (rawDefense - penetration) * ignoreDef / 10000)
  const crit = Math.max(0, resolveCombatStat(preBattle.tuples.CriticalPoint, 'CriticalPoint', a) - enemyStat(enemy.criticalResistance, 'CriticalChanceResistPoint', b))
  const critRule = effect.Type === 'DamageDebuff' ? 'Never' : a.$GuaranteedCritical ? 'Always' : effect.CriticalCheck ?? 'Check'
  const criticalChance = critRule === 'Always' ? 1 : critRule === 'Never' ? 0 : crit / (crit + 2000 / 3)
  const criticalMultiplier = Math.max(0, (resolveCombatStat(preBattle.tuples.CriticalDamageRate, 'CriticalDamageRate', a) - enemyStat(enemy.criticalDamageResistance, 'CriticalDamageResistRate', b)) / 10000)
  const evadeGap = Math.max(0, enemyStat(enemy.evasion, 'DodgePoint', b) - resolveCombatStat(preBattle.tuples.AccuracyPoint, 'AccuracyPoint', a))
  const stability = resolveCombatStat(preBattle.tuples.StabilityPoint, 'StabilityPoint', a)
  const stabilityRate = resolveCombatStat(preBattle.tuples.StabilityRate, 'StabilityRate', a) / 10000
  let hpMultiplier = 1
  if (effect.TargetHpRateModifier) {
    const m = effect.TargetHpRateModifier
    if (![m.MinHpRate, m.MaxHpRate, m.MultiplierMin, m.MultiplierMax].every(Number.isFinite) || m.MinHpRate >= m.MaxHpRate || m.MultiplierMin < 0 || m.MultiplierMax < 0) return { status: 'unsupported', reasons: ['无效的血量倍率'] }
    hpMultiplier = m.MultiplierMin + (m.MultiplierMax - m.MultiplierMin) * clamp((enemy.hpPercent * 100 - m.MinHpRate) / (m.MaxHpRate - m.MinHpRate), 0, 1)
    warnings.push('按设定的目标当前生命比例计算，不随累计伤害动态扣减')
  }
  let extraMultiplier = 1
  if (effect.StatModifier) {
    const m = effect.StatModifier
    if (m.Source !== 'Caster' || !['AttackSpeed', 'EnhanceExDamageRate'].includes(m.Stat)
      || ![m.MinStatValue, m.MaxStatValue, m.MultiplierMin, m.MultiplierMax].every(Number.isFinite)
      || m.MaxStatValue <= m.MinStatValue || m.MultiplierMin < 0 || m.MultiplierMax < 0) return { status: 'unsupported', reasons: ['未支持的属性依赖倍率'] }
    extraMultiplier = (m.MultiplierMin + (m.MultiplierMax - m.MultiplierMin)
      * clamp((resolveCombatStat([10000, 0, 1, 0], m.Stat, a) - m.MinStatValue) / (m.MaxStatValue - m.MinStatValue), 0, 1)) / 10000
  }
  const kind = a.$AllDamageCountsAsEx
    ? 'Ex'
    : effect.OverrideSkillDamageType
      ?? (input.isNormalAttack
        ? 'Other'
        : ['ex', 'extra_ex'].includes(pending.skillRef.kind)
          ? 'Ex'
          : ['public', 'gear_public'].includes(pending.skillRef.kind)
            ? 'Basic'
            : 'Other')
  if (!['Ex', 'Basic', 'Other'].includes(kind)) return { status: 'unsupported', reasons: ['未知技能增伤类型'] }
  const normalizedHitWeights = hitWeights.map(weight => weight / 10000)
  const isWeak = WEAK[student.BulletType] === effectiveArmor
  const crabDamageMultiplier = crab
    ? crab.damageTaken * (kind === 'Ex' ? crab.exMultiplier : 1) * (isWeak ? crab.weakMultiplier : 1)
    : 1
  // Yesod P2 右柱：N–EX（difficulty <= 4）有 EX 额外 +900% 承伤（即 ×10），INS 起取消。
  const yesodRightPillarExBonus =
    env.bossId === 13 &&
    env.difficulty <= 4 &&
    kind === 'Ex' &&
    input.targetCatalogId === 'yesod_right_pillar'
      ? 10
      : 1
  const f: DamageFactors = {
    attack,
    scale: scale / 10000,
    hitWeight: normalizedHitWeights.reduce((sum, weight) => sum + weight, 0),
    hitWeights: normalizedHitWeights,
    bulletType: student.BulletType,
    defense,
    defenseMultiplier: 1 / (1 + defense * 0.0006),
    armorMultiplier: armor! + (isWeak ? (a[`Enhance${student.BulletType}Rate_Base`] ?? 0) / 10000 : 0),
    terrainMultiplier: 0.8 + terrain! * 0.1,
    levelMultiplier: clamp(1 - (enemy.level - preBattle.level) * 0.02, 0.4, 1),
    criticalChance,
    criticalMultiplier,
    hitChance: effect.Type === 'DamageDebuff' ? 1 : 2000 / (evadeGap * 3 + 2000),
    stabilityMin: effect.ApplyStability === false ? 1 : clamp(stability / (stability + 1000) + stabilityRate, 0, 1),
    hpMultiplier,
    damageMultiplier: (resolveCombatStat([10000, 0, 1, 0], 'DamageRatio2', a) / 10000)
      * Math.max(0, 1 - (b.DamagedRatio2_Coefficient ?? 0) / 10000)
      * (kind === 'Other' ? 1 : resolveCombatStat([10000, 0, 1, 0], kind === 'Ex' ? 'EnhanceExDamageRate' : 'EnhanceBasicsDamageRate', a) / 10000)
      * enemy.damageMultiplier * extraMultiplier * crabDamageMultiplier * yesodRightPillarExBonus,
  }
  const numericChecks = [
    f.attack, f.scale, f.hitWeight, f.defense, f.defenseMultiplier, f.armorMultiplier,
    f.terrainMultiplier, f.levelMultiplier, f.criticalChance, f.criticalMultiplier,
    f.hitChance, f.stabilityMin, f.hpMultiplier, f.damageMultiplier,
  ]
  if (numericChecks.some(v => !Number.isFinite(v) || v < 0)) return { status: 'unsupported', reasons: ['伤害因子超出有效范围'] }
  return { status: 'estimated', ...calculateDamage(f), factors: f, warnings }
}
