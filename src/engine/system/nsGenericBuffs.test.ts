import { expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { rules } from '../../domain/rules/GameRules'
import { baselineBattle } from '../baseline/fixtures'
import { SimulationEngine, type SimulationInput } from '../core/simulationEngine'

const students = data as unknown as StudentDB

function input(id: number, gear = 0, level = 3): SimulationInput {
  const battle = baselineBattle(1)
  const student = structuredClone(students[id])
  battle.students = new Map([[id, student]])
  battle.formation.slots = [id]
  battle.formation.gearLevels = [gear]
  battle.formation.publicSkillLevels = [level]
  const eligibility = rules.nsScheduling.eligibility(student, gear)
  const skill = gear > 0 ? student.Skills.G! : student.Skills.P
  battle.env.maxFrame = (eligibility.periodFrames ?? 1200) + skill.Duration
  return { ...battle, intents: [], nsScheduling: { enabled: true, ruleVersion: 1, nsModes: ['automatic'] } }
}

const run = (value: SimulationInput) => new SimulationEngine().simulateInput(value)

it('executes every registered real NS effect at its apply frame with the configured level and fixed target', () => {
  for (const [id, paths] of Object.entries(rules.catalog.nsScheduling.skills)) {
    for (const path of Object.keys(paths)) {
      const gear = path === 'G' ? 1 : 0
      if (!rules.nsScheduling.eligibility(students[Number(id)], gear, 1).eligible) continue
      const value = input(Number(id), gear)
      const student = value.students.get(Number(id))!
      const skill = gear > 0 ? student.Skills.G! : student.Skills.P
      const result = run(value)
      const context = `${id}:${path}`
      expect(result.errors, context).toEqual([])
      expect(result.nsScheduling.slots[0].eligible, context).toBe(true)
      expect(result.nsScheduling.records, context).toHaveLength(1)
      const record = result.nsScheduling.records[0]
      expect(record.status, context).toBe('executed')
      expect(record.castFrame, context).toBe(record.triggerFrame)
      const applied = result.effectAudit.filter(row => row.actionId === record.actionId && row.action === 'applied')
      expect(applied, context).toHaveLength(skill.Effects.length)
      skill.Effects.forEach((effect, effectIndex) => {
        const targets = Array.isArray(effect.Target) ? effect.Target : [effect.Target]
        expect(targets, context).toHaveLength(1)
        expect(['Self', 'Enemy'], context).toContain(targets[0])
        expect(applied, context).toContainEqual(expect.objectContaining({
          effectIndex,
          frame: record.castFrame! + effect.ApplyFrame!,
          targetIds: [targets[0] === 'Enemy' ? -1 : Number(id)],
          stat: effect.Stat,
          value: effect.Value![0][2],
          skillRef: { kind: gear > 0 ? 'gear_public' : 'public' },
        }))
      })
    }
  }
})

it('expires Summer Azusa at the real effect boundary and replaces Airi on the enemy across cycles', () => {
  const azusa = input(10021)
  azusa.env.maxFrame = 2018
  const azusaResult = run(azusa)
  expect(azusaResult.errors).toEqual([])
  const buff = azusaResult.effectAudit.find(row => row.skillRef.kind === 'public' && row.action === 'applied')!
  expect(buff).toMatchObject({ frame: 1118, targetIds: [10021], value: 2318, expiresAt: 2018 })
  expect(azusaResult.effectAudit.filter(row => row.effectId === buff.effectId)).toEqual([
    buff,
    expect.objectContaining({ frame: 2018, action: 'expired', targetIds: [10021] }),
  ])

  const airi = input(23000)
  airi.env.maxFrame = 1730
  const airiResult = run(airi)
  expect(airiResult.errors).toEqual([])
  const applied = airiResult.effectAudit.filter(row => row.skillRef.kind === 'public' && row.action === 'applied')
  expect(applied.map(row => [row.frame, row.targetIds, row.value, row.expiresAt])).toEqual([
    [830, [-1], -2033, 1730], [1580, [-1], -2033, 2480],
  ])
  expect(airiResult.effectAudit.filter(row => row.effectId === applied[0].effectId)).toEqual([
    applied[0],
    expect.objectContaining({ frame: 1580, action: 'replaced', targetIds: [-1] }),
  ])
  expect(airiResult.effectAudit.filter(row => row.effectId === applied[1].effectId)).toEqual([applied[1]])
})

it('uses the reviewed 20-second/25-second level boundary for Ichika and Chiaki', () => {
  for (const id of [10077, 10107]) {
    for (const level of [1, 9, 10]) {
      const value = input(id, 0, level)
      const applyFrame = 900 + students[id].Skills.P.Effects[0].ApplyFrame!
      const expiresAt = applyFrame + (level === 10 ? 750 : 600)
      value.env.maxFrame = expiresAt
      const result = run(value)
      expect(result.errors, `${id} level ${level}`).toEqual([])
      const applied = result.effectAudit.find(row => row.skillRef.kind === 'public' && row.action === 'applied')!
      expect(applied).toMatchObject({ frame: applyFrame, targetIds: [id], expiresAt, value: students[id].Skills.P.Effects[0].Value![0][level - 1] })
      expect(result.effectAudit.filter(row => row.effectId === applied.effectId)).toEqual([
        applied,
        expect.objectContaining({ action: 'expired', frame: expiresAt }),
      ])
    }
  }
})
