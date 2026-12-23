import { expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import type { Intent } from '../model/types'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'
import { baselineBattle, baselineEx } from '../baseline/fixtures'
import { rules } from '../../domain/rules/GameRules'
import { nsWaitingSegments } from '../../components/timeline/actionTrackModel'

function input(gear = 0, id = 10012): SimulationInput {
  const battle = baselineBattle(2)
  const student = structuredClone((data as unknown as StudentDB)[id])
  // Retain real NS and passives; make a deterministic free EX for action boundary tests.
  student.Skills.E = { ...battle.students.get(900001)!.Skills.E, Cost: [0], Duration: 300 }
  battle.students.delete(900001)
  battle.students.set(student.Id, student)
  battle.formation.slots[0] = student.Id
  battle.formation.gearLevels = [gear, 0]
  battle.formation.publicSkillLevels = [1, 10]
  battle.env.maxFrame = 2700
  return { ...battle, intents: [], nsScheduling: { enabled: true, ruleVersion: 1, nsModes: ['automatic', 'manual'] } }
}
const run = (value: SimulationInput) => new SimulationEngine().simulateInput(value)

it('requires opt-in, uses the actual gear/level and records each real activation once', () => {
  const value = input()
  expect(run({ ...value, nsScheduling: undefined }).nsScheduling.records).toEqual([])
  expect(run({ ...value, nsScheduling: { ...value.nsScheduling!, enabled: false } }).nsScheduling.records).toEqual([])
  const plain = run(value)
  expect(plain.errors).toEqual([])
  expect(plain.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame])).toEqual([[1200, 1200], [2400, 2400]])
  const action = plain.actionLogs.find(r => r.actionType === 'NS')!
  expect(action).toMatchObject({ startFrame: 1200, endFrame: 1265, effectFrame: 1242, triggerFrame: 1200 })
  expect(plain.effectAudit.filter(r => r.actionId === action.recordId && r.action === 'applied'))
    .toEqual([expect.objectContaining({ frame: 1242, value: value.students.get(10012)!.Skills.P.Effects[0].Value![0][0] })])
  const geared = run(input(1))
  const gearedAction = geared.actionLogs.find(r => r.actionType === 'NS')!
  expect(geared.nsScheduling.records[0].skillRef.kind).toBe('gear_public')
  expect(geared.effectAudit.filter(r => r.actionId === gearedAction.recordId && r.action === 'applied')).toHaveLength(2)
  const bunny = run(input(0, 10028))
  expect(bunny.errors).toEqual([])
  expect(bunny.actionLogs.find(r => r.actionType === 'NS')).toMatchObject({ startFrame: 1050, effectFrame: 1071, endFrame: 1127 })
})

it('waits for an EX including a same-frame EX, then resets from actual cast start', () => {
  for (const [exFrame, castFrame] of [[1100, 1400], [1200, 1500]]) {
    const value = input()
    value.intents = [baselineEx('ex', exFrame, 10012)]
    const result = run(value)
    expect(result.errors).toEqual([])
    expect(result.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame]))
      .toEqual([[1200, castFrame], [castFrame + 1200, castFrame + 1200]])
    expect(result.nsScheduling.records[0].waits).toEqual([{ startFrame: 1200, endFrame: castFrame, reason: 'action' }])
  }
  const failed = input()
  failed.students.get(10012)!.Skills.E.Cost = [99, 99, 99, 99, 99]
  const reference = run(failed)
  failed.intents = [baselineEx('unaffordable', 1200, 10012)]
  const actual = run(failed)
  expect(actual.errors).toEqual([expect.objectContaining({ type: 'COST_EXCEEDED' })])
  expect({ ...actual, errors: [] }).toEqual(reference)
})

it('coalesces a long control wait, casts at the release boundary and closes an unfinished wait', () => {
  const value = input()
  value.env.maxFrame = 5300
  value.students.get(900002)!.Skills.P.Effects = [{ Type: 'CrowdControl', Target: 'Ally', Duration: 100000 }]
  value.intents = [{ ...baselineEx('control', 1100, 900002), type: 'NS_TRIGGER', skillRef: { kind: 'public' }, targetIds: [10012] }]
  const result = run(value)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.map(r => [r.triggerFrame, r.castFrame])).toEqual([[1200, 4100], [5300, 5300]])
  expect(result.nsScheduling.records[0].waits).toEqual([{ startFrame: 1200, endFrame: 4100, reason: 'control' }])
  expect(nsWaitingSegments(result, 0, 2500)).toEqual([expect.objectContaining({ startFrame: 1200, endFrame: 2500, castFrame: 4100, reason: 'control' })])
  expect(nsWaitingSegments(result, 1, 5300)).toEqual([])
  expect(nsWaitingSegments(null, 0, 5300)).toEqual([])
  value.env.maxFrame = 2500
  const short = run(value)
  expect(short.nsScheduling.records).toEqual([expect.objectContaining({ status: 'waiting', waits: [{ startFrame: 1200, endFrame: 2500, reason: 'control' }] })])
  expect(short.actionLogs.some(r => r.actionType === 'NS' && r.studentId === 10012)).toBe(false)
})

it('preserves existing NS facts instead of silently switching them to automatic mode', () => {
  const value = input()
  for (const source of ['manual', 'automatic'] as const) {
    const fact: Intent = { id: 'original', frame: 1200, issuerId: 10012, targetIds: [], type: 'NS_TRIGGER', priority: 2, skillRef: { kind: 'public' }, trigger: { source } }
    const result = run({ ...value, intents: [fact] })
    expect(result.errors).toEqual([])
    expect(result.nsScheduling.records).toEqual([])
    expect(result.nsScheduling.slots[0]).toMatchObject({ requestedMode: 'automatic', mode: 'manual', eligible: false })
    expect(result.schedulingDiagnostics).toContainEqual(expect.objectContaining({ code: 'NS_AUTOMATION_BLOCKED' }))
    expect(result.actionLogs.filter(r => r.studentId === 10012 && r.actionType === 'NS')).toHaveLength(1)
  }
})

it('stops unverified interrupted automatic NS, suppresses pending effects but retains applied effects', () => {
  for (const [exFrame, applied] of [[1220, false], [1250, true]] as const) {
    const value = input()
    value.intents = [baselineEx('interrupt', exFrame, 10012)]
    const result = run(value)
    expect(result.errors).toEqual([])
    expect(result.nsScheduling.records).toHaveLength(1)
    expect(result.nsScheduling.records[0].status).toBe('interrupted')
    const audit = result.effectAudit.filter(r => r.actionId === result.nsScheduling.records[0].actionId)
    expect(audit.some(r => r.action === 'applied')).toBe(applied)
    expect(audit.some(r => r.action === 'rejected')).toBe(!applied)
    expect(result.schedulingDiagnostics).toContainEqual(expect.objectContaining({ code: 'AUTO_NS_INTERRUPTED' }))
  }
})

it('fails closed for invalid configs, attack-count skills, and v1 uncertain effect structures', () => {
  const value = input()
  for (const config of [
    { ...value.nsScheduling!, ruleVersion: 99 },
    { ...value.nsScheduling!, nsModes: [] },
    { ...value.nsScheduling!, nsTargets: [[1, 2]] },
  ]) expect(() => run({ ...value, nsScheduling: config })).toThrow('INVALID_SCHEDULING_CONFIG')

  const database = data as unknown as StudentDB
  for (const [id, gear, eligible] of [
    [10012, 0, true], [10012, 1, true], [10028, 1, true], [10000, 0, true],
    [10035, 0, true], [10109, 0, true], [20057, 0, true],
    [10043, 1, true], [10058, 0, true], [10059, 0, true], [10066, 0, true], [10149, 0, true], [10056, 0, false],
  ] as const) {
    expect(rules.nsScheduling.eligibility(database[id], gear).eligible, `${id}/${gear}`).toBe(eligible)
  }
  expect(rules.nsScheduling.eligibility(database[10000], 0, 1).eligible).toBe(false)
  expect(rules.nsScheduling.eligibility(database[10043], 1, 1).eligible).toBe(false)
  expect(rules.nsScheduling.eligibility(database[10058], 0, 1).eligible).toBe(false)

  const noDuration = structuredClone(database[10021])
  noDuration.Skills.P.Duration = 0
  expect(rules.nsScheduling.eligibility(noDuration, 0).eligible).toBe(false)
})

it('schedules ally-target interval NS only with explicit nsTargets and narrows AllyMain to selected target', () => {
  const database = data as unknown as StudentDB
  const ui = structuredClone(database[10035])
  const dps = structuredClone(database[10000])
  const ally = structuredClone(database[10001])
  const battle = baselineBattle(3)
  battle.students = new Map([[ui.Id, ui], [dps.Id, dps], [ally.Id, ally]])
  battle.formation.slots = [ui.Id, dps.Id, ally.Id]
  battle.formation.gearLevels = [0, 0, 0]
  battle.formation.publicSkillLevels = [10, 10, 10]
  battle.env.maxFrame = 1500

  const missingTarget = run({ ...battle, intents: [], nsScheduling: { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'manual'] } })
  expect(missingTarget.nsScheduling.records).toEqual([])
  expect(missingTarget.schedulingDiagnostics).toContainEqual(expect.objectContaining({ code: 'NS_AUTOMATION_BLOCKED', studentId: ui.Id }))

  const targeted = run({
    ...battle,
    intents: [],
    nsScheduling: { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'manual'], nsTargets: [[dps.Id], undefined, undefined] },
  })
  expect(targeted.errors).toEqual([])
  expect(targeted.nsScheduling.records).toHaveLength(1)
  const applied = targeted.effectAudit.filter(r => r.issuerId === ui.Id && r.skillRef.kind === 'public' && r.action === 'applied')
  expect(applied.some(r => r.targetIds.includes(dps.Id))).toBe(true)
  expect(applied.some(r => r.targetIds.includes(ally.Id))).toBe(false)
})

it('supports generic ex_count NS triggers with completion phase and cooldown', () => {
  const database = data as unknown as StudentDB
  const noah = structuredClone(database[10109])
  noah.Skills.E = { ...baselineBattle(1).students.get(900001)!.Skills.E, Cost: [0], Duration: 30 }
  const akane = structuredClone(database[20057])
  akane.Skills.E = { ...baselineBattle(1).students.get(900001)!.Skills.E, Cost: [0], Duration: 30 }

  const battle = baselineBattle(2)
  battle.students = new Map([[noah.Id, noah], [akane.Id, akane]])
  battle.formation.slots = [noah.Id, akane.Id]
  battle.formation.gearLevels = [0, 0]
  battle.formation.publicSkillLevels = [10, 10]
  battle.env.maxFrame = 1000

  const result = run({
    ...battle,
    intents: [
      baselineEx('noah-1', 100, noah.Id),
      baselineEx('akane-1', 150, akane.Id),
      baselineEx('noah-2', 400, noah.Id),
      baselineEx('akane-2', 405, akane.Id),
      baselineEx('akane-3', 500, akane.Id),
    ],
    nsScheduling: { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'automatic'] },
  })
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.filter(r => r.studentId === noah.Id).map(r => r.triggerFrame)).toEqual([430])
  expect(result.nsScheduling.records.filter(r => r.studentId === akane.Id).map(r => r.triggerFrame)).toEqual([150, 500])
})
