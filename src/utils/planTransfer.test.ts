import { describe, expect, it } from 'vitest'
import { preparePlanImport, exportPlanSnapshot } from './planTransfer'
import { decodeShareCode } from './shareCode'
import { decode, encode } from './shareCode/v4'
import { shareScenario } from '../engine/baseline/shareScenario'
import { SimulationEngine } from '../engine/core/simulationEngine'
import { buildFormation, lanesToIntents } from '../engine/bridge'
import * as v001 from './shareCode/v001'
import * as v1 from './shareCode/v1'
import * as v2 from './shareCode/v2'
import * as v3 from './shareCode/v3'
import * as v5 from './shareCode/v5'
import bossData from '../data/bosses.min.json'
import type { BossData } from '../types/boss'
import type { CrabPart } from '../domain/oilCrab'
import type { SkillBlock } from '../types/timeline'

type SkillBlockWithCrabTarget = SkillBlock & { crabTarget?: CrabPart }

describe('production plan transfer', () => {
  it('replays non-default levels, ranks, environment, duration and summon facts without mutation', () => {
    const s = shareScenario()
    const nsScheduling = { enabled: true, ruleVersion: 1, nsModes: s.lanes.map((_, index) => index === 0 ? 'automatic' as const : 'manual' as const) }
    Object.assign(s.slots[0], { exLevel: 1, nsLevel: 2, ssLevel: 3 })
    s.slots[1].nsLevel = 1
    const original = structuredClone(s)
    const exported = exportPlanSnapshot({ ...s, nsScheduling })
    expect(exported.version).toBe('6.0.0')
    const decoded = decodeShareCode(exported.code)!
    const result = preparePlanImport(decoded, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    expect(result.plan.env).toEqual(s.env)
    expect(result.plan.nsScheduling).toEqual(nsScheduling)
    expect(result.plan.squadMode).toBe('normal')
    expect(result.plan.raidId).toBe(s.env.bossId)
    expect(result.plan.slots.map(slot => [slot.exLevel, slot.nsLevel, slot.ssLevel])).toEqual(s.slots.map(slot => [slot.exLevel, slot.nsLevel, slot.ssLevel]))
    expect(buildFormation(result.plan.lanes, result.plan.deckOrder, result.plan.slots)).toEqual(buildFormation(s.lanes, s.deckOrder, s.slots))
    expect(result.plan.lanes[1].skills[0]).toMatchObject({ eventId: 'buff', targetIds: [900001], targetSummonRefs: [{ sourceEventId: 'spawn', summonId: 40015, spawnIndex: 0 }], trigger: { source: 'manual', reasons: ['external_state'], conditionEndFrame: 540 } })
    const simulate = (plan: Pick<typeof s, 'lanes' | 'slots' | 'env' | 'deckOrder'> & { nsScheduling: typeof nsScheduling }) => new SimulationEngine().simulateInput({ students: s.battle.students, env: plan.env, formation: buildFormation(plan.lanes, plan.deckOrder, plan.slots), intents: lanesToIntents(plan.lanes, plan.slots), nsScheduling: plan.nsScheduling })
    const before = simulate({ ...s, nsScheduling }), after = simulate(result.plan)
    // Two equally invalid plans are not proof of a successful replay.
    expect(before.errors).toEqual([])
    expect(before.window?.left).toBe(1)
    expect(before.effectAudit).toContainEqual(expect.objectContaining({ action: 'applied', targetIds: ['summon-spawn-40015-0'], value: 10 }))
    expect(after).toEqual(before)
    expect(s).toEqual(original)
  })
  it('preserves explicit squadMode and raidId through v6 export and import', () => {
    const s = shareScenario()
    const exported = exportPlanSnapshot({ ...s, squadMode: 'total_assault', raidId: 15 })
    const decoded = decodeShareCode(exported.code)!
    expect(decoded.version).toBe('6.0.0')
    const result = preparePlanImport(decoded, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    expect(result.plan.squadMode).toBe('total_assault')
    expect(result.plan.raidId).toBe(15)
    expect(result.plan.env.bossId).toBe(s.env.bossId)
    expect(result.plan.slots.every(slot => slot.slotType === 'Main')).toBe(true)
  })
  it('still imports legacy v5 plans and infers squadMode and raidId', () => {
    const s = shareScenario()
    const data = v5.decode(v5.encode(s.lanes, s.env.bossId, s.env.difficulty, s.env.armorType, s.env.terrain, s.deckOrder, s.slots, s.env.maxFrame))
    const result = preparePlanImport({ version: v5.VERSION, data }, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    expect(result.plan.squadMode).toBe('normal')
    expect(result.plan.raidId).toBe(s.env.bossId)
    expect(result.plan.warnings).toEqual([])
  })
  it.each([v2, v3])('imports legacy $VERSION with explicit missing-field warnings', codec => {
    const s = shareScenario()
    s.lanes.forEach(lane => { lane.skills = [] })
    const data = codec.decode(codec.encode(s.lanes))
    const result = preparePlanImport({ version: codec.VERSION, data }, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    expect(result.plan.slots.every(slot => slot.exLevel === 5 && slot.nsLevel === 10 && slot.ssLevel === 10)).toBe(true)
    expect(result.plan.env.maxFrame).toBe(5400)
    expect(result.plan.warnings).toHaveLength(3)
  })
  it.each([v001, v1])('migrates populated legacy $VERSION to manual EX facts', codec => {
    const s = shareScenario()
    s.lanes.forEach(lane => { lane.skills = lane.skills.filter(skill => skill.type === 'ex') })
    const result = preparePlanImport({ version: codec.VERSION, data: codec.decode(codec.encode(s.lanes)) }, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    const events = result.plan.lanes.flatMap(lane => lane.skills)
    expect(events.length).toBeGreaterThan(0)
    expect(events.every(event => event.skillRef?.kind === 'ex' && event.trigger?.source === 'manual' && event.triggerSource === 'manual')).toBe(true)
    expect(events.map(event => event.startFrame)).toEqual(s.lanes.flatMap(lane => lane.skills).map(event => event.startFrame))
    expect(result.plan.slots.every(slot => slot.exLevel === 5 && slot.nsLevel === 10 && slot.ssLevel === 10)).toBe(true)
    expect(result.plan.env.maxFrame).toBe(5400)
    expect(result.plan.warnings).toHaveLength(3)
  })
  it('imports old v4 with defaults but does not silently repair invalid present fields', () => {
    const s = shareScenario(), raw = JSON.parse(encode(s.lanes))
    delete raw.levels; delete raw.maxFrame
    const result = preparePlanImport({ version: '4.0.0', data: decode(JSON.stringify(raw)) }, s.battle.students)
    expect(result).toHaveProperty('plan.warnings', expect.any(Array))
    expect(result).toHaveProperty('plan.nsScheduling', { enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual'] })
    for (const levels of [[], [[0, 10, 10]], null, [[6, 10, 10], [5, 10, 10], [5, 10, 10]]]) expect(decode(JSON.stringify({ ...raw, levels }))).toBeNull()
    for (const maxFrame of [-1, 0.5, null]) expect(decode(JSON.stringify({ ...raw, maxFrame }))).toBeNull()
  })
  it('does not accept v5/v6 plans missing required versioned fields or unknown versions', () => {
    const s = shareScenario()
    const baseV4 = decode(encode(s.lanes))!
    const baseV5 = v5.decode(v5.encode(s.lanes))!
    expect(preparePlanImport({ version: '5.0.0', data: baseV4 }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '6.0.0', data: baseV4 }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '6.0.0', data: { ...baseV5, raidId: 0 } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '6.0.0', data: { ...baseV5, squadMode: 'normal' } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '6.0.0', data: { ...baseV5, squadMode: 'invalid', raidId: 0 } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '6.0.0', data: { ...baseV5, squadMode: 'normal', raidId: -1 } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '7.0.0', data: { ...baseV5, raidId: 0 } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '8.0.0', data: { ...baseV5, squadMode: 'normal', raidId: 0 } }, s.battle.students)).toHaveProperty('error')
    expect(preparePlanImport({ version: '9.0.0', data: { ...baseV5, squadMode: 'normal', raidId: 0 } }, s.battle.students)).toHaveProperty('error')
  })
  it.each(['student', 'skill'])('rejects unresolved %s without skipping events', kind => {
    const s = shareScenario(), raw = JSON.parse(encode(s.lanes))
    if (kind === 'student') raw.form[0] = 999999
    if (kind === 'skill') raw.events[0].skillRef = { kind: 'extra_ex', extraSkillId: 'missing' }
    const data = decode(JSON.stringify(raw))
    expect(data).not.toBeNull()
    const result = preparePlanImport({ version: '4.0.0', data }, s.battle.students)
    expect(result).toHaveProperty('error')
  })
  it('blocks export with pending suggestions', () => {
    expect(() => exportPlanSnapshot({ ...shareScenario(), pendingSuggestions: 1 })).toThrow()
  })
  it('derives old-code duration from the selected Boss and preserves zero when explicitly saved', () => {
    const s = shareScenario(), raw = JSON.parse(encode(s.lanes))
    const bosses = bossData as unknown as Record<string, BossData>
    const boss = Object.values(bosses).find(b => b.BattleDuration.some(seconds => seconds !== 180))!
    const difficulty = boss.BattleDuration.findIndex(seconds => seconds !== 180)
    raw.env = [boss.Id, difficulty, 1, 2]
    delete raw.maxFrame
    const result = preparePlanImport({ version: '4.0.0', data: decode(JSON.stringify(raw)) }, s.battle.students, bosses)
    expect(result).toHaveProperty('plan.env.maxFrame', boss.BattleDuration[difficulty] * 30)
    expect(decode(JSON.stringify({ ...raw, maxFrame: 0 }))?.maxFrame).toBe(0)
  })
  it('preserves unresolved legacy summon targets as invalid facts instead of dropping them', () => {
    const s = shareScenario()
    s.lanes[1].skills[0].targetSummonIds!.push('legacy-unknown-target')
    const result = preparePlanImport(decodeShareCode(exportPlanSnapshot(s).code)!, s.battle.students)
    if ('error' in result) throw new Error(result.error)
    expect(result.plan.lanes[1].skills[0].targetSummonIds).toEqual(['legacy-unknown-target'])
    expect(result.plan.lanes[1].skills[0].targetSummonRefs).toHaveLength(1)
  })
  it('round-trips per-skill crabTarget via v7, keeps unspecified plans on v6, and rejects invalid crabTarget', () => {
    const s = shareScenario()
    // Unspecified crabTarget stays on v6.0.0
    const exportedV6 = exportPlanSnapshot(s)
    expect(exportedV6.version).toBe('6.0.0')
    const importedV6 = preparePlanImport(decodeShareCode(exportedV6.code)!, s.battle.students)
    if ('error' in importedV6) throw new Error(importedV6.error)
    expect((importedV6.plan.lanes[0].skills[0] as SkillBlockWithCrabTarget).crabTarget).toBeUndefined()

    // Setting crabTarget on one enemy-targeted skill upgrades to v7.0.0 and preserves both targetId=-1 and crabTarget
    ;(s.lanes[0].skills[0] as SkillBlockWithCrabTarget).crabTarget = 'steel'
    s.lanes[0].skills[0].targetIds = [-1]
    s.lanes[0].skills[0].targetId = -1
    const exportedV7 = exportPlanSnapshot(s)
    expect(exportedV7.version).toBe('7.0.0')
    const decodedV7 = decodeShareCode(exportedV7.code)!
    expect(decodedV7.version).toBe('7.0.0')
    const importedV7 = preparePlanImport(decodedV7, s.battle.students)
    if ('error' in importedV7) throw new Error(importedV7.error)
    const restoredSkill0 = importedV7.plan.lanes[0].skills[0] as SkillBlockWithCrabTarget
    const restoredSkill1 = importedV7.plan.lanes[1].skills[0] as SkillBlockWithCrabTarget
    expect(restoredSkill0.targetIds).toEqual([-1])
    expect(restoredSkill0.targetId).toBe(-1)
    expect(restoredSkill0.crabTarget).toBe('steel')
    expect(restoredSkill1.crabTarget).toBeUndefined()

    // Invalid crabTarget in decoded payload or spoofed into v6 is rejected
    const badV7 = structuredClone(decodedV7.data) as { skills: Array<Record<string, unknown>> }
    badV7.skills[0].crabTarget = 'invalid_part'
    expect(preparePlanImport({ version: '7.0.0', data: badV7 }, s.battle.students)).toHaveProperty('error')

    const spoofedV6 = structuredClone(decodedV7.data) as { skills: Array<Record<string, unknown>> }
    expect(preparePlanImport({ version: '6.0.0', data: spoofedV6 }, s.battle.students)).toHaveProperty('error')

    // Invalid crabTarget on exportPlanSnapshot throws
    ;(s.lanes[0].skills[0] as unknown as Record<string, unknown>).crabTarget = 'bad_part'
    expect(() => exportPlanSnapshot(s)).toThrow()
  })
})
