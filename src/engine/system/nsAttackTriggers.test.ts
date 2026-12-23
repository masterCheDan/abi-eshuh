import { expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { defaultDamageConfig } from '../../domain/damage'
import { baselineBattle, baselineEx } from '../baseline/fixtures'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'

const db = data as unknown as StudentDB
function setup(id: number, frames = 3600, gear = 0): SimulationInput {
  const battle = baselineBattle(3)
  battle.students.delete(900001)
  battle.students.set(id, structuredClone(db[id]))
  battle.formation.slots[0] = id
  battle.formation.gearLevels = [gear, 0, 0]
  battle.formation.publicSkillLevels = [10, 10, 10]
  battle.formation.passiveSkillLevels = [10, 10, 10]
  battle.env.maxFrame = frames
  return { ...battle, intents: [], nsScheduling: { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'manual'] } }
}
const run = (input: SimulationInput) => new SimulationEngine().simulateInput(input)

it('audits only completed attacks regardless of damage settings and assigns one count per multihit', () => {
  const input = setup(10039)
  const student = input.students.get(10039)!
  student.Skills.N!.Effects = [{ Type: 'Damage', Scale: [10000], Hits: [3000, 3000, 4000] }]
  const result = run(input)
  const first = result.nsScheduling.records[0]
  const attacks = result.actionLogs.filter(a => a.actionType === 'AA')
  expect(result.errors).toEqual([])
  expect(attacks[0]).toMatchObject({ startFrame: 29, effectFrame: 43, endFrame: 109 })
  expect(first).toMatchObject({ triggerFrame: 609, castFrame: 609, triggerActionIds: attacks.slice(0, 5).map(a => a.recordId) })
  expect(result.normalAttackLedger).toBeUndefined()
  const damage = run({ ...input, env: { ...input.env, damage: { ...defaultDamageConfig(), enabled: true } } })
  expect(damage.nsScheduling.records).toEqual(result.nsScheduling.records)
  expect(damage.normalAttackLedger?.length).toBeGreaterThan(0)
  expect(run({ ...input, nsScheduling: { ...input.nsScheduling!, ruleVersion: 1 } }).nsScheduling.records).toEqual([])
})

it('an EX during the follow-through consumes ammo but does not count as a completed attack', () => {
  const input = setup(10039)
  const student = input.students.get(10039)!
  student.Skills.E = { ...input.students.get(900002)!.Skills.E, Duration: 30, Cost: [0] }
  input.intents = [baselineEx('cut', 80, 10039)]
  const result = run(input)
  expect(result.errors).toEqual([])
  expect(result.actionLogs.find(a => a.actionType === 'AA')).toMatchObject({ startFrame: 139, endFrame: 219 })
  expect(result.actionEvents.find(a => a.attackCountAfter === 1)).toMatchObject({ ammoBefore: 4, ammoAfter: 3 })
  expect(result.nsScheduling.records[0].triggerActionIds).toHaveLength(5)
})

it('every deterministic registered attack NS can cast against its configured targets in both gear variants', () => {
  for (const id of [10014,10039,10040,10046,10059,10066,10070,10072,10090,10092,10102,10118,10119,10120,10123,10149,16012,16015]) {
    for (const gear of db[id].Skills.G ? [0, 1] : [0]) {
      const input = setup(id, 6500, gear)
      if (id === 10123) input.nsScheduling!.nsTargets = [[900002], undefined, undefined]
      const result = run(input)
      expect(result.errors, String(id)).toEqual([])
      expect(result.nsScheduling.records[0]?.status, String(id)).toBe('executed')
      expect(result.nsScheduling.records[0].triggerActionIds, String(id)).toHaveLength(Number(db[id].Skills.P.Desc.match(/(\d+)次普通攻击/)![1]))
    }
  }
})

it('selects Mika bonus damage on every third NS and only one band scaling branch', () => {
  const result = run(setup(10059, 5400))
  const hits = result.nsScheduling.records.slice(0, 4).map(cast => result.effectLedger.filter(e => e.actionId === cast.actionId).length)
  expect(hits).toEqual([1, 1, 2, 1])
  const band = run(setup(10092))
  expect(band.effectLedger.filter(row => row.actionId === band.nsScheduling.records[0].actionId)).toHaveLength(1)
})

it('uses actual ammo after a full shot, with separate depletion and remaining thresholds', () => {
  for (const [id, shots, left] of [[10004,7,0],[10134,5,0],[10154,8,0],[16008,4,3]]) {
    const result = run(setup(id))
    const trigger = result.nsScheduling.records[0]
    expect(result.errors, String(id)).toEqual([])
    expect(result.actionEvents.find(e => e.actionId === trigger.triggerActionIds?.[0] && e.type === 'completed'))
      .toMatchObject({ attackCountAfter: shots, ammoAfter: left, frame: trigger.castFrame })
    expect(result.nsScheduling.records.length).toBeGreaterThan(1)
  }
})

it('opens once at frame zero and starts the next interval at actual cast, skipping chance clauses', () => {
  for (const [id, period] of [[10146,900],[13014,1200],[26017,1800]]) {
    const result = run(setup(id, period + 1))
    expect(result.nsScheduling.records.map(r => r.castFrame), String(id)).toEqual([0, period])
  }
  for (const id of [10000,13005,20001]) {
    const result = run(setup(id))
    expect(result.effectAudit.filter(e => e.action === 'applied' && e.actionId === result.nsScheduling.records[0].actionId)
      .map(e => e.effectType), String(id)).toEqual(['Damage'])
  }
})

it('counts other allies EX starts at the SS level threshold before granting the team-wide NS', () => {
  for (const [id, level, times] of [[10073, 10, 6], [10117, 10, 6], [10117, 7, 9], [10117, 1, 12]]) {
    const input = setup(id)
    input.formation.passiveSkillLevels![0] = level
    input.students.get(900002)!.Skills.E.Cost = [0]
    input.intents = Array.from({ length: times }, (_, i) => baselineEx('ally' + i, i * 120, 900002))
    const result = run(input)
    expect(result.errors, String(id)).toEqual([])
    expect(result.nsScheduling.records[0]?.triggerFrame, String(id)).toBe((times - 1) * 120)
    expect(result.nsScheduling.records[0]?.triggerActionIds).toHaveLength(times)
  }
})

it('starts Ibuki’s timer only from the successful friend EX and routes effects by role', () => {
  const input = setup(20060, 1900)
  expect(run(input).nsScheduling.records).toEqual([])
  input.students.get(20060)!.Skills.E.Cost = [0]
  input.students.get(900002)!.TacticRole = 'DamageDealer'
  input.students.get(900003)!.TacticRole = 'Tanker'
  input.intents = [{ ...baselineEx('friends', 50, 20060), targetIds: [900002, 900003] }]
  const result = run(input)
  expect(result.errors).toEqual([])
  expect(result.nsScheduling.records.map(r => r.castFrame)).toEqual([950,1850])
  const first = result.nsScheduling.records[0]
  expect(result.effectAudit.filter(r => r.actionId === first.actionId && r.action === 'applied').map(r => [r.stat, r.targetIds]))
    .toEqual([['CriticalDamageRate_Coefficient', [900002]], ['DefensePower_Coefficient', [900003]]])
})
