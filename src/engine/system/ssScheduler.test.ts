import { expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { defaultDamageConfig } from '../../domain/damage'
import { baselineBattle, baselineEx, baselineStudent } from '../baseline/fixtures'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'
import type { Intent } from '../model/types'
import { allyExThreshold, ssSchedulingRule } from '../../domain/rules/ssSchedulingRules'
import { rules } from '../../domain/rules/GameRules'

const db = data as unknown as StudentDB

function input(ids: number[], maxFrame = 1000): SimulationInput {
  const battle = baselineBattle(ids.length)
  battle.formation.slots = ids
  battle.formation.gearLevels = ids.map(() => 0)
  battle.students = new Map(ids.map(id => [id, structuredClone(db[id])]))
  battle.env.maxFrame = maxFrame
  return { ...battle, intents: [] }
}

function cast(value: SimulationInput, id: number, frames: number[], targets = [id]): void {
  // Standardise EX targeting and cost, retaining the real passive data.
  value.students.get(id)!.Skills.E = { ...baselineBattle(1).students.get(900001)!.Skills.E, Cost: [0], Duration: 30 }
  for (const frame of frames) value.intents.push({ ...baselineEx(`cast-${frame}`, frame, id), targetIds: targets })
}

function ns(id: number, frame: number, targets = [id]): Intent {
  return { id: `ns-${frame}`, frame, issuerId: id, type: 'NS_TRIGGER', priority: 2, targetIds: targets,
    skillRef: { kind: 'public' }, trigger: { source: 'manual', reasons: ['action_event', 'interval'] } }
}

function run(value: SimulationInput) {
  const result = new SimulationEngine().simulateInput(value)
  expect(result.errors).toEqual([])
  const rows = result.effectAudit.filter(r => r.skillRef.kind === 'extra_passive')
  return { result, rows, applied: rows.filter(r => r.action === 'applied') }
}

it('keeps old linked SS, battle-start and random chances out of the new handlers', () => {
  for (const id of [10045, 10074, 20054, 10010, 10021, 10133]) expect(ssSchedulingRule(id)).toBeUndefined()
})

it('repeats timed effects on the correct boundaries, clamps stacks and preserves manual SS', () => {
  const battle = input([10020, 10151], 6010)
  const { applied } = run(battle)
  expect(applied.filter(r => r.issuerId === 10020).map(r => r.frame)).toEqual([900, 1800, 2700, 3600, 4500, 5400])
  const stacking = applied.filter(r => r.issuerId === 10151)
  expect(stacking.map(r => r.frame)).toEqual([1500, 3000, 4500, 6000])
  expect(stacking.map(r => r.value)).toEqual([1, 2, 3, 3].map(n => n * stacking[0].value!))
  battle.intents = [{ id: 'manual', type: 'SS_TRIGGER', frame: 17, issuerId: 10020, priority: 2, targetIds: [10020],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event', 'interval'] } }]
  expect(run(battle).applied.filter(r => r.issuerId === 10020).map(r => r.frame)).toEqual([17])
})

it('distinguishes EX start, duration and completion, and applies the actual SS level', () => {
  const value = input([10000, 10027, 10003])
  value.formation.passiveSkillLevels = [1, 4, 7]
  cast(value, 10000, [10])
  cast(value, 10027, [20])
  cast(value, 10003, [30])
  const { applied, result } = run(value)
  expect(applied.map(r => [r.issuerId, r.frame, r.expiresAt])).toEqual([[10000, 10, 40], [10027, 20, 1220], [10003, 60, 210]])
  expect(applied[1].value).toBe(db[10027].Skills.EP.Effects[0].Value![0][3])
  expect(result.actionLogs.some(a => a.actionType === 'SS')).toBe(false)
  expect(run(value).applied).toEqual(applied)
})

it('counts only successful other students’ EXs and narrows the dealer buff to its caster', () => {
  const value = input([10073, 10117, 10153, 10000])
  value.formation.passiveSkillLevels = [10, 6, 10, 10]
  cast(value, 10073, [5])
  cast(value, 10117, [45])
  cast(value, 10000, [90])
  const { applied } = run(value)
  expect(applied.filter(r => r.issuerId === 10073).map(r => r.frame)).toEqual([90])
  expect(applied.filter(r => r.issuerId === 10117)).toEqual([])
  expect(applied.filter(r => r.issuerId === 10153).map(r => [r.frame, r.targetIds])).toEqual([[90, [10000]]])
  expect([1, 6, 7, 9, 10].map(l => allyExThreshold(10117, l))).toEqual([4, 4, 3, 3, 2])
})

it('applies a manual NS-linked SS at NS start with level-dependent duration and another on completion', () => {
  const value = input([10079, 16005])
  value.formation.passiveSkillLevels = [4, 10]
  value.intents = [ns(10079, 10, [-1]), ns(16005, 15, [-1])]
  const { applied } = run(value)
  expect(applied[0]).toMatchObject({ issuerId: 10079, frame: 10, expiresAt: 760 })
  expect(applied[1]).toMatchObject({ issuerId: 16005, frame: 15 + db[16005].Skills.P.Duration })
})

it('reacts to the tenth completed shot and to a reload without enabling damage', () => {
  const value = input([10109, 10039], 3000)
  const { applied, result } = run(value)
  const shots = (id: number) => result.actionLogs.filter(r => r.studentId === id && r.actionType === 'AA')
  expect(applied.find(r => r.issuerId === 10109)?.frame).toBe(shots(10109)[9].endFrame)
  expect(applied.find(r => r.issuerId === 10039)?.frame).toBe(shots(10039)[4].endFrame)
  expect(result.normalAttackLedger).toBeUndefined()
})

it('removes an uncontrolled buff and ends during-EX effects when crowd control interrupts', () => {
  const value = input([10012, 10000, 10040, 10114, 10001], 150)
  cast(value, 10000, [10])
  value.students.get(10001)!.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Ally', Duration: 1000 }]
  value.intents.push(ns(10001, 20, [10012, 10000, 10040, 10114]))
  const { applied, rows } = run(value)
  expect(applied.filter(r => r.issuerId === 10012).map(r => r.frame)).toEqual([0, 50])
  expect(rows.some(r => r.issuerId === 10000 && r.frame === 20)).toBe(true)
  expect(applied.filter(r => r.effectType === 'Heal').map(r => r.issuerId)).toEqual([10040, 10114])
})

it('links SS to applied healing, not just a skill start', () => {
  const value = input([10108])
  value.intents = [ns(10108, 30)]
  expect(run(value).applied.map(r => r.frame)).toEqual([60])
})

it('triggers debuff-dependent SS follow-ups while enemy debuffs are active, stops on expiry, avoids duplicates/recursion, and ignores damage toggle', () => {
  const value = input([10019, 10024, 10051, 10128], 1300)
  value.formation.deckOrder = undefined
  value.formation.passiveSkillLevels = [10, 7, 4, 1]
  // 10024 real EX at F600 applies enemy ATK- for 10s (F600..F900).
  // 10024 real P deals damage without applying a debuff.
  value.intents = [
    ns(10024, 200, [-1]),
    { ...baselineEx('debuff-ex', 600, 10024), targetIds: [-1] },
    ns(10024, 700, [-1]),
    ns(10024, 1000, [-1]),
  ]

  const { applied, result } = run(value)
  const shotsInWindow = (id: number) => result.actionLogs
    .filter(r => r.studentId === id && r.actionType === 'AA' && r.effectFrame != null && r.effectFrame >= 600 && r.effectFrame < 900)
    .map(r => r.effectFrame!)

  for (const [slot, id] of [[0, 10019], [2, 10051], [3, 10128]] as const) {
    const level = value.formation.passiveSkillLevels[slot]
    const expectedScale = db[id].Skills.EP.Effects[0].Scale![level - 1]
    const hits = applied.filter(r => r.issuerId === id)
    const frames = shotsInWindow(id)
    expect(frames.length).toBeGreaterThan(0)
    expect(hits.map(r => r.frame)).toEqual(frames)
    expect(hits.every(r => r.value === expectedScale && r.targetIds.length === 1 && r.targetIds[0] === -1)).toBe(true)
    expect(hits.some(r => r.frame < 600 || r.frame >= 900)).toBe(false)
  }

  // 10024 triggers on EX (F600), P (F700) and valid AA hit inside [600, 900) (F856 hit / F890 completion with Lv7 PS AttackSpeed), never before F600 or at/after expiry F900.
  const shirokoExpected = [600, 700, ...shotsInWindow(10024)]
  expect(shotsInWindow(10024)).toEqual([856])
  const shirokoHits = applied.filter(r => r.issuerId === 10024)
  expect(shirokoHits.map(r => r.frame)).toEqual(shirokoExpected)
  expect(shirokoHits.every(r => r.value === db[10024].Skills.EP.Effects[0].Scale![6])).toBe(true)
  expect(result.actionLogs.some(r => r.actionType === 'SS')).toBe(false)

  // Duplicate Damage effects inside a single skill action still produce only one follow-up and never recurse.
  const multiDamage = structuredClone(value)
  multiDamage.students.get(10024)!.Skills.P.Effects.push(structuredClone(multiDamage.students.get(10024)!.Skills.P.Effects[0]))
  expect(run(multiDamage).applied.filter(r => r.issuerId === 10024).map(r => r.frame)).toEqual(shirokoExpected)

  // Manual SS overrides automatic SS for that student without disabling teammates.
  const manual = structuredClone(value)
  manual.intents.push({
    id: 'manual-10019-ss', frame: 50, issuerId: 10019, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'] },
  })
  const manualRun = run(manual)
  expect(manualRun.applied.filter(r => r.issuerId === 10019).map(r => r.frame)).toEqual([50])
  expect(manualRun.applied.filter(r => r.issuerId === 10051).map(r => r.frame)).toEqual(shotsInWindow(10051))

  // Enabling damage estimation does not change timeline scheduling or SS trigger frames.
  const withDamage = structuredClone(value)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(result.actionLogs)
  expect(damaged.result.actionEvents).toEqual(result.actionEvents)
  expect(damaged.result.effectAudit).toEqual(result.effectAudit)
  expect(damaged.result.effectLedger.map(e => { const copy = { ...e }; delete copy.damage; return copy })).toEqual(result.effectLedger)
  const ssLedger = damaged.result.effectLedger.filter(e => e.skillRef.kind === 'extra_passive')
  expect(ssLedger.length).toBeGreaterThan(0)
  expect(ssLedger.every(e => e.damage?.status === 'estimated')).toBe(true)
})

it('evaluates conditional AA follow-ups on hit frame rather than completion frame and keeps follow-up if follow-through is interrupted', () => {
  const build = (debuffFrame: number, ccFrame?: number): SimulationInput => {
    const azusa = structuredClone(db[10019])
    const debuffer = baselineStudent(900001)
    const disrupter = baselineStudent(900002)
    debuffer.Skills.P.Effects = [{ Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Channel: 603, Duration: 1000, Value: [[-1000]] }]
    disrupter.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Ally', Duration: 1000 }]
    const battle = baselineBattle(3)
    battle.formation.slots = [10019, 900001, 900002]
    battle.formation.gearLevels = [0, 0, 0]
    battle.formation.passiveSkillLevels = [10, 10, 10]
    battle.students = new Map([[10019, azusa], [900001, debuffer], [900002, disrupter]])
    battle.env.maxFrame = 150
    const intents: Intent[] = [ns(900001, debuffFrame, [-1])]
    if (ccFrame != null) intents.push(ns(900002, ccFrame, [10019]))
    return { ...battle, intents }
  }

  // 10019 first AA hits at F64 and completes at F98.
  // Debuff active F45..F75 covers F64 hit (expired before F98) -> triggers once at F64.
  const hitActive = run(build(45))
  expect(hitActive.result.actionLogs.find(r => r.studentId === 10019 && r.actionType === 'AA'))
    .toMatchObject({ startFrame: 44, effectFrame: 64, endFrame: 98 })
  expect(hitActive.applied.filter(r => r.issuerId === 10019).map(r => r.frame)).toEqual([64])

  // Debuff active F70..F100 misses F64 hit (even though active at F98) -> does not trigger.
  const lateDebuff = run(build(70))
  expect(lateDebuff.result.actionLogs.find(r => r.studentId === 10019 && r.actionType === 'AA'))
    .toMatchObject({ startFrame: 44, effectFrame: 64, endFrame: 98 })
  expect(lateDebuff.applied.filter(r => r.issuerId === 10019)).toEqual([])

  // Interrupting follow-through at F75 (after F64 hit, before F98 completion) still keeps the F64 follow-up, independent of damage toggle.
  const interruptedFollowInput = build(45, 75)
  const interruptedFollow = run(interruptedFollowInput)
  expect(interruptedFollow.result.actionLogs.some(r => r.studentId === 10019 && r.actionType === 'AA')).toBe(false)
  expect(interruptedFollow.applied.filter(r => r.issuerId === 10019).map(r => r.frame)).toEqual([64])

  const withDamage = structuredClone(interruptedFollowInput)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(interruptedFollow.result.actionLogs)
  expect(damaged.result.actionEvents).toEqual(interruptedFollow.result.actionEvents)
  expect(damaged.result.effectAudit).toEqual(interruptedFollow.result.effectAudit)
  expect(damaged.result.effectLedger.map(e => { const copy = { ...e }; delete copy.damage; return copy }))
    .toEqual(interruptedFollow.result.effectLedger)
  expect(damaged.result.normalAttackLedger!.filter(e => e.issuerId === 10019).map(e => e.frame)).toEqual([64])

  // Interrupting windup at F50 (before F64 hit) cancels the shot and prevents the follow-up.
  const interruptedWindup = run(build(45, 50))
  expect(interruptedWindup.result.actionLogs.some(r => r.studentId === 10019 && r.actionType === 'AA')).toBe(false)
  expect(interruptedWindup.applied.filter(r => r.issuerId === 10019)).toEqual([])
})

it('selects the unique tiered SS branch for 10041 across 0..6 active enemy debuffs and downgrades as debuffs expire', () => {
  const misaki = structuredClone(db[10041])
  const d1 = baselineStudent(900001)
  const d2 = baselineStudent(900002)
  const d3 = baselineStudent(900003)
  d1.Skills.P.Effects = [{ Type: 'Buff', Target: 'Enemy', Stat: 'DefensePower_Coefficient', Channel: 603, Duration: 50000, Value: [[-1000]] }]
  d1.Skills.G.Effects = [{ Type: 'Buff', Target: 'Enemy', Stat: 'AttackPower_Coefficient', Channel: 602, Duration: 40000, Value: [[-1000]] }]
  d2.Skills.P.Effects = [{ Type: 'ConcentratedTarget', Target: 'Enemy', Scale: [30000] }]
  d2.Skills.G.Effects = [{ Type: 'DamageDebuff', Target: 'Enemy', Duration: 20000, Period: 4000, Icon: 'Burn', Scale: [1000] }]
  d3.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Enemy', Icon: 'Stunned', Scale: [10000] }]
  d3.Skills.G.Effects = [{ Type: 'Buff', Target: 'Enemy', Stat: 'DodgePoint_Coefficient', Channel: 607, Duration: 2000, Value: [[-1000]] }]

  const battle = baselineBattle(4)
  battle.formation.slots = [10041, 900001, 900002, 900003]
  battle.formation.gearLevels = [0, 1, 1, 1]
  battle.formation.passiveSkillLevels = [5, 10, 10, 10]
  battle.students = new Map([[10041, misaki], [900001, d1], [900002, d2], [900003, d3]])
  battle.env.maxFrame = 2000

  const debuffNs = (id: number, frame: number, kind: 'public' | 'gear_public'): Intent => ({
    id: `debuff-${id}-${kind}-${frame}`, frame, issuerId: id, type: 'NS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind }, trigger: { source: 'manual', reasons: ['action_event'] },
  })
  const value: SimulationInput = {
    ...battle,
    intents: [
      debuffNs(900001, 200, 'public'),       // F200..F1700 (1)
      debuffNs(900001, 400, 'gear_public'),  // F400..F1600 (2)
      debuffNs(900002, 600, 'public'),       // F600..F1500 (3)
      debuffNs(900002, 800, 'gear_public'),  // F800..F1400 (4)
      debuffNs(900003, 1000, 'public'),      // F1000..F1300 (5)
      debuffNs(900003, 1200, 'gear_public'), // F1200..F1260 (6)
      { ...baselineEx('misaki-ex', 1210, 10041), targetIds: [-1] },
    ],
  }

  const branchScale = (group: number) => db[10041].Skills.EP.Effects[group].Scale![4]
  const { applied, result } = run(value)
  const misakiApplied = applied.filter(r => r.issuerId === 10041)

  // F94 (0 debuffs) & F1870 (all expired) do not trigger; F1210 has 6 debuffs clamped to Group 4;
  // F1450 sees 3 active debuffs (Debuff #3 expires at F1500 before F1506 completion).
  expect(misakiApplied.map(r => [r.frame, r.value])).toEqual([
    [274, branchScale(0)],
    [514, branchScale(1)],
    [694, branchScale(2)],
    [934, branchScale(3)],
    [1114, branchScale(4)],
    [1210, branchScale(4)],
    [1450, branchScale(2)],
    [1630, branchScale(0)],
  ])

  // Verify damage estimation works cleanly on resolved single branch without altering timeline.
  const withDamage = structuredClone(value)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(result.actionLogs)
  expect(damaged.result.effectAudit).toEqual(result.effectAudit)
  const misakiSsLedger = damaged.result.effectLedger.filter(e => e.issuerId === 10041 && e.skillRef.kind === 'extra_passive')
  expect(misakiSsLedger).toHaveLength(8)
  expect(misakiSsLedger.every(e => e.damage?.status === 'estimated')).toBe(true)
})

it('triggers CC-dependent SS for 13005 and 16003 only while real enemy CC is active and expires on schedule', () => {
  const value = input([13005, 16003, 13000], 2400)
  value.formation.skillLevels = [5, 1, 5]
  value.formation.passiveSkillLevels = [6, 8, 10]
  // 13000 EX (F400) applies DEF- only; 16003 EX Lv1 (F900) has 0ms CC; 13005 EX Lv5 (F1800) applies Fear F1868..F2021.
  value.intents = [
    { ...baselineEx('akane-debuff', 400, 13000), targetIds: [-1] },
    { ...baselineEx('suzumi-lv1', 900, 16003), targetIds: [-1] },
    { ...baselineEx('kayoko-fear', 1800, 13005), targetIds: [-1] },
  ]

  const { applied, result } = run(value)
  const ccRow = result.effectAudit.find(r => r.issuerId === 13005 && r.effectType === 'CrowdControl' && r.action === 'applied')!
  expect(ccRow).toMatchObject({ frame: 1868, expiresAt: 2021 })
  expect(result.effectAudit.some(r => r.issuerId === 16003 && r.effectType === 'CrowdControl' && r.action === 'applied')).toBe(false)
  expect(result.effectAudit.some(r => r.issuerId === 13005 && r.effectType === 'CrowdControl' && r.action === 'expired' && r.frame === 2021)).toBe(true)

  const shotsDuringCc = (id: number) => result.actionLogs
    .filter(r => r.studentId === id && r.actionType === 'AA' && r.effectFrame != null && r.effectFrame >= 1868 && r.effectFrame < 2021)
    .map(r => r.effectFrame!)
  expect(shotsDuringCc(13005)).toEqual([1972])
  expect(shotsDuringCc(16003)).toEqual([1924])

  expect(applied.filter(r => r.issuerId === 13005).map(r => [r.frame, r.value]))
    .toEqual([[1972, db[13005].Skills.EP.Effects[0].Scale![5]]])
  expect(applied.filter(r => r.issuerId === 16003).map(r => [r.frame, r.value]))
    .toEqual([[1924, db[16003].Skills.EP.Effects[0].Scale![7]]])

  // Manual SS override on 13005 disables only 13005 auto SS.
  const manual = structuredClone(value)
  manual.intents.push({
    id: 'manual-13005-ss', frame: 20, issuerId: 13005, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'] },
  })
  const manualRun = run(manual)
  expect(manualRun.applied.filter(r => r.issuerId === 13005).map(r => r.frame)).toEqual([20])
  expect(manualRun.applied.filter(r => r.issuerId === 16003).map(r => r.frame)).toEqual([1924])

  // Damage toggle does not alter CC-triggered timeline logs or audit.
  const withDamage = structuredClone(value)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(result.actionLogs)
  expect(damaged.result.effectAudit).toEqual(result.effectAudit)
})

it('triggers 10103 SS only on normal attack hits while enemy Poison is active', () => {
  const value = input([10103, 13000, 10000], 2600)
  value.formation.passiveSkillLevels = [7, 10, 10]
  // 13000 EX at F300 applies non-Poison DEF-; 10103 EX at F1200 applies Poison F1219..F2179; 10103 P at F1300 is NS damage (must not trigger).
  value.intents = [
    { ...baselineEx('def-debuff', 300, 13000), targetIds: [-1] },
    { ...baselineEx('poison-ex', 1200, 10103), targetIds: [-1] },
    ns(10103, 1300, [-1]),
  ]

  const { applied, result } = run(value)
  const aaInPoison = result.actionLogs
    .filter(r => r.studentId === 10103 && r.actionType === 'AA' && r.effectFrame != null && r.effectFrame >= 1219 && r.effectFrame < 2179)
    .map(r => r.effectFrame!)
  expect(aaInPoison.length).toBeGreaterThan(0)
  const hits = applied.filter(r => r.issuerId === 10103)
  expect(hits.map(r => r.frame)).toEqual(aaInPoison)
  expect(hits.some(r => r.frame === 1200 || r.frame === 1300 || r.frame < 1219 || r.frame >= 2179)).toBe(false)
  expect(hits.every(r => r.value === db[10103].Skills.EP.Effects[0].Scale![6])).toBe(true)

  const withDamage = structuredClone(value)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(result.actionLogs)
  const poisonSsLedger = damaged.result.effectLedger.filter(e => e.issuerId === 10103 && e.skillRef.kind === 'extra_passive')
  expect(poisonSsLedger).toHaveLength(aaInPoison.length)
  expect(poisonSsLedger.every(e => e.damage?.status === 'estimated')).toBe(true)
})

it('replaces every third normal attack of real student 10075 with SS scale, respects manual override and damage toggle', () => {
  expect(ssSchedulingRule(10075)).toBe('enhanced_bullet')
  const base = input([10075], 1000)
  base.formation.passiveSkillLevels = [4]
  const expectedEnhancedScale = db[10075].Skills.EP.Effects[0].Scale![3]

  const noDamage = run(base)
  expect(noDamage.result.normalAttackLedger).toBeUndefined()
  expect(noDamage.applied).toEqual([])

  const withDamage = structuredClone(base)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(noDamage.result.actionLogs)
  expect(damaged.result.actionEvents).toEqual(noDamage.result.actionEvents)
  expect(damaged.result.effectAudit).toEqual(noDamage.result.effectAudit)
  expect(damaged.result.effectLedger).toEqual(noDamage.result.effectLedger)

  const shots = damaged.result.normalAttackLedger!
  expect(shots.map(e => e.frame)).toEqual([56, 226, 396, 566, 736, 906])
  expect(shots.map(e => [e.skillRef.kind, e.value])).toEqual([
    ['public', 10000],
    ['public', 10000],
    ['extra_passive', expectedEnhancedScale],
    ['public', 10000],
    ['public', 10000],
    ['extra_passive', expectedEnhancedScale],
  ])
  expect(shots.every(e => e.damage?.status === 'estimated')).toBe(true)
  expect(shots[2].damage?.status === 'estimated' && shots[2].damage.factors.scale).toBeCloseTo(expectedEnhancedScale / 10000, 6)

  // Manual SS override disables automatic 3rd-attack replacement.
  const manual = structuredClone(withDamage)
  manual.intents = [{
    id: 'manual-10075-ss', frame: 10, issuerId: 10075, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'] },
  }]
  const manualRun = run(manual)
  expect(manualRun.applied.map(r => r.frame)).toEqual([10])
  expect(manualRun.result.normalAttackLedger!.map(e => [e.skillRef.kind, e.value])).toEqual(
    Array.from({ length: 6 }, () => ['public', 10000]),
  )

  // A rejected invalid SS intent must not disable automatic 3rd-attack replacement.
  const rejected = structuredClone(withDamage)
  rejected.intents = [{
    id: 'invalid-10075-ss', frame: -1, issuerId: 10075, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'] },
  }]
  const rejectedResult = new SimulationEngine().simulateInput(rejected)
  expect(rejectedResult.errors).toHaveLength(1)
  expect(rejectedResult.normalAttackLedger!.map(e => [e.skillRef.kind, e.value])).toEqual([
    ['public', 10000],
    ['public', 10000],
    ['extra_passive', expectedEnhancedScale],
    ['public', 10000],
    ['public', 10000],
    ['extra_passive', expectedEnhancedScale],
  ])
})

it('automates real student 10130 full-auto form NS/SS cycle, enhancement consumption, recast, manual overrides, v1 compatibility and damage toggle', () => {
  expect(ssSchedulingRule(10130)).toBe('during_form')
  expect(rules.nsScheduling.eligibility(db[10130], 0, 1).eligible).toBe(false)
  expect(rules.nsScheduling.eligibility(db[10130], 0, 2).eligible).toBe(true)

  const make10130Battle = (exFrames: number[], maxFrame: number, ruleVersion = 2): SimulationInput => {
    const battle = input([10130, 10000, 10001], maxFrame)
    battle.formation.skillLevels = [5, 5, 5]
    battle.formation.publicSkillLevels = [7, 10, 10]
    battle.formation.passiveSkillLevels = [6, 10, 10]
    battle.intents = exFrames.map((frame, index) => ({
      ...baselineEx(`subaru-ex-${index + 1}`, frame, 10130),
      targetIds: [10130],
    }))
    battle.nsScheduling = { enabled: true, ruleVersion, nsModes: ['automatic', 'manual', 'manual'] }
    return battle
  }

  // 1) Full 5-EX cycle: EX #1..#3 unenhanced -> each form end triggers NS (+1 stack, ApplyFrame 98);
  //    EX #4 consumes 3 stacks on form apply (F2439) -> 10s CritDMG buff + guaranteed crit form, no NS at end;
  //    EX #5 starts a fresh unenhanced cycle and triggers NS again at F3339.
  const cycleInput = make10130Battle([600, 1200, 1800, 2400, 3000], 3600)
  const { result, applied } = run(cycleInput)
  expect(result.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame])).toEqual([
    [939, 939],
    [1539, 1539],
    [2139, 2139],
    [3339, 3339],
  ])

  const stackGains = result.effectAudit.filter(r =>
    r.issuerId === 10130 && r.effectType === 'Special' && r.action === 'applied' && r.detail?.startsWith('CH0309_Public'))
  expect(stackGains.map(r => [r.frame, r.value])).toEqual([
    [1037, 1],
    [1637, 2],
    [2237, 3],
    [3437, 1],
  ])
  expect(result.effectAudit.some(r =>
    r.issuerId === 10130 && r.effectType === 'Special' && r.action === 'consumed' && r.detail === 'CH0309_Public' && r.frame === 2439)).toBe(true)

  const critBuffs = result.effectAudit.filter(r =>
    r.issuerId === 10130 && r.skillRef.kind === 'public' && r.action === 'applied' && r.stat === 'CriticalDamageRate_Coefficient')
  expect(critBuffs).toHaveLength(1)
  expect(critBuffs[0]).toMatchObject({
    frame: 2439,
    expiresAt: 2739,
    value: db[10130].Skills.P.Effects[0].Value![0][6],
  })

  // SS applies ATK + IgnoreDelayCount for each 10s form window [F+39, F+339].
  const ssAtk = applied.filter(r => r.issuerId === 10130 && r.stat === 'AttackPower_Coefficient')
  const ssIgnore = applied.filter(r => r.issuerId === 10130 && r.stat === 'IgnoreDelayCount_Base')
  expect(ssAtk.map(r => [r.frame, r.expiresAt, r.value])).toEqual([
    [639, 939, db[10130].Skills.EP.Effects[0].Value![0][5]],
    [1239, 1539, db[10130].Skills.EP.Effects[0].Value![0][5]],
    [1839, 2139, db[10130].Skills.EP.Effects[0].Value![0][5]],
    [2439, 2739, db[10130].Skills.EP.Effects[0].Value![0][5]],
    [3039, 3339, db[10130].Skills.EP.Effects[0].Value![0][5]],
  ])
  expect(ssIgnore.map(r => [r.frame, r.expiresAt, r.value])).toEqual([
    [639, 939, 100],
    [1239, 1539, 100],
    [1839, 2139, 100],
    [2439, 2739, 100],
    [3039, 3339, 100],
  ])

  // During form with auto SS: 1-frame burst delay is ignored (80f cadence: F771 -> F851) and ammo stays full (15 -> 15).
  const firstFormAa = result.actionLogs.filter(r => r.studentId === 10130 && r.actionType === 'AA' && r.inForm && r.startFrame >= 700 && r.startFrame < 939)
  expect(firstFormAa.map(r => [r.startFrame, r.effectFrame, r.endFrame])).toEqual([
    [747, 771, 827],
    [827, 851, 907],
  ])
  const firstFormEvents = result.actionEvents.filter(e =>
    e.studentId === 10130 && e.type === 'completed' && firstFormAa.some(a => a.recordId === e.actionId))
  expect(firstFormEvents.every(e => e.ammoBefore === 15 && e.ammoAfter === 15)).toBe(true)

  // 2) Damage toggle invariance + enhanced form guaranteed crit in normalAttackLedger.
  const withDamage = structuredClone(cycleInput)
  withDamage.env.damage = { ...defaultDamageConfig(), enabled: true }
  const damaged = run(withDamage)
  expect(damaged.result.actionLogs).toEqual(result.actionLogs)
  expect(damaged.result.actionEvents).toEqual(result.actionEvents)
  expect(damaged.result.effectAudit).toEqual(result.effectAudit)
  expect(damaged.result.effectLedger.map(e => { const copy = { ...e }; delete copy.damage; return copy })).toEqual(result.effectLedger)

  const subaruAa = damaged.result.normalAttackLedger!.filter(e => e.issuerId === 10130)
  const unenhancedShot = subaruAa.find(e => e.frame === 771)!
  const enhancedShot = subaruAa.find(e => e.frame === 2571)!
  expect(unenhancedShot.damage?.status).toBe('estimated')
  expect(enhancedShot.damage?.status).toBe('estimated')
  expect(unenhancedShot.damage?.status === 'estimated' && unenhancedShot.damage.factors.criticalChance).toBeLessThan(1)
  expect(enhancedShot.damage?.status === 'estimated' && enhancedShot.damage.factors.criticalChance).toBe(1)

  // 3) Recast during unenhanced form refreshes form/SS without triggering old form-end NS.
  const unenhancedRecast = run(make10130Battle([1200, 1350], 1900))
  expect(unenhancedRecast.result.nsScheduling.records.map(r => r.triggerFrame)).toEqual([1689])
  expect(unenhancedRecast.applied.filter(r => r.issuerId === 10130 && r.stat === 'AttackPower_Coefficient')
    .map(r => [r.frame, r.expiresAt])).toEqual([[1239, 1539], [1389, 1689]])

  // 4) Recast during enhanced form clears enhanced guaranteed-crit flag and ends new unenhanced form with NS.
  const enhancedRecastInput = make10130Battle([600, 1200, 1800, 3000, 3150], 3700)
  enhancedRecastInput.env.damage = { ...defaultDamageConfig(), enabled: true }
  const enhancedRecast = run(enhancedRecastInput)
  expect(enhancedRecast.result.nsScheduling.records.map(r => r.triggerFrame)).toEqual([939, 1539, 2139, 3489])
  expect(enhancedRecast.result.effectAudit.some(r =>
    r.issuerId === 10130 && r.effectType === 'Special' && r.detail === 'Dummy_CH0309_FragmentAmmo'
    && r.action === 'replaced' && r.frame === 3189)).toBe(true)
  const postRecastShot = enhancedRecast.result.normalAttackLedger!.find(e => e.issuerId === 10130 && e.frame === 3321)!
  expect(postRecastShot.damage?.status === 'estimated' && postRecastShot.damage.factors.criticalChance).toBeLessThan(1)

  // 5) Manual NS blocks automatic NS; manual SS disables automatic SS (restoring 1f delay and ammo consumption).
  const manualNsInput = make10130Battle([600], 1200)
  manualNsInput.intents.push(ns(10130, 200, [10130]))
  const manualNsRun = run(manualNsInput)
  expect(manualNsRun.result.nsScheduling.slots[0]).toMatchObject({ mode: 'manual', eligible: false })
  expect(manualNsRun.result.nsScheduling.records).toEqual([])

  const manualSsInput = make10130Battle([600], 1100)
  manualSsInput.env.damage = { ...defaultDamageConfig(), enabled: true }
  manualSsInput.intents.push({
    id: 'manual-10130-ss', frame: 10, issuerId: 10130, type: 'SS_TRIGGER', priority: 2, targetIds: [10130],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'], conditionEndFrame: 100 },
  })
  const manualSsRun = run(manualSsInput)
  expect(manualSsRun.applied.filter(r => r.issuerId === 10130).map(r => r.frame)).toEqual([10, 10])
  const manualSsShots = manualSsRun.result.normalAttackLedger!.filter(e => e.issuerId === 10130 && e.frame >= 747 && e.frame < 939)
  expect(manualSsShots.map(e => e.frame)).toEqual([771, 852, 933])

  // 6) Legacy v1 keeps 10130 automatic NS disabled.
  const v1Run = run(make10130Battle([600], 1200, 1))
  expect(v1Run.result.nsScheduling.records).toEqual([])
  expect(v1Run.result.nsScheduling.slots[0]).toMatchObject({ mode: 'manual', eligible: false })
})

it('handles real student 10099 opening safety, natural/EX/NS reload replacement, ExtraPassive level branching, manual override and damage toggle', () => {
  expect(ssSchedulingRule(10099)).toBe('reload_enhanced_bullet')
  expect(rules.nsScheduling.eligibility(db[10099], 0, 1).eligible).toBe(false)
  expect(rules.nsScheduling.eligibility(db[10099], 0, 2).eligible).toBe(false)

  const make10099 = (ssLevel: number, maxFrame: number, withDamage = false, intents: Intent[] = []): SimulationInput => {
    const battle = baselineBattle(4)
    battle.formation.slots = [10099, 900001, 900002, 900003]
    battle.formation.gearLevels = [0, 0, 0, 0]
    battle.formation.skillLevels = [5, 5, 5, 5]
    battle.formation.publicSkillLevels = [10, 10, 10, 10]
    battle.formation.passiveSkillLevels = [ssLevel, 10, 10, 10]
    battle.students = new Map([
      [10099, structuredClone(db[10099])],
      [900001, baselineStudent(900001)],
      [900002, baselineStudent(900002)],
      [900003, baselineStudent(900003)],
    ])
    battle.env.maxFrame = maxFrame
    if (withDamage) {
      const cfg = defaultDamageConfig()
      battle.env.damage = { ...cfg, enabled: true, enemy: { ...cfg.enemy, defense: 1000 } }
    }
    return { ...battle, intents }
  }

  // 1) Natural reload only: F0 applies opening ATK + IgnoreDefense without follow-up damage;
  //    AA #1..#5 are normal (no opening false trigger), natural reload arms AA #6 (F572) as unique EP replacement, AA #7 returns to normal.
  const noDamageBase = run(make10099(5, 750, false))
  expect(noDamageBase.result.normalAttackLedger).toBeUndefined()
  expect(noDamageBase.result.actionLogs.some(a => a.actionType === 'SS')).toBe(false)
  expect(noDamageBase.applied.filter(r => r.issuerId === 10099 && r.frame === 0).some(r => r.effectType === 'Damage')).toBe(false)
  expect(noDamageBase.result.effectLedger.some(e => e.issuerId === 10099 && e.skillRef.kind === 'extra_passive')).toBe(false)

  const lv5Natural = run(make10099(5, 750, true))
  expect(lv5Natural.result.actionLogs).toEqual(noDamageBase.result.actionLogs)
  expect(lv5Natural.result.actionEvents).toEqual(noDamageBase.result.actionEvents)
  expect(lv5Natural.result.effectAudit).toEqual(noDamageBase.result.effectAudit)
  expect(lv5Natural.result.effectLedger.map(e => { const copy = { ...e }; delete copy.damage; return copy })).toEqual(noDamageBase.result.effectLedger)

  const lv5Scale = db[10099].Skills.EP.Effects[1].Scale![4]
  const lv10Scale = db[10099].Skills.EP.Effects[1].Scale![9]
  const naturalShots = lv5Natural.result.normalAttackLedger!.filter(e => e.issuerId === 10099)
  expect(naturalShots.map(e => e.frame)).toEqual([35, 137, 239, 341, 443, 572, 674])
  expect(naturalShots.map(e => [e.skillRef.kind, e.effectIndex, e.value, e.hits])).toEqual([
    ['public', 0, 10000, 6],
    ['public', 0, 10000, 6],
    ['public', 0, 10000, 6],
    ['public', 0, 10000, 6],
    ['public', 0, 10000, 6],
    ['extra_passive', 1, lv5Scale, 3],
    ['public', 0, 10000, 6],
  ])
  expect(naturalShots.every(e => e.damage?.status === 'estimated')).toBe(true)

  // 2) Manual NS (F200) and EX (F700): pass SkillLevel validation, execute only the matching ExtraPassive branch,
  //    perform instant reload, and uniquely replace the very next AA (F335 after NS, F925 after EX).
  const skillIntents: Intent[] = [
    ns(10099, 200, [-1]),
    { ...baselineEx('hoshino-ex', 700, 10099), targetIds: [-1] },
  ]
  const lv5SkillsNoDmg = run(make10099(5, 1100, false, structuredClone(skillIntents)))
  const lv5Skills = run(make10099(5, 1100, true, structuredClone(skillIntents)))
  const lv10Skills = run(make10099(10, 1100, true, structuredClone(skillIntents)))

  // Damage toggle invariance with EX/NS present.
  expect(lv5Skills.result.actionLogs).toEqual(lv5SkillsNoDmg.result.actionLogs)
  expect(lv5Skills.result.actionEvents).toEqual(lv5SkillsNoDmg.result.actionEvents)
  expect(lv5Skills.result.effectAudit).toEqual(lv5SkillsNoDmg.result.effectAudit)
  expect(lv5Skills.result.effectLedger.map(e => { const copy = { ...e }; delete copy.damage; return copy })).toEqual(lv5SkillsNoDmg.result.effectLedger)

  // ExtraPassive branch selection on EX (2 effects, not 4) and NS (1 effect, not 2).
  const lv5NsLedger = lv5Skills.result.effectLedger.filter(e => e.issuerId === 10099 && e.skillRef.kind === 'public')
  const lv10NsLedger = lv10Skills.result.effectLedger.filter(e => e.issuerId === 10099 && e.skillRef.kind === 'public')
  expect(lv5NsLedger.map(e => e.effectIndex)).toEqual([0])
  expect(lv10NsLedger.map(e => e.effectIndex)).toEqual([1])

  const lv5ExLedger = lv5Skills.result.effectLedger.filter(e => e.issuerId === 10099 && e.skillRef.kind === 'ex')
  const lv10ExLedger = lv10Skills.result.effectLedger.filter(e => e.issuerId === 10099 && e.skillRef.kind === 'ex')
  expect(lv5ExLedger.map(e => e.effectIndex)).toEqual([0, 1])
  expect(lv10ExLedger.map(e => e.effectIndex)).toEqual([2, 3])

  // Instant reload after NS (F200 -> F335) and EX (F700 -> F925) uniquely replaces the next AA at actual SS level.
  const lv5SkillsAa = lv5Skills.result.normalAttackLedger!.filter(e => e.issuerId === 10099)
  const lv10SkillsAa = lv10Skills.result.normalAttackLedger!.filter(e => e.issuerId === 10099)
  expect(lv5SkillsAa.map(e => [e.frame, e.skillRef.kind, e.effectIndex, e.value])).toEqual([
    [35, 'public', 0, 10000],
    [137, 'public', 0, 10000],
    [335, 'extra_passive', 1, lv5Scale],
    [437, 'public', 0, 10000],
    [539, 'public', 0, 10000],
    [641, 'public', 0, 10000],
    [925, 'extra_passive', 1, lv5Scale],
    [1027, 'public', 0, 10000],
  ])
  expect(lv10SkillsAa.map(e => [e.frame, e.skillRef.kind, e.effectIndex, e.value])).toEqual([
    [35, 'public', 1, 10000],
    [137, 'public', 1, 10000],
    [335, 'extra_passive', 1, lv10Scale],
    [437, 'public', 1, 10000],
    [539, 'public', 1, 10000],
    [641, 'public', 1, 10000],
    [925, 'extra_passive', 1, lv10Scale],
    [1027, 'public', 1, 10000],
  ])

  // SS Lv10 ignores 85% DEF (IgnoreDef 1500) vs SS Lv5 60% DEF (IgnoreDef 4000) across N, NS, EX and reload-enhanced AA.
  const defMult = (entry: { damage?: { status: string; factors?: { defenseMultiplier: number } } }) =>
    entry.damage?.status === 'estimated' ? entry.damage.factors!.defenseMultiplier : -1
  expect(defMult(lv5NsLedger[0])).toBeGreaterThan(0)
  expect(defMult(lv10NsLedger[0])).toBeGreaterThan(defMult(lv5NsLedger[0]))
  expect(defMult(lv5ExLedger[0])).toBeGreaterThan(0)
  expect(defMult(lv10ExLedger[0])).toBeGreaterThan(defMult(lv5ExLedger[0]))
  expect(defMult(lv10SkillsAa[0])).toBeGreaterThan(defMult(lv5SkillsAa[0]))
  expect(defMult(lv10SkillsAa[2])).toBeGreaterThan(defMult(lv5SkillsAa[2]))

  // 3) Manual SS override disables automatic reload-enhanced replacement; rejected invalid SS intent does not.
  const manualSs = run(make10099(5, 750, true, [{
    id: 'manual-10099-ss', frame: 10, issuerId: 10099, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'], conditionEndFrame: 100 },
  }]))
  const manualSsAa = manualSs.result.normalAttackLedger!.filter(e => e.issuerId === 10099)
  expect(manualSsAa).toHaveLength(7)
  expect(manualSsAa.every(e => e.skillRef.kind === 'public' && e.value === 10000)).toBe(true)

  const rejectedSs = new SimulationEngine().simulateInput(make10099(5, 750, true, [{
    id: 'invalid-10099-ss', frame: -1, issuerId: 10099, type: 'SS_TRIGGER', priority: 2, targetIds: [-1],
    skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'], conditionEndFrame: 100 },
  }]))
  expect(rejectedSs.errors).toHaveLength(1)
  expect(rejectedSs.normalAttackLedger!.filter(e => e.issuerId === 10099)[5]).toMatchObject({ frame: 572, skillRef: { kind: 'extra_passive' }, effectIndex: 1, value: lv5Scale })
})

it('keeps remaining non-deterministic or unmodeled NS skills out of automatic v2 scheduling', () => {
  const manualOnlyNsIds = [
    10005, 10009, 10013, 10020, 10037, 10050, 10056, 10099,
    10115, 10116, 10131, 10132, 10151, 13002, 13003, 13007,
    13009, 16004, 20044, 20050, 20051,
  ]
  for (const id of manualOnlyNsIds) {
    expect(rules.nsScheduling.eligibility(db[id], 0, 2).eligible).toBe(false)
  }
})
