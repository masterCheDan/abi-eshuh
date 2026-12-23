import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import bossesJson from '../../data/bosses.min.json'
import studentsJson from '../../../public/data/students.min.json'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import { inferSkillInteractions, listSelectableTargets, validateTargetGroups } from '../../domain/multiTarget'
import type { BossData } from '../../types/boss'
import type { Student } from '../../types/student'
import { baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { summarizeDamage } from './damageSummary'
import { encodeShareCode, decodeShareCode } from '../../utils/shareCode'
import { preparePlanImport } from '../../utils/planTransfer'
import { MultiTargetGroupPicker } from '../../components/boss-panel/MultiTargetGroupPicker'

const TEST_BOSSES = bossesJson as unknown as Record<string, BossData>
const REAL_STUDENTS = studentsJson as unknown as Record<string, Student>

function makeUnit(
  id: number,
  bulletType: 'Explosion' | 'Pierce' | 'Mystic' | 'Sonic' = 'Explosion',
): Student {
  const unit = baselineStudent(id)
  Object.assign(unit, {
    ATK: 2000,
    DEF: 100,
    HEAL: 3000,
    Crit: 0,
    CritDMG: 20000,
    Accuracy: 1000,
    Stability: 10000,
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
        Target: ['Enemy'],
        Scale: [10000],
        Hits: [10000],
        CriticalCheck: 'Never',
        ApplyFrame: 10,
      },
    ],
  }
  unit.Skills.P = {
    ...unit.Skills.P,
    Duration: 25,
    Effects: [
      {
        Type: 'Damage',
        Target: ['Enemy'],
        Scale: [10000],
        Hits: [10000],
        CriticalCheck: 'Never',
        ApplyFrame: 10,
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

describe('Multi-Target Step 5 — Hieronymus, Geburah, Yesod, Nightmare Express & Device Interaction', () => {
  it('Hieronymus (bossId=4): heals green relic without selecting a student (no leak to students/self/enemy), enforces purple EX-only & L red EX-only, and round-trips v8 share code', () => {
    const healer = makeUnit(905001, 'Explosion')
    // AoE AllyMain heal EX + Ally heal NS
    healer.Skills.E.Effects = [
      { Type: 'Heal', Target: ['AllyMain'], Scale: [20000], ApplyFrame: 10 },
    ]
    healer.Skills.P.Effects = [
      { Type: 'Heal', Target: ['Ally'], Scale: [12000], ApplyFrame: 10 },
    ]
    const ally = makeUnit(905002, 'Explosion')

    // 1) INS (5): green relic heal by EX with targetIds: [] -> targets ONLY device:4:P0:hieronymus_green_relic
    const lanes = baselineLanes([healer, ally])
    lanes[0].skills.push({
      eventId: 'hiero_heal_green',
      type: 'ex',
      name: 'EX Heal',
      startFrame: 30,
      studentId: healer.Id,
      targetIds: [],
      targetGroups: [{ targetId: 'hieronymus_green_relic' }],
      targetInteraction: 'heal',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const students = new Map([[healer.Id, healer], [ally.Id, ally]])
    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 4,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 100,
      damage: makeDamageCfg([healer, ally]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const healEntries = res.effectLedger.filter((e) => e.effectType === 'Heal')
    expect(healEntries).toHaveLength(1)
    expect(healEntries[0].targetId).toBe('device:4:P0:hieronymus_green_relic')
    expect(healEntries[0].targetCatalogId).toBe('hieronymus_green_relic')
    expect(healEntries[0].targetCatalogName).toBe('绿色圣遗物')
    // Must NOT mis-target healer (self), ally student, or -1 enemy
    expect(healEntries.some((e) => e.targetId === healer.Id || e.targetId === ally.Id || e.targetId === -1)).toBe(false)

    // Share code v8 round-trip preserves device-only targetGroups with empty targetIds
    const encoded = encodeShareCode(
      lanes,
      4,
      5,
      'LightArmor',
      2,
      [0, 1],
      baselineSlots(lanes),
      100,
      undefined,
      makeDamageCfg([healer, ally]),
      'normal',
      4,
      {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    )
    expect(encoded.version).toBe('8.0.0')
    const imported = preparePlanImport(decodeShareCode(encoded.code)!, students, TEST_BOSSES)
    expect('error' in imported).toBe(false)
    if (!('error' in imported)) {
      const sk = imported.plan.lanes[0].skills[0]
      expect(sk.targetIds).toEqual([])
      expect(sk.targetId).toBeUndefined()
      expect(sk.targetGroups).toEqual([{ targetId: 'hieronymus_green_relic' }])
      expect(sk.targetInteraction).toBe('heal')
    }

    // 2) Eligibility rules across difficulties:
    // Purple relic: INS/T/L attack EX allowed, NS/AA forbidden, heal forbidden
    expect(validateTargetGroups(4, 5, 0, [{ targetId: 'hieronymus_purple_relic' }], { action: 'EX', interaction: 'attack' }).valid).toBe(true)
    expect(validateTargetGroups(4, 5, 0, [{ targetId: 'hieronymus_purple_relic' }], { action: 'NS', interaction: 'attack' }).valid).toBe(false)
    expect(validateTargetGroups(4, 5, 0, [{ targetId: 'hieronymus_purple_relic' }], { action: 'EX', interaction: 'heal' }).valid).toBe(false)
    // Green relic: attack forbidden
    expect(validateTargetGroups(4, 5, 0, [{ targetId: 'hieronymus_green_relic' }], { action: 'EX', interaction: 'attack' }).valid).toBe(false)
    // Lunatic (7) Red relic: EX heal allowed, NS heal forbidden!
    expect(validateTargetGroups(4, 7, 0, [{ targetId: 'hieronymus_red_relic' }], { action: 'EX', interaction: 'heal' }).valid).toBe(true)
    expect(validateTargetGroups(4, 7, 0, [{ targetId: 'hieronymus_red_relic' }], { action: 'NS', interaction: 'heal' }).valid).toBe(false)
    // EX (4) Red relic: NS heal allowed
    expect(validateTargetGroups(4, 4, 0, [{ targetId: 'hieronymus_red_relic' }], { action: 'NS', interaction: 'heal' }).valid).toBe(true)
  })

  it('Geburah (bossId=12): allows EX heal on heater without selecting students, hard-blocks shield & NS on heater (no leak to students), and enforces P1 icicle no-AA/NS + P2 removal', () => {
    const support = makeUnit(905011, 'Explosion')
    support.Skills.E.Effects = [
      { Type: 'Heal', Target: ['Ally'], Scale: [15000], ApplyFrame: 10 },
    ]
    const shielder = makeUnit(905012, 'Explosion')
    shielder.Skills.E.Effects = [
      { Type: 'Shield', Target: ['AllyMain'], Scale: [15000], Duration: 10000, ApplyFrame: 10 },
    ]
    const students = new Map([[support.Id, support], [shielder.Id, shielder]])
    const lanes = baselineLanes([support, shielder])

    lanes[0].skills.push({
      eventId: 'geb_heal_heater',
      type: 'ex',
      name: 'EX Heal',
      startFrame: 30,
      studentId: support.Id,
      targetIds: [],
      targetGroups: [{ targetId: 'geburah_heater_p1' }],
      targetInteraction: 'heal',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    // Forbidden: Shield on heater -> MUST be rejected, NEVER leak to students/self!
    lanes[1].skills.push({
      eventId: 'geb_shield_heater_forbidden',
      type: 'ex',
      name: 'EX Shield',
      startFrame: 60,
      studentId: shielder.Id,
      targetIds: [],
      targetGroups: [{ targetId: 'geburah_heater_p1' }],
      targetInteraction: 'shield',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 12,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 120,
      damage: makeDamageCfg([support, shielder]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const heals = res.effectLedger.filter((e) => e.effectType === 'Heal')
    expect(heals).toHaveLength(1)
    expect(heals[0].targetId).toBe('device:12:P0:geburah_heater_p1')

    // Forbidden shield on heater MUST be rejected in audit and NOT applied to any student
    expect(res.effectAudit.some((a) => a.effectType === 'Shield' && a.action === 'rejected')).toBe(true)
    expect(res.effectAudit.some((a) => a.effectType === 'Shield' && a.action === 'applied')).toBe(false)

    // Validation rules: Heater NS forbidden, P1 icicle EX allowed (unknown cap), NS/AA forbidden, P2 has no icicle
    expect(validateTargetGroups(12, 5, 0, [{ targetId: 'geburah_heater_p1' }], { action: 'NS', interaction: 'heal' }).valid).toBe(false)
    expect(validateTargetGroups(12, 5, 0, [{ targetId: 'geburah_heater_p1' }], { action: 'EX', interaction: 'shield' }).valid).toBe(false)
    const icicleP1 = validateTargetGroups(12, 5, 0, [{ targetId: 'geburah_icicle', count: 4 }], { action: 'EX', interaction: 'attack' })
    expect(icicleP1.valid).toBe(true)
    expect(icicleP1.hasUnverifiedCap).toBe(true)
    expect(validateTargetGroups(12, 5, 0, [{ targetId: 'geburah_icicle', count: 1 }], { action: 'NS', interaction: 'attack' }).valid).toBe(false)
    expect(validateTargetGroups(12, 5, 1, [{ targetId: 'geburah_icicle', count: 1 }], { action: 'EX', interaction: 'attack' }).valid).toBe(false)
  })

  it('Yesod (bossId=13): enforces P1 red/blue lamp cap 3, P2 left pillar CC & no-AA/NS, right pillar N-EX +900% EX bonus (cancelled INS+), and non-targetable support drone', () => {
    // P1 lamp caps: 3 allowed, 4 rejected
    expect(validateTargetGroups(13, 5, 0, [{ targetId: 'yesod_red_lamp', count: 3 }], { action: 'EX', interaction: 'attack' }).valid).toBe(true)
    expect(validateTargetGroups(13, 5, 0, [{ targetId: 'yesod_red_lamp', count: 4 }], { action: 'EX', interaction: 'attack' }).valid).toBe(false)
    expect(validateTargetGroups(13, 5, 0, [{ targetId: 'yesod_blue_lamp', count: 3 }], { action: 'EX', interaction: 'attack' }).valid).toBe(true)

    // P2 pillar caps (2) & left pillar no-AA/NS, CC allowed
    expect(validateTargetGroups(13, 5, 1, [{ targetId: 'yesod_left_pillar', count: 2 }], { action: 'EX', interaction: 'cc' }).valid).toBe(true)
    expect(validateTargetGroups(13, 5, 1, [{ targetId: 'yesod_left_pillar', count: 3 }], { action: 'EX', interaction: 'cc' }).valid).toBe(false)
    expect(validateTargetGroups(13, 5, 1, [{ targetId: 'yesod_left_pillar', count: 1 }], { action: 'NS', interaction: 'attack' }).valid).toBe(false)

    // Support drone: strictly non-targetable across all interactions
    for (const interaction of ['attack', 'heal', 'shield', 'buff', 'cc'] as const) {
      expect(validateTargetGroups(13, 5, 1, [{ targetId: 'yesod_support_drone' }], { action: 'EX', interaction }).valid).toBe(false)
      const list = listSelectableTargets(13, 5, 1, { action: 'EX', interaction })
      expect(list.some((item) => item.entry.id === 'yesod_support_drone')).toBe(false)
    }

    // P2 Right Pillar: EX damage on Extreme (difficulty=4) has +900% (x10) bonus, cancelled on Insane (difficulty=5)
    const striker = makeUnit(905021, 'Mystic')
    const ccUnit = makeUnit(905022, 'Mystic')
    ccUnit.Skills.E.Effects = [
      { Type: 'CrowdControl', Target: ['Enemy'], Icon: 'Stunned', Scale: [5000], ApplyFrame: 10 },
    ]
    const students = new Map([[striker.Id, striker], [ccUnit.Id, ccUnit]])

    const runRightPillarEx = (difficulty: number) => {
      const lanes = baselineLanes([striker, ccUnit])
      lanes[0].skills.push({
        eventId: 'yesod_right_ex',
        type: 'ex',
        name: 'EX',
        startFrame: 30,
        studentId: striker.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'yesod_right_pillar', count: 1 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      })
      lanes[1].skills.push({
        eventId: 'yesod_left_cc',
        type: 'ex',
        name: 'CC EX',
        startFrame: 30,
        studentId: ccUnit.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'yesod_left_pillar', count: 1 }],
        targetInteraction: 'cc',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      })
      return runSimulation({
        lanes,
        students,
        slotLevels: baselineSlots(lanes),
        bossId: 13,
        difficulty,
        armorType: 'Unarmed',
        terrain: 0,
        maxFrame: 100,
        damage: makeDamageCfg([striker, ccUnit]),
        multiTarget: {
          startingPhaseIndex: 1,
          phaseTransitions: [],
          phaseDefaultFocus: {},
          perCastOverrides: [],
        },
      })
    }

    const resEx = runRightPillarEx(4)
    const resIns = runRightPillarEx(5)
    const hitEx = resEx.effectLedger.find((e) => e.targetCatalogId === 'yesod_right_pillar')!
    const hitIns = resIns.effectLedger.find((e) => e.targetCatalogId === 'yesod_right_pillar')!
    expect(hitEx.damage?.status).toBe('estimated')
    expect(hitIns.damage?.status).toBe('estimated')
    if (hitEx.damage?.status === 'estimated' && hitIns.damage?.status === 'estimated') {
      expect(hitEx.damage.factors.damageMultiplier).toBeCloseTo(10, 4)
      expect(hitIns.damage.factors.damageMultiplier).toBeCloseTo(1, 4)
    }
    // CC on left pillar recorded on entity key 13:P1:yesod_left_pillar
    expect(resIns.effectAudit.some((a) => a.effectType === 'CrowdControl' && a.detail?.includes('13:P1:yesod_left_pillar'))).toBe(true)
  })

  it('Nightmare Express (bossId=15): copies stat debuffs bidirectionally between P1 driver/attendant, transfers P2 brake lever damage to core without debuff copy, and enforces EX-only + unknown caps on bento/bombs', () => {
    const debuffer = makeUnit(905031, 'Explosion')
    debuffer.Skills.E.Effects = [
      { Type: 'Buff', Target: ['Enemy'], Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 603 },
    ]
    const hitter = makeUnit(905032, 'Explosion')
    const students = new Map([[debuffer.Id, debuffer], [hitter.Id, hitter]])

    // 1) P1: DEF -50% on nightmare_driver copies to nightmare_attendant!
    const p1Lanes = baselineLanes([debuffer, hitter])
    p1Lanes[0].skills.push({
      eventId: 'nm_debuff_driver',
      type: 'ex',
      name: 'EX Debuff',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'nightmare_driver' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    p1Lanes[1].skills.push({
      eventId: 'nm_hit_attendant',
      type: 'ex',
      name: 'EX Hit',
      startFrame: 50,
      studentId: hitter.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'nightmare_driver' }, { targetId: 'nightmare_attendant' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const p1Res = runSimulation({
      lanes: p1Lanes,
      students,
      slotLevels: baselineSlots(p1Lanes),
      bossId: 15,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 100,
      damage: makeDamageCfg([debuffer, hitter]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const p1Hits = p1Res.effectLedger.filter((e) => e.frame === 60 && e.issuerId === hitter.Id)
    expect(p1Hits).toHaveLength(2)
    expect(p1Hits[0].damage?.status).toBe('estimated')
    expect(p1Hits[1].damage?.status).toBe('estimated')
    if (p1Hits[0].damage?.status === 'estimated' && p1Hits[1].damage?.status === 'estimated') {
      // Attendant received copied -50% DEF from driver
      expect(p1Hits[1].damage.factors.defense).toBeCloseTo(p1Hits[0].damage.factors.defense, 2)
    }

    // 2) P2: Brake lever transfers 100% damage to nightmare_core, and DEF debuff on brake lever does NOT copy to core
    const p2Lanes = baselineLanes([debuffer, hitter])
    p2Lanes[0].skills.push({
      eventId: 'nm_debuff_brake',
      type: 'ex',
      name: 'EX Debuff',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'nightmare_brake_lever' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    p2Lanes[1].skills.push({
      eventId: 'nm_hit_brake_and_core',
      type: 'ex',
      name: 'EX Hit',
      startFrame: 50,
      studentId: hitter.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'nightmare_brake_lever' }, { targetId: 'nightmare_core' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const p2Res = runSimulation({
      lanes: p2Lanes,
      students,
      slotLevels: baselineSlots(p2Lanes),
      bossId: 15,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 100,
      damage: makeDamageCfg([debuffer, hitter]),
      multiTarget: {
        startingPhaseIndex: 1,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const p2Hits = p2Res.effectLedger.filter((e) => e.frame === 60 && e.issuerId === hitter.Id)
    expect(p2Hits).toHaveLength(2)
    const brakeHit = p2Hits[0]
    const coreHit = p2Hits[1]
    expect(brakeHit.transferredToTargetId).toBe('nightmare_core')
    expect(brakeHit.transferredExpected).toBeGreaterThan(0)
    expect(coreHit.transferredExpected).toBeUndefined()
    if (brakeHit.damage?.status === 'estimated' && coreHit.damage?.status === 'estimated') {
      // Core did NOT inherit brake lever's -50% DEF debuff
      expect(coreHit.damage.factors.defense).toBeGreaterThan(brakeHit.damage.factors.defense)
    }
    const p2Summary = summarizeDamage(p2Res.effectLedger, 100)
    expect(p2Summary.bossHpContributionExpected).toBeCloseTo(
      p2Summary.bossBodyDirectExpected + p2Summary.transferredExpected,
      4,
    )

    // 3) Bento drone & monkey bombs: EX-only (NS forbidden), unknown cap ("数据待核") allows >5
    const bentoCheck = validateTargetGroups(15, 5, 0, [{ targetId: 'nightmare_bento_drone', count: 2 }], { action: 'EX', interaction: 'attack' })
    expect(bentoCheck.valid).toBe(true)
    expect(bentoCheck.hasUnverifiedCap).toBe(true)
    expect(validateTargetGroups(15, 5, 0, [{ targetId: 'nightmare_bento_drone', count: 1 }], { action: 'NS', interaction: 'attack' }).valid).toBe(false)

    const bombCheck = validateTargetGroups(15, 6, 1, [{ targetId: 'nightmare_monkey_bomb', count: 6 }], { action: 'EX', interaction: 'attack' })
    expect(bombCheck.valid).toBe(true)
    expect(bombCheck.hasUnverifiedCap).toBe(true)
    expect(validateTargetGroups(15, 6, 1, [{ targetId: 'nightmare_monkey_bomb', count: 1 }], { action: 'NS', interaction: 'attack' }).valid).toBe(false)
  })

  it('UI MultiTargetGroupPicker strictly filters incompatible targets across Hieronymus, Geburah, Yesod, and Nightmare Express', () => {
    // Hieronymus INS: Attack EX excludes green relic; Heal EX excludes purple relic & boss body
    const hieroAtkHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 4,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: 'attack',
        value: [],
        onChange: () => {},
      }),
    )
    expect(hieroAtkHtml).toContain('紫色圣遗物')
    expect(hieroAtkHtml).not.toContain('绿色圣遗物')

    const hieroHealHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 4,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: 'heal',
        value: [],
        onChange: () => {},
      }),
    )
    expect(hieroHealHtml).toContain('绿色圣遗物')
    expect(hieroHealHtml).not.toContain('紫色圣遗物')

    // Geburah P1: Shield EX excludes heater (shield forbidden)
    const gebShieldHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 12,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: 'shield',
        value: [],
        onChange: () => {},
      }),
    )
    expect(gebShieldHtml).not.toContain('供暖器')

    // Yesod P2: Heal EX excludes non-targetable support drone
    const yesodHealHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 13,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: 'heal',
        value: [],
        onChange: () => {},
      }),
    )
    expect(yesodHealHtml).not.toContain('支援无人机')
  })

  it('Mixed attack+heal Koharu (10020) EX on Hieronymus P1 & Serina (26000) EX on Geburah heater: UI lists both attack/heal targets, executes without mis-damage/mis-heal, and round-trips v8', () => {
    const koharu = structuredClone(REAL_STUDENTS['10020'])
    expect(koharu).toBeDefined()
    koharu.Skills.E.Cost = [0, 0, 0, 0, 0]
    const koharuInteractions = inferSkillInteractions(koharu.Skills.E.Effects)
    expect(koharuInteractions).toContain('attack')
    expect(koharuInteractions).toContain('heal')

    // UI picker for Koharu EX on Hieronymus EX (4) lists boss body + green relic + red relic
    const koharuPickerExHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 4,
        difficulty: 4,
        frame: 0,
        action: 'EX',
        interaction: koharuInteractions[0],
        interactions: koharuInteractions,
        value: [],
        onChange: () => {},
      }),
    )
    expect(koharuPickerExHtml).toContain('希罗尼穆斯')
    expect(koharuPickerExHtml).toContain('绿色圣遗物')
    expect(koharuPickerExHtml).toContain('红色圣遗物')

    // Case 1: Mixed cast hitting BOTH green relic (heal) and boss body (damage) -> no mis-damage to relic, no mis-heal to students/boss
    const ally = makeUnit(905091, 'Explosion')
    const students = new Map([[koharu.Id, koharu], [ally.Id, ally]])
    const mixedLanes = baselineLanes([koharu, ally])
    mixedLanes[0].skills.push({
      eventId: 'koharu_mixed',
      type: 'ex',
      name: koharu.Skills.E.Name,
      startFrame: 30,
      studentId: koharu.Id,
      targetIds: [-1],
      targetId: -1,
      targetGroups: [{ targetId: 'hieronymus_green_relic' }, { targetId: 'hieronymus_body' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const mixedRes = runSimulation({
      lanes: mixedLanes,
      students,
      slotLevels: baselineSlots(mixedLanes),
      bossId: 4,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 120,
      damage: makeDamageCfg([koharu, ally]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(mixedRes.errors).toEqual([])
    const mixedHeals = mixedRes.effectLedger.filter((e) => e.effectType === 'Heal')
    const mixedDmgs = mixedRes.effectLedger.filter((e) => e.effectType === 'Damage')
    expect(mixedHeals).toHaveLength(1)
    expect(mixedHeals[0].targetId).toBe('device:4:P0:hieronymus_green_relic')
    expect(mixedDmgs).toHaveLength(1)
    expect(mixedDmgs[0].targetCatalogId).toBe('hieronymus_body')

    // v8 share code round-trip for mixed Koharu cast succeeds
    const mixedCode = encodeShareCode(
      mixedLanes,
      4,
      5,
      'LightArmor',
      2,
      [0, 1],
      baselineSlots(mixedLanes),
      120,
      undefined,
      makeDamageCfg([koharu, ally]),
      'normal',
      4,
      {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    )
    const mixedImport = preparePlanImport(decodeShareCode(mixedCode.code)!, students, TEST_BOSSES)
    expect('error' in mixedImport).toBe(false)

    // Case 2: Relic-only cast (Koharu EX throws grenade ONLY on green relic, no enemy selected) -> heals relic, 0 damage to boss body!
    const relicOnlyLanes = baselineLanes([koharu, ally])
    relicOnlyLanes[0].skills.push({
      eventId: 'koharu_relic_only',
      type: 'ex',
      name: koharu.Skills.E.Name,
      startFrame: 30,
      studentId: koharu.Id,
      targetIds: [],
      targetGroups: [{ targetId: 'hieronymus_green_relic' }],
      targetInteraction: 'heal',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const relicOnlyRes = runSimulation({
      lanes: relicOnlyLanes,
      students,
      slotLevels: baselineSlots(relicOnlyLanes),
      bossId: 4,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 120,
      damage: makeDamageCfg([koharu, ally]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(relicOnlyRes.errors).toEqual([])
    expect(relicOnlyRes.effectLedger.filter((e) => e.effectType === 'Heal')).toHaveLength(1)
    expect(relicOnlyRes.effectLedger.filter((e) => e.effectType === 'Damage')).toHaveLength(0)

    // Case 3: Serina (26000) EX directly selects Geburah heater without selecting any student
    const serina = structuredClone(REAL_STUDENTS['26000'])
    expect(serina).toBeDefined()
    serina.Skills.E.Cost = [0, 0, 0, 0, 0]
    const serinaInteractions = inferSkillInteractions(serina.Skills.E.Effects)
    expect(serinaInteractions).toContain('heal')

    const serinaPickerHtml = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 12,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: serinaInteractions[0],
        interactions: serinaInteractions,
        value: [],
        onChange: () => {},
      }),
    )
    expect(serinaPickerHtml).toContain('供暖器')

    const serinaLanes = baselineLanes([ally, serina])
    serinaLanes[1].skills.push({
      eventId: 'serina_heater',
      type: 'ex',
      name: serina.Skills.E.Name,
      startFrame: 30,
      studentId: serina.Id,
      targetIds: [],
      targetGroups: [{ targetId: 'geburah_heater_p1' }],
      targetInteraction: 'heal',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const serinaStudents = new Map([[ally.Id, ally], [serina.Id, serina]])
    const serinaRes = runSimulation({
      lanes: serinaLanes,
      students: serinaStudents,
      slotLevels: baselineSlots(serinaLanes),
      bossId: 12,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 120,
      damage: makeDamageCfg([ally, serina]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    expect(serinaRes.errors).toEqual([])
    const serinaHeals = serinaRes.effectLedger.filter((e) => e.effectType === 'Heal')
    expect(serinaHeals).toHaveLength(1)
    expect(serinaHeals[0].targetId).toBe('device:12:P0:geburah_heater_p1')
  })
})
