import { describe, expect, it } from 'vitest'
import * as v001 from './shareCode/v001'
import * as v1 from './shareCode/v1'
import * as v2 from './shareCode/v2'
import * as v3 from './shareCode/v3'
import * as v4 from './shareCode/v4'
import * as v5 from './shareCode/v5'
import * as v6 from './shareCode/v6'
import * as v7 from './shareCode/v7'
import { bytesToBase64, crc32 } from './shareCode/binary'
import { decodeShareCode, encodeShareCode, MAX_SHARE_CODE_LENGTH } from './shareCode'
import { shareScenario } from '../engine/baseline/shareScenario'
import { defaultDamageConfig, type DamageConfig } from '../domain/damage'
import type { CrabPart } from '../domain/oilCrab'
import type { SkillBlock, StudentLane } from '../types/timeline'
import type { SquadSlot } from '../types/squad'

type SkillBlockWithCrabTarget = SkillBlock & { crabTarget?: CrabPart }

const lane = (id: number, slotIndex: number): StudentLane => ({
  slotIndex,
  label: `S${slotIndex}`,
  studentId: id,
  student: { Id: id, Name: `S${id}`, Skills: { E: { Name: 'EX' } } } as StudentLane['student'],
  skills: [],
})

const encodeLegacyBase64 = (raw: string): string => bytesToBase64(new TextEncoder().encode(raw))

describe('shareCode codecs (v0.0.1–v6)', () => {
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

  it('v5: round-trips scheduling rule versions and optional damage config, and remains readable via decodeShareCode', () => {
    const scenario = shareScenario()
    for (const ruleVersion of [1, 2]) {
      const nsScheduling = { enabled: true, ruleVersion, nsModes: scenario.lanes.map((_, index) => index === 0 ? 'automatic' as const : 'manual' as const) }
      const rawV5 = v5.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots, scenario.env.maxFrame, nsScheduling)
      expect(decodeShareCode(encodeLegacyBase64(rawV5))).toMatchObject({ version: '5.0.0', data: { nsScheduling } })
    }
    const rawDefault = v5.encode(scenario.lanes)
    expect(decodeShareCode(encodeLegacyBase64(rawDefault))).toMatchObject({
      version: '5.0.0',
      data: { nsScheduling: { enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual'] } },
    })

    const raw = JSON.parse(rawDefault)
    const damage = { ...defaultDamageConfig(), enabled: true }
    expect(v5.decode(JSON.stringify({ ...raw, damage }))).toMatchObject({ damage })
    expect(v5.decode(JSON.stringify({ ...raw, nsScheduling: undefined }))).toBeNull()
    expect(v5.decode(JSON.stringify({ ...raw, nsScheduling: { enabled: true, ruleVersion: 99, nsModes: raw.form.map(() => 'manual') } }))).toBeNull()
    expect(v5.decode(JSON.stringify({ ...raw, damage: { ...damage, enemy: { ...damage.enemy, defense: -1 } } }))).toBeNull()
  })

  it('legacy compatibility: decodeShareCode reads v0.0.1 through v5.0.0 accurately', () => {
    const scenario = shareScenario()
    const cases: Array<{ version: string; raw: string }> = [
      { version: v001.VERSION, raw: v001.encode(scenario.lanes) },
      { version: v1.VERSION, raw: v1.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder) },
      { version: v2.VERSION, raw: v2.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots) },
      { version: v3.VERSION, raw: v3.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots) },
      { version: v4.VERSION, raw: v4.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots, scenario.env.maxFrame) },
      { version: v5.VERSION, raw: v5.encode(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots, scenario.env.maxFrame) },
    ]
    for (const item of cases) {
      const decoded = decodeShareCode(encodeLegacyBase64(item.raw))
      expect(decoded).not.toBeNull()
      expect(decoded?.version).toBe(item.version)
    }
  })

  it('v6: round-trips all v5 fields, explicit squadMode & raidId, delta frames, extra_ex, and full damage config', () => {
    const scenario = shareScenario()
    const damage: DamageConfig = {
      version: 1,
      enabled: true,
      enemy: {
        level: 95,
        defense: 1500,
        evasion: 200,
        criticalResistance: 100,
        criticalDamageResistance: 5000,
        hpPercent: 87.5,
        damageMultiplier: 1.25,
      },
      students: {
        '900001': { level: 90, attack: 6420, defense: 180, accuracy: 700, critical: 250, criticalDamage: 20000, stability: 1400 },
      },
      syncBoss: true,
      bossPhaseIndex: 1,
      includeSupportTransfer: false,
      growth: {
        '900001': {
          mode: 'auto',
          level: 90,
          equipment: [10, 9, 8],
          weaponLevel: 50,
          bondLevel: 50,
          includeAltBonds: true,
          potential: { hp: 25, atk: 25, heal: 10 },
        },
      },
      scopeMode: 'all_with_aa',
      weakTypeOnly: true,
      timeWindow: { enabled: true, startFrame: 120, endFrame: 900, displayUnit: 'frame' },
      probability: { enabled: true, lower: 12_500_000.5, upper: 25_000_000 },
    }

    for (const ruleVersion of [1, 2]) {
      const nsScheduling = {
        enabled: true,
        ruleVersion,
        nsModes: scenario.lanes.map((_, index) => index === 0 ? 'automatic' as const : 'manual' as const),
        nsTargets: [[scenario.lanes[0].studentId!], undefined, [-1]],
      }
      const shared = encodeShareCode(
        scenario.lanes,
        scenario.env.bossId,
        scenario.env.difficulty,
        scenario.env.armorType,
        scenario.env.terrain,
        scenario.deckOrder,
        scenario.slots,
        scenario.env.maxFrame,
        nsScheduling,
        damage,
        'total_assault',
        42,
      )
      expect(shared.version).toBe('6.0.0')
      const decoded = decodeShareCode(shared.code)
      expect(decoded).toMatchObject({
        version: '6.0.0',
        data: {
          squadMode: 'total_assault',
          raidId: 42,
          env: { bossId: scenario.env.bossId, difficulty: scenario.env.difficulty, armorType: scenario.env.armorType, terrain: scenario.env.terrain },
          maxFrame: scenario.env.maxFrame,
          deckOrder: scenario.deckOrder,
          nsScheduling,
          damage,
        },
      })
    }

    // Default encodeShareCode omits optional args -> normal mode, raidId = bossId (0), default nsScheduling
    expect(decodeShareCode(encodeShareCode(scenario.lanes).code)).toMatchObject({
      version: '6.0.0',
      data: {
        squadMode: 'normal',
        raidId: 0,
        nsScheduling: { enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual'] },
      },
    })

    // Edge event features: empty slot, extra_ex, float skillCost, skillDuration, negative overrideOffset, multi-target, empty target, same-frame ordering
    const lanes: StudentLane[] = [
      lane(10001, 0),
      { slotIndex: 1, label: 'EMPTY', studentId: null, student: null, skills: [] },
      lane(10002, 2),
    ]
    lanes[0].skills.push(
      { eventId: 'z-first', type: 'ex', name: 'Extra EX', startFrame: 0, studentId: 10001, targetIds: [-1, 10002], skillRef: { kind: 'extra_ex', extraSkillId: 'form_2', extraSkillIndex: 1 }, triggerSource: 'manual', trigger: { source: 'manual', reasons: ['hp_threshold', 'chance'], conditionEndFrame: 300 }, skillCost: 2.5, skillDuration: 45, overrideOffset: -12 },
      { eventId: 'a-second', type: 'ns', name: 'NS', startFrame: 0, studentId: 10001, targetIds: [], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual' } },
      { type: 'ex', name: 'EX', startFrame: 1200, studentId: 10001, targetIds: [10001], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' } },
    )
    const edgeEncoded = encodeShareCode(lanes, 11, 6, 'CompositeArmor', 1)
    const edgeDecoded = decodeShareCode(edgeEncoded.code)
    expect(edgeDecoded?.version).toBe('6.0.0')
    const edgeData = edgeDecoded?.data as v6.ImportDataV6
    expect(edgeData.squadMode).toBe('normal')
    expect(edgeData.raidId).toBe(11)
    expect(edgeData.studentIds).toEqual([10001, -1, 10002])
    expect(edgeData.skills.map(s => [s.eventId, s.frame])).toEqual([
      ['z-first', 0],
      ['a-second', 0],
      ['e-0-1200-2', 1200],
    ])
    expect(edgeData.skills[0]).toMatchObject({
      targetSlots: [-1, 2],
      skillRef: { kind: 'extra_ex', extraSkillId: 'form_2', extraSkillIndex: 1 },
      trigger: { source: 'manual', reasons: ['hp_threshold', 'chance'], conditionEndFrame: 300 },
      skillCost: 2.5,
      skillDuration: 45,
      overrideOffset: -12,
    })
    expect(edgeData.skills[1].targetSlots).toEqual([])
  })

  it('v6: defends against corruption, truncation, trailing bytes, oversize payloads, and version spoofing', () => {
    const scenario = shareScenario()
    const bytes = v6.encodeBytes(scenario.lanes, scenario.env.bossId, scenario.env.difficulty, scenario.env.armorType, scenario.env.terrain, scenario.deckOrder, scenario.slots, scenario.env.maxFrame)

    // 1. Every single-byte flip is rejected by CRC-32
    for (let i = 0; i < bytes.length; i++) {
      const corrupted = new Uint8Array(bytes)
      corrupted[i] ^= 0x01
      expect(v6.decodeBytes(corrupted)).toBeNull()
      expect(decodeShareCode(bytesToBase64(corrupted))).toBeNull()
    }

    // 2. Every truncated prefix is rejected
    for (let len = 0; len < bytes.length; len++) {
      const truncated = bytes.subarray(0, len)
      expect(v6.decodeBytes(truncated)).toBeNull()
      expect(decodeShareCode(bytesToBase64(truncated))).toBeNull()
    }

    // 3. Trailing garbage bytes are rejected
    const withTrailing = new Uint8Array(bytes.length + 1)
    withTrailing.set(bytes, 0)
    withTrailing[bytes.length] = 0x00
    expect(v6.decodeBytes(withTrailing)).toBeNull()

    // 4. Oversize Base64 payload is rejected immediately
    expect(decodeShareCode('A'.repeat(MAX_SHARE_CODE_LENGTH + 4))).toBeNull()

    // 5. Invalid Base64 / empty / non-UTF-8 garbage
    expect(decodeShareCode('')).toBeNull()
    expect(decodeShareCode('not-valid-base64!!!')).toBeNull()
    expect(decodeShareCode(bytesToBase64(new Uint8Array([0xff, 0xfe, 0xfd])))).toBeNull()

    // 6. Unknown binary version (0xAE + 0x08) and spoofed v6-as-v7 (missing ext section) are rejected
    for (const versionByte of [0x07, 0x08]) {
      const unknownBinary = new Uint8Array(bytes)
      unknownBinary[1] = versionByte
      const crc = crc32(unknownBinary.subarray(0, unknownBinary.length - 4))
      unknownBinary[unknownBinary.length - 4] = (crc >>> 24) & 0xff
      unknownBinary[unknownBinary.length - 3] = (crc >>> 16) & 0xff
      unknownBinary[unknownBinary.length - 2] = (crc >>> 8) & 0xff
      unknownBinary[unknownBinary.length - 1] = crc & 0xff
      expect(decodeShareCode(bytesToBase64(unknownBinary))).toBeNull()
    }

    // 7. JSON version spoofing ("6.0.0", "7.0.0", "0.0.1", "99.0.0") is rejected
    for (const ver of ['6.0.0', '7.0.0', '0.0.1', '99.0.0']) {
      expect(decodeShareCode(encodeLegacyBase64(JSON.stringify({ ver, form: [1], events: [] })))).toBeNull()
    }

    // 8. Crafted non-canonical overlong varint with valid CRC-32 is rejected
    // Header: [0xAE, 0x06, flags=0, raidId=0x80 0x00 (overlong 0!), ...]
    const overlongBody = new Uint8Array([v6.MAGIC, v6.FORMAT_VERSION, 0x00, 0x80, 0x00, 0x00, 0x01, 0x01, 0x01, 0x08, 0x00, 0x00])
    const overlongFull = new Uint8Array(overlongBody.length + 4)
    overlongFull.set(overlongBody, 0)
    const overlongCrc = crc32(overlongBody)
    overlongFull[overlongBody.length] = (overlongCrc >>> 24) & 0xff
    overlongFull[overlongBody.length + 1] = (overlongCrc >>> 16) & 0xff
    overlongFull[overlongBody.length + 2] = (overlongCrc >>> 8) & 0xff
    overlongFull[overlongBody.length + 3] = overlongCrc & 0xff
    expect(v6.decodeBytes(overlongFull)).toBeNull()
  })

  it('v6: achieves substantial compression over v5 JSON across small and realistic raid timelines', () => {
    // Case 1: Baseline shareScenario (3 students, 2 events)
    const s = shareScenario()
    const v5Small = encodeLegacyBase64(v5.encode(s.lanes, s.env.bossId, s.env.difficulty, s.env.armorType, s.env.terrain, s.deckOrder, s.slots, s.env.maxFrame))
    const v6Small = encodeShareCode(s.lanes, s.env.bossId, s.env.difficulty, s.env.armorType, s.env.terrain, s.deckOrder, s.slots, s.env.maxFrame).code
    expect(v6Small.length).toBeLessThan(v5Small.length * 0.4)

    // Case 2: Realistic 6-student raid timeline with 24 events
    const raidLanes = Array.from({ length: 6 }, (_, i) => lane(10000 + i * 7, i))
    for (let e = 0; e < 24; e++) {
      const caster = e % 6
      const frame = 90 + e * 180
      raidLanes[caster].skills.push({
        type: 'ex',
        name: 'EX',
        startFrame: frame,
        studentId: raidLanes[caster].studentId!,
        targetIds: [e % 3 === 0 ? -1 : raidLanes[(caster + 1) % 6].studentId!],
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
        trigger: { source: 'manual' },
      })
    }
    const raidSlots = raidLanes.map((l, index) => ({
      index,
      slotType: index < 4 ? 'Main' : 'Support',
      label: l.label,
      student: l.student,
      locked: true,
      exLevel: 5,
      nsLevel: 10,
      ssLevel: 10,
      starLevel: 5,
      uniqueWeaponLevel: 3,
      gearLevel: 2,
    })) as SquadSlot[]
    const raidNs = { enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'automatic', 'manual', 'manual', 'manual'] as Array<'manual' | 'automatic'> }
    const v5Raid = encodeLegacyBase64(v5.encode(raidLanes, 3, 6, 'HeavyArmor', 1, [0, 1, 2, 3, 4, 5], raidSlots, 5400, raidNs))
    const v6Raid = encodeShareCode(raidLanes, 3, 6, 'HeavyArmor', 1, [0, 1, 2, 3, 4, 5], raidSlots, 5400, raidNs, undefined, 'normal', 3).code
    // Expect >80% size reduction on a 24-event raid timeline
    expect(v6Raid.length).toBeLessThan(v5Raid.length * 0.2)
  })

  it('v7: stays on v6 when crabTarget is omitted, upgrades to compact v7 when set, and round-trips all CrabPart values', () => {
    const lanes: StudentLane[] = [lane(10001, 0), lane(10002, 1)]
    const skills = lanes[0].skills as SkillBlockWithCrabTarget[]
    skills.push(
      { eventId: 'e-belly', type: 'ex', name: 'EX', startFrame: 60, studentId: 10001, targetIds: [-1], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' }, crabTarget: 'belly' },
      { eventId: 'e-auto', type: 'ex', name: 'EX', startFrame: 120, studentId: 10001, targetIds: [-1], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' } },
      { eventId: 'e-left', type: 'ex', name: 'EX', startFrame: 180, studentId: 10001, targetIds: [-1], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' }, crabTarget: 'left' },
      { eventId: 'e-right', type: 'ex', name: 'EX', startFrame: 240, studentId: 10001, targetIds: [-1, 10002], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' }, crabTarget: 'right' },
      { eventId: 'e-ship', type: 'ns', name: 'NS', startFrame: 300, studentId: 10001, targetIds: [-1], skillRef: { kind: 'public' }, triggerSource: 'manual', trigger: { source: 'manual' }, crabTarget: 'ship' },
      { eventId: 'e-steel', type: 'ex', name: 'EX', startFrame: 360, studentId: 10001, targetIds: [-1], skillRef: { kind: 'ex' }, triggerSource: 'manual', trigger: { source: 'manual' }, crabTarget: 'steel' },
    )

    const encoded = encodeShareCode(lanes, 14, 6, 'Unarmed', 0)
    expect(encoded.version).toBe('7.0.0')
    const decoded = decodeShareCode(encoded.code)
    expect(decoded?.version).toBe('7.0.0')
    const data = decoded?.data as v7.ImportDataV7
    expect(data.skills.map(s => [s.eventId, s.targetSlots, s.crabTarget])).toEqual([
      ['e-belly', [-1], 'belly'],
      ['e-auto', [-1], undefined],
      ['e-left', [-1], 'left'],
      ['e-right', [-1, 1], 'right'],
      ['e-ship', [-1], 'ship'],
      ['e-steel', [-1], 'steel'],
    ])

    // Compact overhead: v7 with 5 explicit crabTargets adds only 7 raw bytes over v6
    const v6BaseBytes = v6.encodeBytes(lanes, 14, 6, 'Unarmed', 0)
    const v7Bytes = v7.encodeBytes(lanes, 14, 6, 'Unarmed', 0)
    expect(v7Bytes.length - v6BaseBytes.length).toBeLessThanOrEqual(8)

    // Removing all crabTarget values keeps output on v6.0.0
    for (const s of skills) delete s.crabTarget
    const backToV6 = encodeShareCode(lanes, 14, 6, 'Unarmed', 0)
    expect(backToV6.version).toBe('6.0.0')
    const decodedV6 = decodeShareCode(backToV6.code)
    expect(decodedV6?.version).toBe('6.0.0')
    expect((decodedV6?.data as v6.ImportDataV6).skills.every(s => s.crabTarget === undefined)).toBe(true)
  })

  it('v7: rejects invalid crabTarget on encode and defends against corrupted/crafted v7 payloads', () => {
    const withRecrc = (body: Uint8Array): Uint8Array => {
      const out = new Uint8Array(body.length + 4)
      out.set(body, 0)
      const checksum = crc32(body)
      out[body.length] = (checksum >>> 24) & 0xff
      out[body.length + 1] = (checksum >>> 16) & 0xff
      out[body.length + 2] = (checksum >>> 8) & 0xff
      out[body.length + 3] = checksum & 0xff
      return out
    }

    const lanes: StudentLane[] = [lane(10001, 0)]
    const skills = lanes[0].skills as SkillBlockWithCrabTarget[]
    skills.push({
      eventId: 'e-0',
      type: 'ex',
      name: 'EX',
      startFrame: 90,
      studentId: 10001,
      targetIds: [-1],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
      crabTarget: 'left',
    })

    const bytes = v7.encodeBytes(lanes, 14, 6, 'Unarmed', 0)

    // 1. Every single-byte flip is rejected by CRC-32
    for (let i = 0; i < bytes.length; i++) {
      const corrupted = new Uint8Array(bytes)
      corrupted[i] ^= 0x01
      expect(v7.decodeBytes(corrupted)).toBeNull()
      expect(decodeShareCode(bytesToBase64(corrupted))).toBeNull()
    }

    // 2. Every truncated prefix is rejected
    for (let len = 0; len < bytes.length; len++) {
      expect(v7.decodeBytes(bytes.subarray(0, len))).toBeNull()
    }

    // 3. Trailing garbage byte is rejected
    const v6Body = v6.encodeBytes(lanes, 14, 6, 'Unarmed', 0).subarray(0, -4)
    const v7Prefix = new Uint8Array(v6Body)
    v7Prefix[1] = v7.FORMAT_VERSION

    const craft = (extBytes: number[]) => {
      const body = new Uint8Array(v7Prefix.length + extBytes.length)
      body.set(v7Prefix, 0)
      body.set(extBytes, v7Prefix.length)
      return withRecrc(body)
    }

    // Unknown extFlags bit (0x02)
    expect(v7.decodeBytes(craft([0x02]))).toBeNull()
    // hasCrabTargets=1 with count=0
    expect(v7.decodeBytes(craft([0x01, 0x00]))).toBeNull()
    // Invalid partCode (5 and 7)
    expect(v7.decodeBytes(craft([0x01, 0x01, 0x05]))).toBeNull()
    expect(v7.decodeBytes(craft([0x01, 0x01, 0x07]))).toBeNull()
    // Out-of-bounds event index (index 1 when only 1 event exists: 1*8 + 0 = 8)
    expect(v7.decodeBytes(craft([0x01, 0x01, 0x08]))).toBeNull()
    // Trailing extra byte after valid ext section
    expect(v7.decodeBytes(craft([0x01, 0x01, 0x01, 0x00]))).toBeNull()

    // 4. Invalid crabTarget values throw on encode
    for (const bad of ['head', '', null, 123]) {
      ;(skills[0] as unknown as Record<string, unknown>).crabTarget = bad
      expect(() => encodeShareCode(lanes, 14, 6, 'Unarmed', 0)).toThrow()
      expect(() => v7.encode(lanes, 14, 6, 'Unarmed', 0)).toThrow()
      expect(() => v6.encode(lanes, 14, 6, 'Unarmed', 0)).toThrow()
    }
  })
})
