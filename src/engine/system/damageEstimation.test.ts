import { describe, expect, it } from 'vitest'
import { defaultDamageConfig, defaultDamageStats, frameToMs, isDamageConfig, msToFrame } from '../../domain/damage'
import type { DamageEstimate } from '../../domain/damage'
import type { SkillEffect, StudentDB } from '../../types/student'
import { baselineBattle, baselineEx, baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { estimateDamage } from './damageEstimation'
import { filterDamageEntries, summarizeDamage } from './damageSummary'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'
import { runSimulation } from '../bridge'
import data from '../../data/students.min.json'

function fixture() {
  const student = baselineStudent(900001)
  Object.assign(student, { ATK: 1000, DEF: 100, Crit: 0, CritDMG: 20000, Accuracy: 100, Stability: 1000, Street: 2, BulletType: 'Explosion' })
  const config = defaultDamageConfig()
  config.enabled = true
  config.students[student.Id] = defaultDamageStats(student)
  config.enemy.criticalResistance = 0
  config.enemy.criticalDamageResistance = 0
  const env = { bossId: 1, difficulty: 5, armorType: 'HeavyArmor', terrain: 0, maxFrame: 900, damage: config }
  const pending = { frame: 0, issuerId: student.Id, skillRef: { kind: 'ex' as const }, effectIndex: 0, targetIds: [-1], skillLevel: 1, valueRow: 0,
    effect: { Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Check', ApplyFrame: 0 } as SkillEffect }
  return { student, config, env, pending, scale: 10000, attackerBuffs: {} as Record<string, number>, enemyBuffs: {} as Record<string, number> }
}
function supported(value: DamageEstimate) {
  expect(value.status).toBe('estimated')
  if (value.status !== 'estimated') throw new Error(value.reasons.join('; '))
  return value
}

describe('damage factors', () => {
  it('calculates an independently derived neutral example and uses weights rather than the number of hits', () => {
    const value = fixture()
    const result = supported(estimateDamage(value))
    // ATK1000 × 100% skill × mean stability(70%..100%) = 850.
    expect(result.normal).toBe(850)
    expect(result.expected).toBe(850)
    expect(result.critical).toBe(1700)
    expect([result.minimum, result.maximum]).toEqual([700, 1000])
    value.pending.effect.Hits = [1000, 2000, 7000]
    expect(supported(estimateDamage(value)).expected).toBe(850)
    value.pending.effect.Hits = [10000, 10000]
    expect(supported(estimateDamage(value)).expected).toBe(1700)
  })

  it('combines crit chance, evasion, defense, terrain and level penalties without random samples', () => {
    const value = fixture()
    Object.assign(value.config.students[900001], { critical: 2000 / 3, level: 90 })
    Object.assign(value.config.enemy, { defense: 5000 / 3, evasion: 100 + 2000 / 3 })
    value.student.Street = 4
    const result = supported(estimateDamage(value))
    expect(result.factors.defenseMultiplier).toBeCloseTo(0.5, 3)
    expect(result.factors.criticalChance).toBeCloseTo(0.5, 3)
    expect(result.factors.hitChance).toBeCloseTo(0.5, 3)
    expect(result.factors.levelMultiplier).toBeCloseTo(0.8)
    expect(result.expected).toBeCloseTo(850 * 0.5 * 1.2 * 0.8 * 1.5 * 0.5, 0)
    expect(estimateDamage(value)).toEqual(estimateDamage(value))
  })

  it('applies effective-type bonuses only to weak armor and separates ATK and crit stat buffs', () => {
    const value = fixture()
    value.attackerBuffs = { AttackPower_Base: 100, AttackPower_Coefficient: 5000, CriticalDamageRate_Coefficient: 5000, EnhanceExplosionRate_Base: 5000 }
    value.pending.effect.CriticalCheck = 'Always'
    value.env.armorType = 'LightArmor'
    const result = supported(estimateDamage(value))
    expect(result.factors.attack).toBe(1650)
    expect(result.factors.armorMultiplier).toBe(2.5)
    expect(result.factors.criticalMultiplier).toBe(3)
    expect(result.expected).toBeCloseTo(1650 * 2.5 * 3 * 0.85)
    value.env.armorType = 'ElasticArmor'
    expect(supported(estimateDamage(value)).factors.armorMultiplier).toBe(0.5)
  })

  it('respects IgnoreDef remaining fraction, flat penetration and the defense debuff cap', () => {
    const value = fixture()
    value.config.enemy.defense = 5000
    value.enemyBuffs.DefensePower_Coefficient = -9000
    value.attackerBuffs.DefensePenetration_Base = 200
    value.pending.effect.IgnoreDef = [5000]
    expect(supported(estimateDamage(value)).factors.defense).toBe(400)
    value.pending.effect.IgnoreDef = [0]
    expect(supported(estimateDamage(value)).factors.defenseMultiplier).toBe(1)
  })

  it('uses defense-scaling damage, fixed HP assumptions and distinct EX/basic damage bonuses', () => {
    const value = fixture()
    value.pending.effect.SourceStat = 'DefensePower'
    value.pending.effect.ApplyStability = false
    value.pending.effect.TargetHpRateModifier = { MinHpRate: 0, MaxHpRate: 10000, MultiplierMin: 1, MultiplierMax: 3 }
    value.config.enemy.hpPercent = 50
    value.attackerBuffs.EnhanceExDamageRate_Base = 5000
    value.attackerBuffs.EnhanceBasicsDamageRate_Base = 10000
    expect(supported(estimateDamage(value)).expected).toBe(100 * 2 * 1.5)
    value.pending.effect.OverrideSkillDamageType = 'Basic'
    expect(supported(estimateDamage(value)).expected).toBe(100 * 2 * 2)
  })

  it('never turns unknown mechanics, missing scale or invalid damage inputs into zero or NaN damage', () => {
    for (const patch of [{ Group: 1 }, { MultiplySource: 'InvokerCurrentHP' }, { Scale: undefined }, { Hits: [] }, { Hits: [NaN] }, { SourceStat: 'MaxHP' }, { CriticalCheck: 'unknown' }]) {
      const value = fixture()
      Object.assign(value.pending.effect, patch)
      expect(estimateDamage(value).status).toBe('unsupported')
    }
    const valid = defaultDamageConfig()
    expect(isDamageConfig(valid)).toBe(true)
    for (const patch of [{ defense: -1 }, { level: 3.5 }, { defense: Infinity }, { hpPercent: 101 }, { damageMultiplier: NaN }]) {
      expect(isDamageConfig({ ...valid, enemy: { ...valid.enemy, ...patch } })).toBe(false)
    }
    expect(isDamageConfig({ ...valid, version: 99 })).toBe(false)
    expect(isDamageConfig({ ...valid, students: { 1: { ...defaultDamageStats(fixture().student), attack: -1 } } })).toBe(false)
  })

  it('applies supported special states and excludes unverified transformed or amplified damage', () => {
    const value = fixture()
    value.config.enemy.defense = 1000
    value.attackerBuffs = { $GuaranteedCritical: 1, $IgnoreDefense: 5000, $AllDamageCountsAsEx: 1, EnhanceExDamageRate_Base: 10000 }
    value.pending.effect.OverrideSkillDamageType = 'Basic'
    value.pending.effect.IgnoreDef = [5000]
    const result = supported(estimateDamage(value))
    expect(result.factors).toMatchObject({ criticalChance: 1, defense: 500, damageMultiplier: 2 })
    Object.assign(value.pending.skillRef, { kind: 'public' })
    value.attackerBuffs.$FormChange = 1
    expect(estimateDamage(value).status).toBe('unsupported')
    delete value.attackerBuffs.$FormChange
    value.pending.effect.Type = 'DamageDebuff'
    value.pending.effect.Icon = 'Chill'
    value.config.enemy.evasion = 100000
    expect(supported(estimateDamage(value)).factors).toMatchObject({ criticalChance: 0, hitChance: 1 })
    value.enemyBuffs.$AmplifyDoTReducePeriod_Chill = 1
    expect(estimateDamage(value).status).toBe('unsupported')
  })
})

function battle(): SimulationInput {
  const base = baselineBattle(2), value = fixture()
  base.students.set(900001, value.student)
  value.student.Skills.E = { ...value.student.Skills.E, Cost: [0], Duration: 60, Effects: [{ ...value.pending.effect, ApplyFrame: 30 }] }
  return { ...base, env: { ...value.env, maxFrame: 600 }, intents: [{ ...baselineEx('hit', 100), targetIds: [-1] }] }
}
const simulate = (value: SimulationInput) => new SimulationEngine().simulateInput(value)

describe('damage in the real execution path', () => {
  it('re-evaluates each DoT tick against live buffs and aggregates only ticks inside the timeline', () => {
    const value = battle()
    value.env.maxFrame = 200
    value.students.get(900001)!.Skills.E.Effects = [{ Type: 'DamageDebuff', Target: 'Enemy', Scale: [10000], ApplyFrame: 0, Duration: 4000, Period: 1000, Icon: 'Poison' }]
    value.students.get(900002)!.Skills.P.Effects = [{ Type: 'Buff', Target: 'Ally', Stat: 'AttackPower_Coefficient', Value: [[10000]], Duration: 1000, Channel: 1 }]
    value.intents.push({ ...baselineEx('dot-buff', 120, 900002), type: 'NS_TRIGGER', skillRef: { kind: 'public' }, targetIds: [900001] })
    const result = simulate(value)
    expect(result.errors).toEqual([])
    expect(result.effectLedger.map(e => e.frame)).toEqual([100, 130, 160, 190])
    expect(result.effectLedger.map(e => supported(e.damage!).expected)).toEqual([850, 1700, 850, 850])
    expect(summarizeDamage(result.effectLedger, 200)).toMatchObject({ expected: 4250, estimated: 4, excluded: 0, dps: 637.5, students: [{ studentId: 900001, count: 4, expected: 4250 }] })
  })

  it('reads live buffs at impact and expiry, not at cast or the end of the simulation', () => {
    const value = battle()
    value.students.get(900002)!.Skills.P.Effects = [{ Type: 'Buff', Target: 'Ally', Stat: 'AttackPower_Coefficient', Value: [[10000]], Duration: 1000, Channel: 1 }]
    const buff = { ...baselineEx('buff', 120, 900002), type: 'NS_TRIGGER' as const, skillRef: { kind: 'public' as const }, targetIds: [900001] }
    value.intents.push(buff)
    let result = simulate(value)
    expect(result.errors).toEqual([])
    expect(supported(result.effectLedger[0].damage!).expected).toBe(1700)
    expect(result.effectLedger[0]).toMatchObject({ frame: 130, actionId: '0', effectIndex: 0, value: 10000 })
    buff.frame = 100 // Expires exactly at impact F130.
    result = simulate(value)
    expect(supported(result.effectLedger[0].damage!).expected).toBe(850)
  })

  it('does not count failed casts, unverified post-interruption hits or healing as damage', () => {
    const value = battle()
    value.students.get(900001)!.Skills.E.Cost = [99, 99, 99, 99, 99]
    let result = simulate(value)
    expect(result.effectLedger).toHaveLength(0)
    value.students.get(900001)!.Skills.E.Cost = [0]
    value.students.get(900002)!.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Ally', Duration: 1000 }]
    value.intents.push({ ...baselineEx('cc', 110, 900002), type: 'NS_TRIGGER', skillRef: { kind: 'public' }, targetIds: [900001] })
    result = simulate(value)
    expect(result.errors).toEqual([])
    expect(result.effectLedger[0].damage).toMatchObject({ status: 'unsupported' })
    expect(summarizeDamage(result.effectLedger, 600)).toMatchObject({ expected: 0, estimated: 0, excluded: 1 })
    value.intents = [{ ...baselineEx('heal', 100), targetIds: [900001] }]
    value.students.get(900001)!.Skills.E.Effects = [{ Type: 'Heal', Target: 'Self', Scale: [10000] }]
    result = simulate(value)
    expect(result.effectLedger[0].damage).toBeUndefined()
    expect(summarizeDamage(result.effectLedger, 600).expected).toBe(0)
  })

  it('keeps legacy ledgers intact when disabled and rejects invalid config', () => {
    const value = battle()
    value.env.damage!.enabled = false
    const disabled = simulate(value)
    delete value.env.damage
    expect(simulate(value)).toEqual(disabled)
    expect(() => simulate({ ...value, env: { ...value.env, damage: { ...defaultDamageConfig(), version: 99 } as never } })).toThrow('INVALID_DAMAGE_CONFIG')
  })

  it('computes guaranteed crit for real student data through runSimulation', () => {
    const units = [10048, 10027].map(id => structuredClone((data as unknown as StudentDB)[id]))
    const database = new Map(units.map(s => [s.Id, s]))
    const lanes = baselineLanes(units), slots = baselineSlots(lanes)
    lanes[0].skills.push({ eventId: 'damage-example', type: 'ex', name: 'EX', startFrame: 1000, studentId: units[0].Id, targetIds: [-1], triggerSource: 'manual', skillRef: { kind: 'ex' } })
    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.enemy.defense = 3000
    damage.students[10048] = { ...defaultDamageStats(units[0]), attack: 8000 }
    const source = runSimulation({ lanes, students: database, slotLevels: slots, bossId: 1, difficulty: 5, armorType: 'HeavyArmor', terrain: 0, maxFrame: 1800, damage })
    expect(source.errors).toEqual([])
    const entry = source.effectLedger.find(e => e.effectType === 'Damage')!
    expect(supported(entry.damage!).factors.criticalChance).toBe(1)
  })

  it('adds equipment %ATK and in-battle skill %ATK in the same coefficient bucket (SchaleDB four-tuple parity)', () => {
    const aru = structuredClone((data as unknown as StudentDB)['10000']) // Hat T10 = +50% ATK
    const himari = structuredClone((data as unknown as StudentDB)['20020']) // 日鞠 EX = +105.03% ATK (Lv5: 10503)
    const database = new Map([[aru.Id, aru], [himari.Id, himari]])
    const lanes = baselineLanes([aru, himari])
    const slots = baselineSlots(lanes)
    slots[0] = { ...slots[0], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 }
    slots[1] = { ...slots[1], starLevel: 5, uniqueWeaponLevel: 2, gearLevel: 0 }

    lanes[1].skills.push({
      eventId: 'himari-ex',
      type: 'ex',
      name: 'EX',
      startFrame: 1500,
      studentId: himari.Id,
      targetIds: [aru.Id],
      triggerSource: 'manual',
      skillRef: { kind: 'ex' },
    })
    lanes[0].skills.push({
      eventId: 'aru-ex',
      type: 'ex',
      name: 'EX',
      startFrame: 1560,
      studentId: aru.Id,
      targetIds: [-1],
      triggerSource: 'manual',
      skillRef: { kind: 'ex' },
    })

    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.syncBoss = true
    damage.includeSupportTransfer = true

    const unbuffed = runSimulation({
      lanes: [lanes[0], { ...lanes[1], skills: [] }],
      students: database,
      slotLevels: slots,
      bossId: 1, // Binah
      difficulty: 6, // Torment: DEF 6800, MaxHP 23,000,000
      armorType: 'HeavyArmor',
      terrain: 0, // Street: Aru S -> UW3 SS (1.3x)
      maxFrame: 2000,
      damage,
    })
    const buffed = runSimulation({
      lanes,
      students: database,
      slotLevels: slots,
      bossId: 1,
      difficulty: 6,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 2000,
      damage,
    })

    expect(unbuffed.errors).toEqual([])
    expect(buffed.errors).toEqual([])
    const unbuffedHit = supported(unbuffed.effectLedger.find(e => e.effectType === 'Damage')!.damage!)
    const buffedHit = supported(buffed.effectLedger.find(e => e.effectType === 'Damage')!.damage!)

    // UW3 upgrades Street S(4) -> SS(5) => 1.3x terrain multiplier; Binah Torment DEF = 6800
    expect(unbuffedHit.factors.terrainMultiplier).toBeCloseTo(1.3, 5)
    expect(unbuffedHit.factors.defense).toBe(6800)

    // Unbuffed has Hat T10 (+50% = 1.50 coeff, plus Aru PS if %ATK or CritDMG); Himari EX adds +105% (+1.05) additively:
    // (1.50 + 1.05) / 1.50 = 1.70x, NOT 2.05x!
    const atkRatio = buffedHit.factors.attack / unbuffedHit.factors.attack
    expect(atkRatio).toBeCloseTo(2.55 / 1.5, 2)

    const summary = summarizeDamage(buffed.effectLedger, 2000, 23_000_000)
    expect(summary.hpPercentDealt).toBeCloseTo((summary.expected / 23_000_000) * 100, 5)
    expect(summary.remainingHp).toBeCloseTo(23_000_000 - summary.expected, 2)
  })

  it('routes weapon_passive CriticalPoint_Base to outerFlat and supports CompositeArmor & DamageRatio2_Base', () => {
    const value = fixture()
    value.config.students[900001].critical = 200
    // Weapon passive CriticalPoint_Base goes into outerFlat (not multiplied by +100% CriticalPoint_Coefficient)
    const active = [
      {
        id: 1,
        targetId: 900001,
        sourceId: 900001,
        skillRef: { kind: 'weapon_passive' as const },
        effect: { Type: 'Buff', Stat: 'CriticalPoint_Base' } as SkillEffect,
        key: 'CriticalPoint_Base',
        uses: Infinity,
        stacks: 1,
        amount: 300,
      },
      {
        id: 2,
        targetId: 900001,
        sourceId: 900001,
        skillRef: { kind: 'extra_passive' as const },
        effect: { Type: 'Buff', Stat: 'CriticalPoint_Coefficient' } as SkillEffect,
        key: 'CriticalPoint_Coefficient',
        uses: Infinity,
        stacks: 1,
        amount: 10000, // +100%
      },
    ]
    const buffs = { CriticalPoint_BaseOuter: 300, CriticalPoint_Coefficient: 10000, DamageRatio2_Base: 1000 }
    expect(active).toHaveLength(2)
    value.attackerBuffs = buffs
    value.env.armorType = 'CompositeArmor'
    // Explosion vs CompositeArmor = 1.0; Crit = 200 * 2 + 300 = 700 (NOT (200+300)*2 = 1000!)
    const res = supported(estimateDamage(value))
    expect(res.factors.armorMultiplier).toBe(1)
    expect(res.factors.criticalChance).toBeCloseTo(700 / (700 + 2000 / 3), 5)
    expect(res.factors.damageMultiplier).toBeCloseTo(1.1, 5)

    value.student.BulletType = 'Mystic'
    expect(supported(estimateDamage(value)).factors.armorMultiplier).toBe(0.5)
  })

  it('slices timeline damage by [startFrame, endFrame] while preserving prior buffs and validates extended config fields', () => {
    expect(frameToMs(900)).toBe(30000)
    expect(msToFrame(30000, 5400)).toBe(900)
    expect(msToFrame(999999, 1800)).toBe(1800)

    const value = battle()
    value.env.maxFrame = 600
    // Buff applied at F100 lasting 10s (F100..F400), EX #1 hits at F130 (inside), EX #2 hits at F330 (inside), EX #3 hits at F530 (outside)
    value.students.get(900002)!.Skills.P.Effects = [{ Type: 'Buff', Target: 'Ally', Stat: 'AttackPower_Coefficient', Value: [[10000]], Duration: 10000, Channel: 1 }]
    value.intents = [
      { ...baselineEx('buff', 100, 900002), type: 'NS_TRIGGER', skillRef: { kind: 'public' }, targetIds: [900001] },
      { ...baselineEx('hit1', 100), targetIds: [-1] },
      { ...baselineEx('hit2', 300), targetIds: [-1] },
      { ...baselineEx('hit3', 500), targetIds: [-1] },
    ]
    const result = simulate(value)
    expect(result.errors).toEqual([])
    expect(result.effectLedger.map(e => e.frame)).toEqual([130, 330, 530])

    // Slice [F200, F400] excludes hit1 (F130) & hit3 (F530), keeps hit2 (F330) WITH F100's +100% ATK buff still active!
    const sliced = filterDamageEntries({
      skillEntries: result.effectLedger,
      scopeMode: 'skills',
      maxFrame: 600,
      timeWindow: { enabled: true, startFrame: 200, endFrame: 400, displayUnit: 'frame' },
    })
    expect(sliced.entries.map(e => e.frame)).toEqual([330])
    expect(sliced.window).toMatchObject({ startFrame: 200, endFrame: 400, durationFrames: 200, sliced: true })
    const sum = summarizeDamage(sliced.entries, sliced.window.durationFrames)
    expect(sum.expected).toBe(1700)
    expect(sum.dps).toBeCloseTo(1700 / (200 / 30), 4)

    // Extended DamageConfig validation
    const valid = {
      ...defaultDamageConfig(),
      scopeMode: 'all_with_aa' as const,
      weakTypeOnly: true,
      timeWindow: { enabled: true, startFrame: 900, endFrame: 1800, displayUnit: 'ms' as const },
      probability: { enabled: true, lower: 6500000, upper: null },
    }
    expect(isDamageConfig(valid)).toBe(true)
    expect(isDamageConfig({ ...valid, scopeMode: 'bad' })).toBe(false)
    expect(isDamageConfig({ ...valid, timeWindow: { enabled: true, startFrame: -1, endFrame: 100, displayUnit: 'ms' } })).toBe(false)
    expect(isDamageConfig({ ...valid, probability: { enabled: true, lower: -5, upper: null } })).toBe(false)
  })
})
