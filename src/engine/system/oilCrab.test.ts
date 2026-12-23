import { describe, expect, it } from 'vitest'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import type { DamageEstimate } from '../../domain/damage'
import { OIL_CRAB_BOSS_ID, type CrabConfig, type CrabPart } from '../../domain/oilCrab'
import type { Student } from '../../types/student'
import { baselineBattle, baselineEx, baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { SimulationEngine } from '../core/simulationEngine'
import type { BattleEnv, Intent } from '../model/types'
import { filterDamageEntries, summarizeDamage } from './damageSummary'

function supported(value: DamageEstimate | undefined) {
  expect(value?.status).toBe('estimated')
  if (!value || value.status !== 'estimated') throw new Error(value?.reasons.join('; ') ?? 'missing damage')
  return value
}

function makeAttacker(
  id: number,
  bulletType: 'Explosion' | 'Mystic' | 'Pierce' = 'Mystic',
  overrides: Partial<Student> = {},
): Student {
  const unit = baselineStudent(id)
  Object.assign(unit, {
    ATK: 1000,
    DEF: 100,
    Crit: 0,
    CritDMG: 20000,
    Accuracy: 100,
    Stability: 1000,
    Street: 2,
    BulletType: bulletType,
    Ammo: 4,
    AmmoCost: 1,
    Regen: 700,
    ...overrides,
  })
  unit.Skills.N = {
    Effects: [{ Type: 'Damage', Scale: [10000], Hits: [10000], Block: 1 }],
    Frames: {
      AttackEnterDuration: 10,
      AttackStartDuration: 10,
      AttackIngDuration: 10,
      AttackEndDuration: 10,
      AttackBurstRoundOverDelay: 10,
      AttackReloadDuration: 20,
    },
  }
  unit.Skills.E = {
    ...unit.Skills.E,
    Cost: [0, 0, 0, 0, 0],
    Duration: 30,
    Effects: [{ Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 20 }],
  }
  unit.Skills.P = {
    ...unit.Skills.P,
    Duration: 20,
    Effects: [{ Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 10 }],
  }
  return unit
}

function makeDamageConfig(students: readonly Student[]) {
  const config = defaultDamageConfig()
  config.enabled = true
  config.enemy.level = 100
  config.enemy.defense = 99999 // Oil Crab must use part defense from crabState, never this fallback.
  config.enemy.evasion = 0
  config.enemy.criticalResistance = 0
  config.enemy.criticalDamageResistance = 0
  for (const s of students) {
    config.students[s.Id] = defaultDamageStats(s)
  }
  return config
}

function makeEnv(
  damage: ReturnType<typeof defaultDamageConfig>,
  oilCrab?: CrabConfig,
  overrides: Partial<BattleEnv> = {},
): BattleEnv {
  return {
    bossId: OIL_CRAB_BOSS_ID,
    difficulty: 6, // Torment
    armorType: 'HeavyArmor', // Deliberately different from Oil Crab part armors to prove crabState overrides it.
    terrain: 0,
    maxFrame: 600,
    damage,
    ...(oilCrab ? { oilCrab } : {}),
    ...overrides,
  }
}

describe('Oil Crab (bossId=14) engine integration', () => {
  it('resolves parts at actual hit frame for EX, NS, AA, and SS, applies armor/defense/multipliers, and tags ledger parts', () => {
    const mystic = makeAttacker(901001, 'Mystic')
    const explosion = makeAttacker(901002, 'Explosion')
    // EX hits at castFrame + 20, NS hits at castFrame + 10.
    // Target switches from belly (Unarmed) to ship (LightArmor) at frame 115:
    // - EX cast at F100 hits at F120 -> ship (LightArmor, Torment: DEF 1200, damageTaken 0.5*0.7=0.35, exMult 0.2, weakMult 2)
    // - NS cast at F100 hits at F110 -> belly (Unarmed, Torment: DEF 1200, damageTaken 0.5*0.5=0.25, exMult 1, weakMult 1)
    const students = new Map([[mystic.Id, mystic], [explosion.Id, explosion]])
    const oilCrab: CrabConfig = {
      targets: [{ frame: 115, part: 'ship', action: 'all' }],
    }
    const damage = makeDamageConfig([mystic, explosion])

    const result = new SimulationEngine().simulateInput({
      env: makeEnv(damage, oilCrab, { maxFrame: 220 }),
      formation: { mode: 'normal', slots: [mystic.Id, explosion.Id] },
      students,
      intents: [
        { id: 'm-ns', frame: 100, type: 'NS_TRIGGER', issuerId: mystic.Id, targetIds: [-1], priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
        { id: 'e-ex', frame: 100, type: 'EX_CAST', issuerId: explosion.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const mysticNs = result.effectLedger.find(e => e.issuerId === mystic.Id && e.frame === 110)!
    const explosionEx = result.effectLedger.find(e => e.issuerId === explosion.Id && e.frame === 120)!
    expect(mysticNs.crabPart).toBe('belly')
    expect(explosionEx.crabPart).toBe('ship')

    // Mystic vs belly (Unarmed, weak): armorMultiplier=2, DEF=1200 -> defMult=1/(1+0.72), damageTaken=0.25, exMult=1, weakMult=1
    const nsDmg = supported(mysticNs.damage)
    expect(nsDmg.factors.defense).toBe(1200)
    expect(nsDmg.factors.armorMultiplier).toBe(2)
    expect(nsDmg.factors.damageMultiplier).toBeCloseTo(0.25, 6)

    // Explosion vs ship (LightArmor, weak): armorMultiplier=2, DEF=1200, damageTaken=0.35, exMult=0.2, weakMult=2 -> 0.14
    const exDmg = supported(explosionEx.damage)
    expect(exDmg.factors.defense).toBe(1200)
    expect(exDmg.factors.armorMultiplier).toBe(2)
    expect(exDmg.factors.damageMultiplier).toBeCloseTo(0.35 * 0.2 * 2, 6)

    // AA ledger also marks part dynamically: before F115 -> belly, at/after F115 -> ship
    const aaBefore = result.normalAttackLedger?.filter(e => e.frame < 115) ?? []
    const aaAfter = result.normalAttackLedger?.filter(e => e.frame >= 115) ?? []
    expect(aaBefore.length).toBeGreaterThan(0)
    expect(aaAfter.length).toBeGreaterThan(0)
    expect(aaBefore.every(e => e.crabPart === 'belly')).toBe(true)
    expect(aaAfter.every(e => e.crabPart === 'ship')).toBe(true)
  })

  it('applies P2 steel defenseMultiplier (5x on Torment) and weakMultiplier only to weak bullet types', () => {
    const explosion = makeAttacker(901011, 'Explosion') // Weak vs LightArmor (steel)
    const mystic = makeAttacker(901012, 'Mystic') // Not weak vs LightArmor (steel)
    const students = new Map([[explosion.Id, explosion], [mystic.Id, mystic]])
    const oilCrab: CrabConfig = {
      p2Frame: 50,
      windows: [{ kind: 'steel', start: 50, end: 200 }],
      targets: [{ frame: 50, part: 'steel', action: 'EX' }],
    }
    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([explosion, mystic]), oilCrab, { maxFrame: 200 }),
      formation: { mode: 'normal', slots: [explosion.Id, mystic.Id] },
      students,
      intents: [
        { id: 'exp-ex', frame: 60, type: 'EX_CAST', issuerId: explosion.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'mys-ex', frame: 60, type: 'EX_CAST', issuerId: mystic.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const expHit = result.effectLedger.find(e => e.issuerId === explosion.Id)!
    const mysHit = result.effectLedger.find(e => e.issuerId === mystic.Id)!
    expect(expHit.crabPart).toBe('steel')
    expect(mysHit.crabPart).toBe('steel')

    // P2 steel Torment: base DEF 2000 * defenseMultiplier 5 = 10000; damageTaken = 0.5; weakMultiplier = 4 (Explosion only)
    const expDmg = supported(expHit.damage)
    const mysDmg = supported(mysHit.damage)
    expect(expDmg.factors.defense).toBe(10000)
    expect(mysDmg.factors.defense).toBe(10000)
    expect(expDmg.factors.armorMultiplier).toBe(2)
    expect(mysDmg.factors.armorMultiplier).toBe(1)
    expect(expDmg.factors.damageMultiplier).toBeCloseTo(0.5 * 4, 6)
    expect(mysDmg.factors.damageMultiplier).toBeCloseTo(0.5 * 1, 6)
  })

  it('diagnoses blocked targets explicitly (ex_only / transition), excludes blocked hits from damage, and does not apply blocked debuffs', () => {
    const caster = makeAttacker(901021, 'Mystic')
    caster.Skills.P.Effects = [
      { Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Value: [[-3000]], Duration: 10000, ApplyFrame: 0, Channel: 1 },
      { Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 0 },
    ]
    const oilCrab: CrabConfig = {
      // left claw is EX-only -> NS at F50 is blocked with ex_only; transition at F100..200 -> transition
      transitionStart: 100,
      p2Frame: 200,
      targets: [{ frame: 0, part: 'left', action: 'all' }],
    }
    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([caster]), oilCrab, { maxFrame: 250 }),
      formation: { mode: 'normal', slots: [caster.Id] },
      students: new Map([[caster.Id, caster]]),
      intents: [
        { id: 'blocked-ns', frame: 50, type: 'NS_TRIGGER', issuerId: caster.Id, targetIds: [-1], priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
      ],
    })

    expect(result.errors).toEqual([])
    const blockedDiags = result.schedulingDiagnostics.filter(d => d.code === 'OIL_CRAB_TARGET_BLOCKED')
    expect(blockedDiags.some(d => d.frame === 50 && d.message === 'ex_only')).toBe(true)
    expect(result.effectAudit).toContainEqual(expect.objectContaining({
      frame: 50,
      action: 'rejected',
      detail: 'oil_crab_blocked:left:ex_only',
    }))
    const blockedEntry = result.effectLedger.find(e => e.frame === 50)!
    expect(blockedEntry.crabPart).toBe('left')
    expect(blockedEntry.damage).toEqual({ status: 'unsupported', reasons: ['ex_only'] })
    expect(summarizeDamage(result.effectLedger, 250)).toMatchObject({ expected: 0, estimated: 0, excluded: 1 })
  })

  it('links armor-conditioned SS (10061 Unarmed armor_attack) to the active part armor', () => {
    // 10061 has ssSchedulingRule = 'armor_attack' checking armor === 'Unarmed'.
    const unit = makeAttacker(10061, 'Mystic')
    unit.Skills.EP.Effects = [
      { Type: 'Damage', Target: 'Enemy', Scale: [5000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 0 },
    ]
    const oilCrab: CrabConfig = {
      // F0..99: belly (Unarmed) -> SS triggers; F100+: ship (LightArmor) -> SS must NOT trigger
      targets: [{ frame: 100, part: 'ship', action: 'all' }],
    }
    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([unit]), oilCrab, { maxFrame: 180 }),
      formation: { mode: 'normal', slots: [unit.Id] },
      students: new Map([[unit.Id, unit]]),
      intents: [
        { id: 'ex-belly', frame: 10, type: 'EX_CAST', issuerId: unit.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'ex-ship', frame: 110, type: 'EX_CAST', issuerId: unit.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const ssHits = result.effectLedger.filter(e => e.skillRef.kind === 'extra_passive')
    expect(ssHits.length).toBeGreaterThan(0)
    expect(ssHits.every(e => e.crabPart === 'belly' && e.frame < 100)).toBe(true)
    expect(ssHits.some(e => e.crabPart === 'ship')).toBe(false)
  })

  it('shares stat debuffs across parts without duplication, isolates DoT per part, and clears enemy debuffs on phase transition', () => {
    const debuffer = makeAttacker(901031, 'Mystic')
    const striker = makeAttacker(901032, 'Explosion')
    // Debuffer EX applies DEF -50% (shared) + Poison DoT (part-local, ticks every 30 frames for 300 frames).
    debuffer.Skills.E.Effects = [
      { Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 101 },
      { Type: 'DamageDebuff', Target: 'Enemy', Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 10000, Period: 1000, Icon: 'Poison' },
    ]
    // Striker EX also applies a self ATK buff (must survive phase transition) and deals damage.
    striker.Skills.E.Effects = [
      { Type: 'Buff', Target: 'Self', Stat: 'AttackPower_Coefficient', Value: [[5000]], Duration: 20000, ApplyFrame: 0, Channel: 201 },
      { Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 0 },
    ]
    // Give debuffer a second DEF debuff cast on a different part to verify non-duplication.
    debuffer.Skills.P.Effects = [
      { Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 101 },
    ]

    const oilCrab: CrabConfig = {
      p2Frame: 200,
      windows: [{ kind: 'left', start: 0, end: 199 }],
      targets: [
        { frame: 0, part: 'left', action: 'EX', studentId: debuffer.Id },
        { frame: 50, part: 'ship', action: 'all' },
      ],
    }

    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([debuffer, striker]), oilCrab, { maxFrame: 260 }),
      formation: { mode: 'normal', slots: [debuffer.Id, striker.Id] },
      students: new Map([[debuffer.Id, debuffer], [striker.Id, striker]]),
      intents: [
        // F10: debuffer EX hits left -> shared DEF -50% + left-local Poison (ticks F40, F70, F100, F130, F160, F190; cleared at F200!)
        { id: 'debuff-left', frame: 10, type: 'EX_CAST', issuerId: debuffer.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        // F60: debuffer NS hits ship with same Channel 101 -> replaces shared DEF -50% instead of stacking to -100%
        { id: 'debuff-ship', frame: 60, type: 'NS_TRIGGER', issuerId: debuffer.Id, targetIds: [-1], priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
        // F80: striker EX hits ship -> sees shared DEF -50% (1200 * 0.5 = 600, NOT 0)
        { id: 'hit-p1-ship', frame: 80, type: 'EX_CAST', issuerId: striker.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        // F210 (P2): striker EX hits belly -> enemy DEF debuff cleared at P2 (DEF = 2000), while striker self ATK +50% survived!
        { id: 'hit-p2-belly', frame: 210, type: 'EX_CAST', issuerId: striker.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const p1ShipHit = result.effectLedger.find(e => e.issuerId === striker.Id && e.frame === 80)!
    expect(p1ShipHit.crabPart).toBe('ship')
    expect(supported(p1ShipHit.damage).factors.defense).toBe(600)

    // Poison ticks stay isolated on 'left' even after targets switched to 'ship' at F50, and stop completely at P2 (F200).
    const poisonTicks = result.effectLedger.filter(e => e.effectType === 'DamageDebuff')
    expect(poisonTicks.length).toBeGreaterThan(2)
    expect(poisonTicks.every(e => e.crabPart === 'left')).toBe(true)
    expect(poisonTicks.every(e => e.frame < 200)).toBe(true)

    // P2 belly hit has full P2 DEF (2000) because enemy debuffs were cleared, and retains striker's +50% self ATK buff (1500).
    const p2BellyHit = result.effectLedger.find(e => e.issuerId === striker.Id && e.frame === 210)!
    expect(p2BellyHit.crabPart).toBe('belly')
    const p2Dmg = supported(p2BellyHit.damage)
    expect(p2Dmg.factors.defense).toBe(2000)
    expect(p2Dmg.factors.attack).toBe(1500)
  })

  it('grants +100% cost regen during crane groggy window and non-stacking +25% ATK & +75% AttackSpeed for 35s during drumBuff', () => {
    const unit = makeAttacker(901041, 'Mystic')
    const students = new Map([[unit.Id, unit]])
    const lanes = baselineLanes([unit])
    const slotLevels = baselineSlots(lanes)
    lanes[0].skills.push(
      { eventId: 'ex-before-drum', type: 'ex', name: 'EX', startFrame: 60, studentId: unit.Id, targetIds: [-1], triggerSource: 'manual', skillRef: { kind: 'ex' } },
      { eventId: 'ex-during-drum', type: 'ex', name: 'EX', startFrame: 200, studentId: unit.Id, targetIds: [-1], triggerSource: 'manual', skillRef: { kind: 'ex' } },
      { eventId: 'ex-after-drum', type: 'ex', name: 'EX', startFrame: 1300, studentId: unit.Id, targetIds: [-1], triggerSource: 'manual', skillRef: { kind: 'ex' } },
    )

    const oilCrab: CrabConfig = {
      p2Frame: 50,
      windows: [{ kind: 'groggy', start: 100, end: 150 }],
      // Two drums at F150 and F180 -> drumBuff active F150..F1229 (35s=1050 frames from latest drum), non-stacking (+25% only).
      drums: [{ frame: 150, stacks: 1 }, { frame: 180, stacks: 2 }],
    }

    const withGimmicks = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: OIL_CRAB_BOSS_ID,
      difficulty: 6,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 1400,
      damage: makeDamageConfig([unit]),
      oilCrab,
    })

    expect(withGimmicks.errors).toEqual([])
    // Groggy window F100..F149: baseRegen=700, groggy gives +100% -> 1400/frame.
    expect(withGimmicks.costHistory[100] - withGimmicks.costHistory[99]).toBe(1400)
    expect(withGimmicks.costHistory[149] - withGimmicks.costHistory[148]).toBe(1400)
    expect(withGimmicks.costHistory[150] - withGimmicks.costHistory[149]).toBe(700)

    // DrumBuff ATK: before F150 -> 1000, during drumBuff (hit @ F220) -> 1250 (+25%, NOT +50%), after F1230 (hit @ F1320) -> 1000.
    const beforeDrum = supported(withGimmicks.effectLedger.find(e => e.frame === 80)?.damage)
    const duringDrum = supported(withGimmicks.effectLedger.find(e => e.frame === 220)?.damage)
    const afterDrum = supported(withGimmicks.effectLedger.find(e => e.frame === 1320)?.damage)
    expect(beforeDrum.factors.attack).toBe(1000)
    expect(duringDrum.factors.attack).toBe(1250)
    expect(afterDrum.factors.attack).toBe(1000)

    // DrumBuff AttackSpeed +25% produces strictly more normal attacks inside F150..F1150 than without drums.
    const noDrums = runSimulation({
      lanes: baselineLanes([unit]),
      students,
      slotLevels,
      bossId: OIL_CRAB_BOSS_ID,
      difficulty: 6,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 1200,
      damage: makeDamageConfig([unit]),
      oilCrab: { p2Frame: 50 },
    })
    const withDrumsAa = runSimulation({
      lanes: baselineLanes([unit]),
      students,
      slotLevels,
      bossId: OIL_CRAB_BOSS_ID,
      difficulty: 6,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 1200,
      damage: makeDamageConfig([unit]),
      oilCrab: { p2Frame: 50, drums: [{ frame: 150, stacks: 1 }] },
    })
    const countAa = (res: typeof noDrums) =>
      res.normalAttackLedger?.filter(e => e.frame >= 150 && e.frame < 1200).length ?? 0
    expect(countAa(withDrumsAa)).toBeGreaterThan(countAa(noDrums))
  })

  it('uses default Oil Crab config when oilCrab is omitted for bossId=14, and keeps other bosses unchanged', () => {
    const unit = makeAttacker(901051, 'Mystic')
    const students = new Map([[unit.Id, unit]])
    const intent: Intent = {
      ...baselineEx('hit', 50, unit.Id),
      targetIds: [-1],
    }

    // bossId=14 without oilCrab config defaults to P1 belly (Unarmed, DEF 1200, damageTaken 0.25 on Torment).
    const defaultCrab = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([unit]), undefined, { maxFrame: 120 }),
      formation: { mode: 'normal', slots: [unit.Id] },
      students,
      intents: [intent],
    })
    expect(defaultCrab.errors).toEqual([])
    const crabEntry = defaultCrab.effectLedger[0]
    expect(crabEntry.crabPart).toBe('belly')
    expect(supported(crabEntry.damage).factors).toMatchObject({
      defense: 1200,
      armorMultiplier: 2,
      damageMultiplier: 0.25,
    })

    // Non-Oil-Crab boss (bossId=1) ignores oilCrab completely and keeps original behavior.
    const base = baselineBattle(1)
    base.students.set(unit.Id, unit)
    base.formation.slots = [unit.Id]
    const otherDamage = makeDamageConfig([unit])
    otherDamage.enemy.defense = 1000
    const withoutCrab = new SimulationEngine().simulateInput({
      ...base,
      env: { bossId: 1, difficulty: 6, armorType: 'LightArmor', terrain: 0, maxFrame: 120, damage: otherDamage },
      intents: [intent],
    })
    const withIgnoredCrab = new SimulationEngine().simulateInput({
      ...base,
      env: {
        bossId: 1,
        difficulty: 6,
        armorType: 'LightArmor',
        terrain: 0,
        maxFrame: 120,
        damage: otherDamage,
        oilCrab: { p2Frame: 0, windows: [{ kind: 'groggy', start: 0, end: 120 }], drums: [{ frame: 0, stacks: 3 }] },
      },
      intents: [intent],
    })
    expect(withIgnoredCrab).toEqual(withoutCrab)
    expect(withIgnoredCrab.effectLedger[0].crabPart).toBeUndefined()
  })

  it('keeps P2 DoT ticks locked to their original part (steel) after target switch without same-phase window_closed blocking', () => {
    const dotCaster = makeAttacker(901061, 'Explosion')
    dotCaster.Skills.E.Effects = [
      { Type: 'DamageDebuff', Target: 'Enemy', Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 4000, Period: 1000, Icon: 'Burn' },
    ]
    const oilCrab: CrabConfig = {
      p2Frame: 100,
      windows: [{ kind: 'steel', start: 100, end: 200 }],
      targets: [
        { frame: 100, part: 'steel', action: 'EX' },
        { frame: 120, part: 'belly', action: 'all' },
      ],
    }

    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([dotCaster]), oilCrab, { maxFrame: 240 }),
      formation: { mode: 'normal', slots: [dotCaster.Id] },
      students: new Map([[dotCaster.Id, dotCaster]]),
      intents: [
        { id: 'p2-burn', frame: 110, type: 'EX_CAST', issuerId: dotCaster.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const ticks = result.effectLedger.filter(e => e.effectType === 'DamageDebuff')
    expect(ticks.map(t => t.frame)).toEqual([110, 140, 170, 200, 230])
    expect(ticks.every(t => t.crabPart === 'steel')).toBe(true)
    expect(ticks.every(t => supported(t.damage).factors.defense === 10000)).toBe(true)
  })

  it('filters weakTypeOnly per entry crabPart armor rather than global armorType across mixed parts', () => {
    const mystic = makeAttacker(901071, 'Mystic') // Weak vs belly (Unarmed), NOT ship (LightArmor)
    const explosion = makeAttacker(901072, 'Explosion') // Weak vs ship (LightArmor), NOT belly (Unarmed)
    const students = new Map([[mystic.Id, mystic], [explosion.Id, explosion]])
    const oilCrab: CrabConfig = {
      // F0..99: belly (Unarmed); F100+: ship (LightArmor)
      targets: [{ frame: 100, part: 'ship', action: 'all' }],
    }
    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([mystic, explosion]), oilCrab, { maxFrame: 190 }),
      formation: { mode: 'normal', slots: [mystic.Id, explosion.Id] },
      students,
      intents: [
        // Both cast EX at F10 (hits belly @ F30) and F110 (hits ship @ F130)
        { id: 'm-belly', frame: 10, type: 'EX_CAST', issuerId: mystic.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'e-belly', frame: 10, type: 'EX_CAST', issuerId: explosion.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'm-ship', frame: 110, type: 'EX_CAST', issuerId: mystic.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'e-ship', frame: 110, type: 'EX_CAST', issuerId: explosion.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const filteredSkills = filterDamageEntries({
      skillEntries: result.effectLedger,
      scopeMode: 'ex_only',
      weakTypeOnly: true,
      armorType: 'HeavyArmor', // Global armorType is Pierce-weak, must NOT override per-entry crabPart armor.
      students,
      maxFrame: 190,
    })
    expect(filteredSkills.excludedByWeakType).toBe(2)
    expect(filteredSkills.entries.map(e => [e.issuerId, e.crabPart])).toEqual([
      [mystic.Id, 'belly'],
      [explosion.Id, 'ship'],
    ])

    const filteredWithAa = filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode: 'all_with_aa',
      weakTypeOnly: true,
      armorType: 'HeavyArmor',
      students,
      maxFrame: 190,
    })
    expect(filteredWithAa.normalAttackCount).toBeGreaterThan(0)
    expect(filteredWithAa.excludedByWeakType).toBeGreaterThan(2)
    expect(filteredWithAa.entries.every(e =>
      (e.crabPart === 'belly' && e.issuerId === mystic.Id)
      || (e.crabPart === 'ship' && e.issuerId === explosion.Id),
    )).toBe(true)
  })

  it('targets different Oil Crab parts on consecutive EX casts via bridge (including targetId=-1) and falls back to automatic rules when omitted', () => {
    const explosion = makeAttacker(901101, 'Explosion')
    const students = new Map([[explosion.Id, explosion]])
    const lanes = baselineLanes([explosion])
    const slotLevels = baselineSlots(lanes)
    lanes[0].skills.push(
      { eventId: 'ex-ship', type: 'ex', name: 'EX', startFrame: 20, studentId: explosion.Id, targetId: -1, crabTarget: 'ship', triggerSource: 'manual', skillRef: { kind: 'ex' } },
      { eventId: 'ex-left', type: 'ex', name: 'EX', startFrame: 100, studentId: explosion.Id, targetIds: [-1], crabTarget: 'left', triggerSource: 'manual', skillRef: { kind: 'ex' } },
      { eventId: 'ex-auto', type: 'ex', name: 'EX', startFrame: 180, studentId: explosion.Id, targetIds: [-1], triggerSource: 'manual', skillRef: { kind: 'ex' } },
    )
    const oilCrab: CrabConfig = {
      windows: [{ kind: 'left', start: 0, end: 300 }],
      targets: [{ frame: 0, part: 'belly', action: 'all' }],
    }

    const result = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: OIL_CRAB_BOSS_ID,
      difficulty: 6,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 240,
      damage: makeDamageConfig([explosion]),
      oilCrab,
    })

    expect(result.errors).toEqual([])
    expect(result.effectLedger.map(e => [e.frame, e.crabPart])).toEqual([
      [40, 'ship'],
      [120, 'left'],
      [200, 'belly'],
    ])

    const shipDmg = supported(result.effectLedger[0].damage)
    expect(shipDmg.factors.armorMultiplier).toBe(2)
    expect(shipDmg.factors.defense).toBe(1200)
    expect(shipDmg.factors.damageMultiplier).toBeCloseTo(0.35 * 0.2 * 2, 6)

    const leftDmg = supported(result.effectLedger[1].damage)
    expect(leftDmg.factors.armorMultiplier).toBe(0.5)
    expect(leftDmg.factors.defense).toBe(1200)
    expect(leftDmg.factors.damageMultiplier).toBeCloseTo(0.35, 6)

    const bellyDmg = supported(result.effectLedger[2].damage)
    expect(bellyDmg.factors.armorMultiplier).toBe(0.5)
    expect(bellyDmg.factors.defense).toBe(1200)
    expect(bellyDmg.factors.damageMultiplier).toBeCloseTo(0.25, 6)
  })

  it('keeps per-event crabTarget isolated without polluting global target rules, subsequent skills, or normal attacks', () => {
    const mystic = makeAttacker(901111, 'Mystic')
    const students = new Map([[mystic.Id, mystic]])
    const oilCrab: CrabConfig = {
      windows: [{ kind: 'left', start: 0, end: 300 }],
      targets: [
        { frame: 0, part: 'belly', action: 'all' },
        { frame: 150, part: 'ship', action: 'all' },
      ],
    }

    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([mystic]), oilCrab, { maxFrame: 220 }),
      formation: { mode: 'normal', slots: [mystic.Id] },
      students,
      intents: [
        { id: 'ex-left', frame: 50, type: 'EX_CAST', issuerId: mystic.Id, targetIds: [-1], crabTarget: 'left', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'ns-auto', frame: 90, type: 'NS_TRIGGER', issuerId: mystic.Id, targetIds: [-1], priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
        { id: 'ex-auto', frame: 160, type: 'EX_CAST', issuerId: mystic.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    expect(result.effectLedger.map(e => [e.frame, e.skillRef.kind, e.crabPart])).toEqual([
      [70, 'ex', 'left'],
      [100, 'public', 'belly'],
      [180, 'ex', 'ship'],
    ])

    const aaBefore = result.normalAttackLedger?.filter(e => e.frame < 150) ?? []
    const aaAfter = result.normalAttackLedger?.filter(e => e.frame >= 150) ?? []
    expect(aaBefore.length).toBeGreaterThan(0)
    expect(aaAfter.length).toBeGreaterThan(0)
    expect(aaBefore.every(e => e.crabPart === 'belly')).toBe(true)
    expect(aaAfter.every(e => e.crabPart === 'ship')).toBe(true)
    expect(oilCrab.targets).toEqual([
      { frame: 0, part: 'belly', action: 'all' },
      { frame: 150, part: 'ship', action: 'all' },
    ])
  })

  it('judges TargetProp and armor_attack SS by explicit part armor while keeping allies and non-14 bosses unaffected', () => {
    // 1. TargetProp ArmorType condition uses explicit crabTarget armor.
    const propCaster = makeAttacker(901121, 'Explosion')
    propCaster.Skills.E.Effects = [
      {
        Type: 'Damage',
        Target: 'Enemy',
        Scale: [10000],
        Hits: [10000],
        CriticalCheck: 'Never',
        ApplyFrame: 0,
        Condition: { Type: 'TargetProp', Parameter: 'ArmorType', Value: 'LightArmor' },
      },
    ]
    const bellyOnly: CrabConfig = { targets: [{ frame: 0, part: 'belly', action: 'all' }] }
    const propAuto = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([propCaster]), bellyOnly, { maxFrame: 80 }),
      formation: { mode: 'normal', slots: [propCaster.Id] },
      students: new Map([[propCaster.Id, propCaster]]),
      intents: [{ id: 'auto', frame: 10, type: 'EX_CAST', issuerId: propCaster.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' }],
    })
    expect(propAuto.errors).toEqual([expect.objectContaining({ type: 'INVALID_CONDITION' })])

    const propShip = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([propCaster]), bellyOnly, { maxFrame: 80 }),
      formation: { mode: 'normal', slots: [propCaster.Id] },
      students: new Map([[propCaster.Id, propCaster]]),
      intents: [{ id: 'ship', frame: 10, type: 'EX_CAST', issuerId: propCaster.Id, targetIds: [-1], crabTarget: 'ship', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' }],
    })
    expect(propShip.errors).toEqual([])
    expect(propShip.effectLedger[0].crabPart).toBe('ship')
    expect(supported(propShip.effectLedger[0].damage).factors.armorMultiplier).toBe(2)

    // 2. 10061 armor_attack SS checks explicit part armor (Unarmed on belly, LightArmor on ship).
    const armorUnit = makeAttacker(10061, 'Mystic')
    armorUnit.Skills.EP.Effects = [
      { Type: 'Damage', Target: 'Enemy', Scale: [5000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 0 },
    ]
    const ssRes = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([armorUnit]), { targets: [{ frame: 0, part: 'ship', action: 'all' }] }, { maxFrame: 160 }),
      formation: { mode: 'normal', slots: [armorUnit.Id] },
      students: new Map([[armorUnit.Id, armorUnit]]),
      intents: [
        { id: 'ex-belly', frame: 10, type: 'EX_CAST', issuerId: armorUnit.Id, targetIds: [-1], crabTarget: 'belly', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'ex-ship', frame: 100, type: 'EX_CAST', issuerId: armorUnit.Id, targetIds: [-1], crabTarget: 'ship', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })
    expect(ssRes.errors).toEqual([])
    const ssHits = ssRes.effectLedger.filter(e => e.skillRef.kind === 'extra_passive')
    expect(ssHits).toHaveLength(1)
    expect(ssHits[0]).toMatchObject({ frame: 30, crabPart: 'belly' })

    // 3. Teammate-only skills remain unaffected in Oil Crab.
    const buffer = makeAttacker(901122, 'Mystic')
    buffer.Skills.E.Effects = [
      { Type: 'Buff', Target: 'Ally', Stat: 'AttackPower_Coefficient', Value: [[5000]], Duration: 10000, ApplyFrame: 0, Channel: 1 },
    ]
    const ally = makeAttacker(901123, 'Mystic')
    const allyRes = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([buffer, ally]), { transitionStart: 0, p2Frame: 200 }, { maxFrame: 60 }),
      formation: { mode: 'normal', slots: [buffer.Id, ally.Id] },
      students: new Map([[buffer.Id, buffer], [ally.Id, ally]]),
      intents: [
        { id: 'buff-ally', frame: 10, type: 'EX_CAST', issuerId: buffer.Id, targetIds: [ally.Id], crabTarget: 'steel', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })
    expect(allyRes.errors).toEqual([])
    expect(allyRes.effectAudit).toContainEqual(expect.objectContaining({
      frame: 10,
      issuerId: buffer.Id,
      targetIds: [ally.Id],
      effectType: 'Buff',
      action: 'applied',
    }))

    // 4. Non-14 boss ignores crabTarget completely.
    const otherCaster = makeAttacker(901124, 'Mystic')
    const otherDamage = makeDamageConfig([otherCaster])
    otherDamage.enemy.defense = 1000
    const otherEnv: BattleEnv = { bossId: 1, difficulty: 6, armorType: 'LightArmor', terrain: 0, maxFrame: 100, damage: otherDamage }
    const withoutTarget = new SimulationEngine().simulateInput({
      env: otherEnv,
      formation: { mode: 'normal', slots: [otherCaster.Id] },
      students: new Map([[otherCaster.Id, otherCaster]]),
      intents: [{ id: 'ex-1', frame: 10, type: 'EX_CAST', issuerId: otherCaster.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' }],
    })
    const withTarget = new SimulationEngine().simulateInput({
      env: otherEnv,
      formation: { mode: 'normal', slots: [otherCaster.Id] },
      students: new Map([[otherCaster.Id, otherCaster]]),
      intents: [{ id: 'ex-1', frame: 10, type: 'EX_CAST', issuerId: otherCaster.Id, targetIds: [-1], crabTarget: 'steel', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' }],
    })
    expect(withTarget).toEqual(withoutTarget)
    expect(withTarget.effectLedger[0].crabPart).toBeUndefined()
  })

  it('rejects invalid crabTarget part names and unsupported phases/actions/breaks atomically while ignoring same-phase windows', () => {
    const caster = makeAttacker(901131, 'Mystic')
    const oilCrab: CrabConfig = {
      transitionStart: 120,
      p2Frame: 200,
      broken: { ship: 80 },
      windows: [
        { kind: 'left', start: 20, end: 50 },
        { kind: 'steel', start: 220, end: 260 },
      ],
    }

    // Same-phase EX outside window succeeds (window_closed stripped)
    const allowedOutsideWindow = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([caster]), oilCrab, { maxFrame: 300 }),
      formation: { mode: 'normal', slots: [caster.Id] },
      students: new Map([[caster.Id, caster]]),
      intents: [
        { id: 'p1-left-no-win', frame: 60, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'left', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        { id: 'p2-steel-no-win', frame: 270, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'steel', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })
    expect(allowedOutsideWindow.errors).toEqual([])
    expect(allowedOutsideWindow.effectLedger.map((e) => e.crabPart)).toEqual(['left', 'steel'])

    const cases: Array<{ label: string; intent: Intent; expectedToken: string }> = [
      {
        label: 'unknown part',
        intent: { id: 'bad-part', frame: 30, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'head' as CrabPart, priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        expectedToken: 'head',
      },
      {
        label: 'steel in P1',
        intent: { id: 'p1-steel', frame: 30, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'steel', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        expectedToken: 'steel_unavailable_in_p1',
      },
      {
        label: 'broken ship',
        intent: { id: 'p1-ship-broken', frame: 90, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'ship', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        expectedToken: 'part_broken',
      },
      {
        label: 'NS on EX-only left claw',
        intent: { id: 'p1-ns-left', frame: 30, type: 'NS_TRIGGER', issuerId: caster.Id, targetIds: [-1], crabTarget: 'left', priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
        expectedToken: 'ex_only',
      },
      {
        label: 'transition period',
        intent: { id: 'transition-belly', frame: 150, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'belly', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        expectedToken: 'transition',
      },
      {
        label: 'P1 part in P2',
        intent: { id: 'p2-ship', frame: 230, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], crabTarget: 'ship', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
        expectedToken: 'part_unavailable_in_p2',
      },
      {
        label: 'NS on EX-only steel in P2',
        intent: { id: 'p2-ns-steel', frame: 230, type: 'NS_TRIGGER', issuerId: caster.Id, targetIds: [-1], crabTarget: 'steel', priority: 2, skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['interval'] } },
        expectedToken: 'ex_only',
      },
    ]

    for (const c of cases) {
      const res = new SimulationEngine().simulateInput({
        env: makeEnv(makeDamageConfig([caster]), oilCrab, { maxFrame: 300 }),
        formation: { mode: 'normal', slots: [caster.Id] },
        students: new Map([[caster.Id, caster]]),
        intents: [c.intent],
      })
      expect(res.errors, c.label).toHaveLength(1)
      expect(res.errors[0].type, c.label).toBe('INVALID_TARGET')
      expect(res.errors[0].message, c.label).toContain(c.expectedToken)
      expect(res.actionLogs, c.label).toHaveLength(0)
      expect(res.effectLedger, c.label).toHaveLength(0)
    }

    // Verify cost is not deducted when an explicit crabTarget cast is rejected.
    const costly = makeAttacker(901132, 'Mystic')
    costly.Skills.E.Cost = [1, 1, 1, 1, 1]
    const costCheck = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([costly]), oilCrab, { maxFrame: 520 }),
      formation: { mode: 'normal', slots: [costly.Id] },
      students: new Map([[costly.Id, costly]]),
      intents: [{ id: 'cost-reject', frame: 500, type: 'EX_CAST', issuerId: costly.Id, targetIds: [-1], crabTarget: 'ship', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' }],
    })
    expect(costCheck.errors).toEqual([expect.objectContaining({ frame: 500, type: 'INVALID_TARGET' })])
    expect(costCheck.costHistory[500]).toBe(501 * 700)
  })

  it('moves explicit crabTarget along with a skill event and re-validates phase/eligibility at the new frame', () => {
    const caster = makeAttacker(901141, 'Mystic')
    const students = new Map([[caster.Id, caster]])
    const oilCrab: CrabConfig = {
      p2Frame: 200,
      windows: [{ kind: 'left', start: 40, end: 120 }],
      targets: [{ frame: 0, part: 'belly', action: 'all' }],
    }
    const runAt = (startFrame: number) => {
      const lanes = baselineLanes([caster])
      lanes[0].skills.push({
        eventId: 'move-ex',
        type: 'ex',
        name: 'EX',
        startFrame,
        studentId: caster.Id,
        targetId: -1,
        crabTarget: 'left',
        triggerSource: 'manual',
        skillRef: { kind: 'ex' },
      })
      return runSimulation({
        lanes,
        students,
        slotLevels: baselineSlots(lanes),
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 6,
        armorType: 'HeavyArmor',
        terrain: 0,
        maxFrame: 260,
        damage: makeDamageConfig([caster]),
        oilCrab,
      })
    }

    const at50 = runAt(50)
    expect(at50.errors).toEqual([])
    expect(at50.effectLedger).toHaveLength(1)
    expect(at50.effectLedger[0]).toMatchObject({ frame: 70, crabPart: 'left' })
    expect(supported(at50.effectLedger[0].damage).factors.damageMultiplier).toBeCloseTo(0.35, 6)

    const at80 = runAt(80)
    expect(at80.errors).toEqual([])
    expect(at80.effectLedger).toHaveLength(1)
    expect(at80.effectLedger[0]).toMatchObject({ frame: 100, crabPart: 'left' })
    expect(supported(at80.effectLedger[0].damage).factors.damageMultiplier).toBeCloseTo(0.35, 6)

    // Still in P1 outside window -> succeeds (window_closed stripped)
    const at140 = runAt(140)
    expect(at140.errors).toEqual([])
    expect(at140.effectLedger).toHaveLength(1)
    expect(at140.effectLedger[0]).toMatchObject({ frame: 160, crabPart: 'left' })

    // Moved across P2 -> rejected with part_unavailable_in_p2
    const at220 = runAt(220)
    expect(at220.errors).toEqual([expect.objectContaining({ frame: 220, type: 'INVALID_TARGET' })])
    expect(at220.errors[0].message).toContain('part_unavailable_in_p2')
    expect(at220.effectLedger).toHaveLength(0)
  })

  it('locks DoT ticks to explicit crabTarget across global target switches without same-phase window_closed, and clears at P2', () => {
    const dotCaster = makeAttacker(901151, 'Explosion')
    dotCaster.Skills.E.Effects = [
      { Type: 'DamageDebuff', Target: 'Enemy', Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 5000, Period: 1000, Icon: 'Burn' },
    ]
    const oilCrab: CrabConfig = {
      p2Frame: 150,
      windows: [{ kind: 'left', start: 0, end: 100 }],
      targets: [
        { frame: 0, part: 'belly', action: 'all' },
        { frame: 40, part: 'ship', action: 'all' },
      ],
    }

    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([dotCaster]), oilCrab, { maxFrame: 200 }),
      formation: { mode: 'normal', slots: [dotCaster.Id] },
      students: new Map([[dotCaster.Id, dotCaster]]),
      intents: [
        { id: 'dot-left', frame: 20, type: 'EX_CAST', issuerId: dotCaster.Id, targetIds: [-1], crabTarget: 'left', priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const ticks = result.effectLedger.filter(e => e.effectType === 'DamageDebuff')
    // Ticks at F20, F50, F80, F110, F140 stay on 'left' (including F110/F140 outside window); cleared at P2 (F150).
    expect(ticks.map(t => t.frame)).toEqual([20, 50, 80, 110, 140])
    expect(ticks.every(t => t.crabPart === 'left')).toBe(true)
    expect(ticks.every(t => supported(t.damage).factors.armorMultiplier === 0.5 && supported(t.damage).factors.defense === 1200)).toBe(true)
  })
})
