import { describe, expect, it } from 'vitest'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import type { Student } from '../../types/student'
import { baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { summarizeDamage } from './damageSummary'
import { useBossStore } from '../../stores/useBossStore'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { captureCurrentPlanRecord } from '../../stores/currentPlan'
import { decodeShareCode } from '../../utils/shareCode'
import { preparePlanImport } from '../../utils/planTransfer'
import bossesJson from '../../data/bosses.min.json'
import type { BossData } from '../../types/boss'

const TEST_BOSSES = bossesJson as unknown as Record<string, BossData>

function makeTestStriker(
  id: number,
  bulletType: 'Explosion' | 'Pierce' | 'Mystic' | 'Sonic' = 'Explosion',
): Student {
  const unit = baselineStudent(id)
  Object.assign(unit, {
    ATK: 2000,
    DEF: 100,
    Crit: 0,
    CritDMG: 20000,
    Accuracy: 1000,
    Stability: 1000,
    Street: 2,
    Outdoor: 2,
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
    Duration: 30,
    Effects: [
      {
        Type: 'Damage',
        Target: 'Enemy',
        Scale: [10000],
        Hits: [10000],
        CriticalCheck: 'Never',
        ApplyFrame: 20,
      },
    ],
  }
  unit.Skills.P = {
    ...unit.Skills.P,
    Duration: 25,
    Effects: [
      {
        Type: 'Damage',
        Target: 'Enemy',
        Scale: [10000],
        Hits: [10000],
        CriticalCheck: 'Never',
        ApplyFrame: 15,
      },
    ],
  }
  return unit
}

function makeDamageCfg(students: readonly Student[]) {
  const cfg = defaultDamageConfig()
  cfg.enabled = true
  cfg.enemy.level = 80
  cfg.enemy.defense = 100
  cfg.enemy.evasion = 0
  cfg.enemy.criticalResistance = 0
  cfg.enemy.criticalDamageResistance = 0
  for (const s of students) cfg.students[s.Id] = defaultDamageStats(s)
  return cfg
}

describe('Multi-Target Step 3 — ShiroKuro, Hod, KAITEN, Goz & anti-residue', () => {
  it('ShiroKuro (bossId=3): isolates P1 Shiro vs P2 Kuro, locks cross-transition casts, and marks cross-phase target pending_selection (never silent -1)', () => {
    const striker = makeTestStriker(903001, 'Mystic')
    const students = new Map([[striker.Id, striker]])
    const lanes = baselineLanes([striker])

    lanes[0].skills.push(
      // Cast at F890 (P1 Shiro) -> hits at F910 after F900 transition, MUST stay locked to P1 Shiro
      {
        eventId: 'sk_p1_lock',
        type: 'ex',
        name: 'EX',
        startFrame: 890,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'shirokuro_shiro' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Cast at F950 (P2) with stale P1 target shirokuro_shiro -> MUST NOT silently fall back to Kuro; marked pending_selection
      {
        eventId: 'sk_cross_phase_invalid',
        type: 'ex',
        name: 'EX',
        startFrame: 950,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'shirokuro_shiro' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Cast at F1020 (P2 Kuro) -> valid P2 target
      {
        eventId: 'sk_p2_kuro',
        type: 'ex',
        name: 'EX',
        startFrame: 1020,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'shirokuro_kuro' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 3,
      difficulty: 5,
      armorType: 'Unarmed',
      terrain: 0,
      maxFrame: 1100,
      damage: makeDamageCfg([striker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(result.errors).toEqual([])
    const hit910 = result.effectLedger.find((e) => e.frame === 910)!
    expect(hit910.targetCatalogId).toBe('shirokuro_shiro')
    expect(hit910.lockedPhaseIndex).toBe(0)
    expect(hit910.targetContributionRole).toBe('boss_body')
    expect(hit910.damage?.status).toBe('estimated')

    const hit970 = result.effectLedger.find((e) => e.frame === 970)!
    expect(hit970.damage?.status).toBe('unsupported')
    expect(hit970.damageIncompleteReason).toBeTruthy()

    const hit1040 = result.effectLedger.find((e) => e.frame === 1040)!
    expect(hit1040.targetCatalogId).toBe('shirokuro_kuro')
    expect(hit1040.lockedPhaseIndex).toBe(1)
    expect(hit1040.targetContributionRole).toBe('boss_body')
    expect(hit1040.damage?.status).toBe('estimated')

    const summary = summarizeDamage(result.effectLedger, 1100)
    expect(summary.incompleteCount).toBe(1)
    expect(summary.bossBodyDirectExpected).toBeCloseTo(summary.expected, 4)
    expect(summary.nonBodyDirectExpected).toBe(0)
  })

  it('Hod (bossId=7): enforces difficulty pillar caps (N-EX=1 vs INS=2), separates pillar non-body damage from boss body, and blocks silent -1 in P2', () => {
    const striker = makeTestStriker(903002, 'Pierce')
    const students = new Map([[striker.Id, striker]])

    // 1) Extreme (difficulty=4): P2 pillar cap is 1 -> requesting 2 pillars MUST be rejected as pending_selection
    const exLanes = baselineLanes([striker])
    exLanes[0].skills.push(
      {
        eventId: 'hod_ex_overcap',
        type: 'ex',
        name: 'EX',
        startFrame: 100,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hod_pillar', count: 2 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Unspecified EX in P2 (2 enemy candidates: hod_body + hod_pillar) -> MUST be pending_selection, NOT silent -1
      {
        eventId: 'hod_ex_untargeted',
        type: 'ex',
        name: 'EX',
        startFrame: 200,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )
    const exRes = runSimulation({
      lanes: exLanes,
      students,
      slotLevels: baselineSlots(exLanes),
      bossId: 7,
      difficulty: 4,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 300,
      damage: makeDamageCfg([striker]),
      multiTarget: {
        startingPhaseIndex: 1,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(exRes.errors).toEqual([])
    const exSummary = summarizeDamage(exRes.effectLedger, 300)
    expect(exSummary.expected).toBe(0)
    expect(exSummary.incompleteCount).toBe(2)

    // 2) Insane (difficulty=5): P1 road pillars (non_body) -> P2 boss body (boss_body) + 2 pillars (non_body)
    const insLanes = baselineLanes([striker])
    insLanes[0].skills.push(
      {
        eventId: 'hod_p1_road',
        type: 'ex',
        name: 'EX',
        startFrame: 60,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hod_road_pillar', count: 2 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      {
        eventId: 'hod_p2_mixed',
        type: 'ex',
        name: 'EX',
        startFrame: 240,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'hod_body' }, { targetId: 'hod_pillar', count: 2 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )
    const insRes = runSimulation({
      lanes: insLanes,
      students,
      slotLevels: baselineSlots(insLanes),
      bossId: 7,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 350,
      damage: makeDamageCfg([striker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 200 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(insRes.errors).toEqual([])
    const insSummary = summarizeDamage(insRes.effectLedger, 350)
    expect(insSummary.bossBodyDirectExpected).toBeGreaterThan(0)
    expect(insSummary.nonBodyDirectExpected).toBeGreaterThan(0)
    expect(insSummary.bossHpContributionExpected).toBeCloseTo(insSummary.bossBodyDirectExpected, 4)
    expect(insSummary.expected).toBeCloseTo(
      insSummary.bossBodyDirectExpected + insSummary.nonBodyDirectExpected,
      4,
    )
  })

  it('KAITEN FX Mk.0 (bossId=5): settles all 5 P1 rangers with independent real DEF and sums shared HP pool ONCE without duplicate boss deduction', () => {
    const striker = makeTestStriker(903003, 'Explosion')
    const students = new Map([[striker.Id, striker]])
    const lanes = baselineLanes([striker])

    lanes[0].skills.push({
      eventId: 'kaiten_hit_all_5',
      type: 'ex',
      name: 'EX',
      startFrame: 60,
      studentId: striker.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [
        { targetId: 'kaiten_red' },
        { targetId: 'kaiten_black' },
        { targetId: 'kaiten_green' },
        { targetId: 'kaiten_yellow' },
        { targetId: 'kaiten_pink' },
      ],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 5,
      difficulty: 0, // Normal: red DEF=1332, others DEF=333
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 150,
      damage: makeDamageCfg([striker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const hits = res.effectLedger.filter((e) => e.frame === 80)
    expect(hits).toHaveLength(5)
    expect(hits.map((h) => h.targetCatalogId)).toEqual([
      'kaiten_red',
      'kaiten_black',
      'kaiten_green',
      'kaiten_yellow',
      'kaiten_pink',
    ])

    const redHit = hits[0]
    const blackHit = hits[1]
    expect(redHit.damage?.status).toBe('estimated')
    expect(blackHit.damage?.status).toBe('estimated')
    if (redHit.damage?.status === 'estimated' && blackHit.damage?.status === 'estimated') {
      expect(redHit.damage.factors.defense).toBe(1332)
      expect(blackHit.damage.factors.defense).toBe(333)
      expect(redHit.damage.expected).toBeLessThan(blackHit.damage.expected)
    }

    const summary = summarizeDamage(res.effectLedger, 150)
    const manualSum = hits.reduce((s, h) => s + (h.damage?.status === 'estimated' ? h.damage.expected : 0), 0)
    expect(summary.bossBodyDirectExpected).toBe(0)
    expect(summary.transferredExpected).toBe(0)
    expect(summary.sharedHpPoolExpected).toBeCloseTo(manualSum, 4)
    // Shared HP pool deducted ONCE (no duplicate boss-body deduction!)
    expect(summary.bossHpContributionExpected).toBeCloseTo(manualSum, 4)
    expect(summary.bySharedPool).toEqual([
      expect.objectContaining({ poolId: 'kaiten_p1_shared_hp', count: 5 }),
    ])
  })

  it('Goz (bossId=8): allows unknown-cap P1 bears/rabbits, separates P2 clones from boss body (clones never deduct boss HP), and blocks silent -1', () => {
    const striker = makeTestStriker(903004, 'Mystic')
    const students = new Map([[striker.Id, striker]])
    const lanes = baselineLanes([striker])

    lanes[0].skills.push(
      // P1: unknown-cap bears (6) + rabbits (6) -> allowed without truncation, non_body
      {
        eventId: 'goz_p1_adds',
        type: 'ex',
        name: 'EX',
        startFrame: 60,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [
          { targetId: 'goz_bear', count: 6 },
          { targetId: 'goz_rabbit', count: 6 },
        ],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // P2: hit body (1) + clones (2) -> body deducts boss HP, clones do NOT
      {
        eventId: 'goz_p2_body_and_clones',
        type: 'ex',
        name: 'EX',
        startFrame: 240,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [
          { targetId: 'goz_body_p2' },
          { targetId: 'goz_clone', count: 2 },
        ],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // P2: untargeted EX -> MUST be pending_selection, NOT silent -1
      {
        eventId: 'goz_p2_untargeted',
        type: 'ex',
        name: 'EX',
        startFrame: 320,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 8,
      difficulty: 5,
      armorType: 'Unarmed',
      terrain: 2,
      maxFrame: 400,
      damage: makeDamageCfg([striker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 200 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const p1Hits = res.effectLedger.filter((e) => e.frame === 80)
    expect(p1Hits).toHaveLength(12)
    expect(p1Hits.every((h) => h.targetContributionRole === 'non_body')).toBe(true)

    const p2Hits = res.effectLedger.filter((e) => e.frame === 260)
    expect(p2Hits.map((h) => [h.targetCatalogId, h.targetContributionRole])).toEqual([
      ['goz_body_p2', 'boss_body'],
      ['goz_clone', 'non_body'],
      ['goz_clone', 'non_body'],
    ])

    const summary = summarizeDamage(res.effectLedger, 400)
    const bodyOnly = p2Hits[0].damage?.status === 'estimated' ? p2Hits[0].damage.expected : 0
    expect(summary.bossBodyDirectExpected).toBeCloseTo(bodyOnly, 4)
    expect(summary.bossHpContributionExpected).toBeCloseTo(bodyOnly, 4)
    expect(summary.nonBodyDirectExpected).toBeGreaterThan(bodyOnly)
    expect(summary.incompleteCount).toBe(1) // goz_p2_untargeted
  })

  it('Anti-residue: switching boss resets multi-target store and changing difficulty prunes invalid focus', () => {
    useBossStore.setState({ selectedBossId: 5, selectedDifficulty: 5 })
    useMultiTargetStore.getState().replace({
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      phaseDefaultFocus: { 0: 'kaiten_red' },
      autoTargetSwitches: [],
      perCastOverrides: [],
    })
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus[0]).toBe('kaiten_red')

    // Switching from KAITEN (5) to Goz (8) clears all transitions & focus
    useBossStore.getState().selectBoss(8)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([])
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus).toEqual({})

    // Setting Hieronymus (4) Insane focus on purple relic, then switching to Extreme (4) prunes purple relic focus
    useBossStore.setState({ selectedBossId: 4, selectedDifficulty: 5 })
    useMultiTargetStore.getState().setPhaseDefaultFocus(0, 'hieronymus_purple_relic')
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus[0]).toBe('hieronymus_purple_relic')

    useBossStore.getState().selectDifficulty(4)
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus[0]).toBeUndefined()

    // Placed KAITEN event -> switch Boss to Goz (8) -> stale targetGroups cleared & marked pending_selection -> export & re-import succeeds
    const striker = makeTestStriker(903099, 'Explosion')
    useBossStore.setState({ selectedBossId: 5, selectedDifficulty: 5 })
    useSquadStore.getState().setModeConfig('normal')
    useSquadStore.getState().assignSlotConfig(0, striker)
    useTimelineStore.getState().initLanes('normal')
    useTimelineStore.getState().assignSlot(0, striker)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'ev_kaiten_switch',
      type: 'ex',
      name: 'EX',
      startFrame: 60,
      studentId: striker.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'kaiten_red' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    useBossStore.getState().selectBoss(8)
    const afterSwitch = useTimelineStore.getState().lanes[0].skills[0]
    expect(afterSwitch.targetGroups).toBeUndefined()
    expect(afterSwitch.targetSelectionStatus).toBe('pending_selection')

    const captured = captureCurrentPlanRecord()
    expect(captured.ok).toBe(true)
    if (captured.ok) {
      const decoded = decodeShareCode(captured.record.code)!
      const studentsMap = new Map([[striker.Id, striker]])
      const reimported = preparePlanImport(decoded, studentsMap, TEST_BOSSES)
      expect('error' in reimported).toBe(false)
      if (!('error' in reimported)) {
        expect(reimported.plan.lanes[0].skills[0].targetSelectionStatus).toBe('pending_selection')
      }
    }
  })
})
