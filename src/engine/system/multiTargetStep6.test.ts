import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import bossesJson from '../../data/bosses.min.json'
import studentsJson from '../../../public/data/students.min.json'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import {
  buildFiveShotCycle,
  getAllDifficultyCatalogs,
  HARUNA_NY_CYCLE_ESTIMATE_WARNING,
  listSelectableTargets,
  resolveSkillMaxTotalHits,
  validateHarunaNySplashIndices,
  validateTargetGroups,
  type SkillActionKind,
  type SkillInteractionKind,
} from '../../domain/multiTarget'
import type { BossData } from '../../types/boss'
import type { Student } from '../../types/student'
import type { SquadSlot } from '../../types/squad'
import { baselineLanes, baselineSlots } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { summarizeDamage } from './damageSummary'
import { encodeShareCode, decodeShareCode } from '../../utils/shareCode'
import { preparePlanImport } from '../../utils/planTransfer'
import { HarunaNySplashPicker } from '../../components/boss-panel/HarunaNySplashPicker'
import { PhaseTargetPanel } from '../../components/boss-panel/PhaseTargetPanel'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { defaultNsScheduling } from '../../stores/useNsSchedulingStore'

const TEST_BOSSES = bossesJson as unknown as Record<string, BossData>
const REAL_STUDENTS = studentsJson as unknown as Record<string, Student>

function cloneStudentWithZeroCostEx(id: number): Student {
  const real = structuredClone(REAL_STUDENTS[String(id)])
  if (!real) throw new Error(`Missing real student ${id}`)
  real.Crit = 0
  real.Stability = 10000
  real.Skills.E = {
    ...real.Skills.E,
    Cost: [0, 0, 0, 0, 0],
    Effects: real.Skills.E.Effects.map((e) => ({ ...e, CriticalCheck: 'Never' })),
  }
  return real
}

function makeDamageCfg(students: readonly Student[]) {
  const cfg = defaultDamageConfig()
  cfg.enabled = true
  cfg.enemy.level = 80
  cfg.enemy.defense = 100
  cfg.enemy.evasion = 0
  cfg.enemy.criticalResistance = 0
  cfg.enemy.criticalDamageResistance = 5000
  cfg.enemy.hpPercent = 100
  cfg.enemy.damageMultiplier = 1
  for (const s of students) {
    cfg.students[s.Id] = {
      ...defaultDamageStats(s),
      attack: 5000,
      accuracy: 2000,
      critical: 0,
      criticalDamage: 20000,
      stability: 10000,
      level: 90,
    }
  }
  return cfg
}

function makeSquadSlots(lanes: ReturnType<typeof baselineLanes>): SquadSlot[] {
  const levels = baselineSlots(lanes)
  return lanes.map((lane, idx) => ({
    index: idx,
    student: lane.student,
    locked: Boolean(lane.student),
    slotType: (idx < 4 ? 'Main' : 'Support') as 'Main' | 'Support',
    label: idx < 4 ? `STRIKER ${idx + 1}` : `SPECIAL ${idx - 3}`,
    exLevel: levels[idx].exLevel,
    nsLevel: levels[idx].nsLevel,
    ssLevel: levels[idx].ssLevel,
    starLevel: levels[idx].starLevel,
    uniqueWeaponLevel: levels[idx].uniqueWeaponLevel,
    gearLevel: levels[idx].gearLevel,
  }))
}

describe('Step 6 · Haruna NY (10057) EX 5-shot direct + independent splash', () => {
  it('enforces max 5 direct targets and builds AAAAA / ABABA / ABCAB / ABCDA / ABCDE cycles', () => {
    const harunaNy = REAL_STUDENTS['10057']
    expect(resolveSkillMaxTotalHits(harunaNy, { kind: 'ex' })).toBe(5)
    expect(buildFiveShotCycle(1)).toEqual([0, 0, 0, 0, 0])
    expect(buildFiveShotCycle(2)).toEqual([0, 1, 0, 1, 0])
    expect(buildFiveShotCycle(3)).toEqual([0, 1, 2, 0, 1])
    expect(buildFiveShotCycle(4)).toEqual([0, 1, 2, 3, 0])
    expect(buildFiveShotCycle(5)).toEqual([0, 1, 2, 3, 4])

    const overCap = validateTargetGroups(9, 5, 0, [{ targetId: 'gregorius_choir', count: 6 }], {
      action: 'EX',
      interaction: 'attack',
      maxTotalHits: 5,
    })
    expect(overCap.valid).toBe(false)
  })

  it('1 target (AAAAA): settles 5 direct + 5 splash without 5x double-multiplication of Hits', () => {
    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])
    const lanes = baselineLanes([harunaNy])
    lanes[0].skills.push({
      type: 'ex',
      name: harunaNy.Skills.E.Name,
      startFrame: 60,
      studentId: 10057,
      targetIds: [-1],
      targetGroups: [{ targetId: 'binah_body' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 1,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 400,
      damage: makeDamageCfg([harunaNy]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    const exHits = result.effectLedger.filter((e) => e.issuerId === 10057 && e.skillRef.kind === 'ex')
    const directHits = exHits.filter((e) => e.damageSubKind === 'direct')
    const splashHits = exHits.filter((e) => e.damageSubKind === 'splash')

    expect(directHits).toHaveLength(5)
    expect(splashHits).toHaveLength(5)
    for (const hit of exHits) {
      expect(hit.hits).toBe(1)
      expect(hit.damage?.status).toBe('estimated')
      if (hit.damage?.status === 'estimated') {
        expect(hit.damage.factors.hitWeight).toBeCloseTo(1, 5)
        expect(hit.damage.warnings).toContain(HARUNA_NY_CYCLE_ESTIMATE_WARNING)
      }
    }

    const summary = summarizeDamage(result.effectLedger, 400)
    expect(summary.directShotExpected).toBeGreaterThan(0)
    expect(summary.splashExpected).toBeGreaterThan(0)
    expect(summary.directShotExpected / summary.splashExpected).toBeCloseTo(20260 / 9876, 2)
  })

  it('2 targets (ABABA) on Gregorius P1: exact order & choir transfer separation', () => {
    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])
    const lanes = baselineLanes([harunaNy])
    lanes[0].skills.push({
      type: 'ex',
      name: harunaNy.Skills.E.Name,
      startFrame: 60,
      studentId: 10057,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 400,
      damage: makeDamageCfg([harunaNy]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    const directHits = result.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'direct')
    const splashHits = result.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'splash')
    expect(directHits.map((h) => h.targetCatalogId)).toEqual([
      'gregorius_body',
      'gregorius_choir',
      'gregorius_body',
      'gregorius_choir',
      'gregorius_body',
    ])
    expect(splashHits.map((h) => h.targetCatalogId)).toEqual([
      'gregorius_body',
      'gregorius_choir',
      'gregorius_body',
      'gregorius_choir',
      'gregorius_body',
    ])

    const choirHits = [...directHits, ...splashHits].filter((h) => h.targetCatalogId === 'gregorius_choir')
    const bodyHits = [...directHits, ...splashHits].filter((h) => h.targetCatalogId === 'gregorius_body')
    expect(choirHits.every((h) => (h.transferredExpected ?? 0) > 0 && h.transferredToTargetId === 'gregorius_body')).toBe(true)
    expect(bodyHits.every((h) => h.transferredExpected === undefined)).toBe(true)
  })

  it('3 targets (ABCAB) and 5 targets (ABCDE) on KAITEN P1 shared HP pool', () => {
    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])

    const runKaiten = (targetIds: string[]) => {
      const lanes = baselineLanes([harunaNy])
      lanes[0].skills.push({
        type: 'ex',
        name: harunaNy.Skills.E.Name,
        startFrame: 60,
        studentId: 10057,
        targetIds: [-1],
        targetGroups: targetIds.map((targetId) => ({ targetId })),
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      })
      return runSimulation({
        lanes,
        students,
        slotLevels: baselineSlots(lanes),
        bossId: 5,
        difficulty: 5,
        armorType: 'LightArmor',
        terrain: 1,
        maxFrame: 400,
        damage: makeDamageCfg([harunaNy]),
        multiTarget: {
          startingPhaseIndex: 0,
          phaseTransitions: [],
          phaseDefaultFocus: {},
          perCastOverrides: [],
        },
      })
    }

    const res3 = runKaiten(['kaiten_red', 'kaiten_black', 'kaiten_green'])
    const direct3 = res3.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'direct')
    expect(direct3.map((h) => h.targetCatalogId)).toEqual([
      'kaiten_red',
      'kaiten_black',
      'kaiten_green',
      'kaiten_red',
      'kaiten_black',
    ])

    const res5 = runKaiten(['kaiten_red', 'kaiten_black', 'kaiten_green', 'kaiten_yellow', 'kaiten_pink'])
    const direct5 = res5.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'direct')
    const splash5 = res5.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'splash')
    expect(direct5.map((h) => h.targetCatalogId)).toEqual([
      'kaiten_red',
      'kaiten_black',
      'kaiten_green',
      'kaiten_yellow',
      'kaiten_pink',
    ])
    expect(splash5).toHaveLength(5)
    for (const h of direct5) {
      if (h.damage?.status === 'estimated') {
        expect(h.damage.warnings).not.toContain(HARUNA_NY_CYCLE_ESTIMATE_WARNING)
      }
    }
    const sum5 = summarizeDamage(res5.effectLedger, 400)
    expect(sum5.bossHpContributionExpected).toBeCloseTo(sum5.sharedHpPoolExpected, 2)
  })

  it('same-type segmented groups with overlapping splash coverage & v8 share code round-trip', () => {
    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])
    const lanes = baselineLanes([harunaNy])
    const customSplash: number[][] = [
      [0, 1, 2],
      [1, 2],
      [0, 2],
      [0, 1],
      [1],
    ]
    lanes[0].skills.push({
      type: 'ex',
      name: harunaNy.Skills.E.Name,
      startFrame: 60,
      studentId: 10057,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_choir', count: 2 }, { targetId: 'gregorius_body' }],
      targetInteraction: 'attack',
      shotSplashIndices: customSplash,
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 400,
      damage: makeDamageCfg([harunaNy]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const direct = result.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'direct')
    const splash = result.effectLedger.filter((e) => e.issuerId === 10057 && e.damageSubKind === 'splash')
    expect(direct).toHaveLength(5)
    expect(splash).toHaveLength(3 + 2 + 2 + 2 + 1)

    const squadSlots = makeSquadSlots(lanes)
    const encoded = encodeShareCode(
      lanes,
      9,
      5,
      'LightArmor',
      2,
      undefined,
      squadSlots,
      5400,
      defaultNsScheduling(lanes.length),
      makeDamageCfg([harunaNy]),
      'normal',
      9,
      {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    )
    const decoded = decodeShareCode(encoded.code)
    expect(decoded?.version).toBe('8.0.0')
    const imported = preparePlanImport(decoded!, students, TEST_BOSSES)
    expect('plan' in imported).toBe(true)
    if ('plan' in imported) {
      const skill = imported.plan.lanes[0].skills[0]
      expect(skill.targetGroups).toEqual([
        { targetId: 'gregorius_choir', count: 2 },
        { targetId: 'gregorius_body' },
      ])
      expect(skill.shotSplashIndices).toEqual(customSplash)
    }
  })

  it('rejects illegal splash overrides (out-of-range, duplicate, missing center) in validator, engine & import', () => {
    expect(validateHarunaNySplashIndices([[0], [0], [0], [0]], 1).valid).toBe(false)
    expect(validateHarunaNySplashIndices([[0, 0], [0], [0], [0], [0]], 1).valid).toBe(false)
    expect(validateHarunaNySplashIndices([[0, 2], [1], [0], [1], [0]], 2).valid).toBe(false)
    expect(validateHarunaNySplashIndices([[1], [1], [0], [1], [0]], 2).valid).toBe(false)

    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])
    const lanes = baselineLanes([harunaNy])
    lanes[0].skills.push({
      type: 'ex',
      name: harunaNy.Skills.E.Name,
      startFrame: 60,
      studentId: 10057,
      targetIds: [-1],
      targetGroups: [{ targetId: 'binah_body' }],
      targetInteraction: 'attack',
      shotSplashIndices: [[0, 3], [0], [0], [0], [0]],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 1,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 400,
      damage: makeDamageCfg([harunaNy]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const summary = summarizeDamage(result.effectLedger, 400)
    expect(summary.expected).toBe(0)
    expect(summary.incompleteCount).toBeGreaterThan(0)
  })
})

describe('Step 6 · Midori (10016) EX 5-shot + Momoi conditional non-stacking Poison', () => {
  it('without Momoi: 5 direct hits (hitWeight=1 each) and 0 Poison ticks', () => {
    const midori = cloneStudentWithZeroCostEx(10016)
    const students = new Map<number, Student>([[10016, midori]])
    const lanes = baselineLanes([midori])
    lanes[0].skills.push({
      type: 'ex',
      name: midori.Skills.E.Name,
      startFrame: 60,
      studentId: 10016,
      targetIds: [-1],
      targetGroups: [{ targetId: 'binah_body' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 1,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 900,
      damage: makeDamageCfg([midori]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    const direct = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'Damage')
    const poison = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'DamageDebuff')
    expect(direct).toHaveLength(5)
    for (const h of direct) {
      expect(h.hits).toBe(1)
      if (h.damage?.status === 'estimated') expect(h.damage.factors.hitWeight).toBeCloseTo(1, 5)
    }
    expect(poison).toHaveLength(0)
    expect(result.effectAudit.some((a) => a.detail === 'midori_ex_requires_momoi')).toBe(true)
  })

  it('with Momoi (13011) on 1 target: 5 direct hits + 1 non-stacking Poison instance (never 5x stacked)', () => {
    const midori = cloneStudentWithZeroCostEx(10016)
    const momoi = cloneStudentWithZeroCostEx(13011)
    const students = new Map<number, Student>([
      [10016, midori],
      [13011, momoi],
    ])
    const lanes = baselineLanes([midori, momoi])
    lanes[0].skills.push({
      type: 'ex',
      name: midori.Skills.E.Name,
      startFrame: 60,
      studentId: 10016,
      targetIds: [-1],
      targetGroups: [{ targetId: 'binah_body' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 1,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 900,
      damage: makeDamageCfg([midori, momoi]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    const direct = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'Damage')
    const poison = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'DamageDebuff')
    expect(direct).toHaveLength(5)
    expect(poison.length).toBeGreaterThan(0)
    const byFrame = new Map<number, number>()
    for (const p of poison) {
      byFrame.set(p.frame, (byFrame.get(p.frame) ?? 0) + 1)
    }
    expect([...byFrame.values()].every((count) => count === 1)).toBe(true)
  })

  it('with Maid Momoi (10094) on 3 targets (ABCAB): 5 direct hits + 3 distinct Poison instances', () => {
    const midori = cloneStudentWithZeroCostEx(10016)
    const maidMomoi = cloneStudentWithZeroCostEx(10094)
    const students = new Map<number, Student>([
      [10016, midori],
      [10094, maidMomoi],
    ])
    const lanes = baselineLanes([midori, maidMomoi])
    lanes[0].skills.push({
      type: 'ex',
      name: midori.Skills.E.Name,
      startFrame: 60,
      studentId: 10016,
      targetIds: [-1],
      targetGroups: [
        { targetId: 'kaiten_red' },
        { targetId: 'kaiten_black' },
        { targetId: 'kaiten_green' },
      ],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const result = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 5,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 900,
      damage: makeDamageCfg([midori, maidMomoi]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    const direct = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'Damage')
    const poison = result.effectLedger.filter((e) => e.issuerId === 10016 && e.effectType === 'DamageDebuff')
    expect(direct.map((d) => d.targetCatalogId)).toEqual([
      'kaiten_red',
      'kaiten_black',
      'kaiten_green',
      'kaiten_red',
      'kaiten_black',
    ])
    const firstPoisonFrame = Math.min(...poison.map((p) => p.frame))
    const initialPoisons = poison.filter((p) => p.frame === firstPoisonFrame)
    expect(initialPoisons.map((p) => p.targetCatalogId)).toEqual([
      'kaiten_red',
      'kaiten_black',
      'kaiten_green',
    ])
  })
})

describe('Step 6 · UI SSR & Real Engine-to-UI Pending AA/NS Override Integration', () => {
  it('renders HarunaNySplashPicker with 5 shots, #1/#2 disambiguation and <5 tentative notice', () => {
    const html = renderToStaticMarkup(
      createElement(HarunaNySplashPicker, {
        bossId: 9,
        difficulty: 5,
        phaseIndex: 0,
        groups: [{ targetId: 'gregorius_choir', count: 2 }, { targetId: 'gregorius_body' }],
        value: undefined,
        onChange: () => {},
      }),
    )
    expect(html).toContain('晴奈（正月）EX · 逐发爆炸波及指定')
    expect(html).toContain('暂定估算')
    expect(html).toContain('#1 唱诗班')
    expect(html).toContain('#2 唱诗班')
    expect(html).toContain('#3 额我略')
    expect(html).toContain('第5发')
  })

  it('real engine -> PhaseTargetPanel UI -> auto-lock red, switch points & legacy perCastOverride compatibility', () => {
    const haruna = cloneStudentWithZeroCostEx(10002)
    const students = new Map<number, Student>([[haruna.Id, haruna]])
    const lanes = baselineLanes([haruna])
    lanes[0].skills.push({
      eventId: 'ns_kaiten_auto_1',
      type: 'ns',
      name: haruna.Skills.P?.Name ?? 'NS',
      startFrame: 120,
      studentId: haruna.Id,
      targetIds: [-1],
      skillRef: { kind: 'public' },
      triggerSource: 'manual',
    })

    // 1. Run real simulation on KAITEN P1 without focus -> AA & NS both auto-lock kaiten_red (zero pending)
    const initialRes = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 5,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 300,
      damage: makeDamageCfg([haruna]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        autoTargetSwitches: [],
        perCastOverrides: [],
      },
    })

    const firstAa = (initialRes.normalAttackLedger ?? [])[0]
    const autoNs = initialRes.effectLedger.find(
      (e) => e.issuerId === haruna.Id && e.skillRef.kind === 'public',
    )
    expect(firstAa).toBeDefined()
    expect(firstAa!.targetCatalogId).toBe('kaiten_red')
    expect(firstAa!.damage?.status).toBe('estimated')
    expect(autoNs).toBeDefined()
    expect(autoNs!.targetCatalogId).toBe('kaiten_red')
    expect(autoNs!.damage?.status).toBe('estimated')

    // 2. Render PhaseTargetPanel: sync Zustand's initialState snapshot for React SSR and always restore in finally
    const renderPanelSsr = (props: Parameters<typeof PhaseTargetPanel>[0]) => {
      const mtInitial = useMultiTargetStore.getInitialState()
      const savedMtConfig = mtInitial.config
      const savedMtNotices = mtInitial.importNotices
      const sqInitial = useSquadStore.getInitialState()
      const savedSqConfig = sqInitial.config
      mtInitial.config = useMultiTargetStore.getState().config
      mtInitial.importNotices = useMultiTargetStore.getState().importNotices
      sqInitial.config = useSquadStore.getState().config
      try {
        return renderToStaticMarkup(createElement(PhaseTargetPanel, props))
      } finally {
        mtInitial.config = savedMtConfig
        mtInitial.importNotices = savedMtNotices
        sqInitial.config = savedSqConfig
      }
    }

    const karin = structuredClone(REAL_STUDENTS['20001'])
    const serina = structuredClone(REAL_STUDENTS['26003'])
    const savedSquadSlots = structuredClone(useSquadStore.getState().config.slots)
    try {
      useSquadStore.getState().setModeConfig('normal')
      useSquadStore.getState().assignSlotConfig(0, haruna)
      useSquadStore.getState().assignSlotConfig(4, karin)
      useSquadStore.getState().assignSlotConfig(5, serina)
      useMultiTargetStore.getState().reset()
      const html = renderPanelSsr({
        bossId: 5,
        difficulty: 5,
        totalFrames: 5400,
      })
      expect(html).not.toContain('pending-auto-target-overrides')
      expect(html).not.toContain('逐次目标指定')
      expect(html).toContain('phase-start-targets')
      expect(html).toContain(haruna.Name)
      expect(html).toContain(karin.Name)
      expect(html).toContain(serina.Name)
      expect(html).toContain(`phase-0-student-${serina.Id}`)
      expect(html).toContain(`aria-label="P1 ${serina.Name} 起点目标"`)
      expect(html).toContain(`<option value="${serina.Id}">${serina.Name} (SP)</option>`)
      expect(html).toContain('自动（回转者-红）')
      expect(html).toContain('auto-target-switches')
      expect(html).toContain('aria-label="切换端点学生"')

      // 3. Add a per-student switch point at F120 -> kaiten_black for Haruna and verify AA/NS at F120+ switch cleanly
      useMultiTargetStore
        .getState()
        .upsertAutoTargetSwitch({ frame: 120, targetId: 'kaiten_black', studentId: haruna.Id })
      // Legacy perCastOverride still takes priority when present, and UI renders only a one-click clear banner
      useMultiTargetStore.getState().upsertPerCastOverride({
        castId: firstAa!.castId!,
        studentId: haruna.Id,
        action: 'AA',
        interaction: 'attack',
        frame: firstAa!.frame,
        phaseIndex: 0,
        groups: [{ targetId: 'kaiten_pink' }],
      })

      const htmlWithLegacy = renderPanelSsr({
        bossId: 5,
        difficulty: 5,
        totalFrames: 5400,
      })
      expect(htmlWithLegacy).toContain('legacy-per-cast-overrides-banner')
      expect(htmlWithLegacy).toContain('清除历史覆盖')
      expect(htmlWithLegacy).toContain('F120')
      expect(htmlWithLegacy).toContain('回转者-黑')

      const resolvedRes = runSimulation({
        lanes,
        students,
        slotLevels: baselineSlots(lanes),
        bossId: 5,
        difficulty: 5,
        armorType: 'LightArmor',
        terrain: 1,
        maxFrame: 300,
        damage: makeDamageCfg([haruna]),
        multiTarget: useMultiTargetStore.getState().config,
      })

      const overriddenAa = (resolvedRes.normalAttackLedger ?? []).find((e) => e.castId === firstAa!.castId)
      const switchedNs = resolvedRes.effectLedger.find((e) => e.castId === 'ns_kaiten_auto_1')
      expect(overriddenAa?.targetCatalogId).toBe('kaiten_pink')
      expect(overriddenAa?.damage?.status).toBe('estimated')
      expect(switchedNs?.targetCatalogId).toBe('kaiten_black')
      expect(switchedNs?.damage?.status).toBe('estimated')

      // 4. Hovercraft (P1 single-target, P2 multi-target): switch form shows single-target auto-lock hint for P1 while keeping time/frame inputs editable
      useMultiTargetStore.getState().reset()
      const hoverHtml = renderPanelSsr({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
      })
      expect(hoverHtml).toContain('phase-single-lock-0')
      expect(hoverHtml).toContain('switch-single-target-hint')
      expect(hoverHtml).toContain('已自动锁定：若藻（泳装）')
      expect(hoverHtml).toContain('data-testid="switch-point-time-input"')
      expect(hoverHtml).toContain('aria-label="切换端点时间 分钟"')
      expect(hoverHtml).toContain('aria-label="切换端点时间 秒"')
      expect(hoverHtml).toContain('aria-label="切换端点时间 毫秒"')
      expect(hoverHtml).toContain('aria-label="切换端点时间 秒内帧"')
    } finally {
      useMultiTargetStore.getState().reset()
      useSquadStore.getState().replaceAllSlots(savedSquadSlots)
    }
  })
})

describe('Step 6 · Full 15-Boss / 118-Difficulty Legal-Target & v8 Round-Trip Regression', () => {
  it('verifies all 118 difficulty catalogs across 15 bosses have legal selectable targets per phase', () => {
    const allCatalogs = getAllDifficultyCatalogs()
    expect(allCatalogs).toHaveLength(118)
    const bossIds = new Set(allCatalogs.map((c) => c.bossId))
    expect(bossIds.size).toBe(15)

    for (const catalog of allCatalogs) {
      expect(catalog.phases.length).toBeGreaterThan(0)
      for (const phase of catalog.phases) {
        expect(phase.targets.length).toBeGreaterThan(0)
        const attackCandidates = listSelectableTargets(catalog.bossId, catalog.difficulty, phase.phaseIndex, {
          action: 'EX',
          interaction: 'attack',
          factions: ['enemy', 'device'],
          includeUnverifiedForManual: true,
          requireDirectSelectable: false,
        })
        const healCandidates = listSelectableTargets(catalog.bossId, catalog.difficulty, phase.phaseIndex, {
          action: 'EX',
          interaction: 'heal',
          factions: ['ally', 'device'],
          includeUnverifiedForManual: true,
          requireDirectSelectable: false,
        })
        const firstLegal = attackCandidates[0] ?? healCandidates[0]
        expect(firstLegal, `boss=${catalog.bossId} diff=${catalog.difficulty} phase=${phase.phaseIndex}`).toBeDefined()
        const interaction: SkillInteractionKind = attackCandidates[0] ? 'attack' : 'heal'
        const group = firstLegal!.entry.cap.kind === 'unique'
          ? [{ targetId: firstLegal!.entry.id }]
          : [{ targetId: firstLegal!.entry.id, count: 1 }]
        const check = validateTargetGroups(catalog.bossId, catalog.difficulty, phase.phaseIndex, group, {
          action: 'EX' as SkillActionKind,
          interaction,
        })
        expect(check.valid, `boss=${catalog.bossId} diff=${catalog.difficulty} P${phase.phaseIndex + 1} ${firstLegal!.entry.id}`).toBe(true)
      }
    }
  })

  it('verifies v8 share code round-trip across all 15 bosses', () => {
    const harunaNy = cloneStudentWithZeroCostEx(10057)
    const students = new Map<number, Student>([[10057, harunaNy]])

    const seenBoss = new Set<number>()
    for (const catalog of getAllDifficultyCatalogs()) {
      if (catalog.difficulty !== 5 || seenBoss.has(catalog.bossId)) continue
      seenBoss.add(catalog.bossId)

      const firstTarget = listSelectableTargets(catalog.bossId, catalog.difficulty, 0, {
        action: 'EX',
        interaction: 'attack',
        factions: ['enemy', 'device'],
        includeUnverifiedForManual: true,
        requireDirectSelectable: false,
      })[0]
      expect(firstTarget).toBeDefined()

      const lanes = baselineLanes([harunaNy])
      const squadSlots = makeSquadSlots(lanes)
      const targetGroups =
        firstTarget!.entry.cap.kind === 'unique'
          ? [{ targetId: firstTarget!.entry.id }]
          : [{ targetId: firstTarget!.entry.id, count: 1 }]
      lanes[0].skills.push({
        type: 'ex',
        name: harunaNy.Skills.E.Name,
        startFrame: 90,
        studentId: 10057,
        targetIds: [-1],
        targetGroups,
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      })

      const encoded = encodeShareCode(
        lanes,
        catalog.bossId,
        catalog.difficulty,
        'LightArmor',
        0,
        undefined,
        squadSlots,
        5400,
        defaultNsScheduling(lanes.length),
        makeDamageCfg([harunaNy]),
        'normal',
        catalog.bossId,
        {
          startingPhaseIndex: 0,
          phaseTransitions: catalog.phases.length > 1 ? [{ toPhaseIndex: 1, completeFrame: 900 }] : [],
          phaseDefaultFocus: {},
          perCastOverrides: [],
        },
      )
      const decoded = decodeShareCode(encoded.code)
      expect(decoded?.version).toBe('8.0.0')
      const imported = preparePlanImport(decoded!, students, TEST_BOSSES)
      expect('plan' in imported, `boss=${catalog.bossId} failed import`).toBe(true)
      if ('plan' in imported) {
        expect(imported.plan.lanes[0].skills[0].targetGroups).toEqual(targetGroups)
      }
    }
    expect(seenBoss.size).toBe(15)
  })
})
