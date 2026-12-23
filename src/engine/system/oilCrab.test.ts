import { describe, expect, it } from 'vitest'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import type { DamageEstimate } from '../../domain/damage'
import { OIL_CRAB_BOSS_ID, type CrabConfig } from '../../domain/oilCrab'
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

  it('diagnoses blocked targets explicitly, excludes blocked hits from damage, and does not apply blocked debuffs', () => {
    const caster = makeAttacker(901021, 'Mystic')
    caster.Skills.E.Effects = [
      { Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Value: [[-3000]], Duration: 10000, ApplyFrame: 0, Channel: 1 },
      { Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 0 },
    ]
    const oilCrab: CrabConfig = {
      // left window is NOT open at F50 -> window_closed; transition at F100..200 -> transition
      windows: [{ kind: 'left', start: 20, end: 40 }],
      transitionStart: 100,
      p2Frame: 200,
      targets: [{ frame: 0, part: 'left', action: 'EX' }],
    }
    const result = new SimulationEngine().simulateInput({
      env: makeEnv(makeDamageConfig([caster]), oilCrab, { maxFrame: 250 }),
      formation: { mode: 'normal', slots: [caster.Id] },
      students: new Map([[caster.Id, caster]]),
      intents: [
        { id: 'blocked-ex', frame: 50, type: 'EX_CAST', issuerId: caster.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const blockedDiags = result.schedulingDiagnostics.filter(d => d.code === 'OIL_CRAB_TARGET_BLOCKED')
    expect(blockedDiags.some(d => d.frame === 50 && d.message === 'window_closed')).toBe(true)
    expect(result.effectAudit).toContainEqual(expect.objectContaining({
      frame: 50,
      action: 'rejected',
      detail: 'oil_crab_blocked:left:window_closed',
    }))
    const blockedEntry = result.effectLedger.find(e => e.frame === 50)!
    expect(blockedEntry.crabPart).toBe('left')
    expect(blockedEntry.damage).toEqual({ status: 'unsupported', reasons: ['window_closed'] })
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

  it('grants +100% cost regen during crane groggy window and non-stacking +25% ATK & AttackSpeed for 35s during drumBuff', () => {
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

  it('keeps P2 DoT ticks locked to their original part (steel) after target switch and respects half-open windows [start, end)', () => {
    const dotCaster = makeAttacker(901061, 'Explosion')
    dotCaster.Skills.E.Effects = [
      { Type: 'DamageDebuff', Target: 'Enemy', Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 4000, Period: 1000, Icon: 'Burn' },
    ]
    const oilCrab: CrabConfig = {
      p2Frame: 100,
      // steel window [100, 200): F110, F140, F170 are open; F200 is closed (half-open right boundary).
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
        // F110 -> ticks at F110, F140, F170 (steel open), F200 (steel closed -> blocked), F230 (steel closed -> blocked).
        { id: 'p2-burn', frame: 110, type: 'EX_CAST', issuerId: dotCaster.Id, targetIds: [-1], priority: 1, skillRef: { kind: 'ex' }, triggerSource: 'manual' },
      ],
    })

    expect(result.errors).toEqual([])
    const ticks = result.effectLedger.filter(e => e.effectType === 'DamageDebuff')
    expect(ticks.map(t => t.frame)).toEqual([110, 140, 170, 200, 230])
    expect(ticks.every(t => t.crabPart === 'steel')).toBe(true)

    const openTicks = ticks.filter(t => t.frame < 200)
    expect(openTicks.every(t => supported(t.damage).factors.defense === 10000)).toBe(true)
    const closedTicks = ticks.filter(t => t.frame >= 200)
    expect(closedTicks.every(t => t.damage?.status === 'unsupported' && t.damage.reasons[0] === 'window_closed')).toBe(true)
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
})
