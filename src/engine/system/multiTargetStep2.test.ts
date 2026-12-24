import { describe, expect, it } from 'vitest'
import studentsJson from '../../data/students.min.json' with { type: 'json' }
import bossesJson from '../../data/bosses.min.json' with { type: 'json' }
import type { Student } from '../../types/student'
import type { BossData } from '../../types/boss'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import { OIL_CRAB_BOSS_ID } from '../../domain/oilCrab'
import { decodeShareCode, encodeShareCode } from '../../utils/shareCode'
import { preparePlanImport } from '../../utils/planTransfer'
import { baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { filterDamageEntries, summarizeDamage } from './damageSummary'

const studentDb = studentsJson as unknown as Record<string, Student>
const bossesDb = bossesJson as unknown as Record<string, BossData>

function makeTestStriker(id: number, bulletType: 'Explosion' | 'Pierce' | 'Mystic' = 'Pierce'): Student {
  const unit = baselineStudent(id)
  Object.assign(unit, {
    ATK: 2000,
    DEF: 100,
    Crit: 0,
    CritDMG: 20000,
    Accuracy: 1000,
    Stability: 1000,
    Outdoor: 2,
    Street: 2,
    Indoor: 2,
    BulletType: bulletType,
    Ammo: 6,
    AmmoCost: 1,
    Regen: 700,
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
    Duration: 40,
    Effects: [{ Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 30 }],
  }
  return unit
}

function makeDamageCfg(students: readonly Student[]) {
  const cfg = defaultDamageConfig()
  cfg.enabled = true
  cfg.syncBoss = true
  for (const s of students) {
    cfg.students[s.Id] = defaultDamageStats(s)
  }
  return cfg
}

describe('Step 2 vertical integration (2A v8 shareCode, 2C Hovercraft/Binah/KAITEN/OilCrab)', () => {
  it('2A: round-trips v8 share code with phase transitions, focus, overrides, ordered unmerged groups (>16, 3+3, turret heal) and rejects corrupted bytes', () => {
    const s1 = studentDb['10000']
    const s2 = studentDb['10001']
    const studentsMap = new Map<number, Student>([
      [s1.Id, s1],
      [s2.Id, s2],
    ])
    const lanes = baselineLanes([s1, s2])
    const slots = baselineSlots(lanes)

    lanes[0].skills.push(
      {
        eventId: 'ev_p1_wakamo',
        type: 'ex',
        name: s1.Skills.E.Name,
        startFrame: 890,
        studentId: s1.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hovercraft_wakamo' }],
        targetInteraction: 'attack',
        targetSelectionStatus: 'resolved',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      {
        eventId: 'ev_p2_seq',
        type: 'ex',
        name: s1.Skills.E.Name,
        startFrame: 960,
        studentId: s1.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [
          { targetId: 'hovercraft_missile_1', count: 1 },
          { targetId: 'hovercraft_ship' },
          { targetId: 'hovercraft_missile_2', count: 1 },
        ],
        targetInteraction: 'attack',
        targetSelectionStatus: 'resolved',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      {
        eventId: 'ev_p2_turret_heal',
        type: 'ex',
        name: s1.Skills.E.Name,
        startFrame: 1020,
        studentId: s1.Id,
        targetId: s1.Id,
        targetIds: [s1.Id],
        targetGroups: [{ targetId: 'hovercraft_turret_left' }],
        targetInteraction: 'heal',
        targetSelectionStatus: 'resolved',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const multiTarget = {
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      phaseDefaultFocus: { 0: 'hovercraft_wakamo', 1: 'hovercraft_ship' },
      perCastOverrides: [
        {
          castId: `aa_${s1.Id}_f950`,
          studentId: s1.Id,
          action: 'AA' as const,
          interaction: 'attack' as const,
          frame: 950,
          phaseIndex: 1,
          groups: [{ targetId: 'hovercraft_guidance' }],
        },
      ],
    }

    const encoded = encodeShareCode(
      lanes,
      10,
      5,
      'HeavyArmor',
      1,
      undefined,
      slots,
      7200,
      undefined,
      defaultDamageConfig(),
      'normal',
      10,
      multiTarget,
    )
    expect(encoded.version).toBe('8.0.0')

    const decoded = decodeShareCode(encoded.code)
    expect(decoded?.version).toBe('8.0.0')

    const prepared = preparePlanImport(decoded!, studentsMap, bossesDb)
    expect('error' in prepared).toBe(false)
    if ('error' in prepared) return

    expect(prepared.plan.multiTarget.startingPhaseIndex).toBe(0)
    expect(prepared.plan.multiTarget.phaseTransitions).toEqual([{ toPhaseIndex: 1, completeFrame: 900 }])
    expect(prepared.plan.multiTarget.phaseDefaultFocus).toEqual({ 0: 'hovercraft_wakamo', 1: 'hovercraft_ship' })
    expect(prepared.plan.multiTarget.perCastOverrides).toHaveLength(1)

    const importedSkills = prepared.plan.lanes[0].skills
    expect(importedSkills[0].targetGroups).toEqual([{ targetId: 'hovercraft_wakamo' }])
    expect(importedSkills[1].targetGroups).toEqual([
      { targetId: 'hovercraft_missile_1', count: 1 },
      { targetId: 'hovercraft_ship' },
      { targetId: 'hovercraft_missile_2', count: 1 },
    ])
    expect(importedSkills[2].targetGroups).toEqual([{ targetId: 'hovercraft_turret_left' }])
    expect(importedSkills[2].targetInteraction).toBe('heal')

    // Corrupted base64 returns null cleanly
    expect(decodeShareCode(encoded.code.slice(0, -4) + 'AAAA')).toBeNull()
  })

  it('2A: migrates legacy v6 KAITEN P1 (-1) to pending_selection and preserves v7 Oil Crab steel claw', () => {
    const s1 = studentDb['10000']
    const studentsMap = new Map<number, Student>([[s1.Id, s1]])

    // Legacy v6 KAITEN P1 without multiTarget -> -1 has 5 equal rangers -> pending_selection
    const kaitenLanes = baselineLanes([s1])
    kaitenLanes[0].skills.push({
      eventId: 'ev_k1',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 100,
      studentId: s1.Id,
      targetId: -1,
      targetIds: [-1],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const v6Code = encodeShareCode(kaitenLanes, 5, 5, 'LightArmor', 1, undefined, baselineSlots(kaitenLanes), 5400)
    expect(v6Code.version).toBe('6.0.0')
    const kaitenImported = preparePlanImport(decodeShareCode(v6Code.code)!, studentsMap, bossesDb)
    expect('error' in kaitenImported).toBe(false)
    if (!('error' in kaitenImported)) {
      expect(kaitenImported.plan.lanes[0].skills[0].targetSelectionStatus).toBe('pending_selection')
      expect(kaitenImported.plan.warnings.length).toBeGreaterThan(0)
    }

    // Legacy v7 Oil Crab explicit steel claw -> preserved as oilcrab_steel_claw
    const crabLanes = baselineLanes([s1])
    crabLanes[0].skills.push({
      eventId: 'ev_steel',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 200,
      studentId: s1.Id,
      targetId: -1,
      targetIds: [-1],
      crabTarget: 'steel',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const v7Code = encodeShareCode(crabLanes, OIL_CRAB_BOSS_ID, 6, 'Unarmed', 0, undefined, baselineSlots(crabLanes), 8100)
    expect(v7Code.version).toBe('7.0.0')
    const crabImported = preparePlanImport(decodeShareCode(v7Code.code)!, studentsMap, bossesDb)
    expect('error' in crabImported).toBe(false)
    if (!('error' in crabImported)) {
      expect(crabImported.plan.lanes[0].skills[0].crabTarget).toBe('steel')
      expect(crabImported.plan.lanes[0].skills[0].targetGroups).toEqual([{ targetId: 'oilcrab_steel_claw' }])
    }
  })

  it('2C: locks Hovercraft cast at F890 across F900 transition (hits Wakamo at F920), attributes P2 guidance 100% transfer, and keeps ordered hits', () => {
    const attacker = makeTestStriker(902001, 'Pierce')
    const students = new Map([[attacker.Id, attacker]])
    const lanes = baselineLanes([attacker])
    const slotLevels = baselineSlots(lanes)

    lanes[0].skills.push(
      // Cast at F890 (P1) -> ApplyFrame=30 -> hits at F920 (after F900 transition!), MUST stay on P1 Wakamo with 0 transfer
      {
        eventId: 'cast_890',
        type: 'ex',
        name: 'EX',
        startFrame: 890,
        studentId: attacker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hovercraft_wakamo' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Cast at F940 (P2) -> hits missile 1, ship, missile 2 in exact order
      {
        eventId: 'cast_940',
        type: 'ex',
        name: 'EX',
        startFrame: 940,
        studentId: attacker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [
          { targetId: 'hovercraft_missile_1', count: 1 },
          { targetId: 'hovercraft_ship' },
          { targetId: 'hovercraft_missile_2', count: 1 },
        ],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Cast at F1000 (P2) -> hits guidance device -> 100% damage transferred to hovercraft_ship
      {
        eventId: 'cast_1000',
        type: 'ex',
        name: 'EX',
        startFrame: 1000,
        studentId: attacker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hovercraft_guidance' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const result = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: 10,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 1100,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(result.errors).toEqual([])

    const hit920 = result.effectLedger.find((e) => e.frame === 920)!
    expect(hit920.targetCatalogId).toBe('hovercraft_wakamo')
    expect(hit920.lockedPhaseIndex).toBe(0)
    expect(hit920.transferredToTargetId).toBeUndefined()
    expect(hit920.damage?.status).toBe('estimated')

    const hits970 = result.effectLedger.filter((e) => e.frame === 970)
    expect(hits970.map((h) => [h.hitOrder, h.targetCatalogId])).toEqual([
      [0, 'hovercraft_missile_1'],
      [1, 'hovercraft_ship'],
      [2, 'hovercraft_missile_2'],
    ])

    const hit1030 = result.effectLedger.find((e) => e.frame === 1030)!
    expect(hit1030.targetCatalogId).toBe('hovercraft_guidance')
    expect(hit1030.transferredToTargetId).toBe('hovercraft_ship')
    expect(hit1030.damage?.status).toBe('estimated')
    if (hit1030.damage?.status === 'estimated') {
      expect(hit1030.transferredExpected).toBeCloseTo(hit1030.damage.expected, 4)
    }

    const summary = summarizeDamage(result.effectLedger, 1100)
    expect(summary.transferredExpected).toBeGreaterThan(0)
    expect(summary.byTarget.some((b) => b.targetCatalogId === 'hovercraft_guidance' && b.transferredExpected > 0)).toBe(true)
  })

  it('2C: KAITEN P1 AA without focus auto-locks kaiten_red (DEF 1332, zero pending damage), and focus switches to exact ranger defense', () => {
    const attacker = makeTestStriker(902002, 'Explosion')
    const students = new Map([[attacker.Id, attacker]])
    const lanes = baselineLanes([attacker])
    const slotLevels = baselineSlots(lanes)

    const noFocus = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: 5,
      difficulty: 0,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 200,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const noFocusAa = noFocus.normalAttackLedger ?? []
    expect(noFocusAa.length).toBeGreaterThan(0)
    expect(noFocusAa.every((e) => e.targetCatalogId === 'kaiten_red' && !e.damageIncompleteReason)).toBe(true)
    expect(noFocusAa[0].damage?.status === 'estimated' && noFocusAa[0].damage.factors.defense).toBe(1332)
    const noFocusSummary = summarizeDamage(
      filterDamageEntries({ skillEntries: [], normalAttackEntries: noFocusAa, scopeMode: 'all_with_aa', maxFrame: 200 }).entries,
      200,
    )
    expect(noFocusSummary.expected).toBeGreaterThan(0)
    expect(noFocusSummary.incompleteCount).toBe(0)

    // With focus on kaiten_red (DEF 1332) vs kaiten_black (DEF 333)
    const redFocus = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: 5,
      difficulty: 0,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 200,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'kaiten_red' },
        perCastOverrides: [],
      },
    })
    const blackFocus = runSimulation({
      lanes,
      students,
      slotLevels,
      bossId: 5,
      difficulty: 0,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 200,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'kaiten_black' },
        perCastOverrides: [],
      },
    })
    const redAa = redFocus.normalAttackLedger?.[0]
    const blackAa = blackFocus.normalAttackLedger?.[0]
    expect(redAa?.targetCatalogId).toBe('kaiten_red')
    expect(blackAa?.targetCatalogId).toBe('kaiten_black')
    expect(redAa?.damage?.status === 'estimated' && redAa.damage.factors.defense).toBe(1332)
    expect(blackAa?.damage?.status === 'estimated' && blackAa.damage.factors.defense).toBe(333)
  })

  it('2A QA: round-trips full Oil Crab config (p2Frame, drums, windows, targets) via v8 and rejects invalid v8 groups/transitions in preparePlanImport', () => {
    const s1 = studentDb['10000']
    const studentsMap = new Map<number, Student>([[s1.Id, s1]])
    const lanes = baselineLanes([s1])
    const slots = baselineSlots(lanes)

    const crabConfig = {
      transitionStart: 1800,
      p2Frame: 2100,
      broken: { left: 600, ship: 1200 },
      windows: [{ kind: 'groggy' as const, start: 2400, end: 2700 }],
      targets: [{ frame: 300, part: 'ship' as const, action: 'EX' as const }],
      drums: [{ frame: 2200, stacks: 5 }],
    }

    const encoded = encodeShareCode(
      lanes,
      OIL_CRAB_BOSS_ID,
      6,
      'Unarmed',
      0,
      undefined,
      slots,
      8100,
      undefined,
      defaultDamageConfig(),
      'normal',
      OIL_CRAB_BOSS_ID,
      {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 2100 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
        crabConfig,
      },
    )
    expect(encoded.version).toBe('8.0.0')
    const decoded = decodeShareCode(encoded.code)!
    const imported = preparePlanImport(decoded, studentsMap, bossesDb)
    expect('error' in imported).toBe(false)
    if (!('error' in imported)) {
      expect(imported.plan.multiTarget.crabConfig).toEqual(crabConfig)
    }

    // Invalid v8 target group (cross-phase Wakamo in P2) MUST be rejected by preparePlanImport
    const badDecoded = {
      version: '8.0.0',
      data: {
        ...(decoded.data as Record<string, unknown>),
        env: { bossId: 10, difficulty: 5, armorType: 'HeavyArmor', terrain: 1 },
        raidId: 10,
        skills: [
          {
            eventId: 'bad_ev',
            frame: 950,
            casterSlot: 0,
            targetSlots: [-1],
            skillRef: { kind: 'ex' },
            triggerSource: 'manual',
            trigger: { source: 'manual' },
            targetGroups: [{ targetId: 'hovercraft_wakamo' }],
            targetInteraction: 'attack',
          },
        ],
        multiTarget: {
          startingPhaseIndex: 0,
          phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
          phaseDefaultFocus: {},
          perCastOverrides: [],
        },
      },
    }
    expect(preparePlanImport(badDecoded, studentsMap, bossesDb)).toHaveProperty('error')
  })

  it('2C: resolves enemy-targeting NS via resolveAutoTarget (KAITEN P1 auto-locks kaiten_red without focus, switches with phase focus)', () => {
    const attacker = makeTestStriker(902011, 'Explosion')
    attacker.Skills.P = {
      ...attacker.Skills.P,
      Duration: 30,
      Effects: [
        { Type: 'Damage', Target: 'Enemy', Scale: [10000], Hits: [10000], CriticalCheck: 'Never', ApplyFrame: 15 },
      ],
    }
    const students = new Map([[attacker.Id, attacker]])
    const lanes = baselineLanes([attacker])
    lanes[0].skills.push({
      eventId: 'ns_auto_target',
      type: 'ns',
      name: 'NS',
      startFrame: 60,
      studentId: attacker.Id,
      targetId: -1,
      targetIds: [-1],
      skillRef: { kind: 'public' },
      triggerSource: 'manual',
      trigger: { source: 'manual', reasons: ['interval'] },
    })

    // Without focus in KAITEN P1 -> auto-locks kaiten_red (Normal DEF 1332) with confirmed damage
    const noFocus = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 5,
      difficulty: 0,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 150,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(noFocus.errors).toEqual([])
    const autoNs = noFocus.effectLedger.find((e) => e.skillRef.kind === 'public')!
    expect(autoNs.targetCatalogId).toBe('kaiten_red')
    expect(autoNs.damageIncompleteReason).toBeUndefined()
    expect(autoNs.damage?.status).toBe('estimated')
    if (autoNs.damage?.status === 'estimated') {
      expect(autoNs.damage.factors.defense).toBe(1332)
    }
    expect(summarizeDamage(noFocus.effectLedger, 150).expected).toBeGreaterThan(0)

    // With phase focus on kaiten_black (Normal DEF 333) -> switches target & uses real DEF 333
    const withFocus = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 5,
      difficulty: 0,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 150,
      damage: makeDamageCfg([attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'kaiten_black' },
        perCastOverrides: [],
      },
    })
    expect(withFocus.errors).toEqual([])
    const resolvedNs = withFocus.effectLedger.find((e) => e.skillRef.kind === 'public')!
    expect(resolvedNs.targetCatalogId).toBe('kaiten_black')
    expect(resolvedNs.damage?.status).toBe('estimated')
    if (resolvedNs.damage?.status === 'estimated') {
      expect(resolvedNs.damage.factors.defense).toBe(333)
    }
    expect(summarizeDamage(withFocus.effectLedger, 150).expected).toBeGreaterThan(0)
  })
})
