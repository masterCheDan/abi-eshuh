import { describe, expect, it } from 'vitest'
import * as v2 from './shareCode/v2'
import * as v3 from './shareCode/v3'
import * as v4 from './shareCode/v4'
import * as v5 from './shareCode/v5'
import { decodeShareCode, encodeShareCode } from './shareCode'
import { shareScenario } from '../engine/baseline/shareScenario'
import { defaultDamageConfig } from '../domain/damage'
import type { StudentLane } from '../types/timeline'
import type { SquadSlot } from '../types/squad'

const lane = (id: number, slotIndex: number): StudentLane => ({
  slotIndex,
  label: `S${slotIndex}`,
  studentId: id,
  student: { Id: id, Name: `S${id}`, Skills: { E: { Name: 'EX' } } } as StudentLane['student'],
  skills: [],
})

describe('shareCode codecs (v2–v5)', () => {
  it('v2: round-trips manual multi-target and non-EX student events', () => {
    const lanes = [lane(1, 0), lane(2, 1), lane(3, 2)]
    lanes[0].skills.push({ type: 'ns', name: 'NS', startFrame: 90, studentId: 1, targetIds: [2, 3], skillRef: { kind: 'public' }, triggerSource: 'manual' })
    expect(v2.decode(v2.encode(lanes))?.skills).toEqual([
      { frame: 90, casterSlot: 0, targetSlots: [1, 2], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual' } },
    ])
  })

  it('v3: round-trips trigger evidence, conditionEndFrame, and optional star/weapon ranks', () => {
    const lanes = [lane(1, 0), lane(2, 1)]
    lanes[0].skills.push({ type: 'ns', name: 'NS', startFrame: 90, studentId: 1, targetIds: [2], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['chance', 'hp_threshold'], conditionEndFrame: 210 } })
    const slots = [{ index: 0, starLevel: 5, uniqueWeaponLevel: 4 }, { index: 1, starLevel: 4, uniqueWeaponLevel: 0 }] as Parameters<typeof v3.encode>[6]
    const decoded = v3.decode(v3.encode(lanes, 0, 5, 'LightArmor', 0, undefined, slots))
    expect(decoded?.skills[0]).toEqual({ frame: 90, casterSlot: 0, targetSlots: [1], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['chance', 'hp_threshold'], conditionEndFrame: 210 } })
    expect(decoded?.ranks).toEqual([[5, 4], [4, 0]])
    expect(v3.decode(v3.encode([lane(1, 0)]))?.ranks).toEqual([null])
  })

  it('v4: round-trips summon targets, gear defaults, insertion order, and rejects malformed events', () => {
    const lanes = [lane(1, 0), lane(2, 1)]
    lanes[0].skills.push(
      { eventId: 'z-first', type: 'ns', name: 'NS', startFrame: 90, studentId: 1, targetIds: [2], targetSummonIds: ['summon-spawn-40015-1'], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['external_state'] } },
      { eventId: 'a-second', type: 'ex', name: 'EX', startFrame: 90, studentId: 1, targetIds: [-1], trigger: { source: 'manual' } },
    )
    const squadSlots = [
      { index: 0, gearLevel: 0, starLevel: 3, uniqueWeaponLevel: 0 },
      { index: 1, gearLevel: 2, starLevel: 3, uniqueWeaponLevel: 0 },
    ] as unknown as SquadSlot[]
    const encoded = v4.encode(lanes, 0, 5, 'LightArmor', 0, undefined, squadSlots)
    const decoded = v4.decode(encoded)
    expect(decoded?.skills.map(skill => skill.eventId)).toEqual(['z-first', 'a-second'])
    expect(decoded?.skills[0]).toMatchObject({ targetSlots: [1], targetSummonRefs: [{ sourceEventId: 'spawn', summonId: 40015, spawnIndex: 1 }] })
    expect(decoded?.gear).toEqual([0, 2])

    const legacy = JSON.parse(encoded) as Record<string, unknown>
    delete legacy.gear
    expect(v4.decode(JSON.stringify(legacy))?.gear).toEqual([1, 1])

    type RawV4 = { form: unknown[]; levels: unknown[]; events: Array<Record<string, unknown>> }
    for (const mutate of [
      (raw: RawV4) => { raw.form[0] = null; raw.levels[0] = null },
      (raw: RawV4) => { raw.events[0].targetSlots = [9] },
      (raw: RawV4) => { raw.events[0].triggerSource = 'invalid' },
      (raw: RawV4) => { raw.events[1].triggerSource = 'automatic' },
    ]) {
      const raw = JSON.parse(encoded) as RawV4
      mutate(raw)
      expect(v4.decode(JSON.stringify(raw))).toBeNull()
    }
  })

  it('v5: round-trips scheduling rule versions and optional damage config, rejecting malformed payloads', () => {
    const scenario = shareScenario()
    for (const ruleVersion of [1, 2]) {
      const nsScheduling = { enabled: true, ruleVersion, nsModes: scenario.lanes.map((_, index) => index === 0 ? 'automatic' as const : 'manual' as const) }
      const shared = encodeShareCode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots, scenario.env.maxFrame, nsScheduling)
      expect(decodeShareCode(shared.code)).toMatchObject({ version: '5.0.0', data: { nsScheduling } })
    }
    expect(decodeShareCode(encodeShareCode(scenario.lanes).code)).toMatchObject({
      version: '5.0.0',
      data: { nsScheduling: { enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual'] } },
    })

    const raw = JSON.parse(v5.encode(scenario.lanes))
    const damage = { ...defaultDamageConfig(), enabled: true }
    expect(v5.decode(JSON.stringify({ ...raw, damage }))).toMatchObject({ damage })
    expect(v5.decode(JSON.stringify({ ...raw, nsScheduling: undefined }))).toBeNull()
    expect(v5.decode(JSON.stringify({ ...raw, nsScheduling: { enabled: true, ruleVersion: 99, nsModes: raw.form.map(() => 'manual') } }))).toBeNull()
    expect(v5.decode(JSON.stringify({ ...raw, damage: { ...damage, enemy: { ...damage.enemy, defense: -1 } } }))).toBeNull()
  })
})
