import { expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { defaultDamageConfig } from '../../domain/damage'
import { baselineBattle, baselineEx, baselineLanes, baselineSlots } from '../baseline/fixtures'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'
import { rules } from '../../domain/rules/GameRules'
import { runSimulation } from '../bridge'
import { exportPlanSnapshot, preparePlanImport } from '../../utils/planTransfer'
import { decodeShareCode } from '../../utils/shareCode'
import { snapshotDamageStats } from './damageEstimation'
import type { ActiveEffect } from './effectRuntime'

function input(id = 20054): SimulationInput {
  const battle = baselineBattle(3)
  const student = structuredClone((data as unknown as StudentDB)[id])
  battle.students.delete(900001)
  battle.students.set(id, student)
  battle.formation.slots[0] = id
  battle.formation.gearLevels = [0, 0, 0]
  battle.formation.publicSkillLevels = [5, 10, 10]
  battle.env.maxFrame = 1800
  return { ...battle, intents: [], nsScheduling: { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'manual'] } }
}
const run = (value: SimulationInput) => new SimulationEngine().simulateInput(value)

it('schedules real EX-linked NS after the accepted EX ends, inheriting only its explicit target', () => {
  const value = input()
  value.intents = [{ ...baselineEx('himari-ex', 1000, 20054), targetIds: [900002] }]
  const result = run(value)
  expect(result.errors).toEqual([])
  const ex = result.actionLogs.find(a => a.actionType === 'EX')!
  expect(result.nsScheduling.records).toEqual([expect.objectContaining({
    triggerFrame: 1000, castFrame: 1120, triggerActionIds: [ex.recordId], targetIds: [900002],
    waits: [{ startFrame: 1000, endFrame: 1120, reason: 'action' }], status: 'executed',
  })])
  const ns = result.actionLogs.find(a => a.actionType === 'NS')!
  expect(result.effectAudit.filter(row => row.actionId === ns.recordId && row.action === 'applied')).toEqual([
    expect.objectContaining({ frame: 1150, targetIds: [900002], stat: 'CriticalDamageRate_Coefficient',
      value: value.students.get(20054)!.Skills.P.Effects[0].Value![0][4], expiresAt: 2050 }),
  ])
  expect(run({ ...value, nsScheduling: { ...value.nsScheduling!, ruleVersion: 1 } }).nsScheduling.records).toEqual([])
})

it('does not trigger on failed EX, another student EX or a fabricated automatic NS intent', () => {
  const value = input()
  value.intents = [baselineEx('other', 1000, 900002)]
  expect(run(value).nsScheduling.records).toEqual([])
  value.students.get(20054)!.Skills.E.Cost = [99, 99, 99, 99, 99]
  value.intents = [{ ...baselineEx('expensive', 1000, 20054), targetIds: [900002] }]
  const failed = run(value)
  expect(failed.errors).toContainEqual(expect.objectContaining({ type: 'COST_EXCEEDED' }))
  expect(failed.nsScheduling.records).toEqual([])
  value.intents = [{ ...baselineEx('forged', 1000, 20054), type: 'NS_TRIGGER', skillRef: { kind: 'public' },
    targetIds: [900002], triggerSource: 'automatic', trigger: { source: 'automatic' } }]
  const forged = run(value)
  expect(forged.actionLogs.some(a => a.actionType === 'NS')).toBe(false)
  expect(forged.errors).toContainEqual(expect.objectContaining({ type: 'INVALID_TRIGGER' }))
})

it('keeps unresolved linked targets manual and exposes a diagnostic rather than choosing a target', () => {
  for (const targetIds of [[], [20054], [900002, 900003]]) {
    const value = input()
    // Isolate trigger target validation from the EX effect target validator.
    value.students.get(20054)!.Skills.E = { ...baselineBattle(1).students.get(900001)!.Skills.E, Cost: [0] }
    value.intents = [{ ...baselineEx('unresolved-target', 1000, 20054), targetIds }]
    const result = run(value)
    expect(result.errors).toEqual([])
    expect(result.nsScheduling.records).toEqual([])
    expect(result.schedulingDiagnostics).toContainEqual(expect.objectContaining({ code: 'NS_TRIGGER_TARGET_UNRESOLVED' }))
  }
})

it('coalesces repeated EX during a wait, retains its first target and records later activations separately', () => {
  const value = input()
  value.formation.deckOrder = undefined
  value.students.get(20054)!.Skills.E = { ...baselineBattle(1).students.get(900001)!.Skills.E, Cost: [0], Duration: 120 }
  value.intents = [
    { ...baselineEx('first', 1000, 20054), targetIds: [900002] },
    { ...baselineEx('second', 1120, 20054), targetIds: [900003] },
    { ...baselineEx('third', 1500, 20054), targetIds: [900003] },
  ]
  const result = run(value)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame, r.targetIds])).toEqual([
    [1000, 1240, [900002]], [1500, 1620, [900003]],
  ])
})

it('waits for control release after an accepted EX without duplicating the linked activation', () => {
  const value = input()
  value.students.get(900003)!.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Ally', Duration: 10000 }]
  value.intents = [
    { ...baselineEx('ex', 1000, 20054), targetIds: [900002] },
    { ...baselineEx('control', 1100, 900003), type: 'NS_TRIGGER', skillRef: { kind: 'public' }, targetIds: [20054] },
  ]
  const result = run(value)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records).toEqual([expect.objectContaining({ triggerFrame: 1000, castFrame: 1400,
    waits: [{ startFrame: 1000, endFrame: 1100, reason: 'action' }, { startFrame: 1100, endFrame: 1400, reason: 'control' }],
  })])
})

it('executes all three permanent Summer Wakamo stages and stops before a fourth cast', () => {
  const value = input(10043)
  value.env.maxFrame = 7500
  const result = run(value)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.map(r => r.castFrame)).toEqual([1800, 3600, 5400])
  const effects = value.students.get(10043)!.Skills.P.Effects
  result.nsScheduling.records.forEach((record, index) => {
    expect(result.effectAudit.filter(row => row.actionId === record.actionId && row.action === 'applied'))
      .toEqual(effects.map(effect => expect.objectContaining({ frame: record.castFrame! + effect.ApplyFrame!,
        targetIds: [10043], stat: effect.Stat, value: effect.Value![index][4] })))
  })
  expect(result.effectAudit.filter(row => row.issuerId === 10043 && row.skillRef.kind === 'public' && row.action === 'expired')).toEqual([])
  expect(result.effectAudit.filter(row => row.issuerId === 10043 && row.skillRef.kind === 'public' && row.action === 'replaced')).toHaveLength(4)
  expect(run({ ...value, nsScheduling: { ...value.nsScheduling!, ruleVersion: 1 } }).nsScheduling.records).toEqual([])
  expect(rules.nsScheduling.eligibility(value.students.get(10043)!, 1).eligible).toBe(true)
  expect(rules.nsScheduling.eligibility(value.students.get(10043)!, 1, 1).eligible).toBe(false)
})

it('executes Summer Wakamo gear NS across 3 stages, activates guaranteed crit and oppression only on the 3rd cast, and preserves v1', () => {
  const value = input(10043)
  value.formation.gearLevels = [1, 0, 0]
  value.env.maxFrame = 7500
  value.env.damage = { ...defaultDamageConfig(), enabled: true }
  const result = run(value)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.map(r => [r.skillRef.kind, r.castFrame])).toEqual([
    ['gear_public', 1800],
    ['gear_public', 3600],
    ['gear_public', 5400],
  ])
  const effects = value.students.get(10043)!.Skills.G!.Effects
  const [cast1, cast2, cast3] = result.nsScheduling.records
  for (const [index, record] of [[0, cast1], [1, cast2]] as const) {
    expect(result.effectAudit.filter(row => row.actionId === record.actionId && row.action === 'applied')).toEqual([
      expect.objectContaining({ frame: record.castFrame! + 2, targetIds: [10043], stat: 'AttackPower_Coefficient', value: effects[0].Value![index][4] }),
      expect.objectContaining({ frame: record.castFrame! + 2, targetIds: [10043], stat: 'DamagedRatio2_Coefficient', value: effects[1].Value![index][4] }),
    ])
  }
  expect(result.effectAudit.filter(row => row.actionId === cast3.actionId && row.action === 'applied')).toEqual([
    expect.objectContaining({ frame: 5400, targetIds: [10043], stat: 'OppressionPower_Base', value: effects[2].Value![2][4] }),
    expect.objectContaining({ frame: 5400, targetIds: [10043], effectType: 'Special', detail: 'Dummy_Wakamo_Swimsuit_GearPublic_Lv3=1', value: 1 }),
    expect.objectContaining({ frame: 5402, targetIds: [10043], stat: 'AttackPower_Coefficient', value: effects[0].Value![2][4] }),
    expect.objectContaining({ frame: 5402, targetIds: [10043], stat: 'DamagedRatio2_Coefficient', value: effects[1].Value![2][4] }),
  ])
  expect(result.effectAudit.filter(row => row.issuerId === 10043 && row.skillRef.kind === 'gear_public' && row.action === 'replaced')).toHaveLength(4)

  const aa = (result.normalAttackLedger ?? []).filter(entry => entry.issuerId === 10043)
  const critChance = (entry: (typeof aa)[number]) => entry.damage?.status === 'estimated' ? entry.damage.factors.criticalChance : -1
  const stage1Aa = aa.filter(entry => entry.frame > 1802 && entry.frame < 3600)
  const stage2Aa = aa.filter(entry => entry.frame > 3602 && entry.frame < 5400)
  const stage3Aa = aa.filter(entry => entry.frame > 5402)
  expect(stage1Aa.length).toBeGreaterThan(0)
  expect(stage2Aa.length).toBeGreaterThan(0)
  expect(stage3Aa.length).toBeGreaterThan(0)
  expect(stage1Aa.every(entry => critChance(entry) > 0 && critChance(entry) < 1)).toBe(true)
  expect(stage2Aa.every(entry => critChance(entry) > 0 && critChance(entry) < 1)).toBe(true)
  expect(stage3Aa.every(entry => critChance(entry) === 1)).toBe(true)

  // Base NS (gear=0) never gains guaranteed crit even after 3 casts.
  const plain = run({ ...value, formation: { ...value.formation, gearLevels: [0, 0, 0] } })
  const plainStage3Aa = (plain.normalAttackLedger ?? []).filter(entry => entry.issuerId === 10043 && entry.frame > 5402)
  expect(plainStage3Aa.length).toBeGreaterThan(0)
  expect(plainStage3Aa.every(entry => critChance(entry) > 0 && critChance(entry) < 1)).toBe(true)

  // v1 preserves legacy blocked behavior for 10043:G.
  expect(run({ ...value, nsScheduling: { ...value.nsScheduling!, ruleVersion: 1 } }).nsScheduling.records).toEqual([])

  // Manual casts 1 & 2 emit value=0 Special records but must never falsely trigger guaranteed crit.
  const manual = run({
    ...value,
    nsScheduling: undefined,
    intents: [
      { id: 'm1', frame: 1800, issuerId: 10043, targetIds: [10043], type: 'NS_TRIGGER', priority: 2, skillRef: { kind: 'gear_public' }, trigger: { source: 'manual', reasons: ['interval'] } },
      { id: 'm2', frame: 3600, issuerId: 10043, targetIds: [10043], type: 'NS_TRIGGER', priority: 2, skillRef: { kind: 'gear_public' }, trigger: { source: 'manual', reasons: ['interval'] } },
      { id: 'm3', frame: 5400, issuerId: 10043, targetIds: [10043], type: 'NS_TRIGGER', priority: 2, skillRef: { kind: 'gear_public' }, trigger: { source: 'manual', reasons: ['interval'] } },
    ],
  })
  expect(manual.errors).toEqual([])
  const manualAa = (manual.normalAttackLedger ?? []).filter(entry => entry.issuerId === 10043)
  expect(manualAa.filter(entry => entry.frame > 1802 && entry.frame < 5400).every(entry => critChance(entry) > 0 && critChance(entry) < 1)).toBe(true)
  expect(manualAa.filter(entry => entry.frame > 5402).every(entry => critChance(entry) === 1)).toBe(true)

  const special = (key: string, amount: number, withValue = true): ActiveEffect => ({
    id: 1, targetId: 10043, sourceId: 10043, skillRef: { kind: 'gear_public' }, key, uses: Infinity, stacks: 1, amount,
    effect: withValue ? { Type: 'Special', Key: key, Value: [[amount]] } : { Type: 'Special', Key: key },
  })
  expect(snapshotDamageStats([special('Dummy_Wakamo_Swimsuit_GearPublic_Lv3', 0)], 10043).$GuaranteedCritical).toBeUndefined()
  expect(snapshotDamageStats([special('Dummy_Wakamo_Swimsuit_GearPublic_Lv3', 1)], 10043).$GuaranteedCritical).toBe(1)
  expect(snapshotDamageStats([special('GuaranteedCritical', 0, true)], 10043).$GuaranteedCritical).toBeUndefined()
  expect(snapshotDamageStats([special('GuaranteedCritical', 1, true)], 10043).$GuaranteedCritical).toBe(1)
  expect(snapshotDamageStats([special('GuaranteedCritical', 0, false)], 10043).$GuaranteedCritical).toBe(1)
})

it('triggers Mine NS when her own 10s SS regen ends based on recorded effect expiry', () => {
  const value = input(10058)
  value.env.maxFrame = 2400
  expect(rules.nsScheduling.eligibility(value.students.get(10058)!, 0).eligible).toBe(true)
  expect(rules.nsScheduling.eligibility(value.students.get(10058)!, 0, 1).eligible).toBe(false)

  // Without EX or SS regen, NS never triggers.
  expect(run(value).nsScheduling.records).toEqual([])

  // EX at F1000 grants 10s SS AidAttitude regen (expires F1300); a second EX at F1160 while active
  // applies only the crit-res buff, so NS triggers once at F1300.
  value.intents = [
    { ...baselineEx('mine-ex-1', 1000, 10058), targetIds: [-1] },
    { ...baselineEx('mine-ex-2', 1160, 10058), targetIds: [-1] },
  ]
  const result = run(value)
  expect(result.errors).toEqual([])
  const regen = result.effectAudit.find(row => row.issuerId === 10058 && row.skillRef.kind === 'extra_passive' && row.effectType === 'Regen' && row.action === 'applied')
  expect(regen).toMatchObject({ frame: 1000, expiresAt: 1300 })
  expect(result.nsScheduling.records).toEqual([
    expect.objectContaining({ triggerFrame: 1300, castFrame: 1300, targetIds: [-1], status: 'executed' }),
  ])
  const nsAction = result.actionLogs.find(a => a.studentId === 10058 && a.actionType === 'NS')!
  expect(result.effectAudit.filter(row => row.actionId === nsAction.recordId && row.action === 'applied').map(row => [row.frame, row.effectType, row.stat]))
    .toEqual([
      [1300, 'Damage', undefined],
      [1367, 'Buff', 'DodgePoint_Coefficient'],
      [1367, 'Buff', 'DefensePower_Coefficient'],
    ])
  expect(run({ ...value, nsScheduling: { ...value.nsScheduling!, ruleVersion: 1 } }).nsScheduling.records).toEqual([])

  // When a new EX starts on the exact expiry frame F1300, Mine waits for that EX before casting NS #1
  // and also triggers NS #2 when the second 10s regen expires at F1600.
  const boundary = run({
    ...value,
    intents: [
      { ...baselineEx('mine-ex-1', 1000, 10058), targetIds: [-1] },
      { ...baselineEx('mine-ex-2', 1300, 10058), targetIds: [-1] },
    ],
  })
  expect(boundary.errors).toEqual([])
  expect(boundary.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame])).toEqual([[1300, 1367], [1600, 1600]])
  expect(boundary.nsScheduling.records[0].waits).toEqual([{ startFrame: 1300, endFrame: 1367, reason: 'action' }])

  // With manual SS fact (disabling auto SS), EX alone does not trigger NS; only the recorded SS regen expiry does.
  const manualSs = run({
    ...value,
    intents: [
      { ...baselineEx('mine-ex', 1000, 10058), targetIds: [-1] },
      { id: 'manual-ss', frame: 500, issuerId: 10058, targetIds: [10058], type: 'SS_TRIGGER', priority: 2, skillRef: { kind: 'extra_passive' }, trigger: { source: 'manual', reasons: ['action_event'] } },
    ],
  })
  expect(manualSs.errors).toEqual([])
  expect(manualSs.nsScheduling.records).toEqual([
    expect.objectContaining({ triggerFrame: 800, castFrame: 800, targetIds: [-1], status: 'executed' }),
  ])
})

it('replays the EX-linked and staged NS from a v5 share without saving derived casts as input facts', () => {
  const units = [10043, 20054].map(id => structuredClone((data as unknown as StudentDB)[id]))
  const database = new Map(units.map(s => [s.Id, s]))
  const lanes = baselineLanes(units)
  const slots = baselineSlots(lanes)
  slots[0].nsLevel = 5
  slots[1].nsLevel = 3
  lanes[1].skills.push({ eventId: 'himari-ex', type: 'ex', name: units[1].Skills.E.Name,
    startFrame: 1000, studentId: 20054, targetIds: [10043], skillRef: { kind: 'ex' }, triggerSource: 'manual' })
  const env = { bossId: 0, difficulty: 5, armorType: 'LightArmor', terrain: 0, maxFrame: 7500 }
  const nsScheduling = { enabled: true, ruleVersion: 2, nsModes: ['automatic' as const, 'automatic' as const] }
  const source = runSimulation({ lanes, students: database, slotLevels: slots, ...env, nsScheduling })
  expect(source.errors).toEqual([])
  expect(source.nsScheduling.records).toHaveLength(4)
  const saved = exportPlanSnapshot({ lanes, slots, deckOrder: null, env, nsScheduling })
  const imported = preparePlanImport(decodeShareCode(saved.code)!, database)
  if ('error' in imported) throw new Error(imported.error)
  expect(imported.plan.lanes.flatMap(lane => lane.skills)).toHaveLength(1)
  expect(imported.plan.nsScheduling.ruleVersion).toBe(2)
  expect(runSimulation({ lanes: imported.plan.lanes, students: database, slotLevels: imported.plan.slots,
    deckOrder: imported.plan.deckOrder, ...imported.plan.env, nsScheduling: imported.plan.nsScheduling })).toEqual(source)
})
