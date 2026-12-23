import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import studentsJson from '../../../public/data/students.min.json'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import { getExSkillView } from '../../domain/SkillViewService'
import { resolveSkillMaxTotalHits, validateTargetGroups } from '../../domain/multiTarget'
import { preparePlanImport } from '../../utils/planTransfer'
import bossesJson from '../../data/bosses.min.json'
import type { BossData } from '../../types/boss'

const TEST_BOSSES = bossesJson as unknown as Record<string, BossData>
import type { Student } from '../../types/student'
import { baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { runSimulation } from '../bridge'
import { summarizeDamage } from './damageSummary'
import { MultiTargetGroupPicker } from '../../components/boss-panel/MultiTargetGroupPicker'

const REAL_STUDENTS = studentsJson as unknown as Record<string, Student>

function cloneRealStudent(id: number): Student {
  const raw = REAL_STUDENTS[String(id)]
  if (!raw) throw new Error(`Missing student ${id} in public/data/students.min.json`)
  const unit = structuredClone(raw)
  // Set deterministic zero-crit & zero-cost for clean precision checks while preserving real Skills.E raw Scales
  unit.Crit = 0
  unit.Stability = 10000
  unit.Skills.E.Cost = [0, 0, 0, 0, 0]
  return unit
}

function makeDebufferAndStriker(id: number, bulletType: 'Explosion' | 'Pierce' | 'Mystic' | 'Sonic' = 'Explosion'): Student {
  const unit = baselineStudent(id)
  Object.assign(unit, {
    ATK: 2000,
    DEF: 100,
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
        Target: 'Enemy',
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
        Target: 'Enemy',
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

describe('Multi-Target Step 4 — Ordered Decay/Primary-Secondary, Debuff Propagation Isolation, Chesed/Peroro/Gregorius/Kurokage', () => {
  it('Haruna (10002) EX: applies ordered decay (1.0/0.9/0.8/0.7/0.7) through 5th target with raw precision and flags Chinese/wiki conflict', () => {
    const haruna = cloneRealStudent(10002)
    haruna.Skills.E.Effects[0].CriticalCheck = 'Never'
    haruna.Skills.E.Effects[0].ApplyFrame = 10
    const rawMaxScale = haruna.Skills.E.Effects[0].Scale![4] // 88719
    expect(rawMaxScale).toBe(88719)

    const students = new Map([[haruna.Id, haruna]])
    const lanes = baselineLanes([haruna])
    lanes[0].skills.push({
      eventId: 'haruna_5_targets',
      type: 'ex',
      name: haruna.Skills.E.Name,
      startFrame: 30,
      studentId: haruna.Id,
      targetId: -1,
      targetIds: [-1],
      // 5 targets across segmented groups: 3 choir + 1 body + 1 choir
      targetGroups: [
        { targetId: 'gregorius_choir', count: 3 },
        { targetId: 'gregorius_body' },
        { targetId: 'gregorius_choir', count: 1 },
      ],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 120,
      damage: makeDamageCfg([haruna]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const hits = res.effectLedger.filter((e) => e.frame === 40 && e.effectType === 'Damage')
    expect(hits).toHaveLength(5)
    expect(hits.map((h) => [h.hitOrder, h.targetCatalogId])).toEqual([
      [0, 'gregorius_choir'],
      [1, 'gregorius_choir'],
      [2, 'gregorius_choir'],
      [3, 'gregorius_body'],
      [4, 'gregorius_choir'],
    ])

    const expectedMults = [1.0, 0.9, 0.8, 0.7, 0.7]
    for (let i = 0; i < 5; i++) {
      const dmg = hits[i].damage
      expect(dmg?.status).toBe('estimated')
      if (dmg?.status === 'estimated') {
        expect(dmg.factors.scale).toBeCloseTo((rawMaxScale * expectedMults[i]) / 10000, 6)
        if (i >= 1) {
          expect(dmg.warnings.some((w) => w.includes('数据待核'))).toBe(true)
        }
      }
    }
  })

  it('Moe Swimsuit (10097) EX: applies primary raw scale (1892.06%) ONLY to hit 0 and secondary raw scale (378.46%) ONLY to hit > 0', () => {
    const moe = cloneRealStudent(10097)
    for (const eff of moe.Skills.E.Effects) {
      eff.CriticalCheck = 'Never'
      eff.ApplyFrame = 10
    }
    expect(moe.Skills.E.Effects[0].Scale![4]).toBe(189206)
    expect(moe.Skills.E.Effects[1].Scale![4]).toBe(37846)

    const students = new Map([[moe.Id, moe]])
    const lanes = baselineLanes([moe])
    lanes[0].skills.push(
      // Cast 1: 3 targets (1 body + 2 scales) -> 1 primary hit + 2 secondary hits (NOT 6 hits!)
      {
        eventId: 'moe_multi',
        type: 'ex',
        name: moe.Skills.E.Name,
        startFrame: 30,
        studentId: moe.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'kurokage_body' }, { targetId: 'kurokage_scale', count: 2 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      // Cast 2: 1 target -> ONLY 1 primary hit, 0 secondary hits
      {
        eventId: 'moe_single',
        type: 'ex',
        name: moe.Skills.E.Name,
        startFrame: 260,
        studentId: moe.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'kurokage_body' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 11,
      difficulty: 5,
      armorType: 'ElasticArmor',
      terrain: 0,
      maxFrame: 360,
      damage: makeDamageCfg([moe]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const multiHits = res.effectLedger.filter((e) => e.frame === 40 && e.effectType === 'Damage')
    expect(multiHits).toHaveLength(3)
    expect(multiHits.map((h) => [h.hitOrder, h.targetCatalogId])).toEqual([
      [0, 'kurokage_body'],
      [1, 'kurokage_scale'],
      [2, 'kurokage_scale'],
    ])
    if (multiHits[0].damage?.status === 'estimated') {
      expect(multiHits[0].damage.factors.scale).toBeCloseTo(18.9206, 6)
    }
    for (const sec of multiHits.slice(1)) {
      expect(sec.damage?.status).toBe('estimated')
      if (sec.damage?.status === 'estimated') {
        expect(sec.damage.factors.scale).toBeCloseTo(3.7846, 6)
      }
      // Kurokage scale transfers 100% to kurokage_body
      expect(sec.transferredToTargetId).toBe('kurokage_body')
      expect(sec.transferredExpected).toBeGreaterThan(0)
    }

    const singleHits = res.effectLedger.filter((e) => e.frame === 270 && e.effectType === 'Damage')
    expect(singleHits).toHaveLength(1)
    if (singleHits[0].damage?.status === 'estimated') {
      expect(singleHits[0].damage.factors.scale).toBeCloseTo(18.9206, 6)
    }
  })

  it('Saori Swimsuit (10101) EX: primary gets 1083.32% + Chill 577.31% ONLY on primary; secondary gets 159.86% with NO Chill', () => {
    const saori = cloneRealStudent(10101)
    saori.Skills.E.Effects[0].CriticalCheck = 'Never'
    saori.Skills.E.Effects[0].ApplyFrame = 10
    saori.Skills.E.Effects[1].CriticalCheck = 'Never'
    saori.Skills.E.Effects[1].ApplyFrame = 10
    saori.Skills.E.Effects[2].ApplyFrame = 10
    expect(saori.Skills.E.Effects[0].Scale![4]).toBe(108332)
    expect(saori.Skills.E.Effects[1].Scale![4]).toBe(15986)
    expect(saori.Skills.E.Effects[2].Scale![4]).toBe(57731)

    const students = new Map([[saori.Id, saori]])
    const lanes = baselineLanes([saori])
    lanes[0].skills.push({
      eventId: 'saori_multi',
      type: 'ex',
      name: saori.Skills.E.Name,
      startFrame: 30,
      studentId: saori.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'perorodzilla_body' }, { targetId: 'perorodzilla_minion', count: 2 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const res = runSimulation({
      lanes,
      students,
      slotLevels: baselineSlots(lanes),
      bossId: 6,
      difficulty: 5,
      armorType: 'Unarmed',
      terrain: 1,
      maxFrame: 320,
      damage: makeDamageCfg([saori]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const directHits = res.effectLedger.filter((e) => e.frame === 40 && e.effectType === 'Damage')
    expect(directHits).toHaveLength(3)
    if (directHits[0].damage?.status === 'estimated') {
      expect(directHits[0].damage.factors.scale).toBeCloseTo(10.8332, 6)
    }
    for (const sec of directHits.slice(1)) {
      expect(sec.damage?.status).toBe('estimated')
      if (sec.damage?.status === 'estimated') {
        expect(sec.damage.factors.scale).toBeCloseTo(1.5986, 6)
      }
    }

    // Chill DoT ticks ONLY hit primary (perorodzilla_body), NEVER minions
    const chillTicks = res.effectLedger.filter((e) => e.effectType === 'DamageDebuff')
    expect(chillTicks.length).toBeGreaterThanOrEqual(2)
    expect(chillTicks.every((t) => t.targetCatalogId === 'perorodzilla_body' && t.hitOrder === 0)).toBe(true)
    if (chillTicks[0].damage?.status === 'estimated') {
      expect(chillTicks[0].damage.factors.scale).toBeCloseTo(5.7731, 6)
    }
  })

  it('Gregorius (bossId=9): copies body DEF debuff one-way to choir (NOT organ, NOT reverse, NOT DoT), and AA/NS read exact per-target debuffs', () => {
    const debuffer = makeDebufferAndStriker(904001, 'Explosion')
    debuffer.Skills.E.Effects = [
      { Type: 'Buff', Target: ['Enemy'], Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 603 },
      { Type: 'DamageDebuff', Target: ['Enemy'], Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 6000, Period: 2000, Icon: 'Poison' },
    ]
    const attacker = makeDebufferAndStriker(904002, 'Explosion')

    // Case A: DEF debuff + Poison on gregorius_body -> copies DEF -50% to choir, NOT organ, and Poison stays on body only
    const lanesA = baselineLanes([debuffer, attacker])
    lanesA[0].skills.push({
      eventId: 'greg_debuff_body',
      type: 'ex',
      name: 'EX',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_body' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    lanesA[1].skills.push({
      eventId: 'greg_hit_all',
      type: 'ex',
      name: 'EX',
      startFrame: 60,
      studentId: attacker.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_choir', count: 5 }, { targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    lanesA[1].skills.push({
      eventId: 'greg_hit_organ',
      type: 'ex',
      name: 'EX',
      startFrame: 120,
      studentId: attacker.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_organ' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })

    const students = new Map([[debuffer.Id, debuffer], [attacker.Id, attacker]])
    const resA = runSimulation({
      lanes: lanesA,
      students,
      slotLevels: baselineSlots(lanesA),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 220,
      damage: makeDamageCfg([debuffer, attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'gregorius_choir' },
        perCastOverrides: [],
      },
    })

    expect(resA.errors).toEqual([])
    const segHits = resA.effectLedger.filter((e) => e.frame === 70 && e.issuerId === attacker.Id)
    expect(segHits).toHaveLength(7)
    expect(segHits.map((h) => h.targetCatalogId)).toEqual([
      'gregorius_choir', 'gregorius_choir', 'gregorius_choir', 'gregorius_choir', 'gregorius_choir',
      'gregorius_body',
      'gregorius_choir',
    ])

    // Choir received copied -50% DEF; organ did NOT receive copied debuff
    const choirHit = segHits[0]
    const bodyHit = segHits[5]
    const organHit = resA.effectLedger.find((e) => e.frame === 130 && e.targetCatalogId === 'gregorius_organ')!
    expect(choirHit.damage?.status).toBe('estimated')
    expect(bodyHit.damage?.status).toBe('estimated')
    expect(organHit.damage?.status).toBe('estimated')
    if (
      choirHit.damage?.status === 'estimated' &&
      bodyHit.damage?.status === 'estimated' &&
      organHit.damage?.status === 'estimated'
    ) {
      // Both choir & body have halved DEF compared to organ (which shares base stats or own DEF without -50%)
      expect(choirHit.damage.factors.defense).toBeCloseTo(bodyHit.damage.factors.defense, 2)
      expect(organHit.damage.factors.defense).toBeGreaterThan(choirHit.damage.factors.defense)
    }

    // AA on focused gregorius_choir after F20 also sees copied DEF debuff!
    const aaAfterDebuff = (resA.normalAttackLedger ?? []).find(
      (e) => e.frame >= 40 && e.targetCatalogId === 'gregorius_choir' && e.damage?.status === 'estimated',
    )
    expect(aaAfterDebuff).toBeDefined()
    if (aaAfterDebuff?.damage?.status === 'estimated' && choirHit.damage?.status === 'estimated') {
      expect(aaAfterDebuff.damage.factors.defense).toBeCloseTo(choirHit.damage.factors.defense, 2)
    }

    // Poison ticks stay ONLY on gregorius_body, NEVER copied to choir
    const poisonTicks = resA.effectLedger.filter((e) => e.effectType === 'DamageDebuff')
    expect(poisonTicks.length).toBeGreaterThanOrEqual(2)
    expect(poisonTicks.every((t) => t.targetCatalogId === 'gregorius_body')).toBe(true)

    // Case B (Reverse anti-example): DEF debuff on gregorius_choir MUST NOT copy back to gregorius_body
    const lanesB = baselineLanes([debuffer, attacker])
    lanesB[0].skills.push({
      eventId: 'greg_debuff_choir',
      type: 'ex',
      name: 'EX',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_choir', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    lanesB[1].skills.push({
      eventId: 'greg_hit_body_and_choir',
      type: 'ex',
      name: 'EX',
      startFrame: 60,
      studentId: attacker.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const resB = runSimulation({
      lanes: lanesB,
      students,
      slotLevels: baselineSlots(lanesB),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 120,
      damage: makeDamageCfg([debuffer, attacker]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const hitsB = resB.effectLedger.filter((e) => e.frame === 70 && e.issuerId === attacker.Id)
    expect(hitsB).toHaveLength(2)
    if (hitsB[0].damage?.status === 'estimated' && hitsB[1].damage?.status === 'estimated') {
      // Body did NOT get reverse debuff -> body DEF is strictly higher than debuffed choir DEF
      expect(hitsB[0].damage.factors.defense).toBeGreaterThan(hitsB[1].damage.factors.defense)
    }
  })

  it('Perorodzilla (bossId=6) & Hovercraft (bossId=10) & Chesed (bossId=2): locks DoT to 5 minions across single AA, isolates Hovercraft guidance debuffs, and handles Chesed unknown caps & phase lock', () => {
    // 1) Perorodzilla: Poison DoT hitting 5 minions ticks 5x per tick even while AA hits 1 minion
    const poisoner = makeDebufferAndStriker(904011, 'Mystic')
    poisoner.Skills.E.Effects = [
      { Type: 'DamageDebuff', Target: ['Enemy'], Scale: [10000], Hits: [10000], ApplyFrame: 0, Duration: 4000, Period: 2000, Icon: 'Poison' },
    ]
    const peroroLanes = baselineLanes([poisoner])
    peroroLanes[0].skills.push({
      eventId: 'peroro_poison_5',
      type: 'ex',
      name: 'EX',
      startFrame: 20,
      studentId: poisoner.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'perorodzilla_minion', count: 5 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const peroroRes = runSimulation({
      lanes: peroroLanes,
      students: new Map([[poisoner.Id, poisoner]]),
      slotLevels: baselineSlots(peroroLanes),
      bossId: 6,
      difficulty: 5, // INS cap = 5
      armorType: 'Unarmed',
      terrain: 1,
      maxFrame: 200,
      damage: makeDamageCfg([poisoner]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'perorodzilla_minion' },
        perCastOverrides: [],
      },
    })
    const ticksAt80 = peroroRes.effectLedger.filter((e) => e.effectType === 'DamageDebuff' && e.frame === 80)
    expect(ticksAt80).toHaveLength(5)
    expect(ticksAt80.every((t) => t.transferredToTargetId === 'perorodzilla_body' && (t.transferredExpected ?? 0) > 0)).toBe(true)

    // Perorodzilla difficulty cap: EX(4) rejects 5, INS(5) allows 5, L(7) allows 8 with unverified_cap
    expect(validateTargetGroups(6, 4, 0, [{ targetId: 'perorodzilla_minion', count: 5 }], { action: 'EX', interaction: 'attack' }).valid).toBe(false)
    expect(validateTargetGroups(6, 5, 0, [{ targetId: 'perorodzilla_minion', count: 5 }], { action: 'EX', interaction: 'attack' }).valid).toBe(true)
    const peroroL = validateTargetGroups(6, 7, 0, [{ targetId: 'perorodzilla_minion', count: 8 }], { action: 'EX', interaction: 'attack' })
    expect(peroroL.valid).toBe(true)
    expect(peroroL.hasUnverifiedCap).toBe(true)

    // 2) Hovercraft anti-example: DEF debuff on hovercraft_ship MUST NOT apply to hovercraft_guidance
    const debuffer = makeDebufferAndStriker(904012, 'Pierce')
    debuffer.Skills.E.Effects = [
      { Type: 'Buff', Target: ['Enemy'], Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 603 },
    ]
    const hitter = makeDebufferAndStriker(904013, 'Pierce')
    const hcLanes = baselineLanes([debuffer, hitter])
    hcLanes[0].skills.push({
      eventId: 'hc_debuff_ship',
      type: 'ex',
      name: 'EX',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'hovercraft_ship' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    hcLanes[1].skills.push({
      eventId: 'hc_hit_both',
      type: 'ex',
      name: 'EX',
      startFrame: 60,
      studentId: hitter.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'hovercraft_ship' }, { targetId: 'hovercraft_guidance' }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const hcRes = runSimulation({
      lanes: hcLanes,
      students: new Map([[debuffer.Id, debuffer], [hitter.Id, hitter]]),
      slotLevels: baselineSlots(hcLanes),
      bossId: 10,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 120,
      damage: makeDamageCfg([debuffer, hitter]),
      multiTarget: {
        startingPhaseIndex: 1,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const hcHits = hcRes.effectLedger.filter((e) => e.frame === 70 && e.issuerId === hitter.Id)
    expect(hcHits).toHaveLength(2)
    if (hcHits[0].damage?.status === 'estimated' && hcHits[1].damage?.status === 'estimated') {
      // Ship got -50% DEF; guidance did NOT share debuff (retains full DEF)
      expect(hcHits[1].damage.factors.defense).toBeGreaterThan(hcHits[0].damage.factors.defense)
    }

    // 3) Chesed: P1 unknown-cap minions + cross-phase lock to P2 body
    const chesedLanes = baselineLanes([hitter])
    chesedLanes[0].skills.push(
      {
        eventId: 'chesed_p1_ar',
        type: 'ex',
        name: 'EX',
        startFrame: 195, // cast before F200 transition -> hits at F205 locked to P1 AR x6
        studentId: hitter.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'chesed_ar_automata', count: 6 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      {
        eventId: 'chesed_p2_body',
        type: 'ex',
        name: 'EX',
        startFrame: 240,
        studentId: hitter.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'chesed_body' }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )
    const chesedRes = runSimulation({
      lanes: chesedLanes,
      students: new Map([[hitter.Id, hitter]]),
      slotLevels: baselineSlots(chesedLanes),
      bossId: 2,
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 2,
      maxFrame: 300,
      damage: makeDamageCfg([hitter]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 200 }],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const chesedP1Hits = chesedRes.effectLedger.filter((e) => e.frame === 205 && e.effectType === 'Damage')
    expect(chesedP1Hits).toHaveLength(6)
    expect(chesedP1Hits.every((h) =>
      h.targetCatalogId === 'chesed_ar_automata' &&
      h.lockedPhaseIndex === 0 &&
      h.targetContributionRole === 'non_body',
    )).toBe(true)

    const chesedSummary = summarizeDamage(chesedRes.effectLedger, 300)
    expect(chesedSummary.bossBodyDirectExpected).toBeGreaterThan(0)
    expect(chesedSummary.nonBodyDirectExpected).toBeGreaterThan(0)
    expect(chesedSummary.bossHpContributionExpected).toBeCloseTo(chesedSummary.bossBodyDirectExpected, 4)
  })

  it('Kurokage (bossId=11): transfers 100% scale damage to body, does NOT transfer avatar damage, and does NOT propagate unverified scale DEF debuffs to body', () => {
    const debuffer = makeDebufferAndStriker(904021, 'Sonic')
    debuffer.Skills.E.Effects = [
      { Type: 'Buff', Target: ['Enemy'], Stat: 'DefensePower_Coefficient', Value: [[-5000]], Duration: 20000, ApplyFrame: 0, Channel: 603 },
    ]
    const hitter = makeDebufferAndStriker(904022, 'Sonic')
    const lanes = baselineLanes([debuffer, hitter])
    lanes[0].skills.push({
      eventId: 'kuro_debuff_scale',
      type: 'ex',
      name: 'EX',
      startFrame: 20,
      studentId: debuffer.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'kurokage_scale', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    lanes[1].skills.push(
      {
        eventId: 'kuro_hit_scales',
        type: 'ex',
        name: 'EX',
        startFrame: 60,
        studentId: hitter.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'kurokage_scale', count: 3 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
      {
        eventId: 'kuro_hit_body_and_avatar',
        type: 'ex',
        name: 'EX',
        startFrame: 120,
        studentId: hitter.Id,
        targetId: -1,
        targetIds: [-1],
        targetGroups: [{ targetId: 'kurokage_body' }, { targetId: 'kurokage_avatar', count: 2 }],
        targetInteraction: 'attack',
        skillRef: { kind: 'ex' },
        triggerSource: 'manual',
      },
    )

    const res = runSimulation({
      lanes,
      students: new Map([[debuffer.Id, debuffer], [hitter.Id, hitter]]),
      slotLevels: baselineSlots(lanes),
      bossId: 11,
      difficulty: 5,
      armorType: 'ElasticArmor',
      terrain: 0,
      maxFrame: 200,
      damage: makeDamageCfg([debuffer, hitter]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const scaleHits = res.effectLedger.filter((e) => e.frame === 70 && e.issuerId === hitter.Id)
    expect(scaleHits).toHaveLength(3)
    expect(scaleHits.every((h) =>
      h.targetCatalogId === 'kurokage_scale' &&
      h.targetContributionRole === 'non_body' &&
      h.transferredToTargetId === 'kurokage_body' &&
      h.damage?.status === 'estimated' &&
      Math.abs((h.transferredExpected ?? 0) - h.damage.expected) < 1e-4,
    )).toBe(true)

    const bodyAndAvatarHits = res.effectLedger.filter((e) => e.frame === 130 && e.issuerId === hitter.Id)
    expect(bodyAndAvatarHits).toHaveLength(3)
    const bodyHit = bodyAndAvatarHits[0]
    const avatarHits = bodyAndAvatarHits.slice(1)
    expect(bodyHit.targetCatalogId).toBe('kurokage_body')
    expect(bodyHit.targetContributionRole).toBe('boss_body')
    expect(avatarHits.every((h) => h.targetCatalogId === 'kurokage_avatar' && h.transferredExpected === undefined)).toBe(true)

    // Scale DEF debuff (-50%) MUST NOT propagate to body (body DEF stays strictly higher than debuffed scale DEF)
    if (scaleHits[0].damage?.status === 'estimated' && bodyHit.damage?.status === 'estimated') {
      expect(bodyHit.damage.factors.defense).toBeGreaterThan(scaleHits[0].damage.factors.defense)
    }

    const scaleSum = scaleHits.reduce((s, h) => s + (h.damage?.status === 'estimated' ? h.damage.expected : 0), 0)
    const bodyDmg = bodyHit.damage?.status === 'estimated' ? bodyHit.damage.expected : 0
    const summary = summarizeDamage(res.effectLedger, 200)
    expect(summary.transferredExpected).toBeCloseTo(scaleSum, 4)
    expect(summary.bossBodyDirectExpected).toBeCloseTo(bodyDmg, 4)
    expect(summary.bossHpContributionExpected).toBeCloseTo(bodyDmg + scaleSum, 4)
  })

  it('Skill card view allows multi-target primary + secondary entry for Moe Swimsuit (10097) and Saori Swimsuit (10101) without single-target cap interception', () => {
    const moe = cloneRealStudent(10097)
    const saori = cloneRealStudent(10101)
    const moeView = getExSkillView(moe, [], { kind: 'ex' }, 5, '敌方')
    const saoriView = getExSkillView(saori, [], { kind: 'ex' }, 5, '敌方')

    expect(moeView?.maxTargetHits).toBeUndefined()
    expect(saoriView?.maxTargetHits).toBeUndefined()
    expect(moeView?.targeting.max).toBeUndefined()
    expect(saoriView?.targeting.max).toBeUndefined()

    const moeCheck = validateTargetGroups(
      11,
      5,
      0,
      [{ targetId: 'kurokage_body' }, { targetId: 'kurokage_scale', count: 3 }],
      { action: 'EX', interaction: 'attack', maxTotalHits: moeView?.maxTargetHits ?? moeView?.targeting.max },
    )
    expect(moeCheck.valid).toBe(true)
    expect(moeCheck.totalHits).toBe(4)

    const saoriCheck = validateTargetGroups(
      6,
      5,
      0,
      [{ targetId: 'perorodzilla_body' }, { targetId: 'perorodzilla_minion', count: 3 }],
      { action: 'EX', interaction: 'attack', maxTotalHits: saoriView?.maxTargetHits ?? saoriView?.targeting.max },
    )
    expect(saoriCheck.valid).toBe(true)
    expect(saoriCheck.totalHits).toBe(4)
  })

  it('SingleTarget cap (Maki 10007 EX vs Haruna 10002 EX/NS): blocks >1 target on Maki EX across view, validation, import, and engine while keeping Haruna EX MultiTarget', () => {
    const maki = cloneRealStudent(10007)
    const haruna = cloneRealStudent(10002)

    // Real data built by gameDataBuilder preserves TargetCount
    expect(maki.Skills.E.TargetCount).toBe('SingleTarget')
    expect(haruna.Skills.E.TargetCount).toBe('MultiTarget')
    expect(haruna.Skills.P.TargetCount).toBe('SingleTarget')

    // Maki EX has a Self ATK buff + 1 enemy hit -> MUST still cap enemy targets to 1
    expect(resolveSkillMaxTotalHits(maki, { kind: 'ex' })).toBe(1)
    expect(getExSkillView(maki, [], { kind: 'ex' }, 5, '敌方')?.maxTargetHits).toBe(1)
    expect(resolveSkillMaxTotalHits(haruna, { kind: 'ex' })).toBeUndefined()
    expect(resolveSkillMaxTotalHits(haruna, { kind: 'public' })).toBe(1)

    // Gregorius P1: Maki EX rejects [choir x5, body, choir x1] (7 > 1) and allows [body] (1)
    const makiOver = validateTargetGroups(
      9,
      5,
      0,
      [{ targetId: 'gregorius_choir', count: 5 }, { targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }],
      { action: 'EX', interaction: 'attack', maxTotalHits: resolveSkillMaxTotalHits(maki, { kind: 'ex' }) },
    )
    expect(makiOver.valid).toBe(false)
    expect(makiOver.issues.some((i) => i.code === 'exceeds_skill_max_targets')).toBe(true)

    const makiSingle = validateTargetGroups(
      9,
      5,
      0,
      [{ targetId: 'gregorius_body' }],
      { action: 'EX', interaction: 'attack', maxTotalHits: resolveSkillMaxTotalHits(maki, { kind: 'ex' }) },
    )
    expect(makiSingle.valid).toBe(true)

    // Engine execution: Maki EX with >1 target is rejected as pending_selection (0 confirmed damage)
    const lanes = baselineLanes([maki])
    lanes[0].skills.push({
      eventId: 'maki_over_7',
      type: 'ex',
      name: maki.Skills.E.Name,
      startFrame: 60,
      studentId: maki.Id,
      targetId: -1,
      targetIds: [-1],
      targetGroups: [{ targetId: 'gregorius_choir', count: 5 }, { targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }],
      targetInteraction: 'attack',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
    })
    const sim = runSimulation({
      lanes,
      students: new Map([[maki.Id, maki]]),
      slotLevels: baselineSlots(lanes),
      bossId: 9,
      difficulty: 5,
      armorType: 'LightArmor',
      terrain: 2,
      maxFrame: 150,
      damage: makeDamageCfg([maki]),
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: {},
        perCastOverrides: [],
      },
    })
    const summary = summarizeDamage(sim.effectLedger, 150)
    expect(summary.expected).toBe(0)
    expect(summary.incompleteCount).toBe(1)

    // Import validation: tampered v8 payload giving Maki EX >1 target MUST be rejected
    const badMakiImport = preparePlanImport(
      {
        version: '8.0.0',
        data: {
          studentIds: [maki.Id, -1, -1, -1, -1, -1],
          deckOrder: [0],
          squadMode: 'normal',
          raidId: 9,
          env: { bossId: 9, difficulty: 5, armorType: 'LightArmor', terrain: 2 },
          nsScheduling: { enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual', 'manual', 'manual', 'manual'] },
          skills: [
            {
              eventId: 'maki_bad_import',
              frame: 60,
              casterSlot: 0,
              targetSlots: [-1],
              skillRef: { kind: 'ex' },
              triggerSource: 'manual',
              trigger: { source: 'manual' },
              targetGroups: [{ targetId: 'gregorius_choir', count: 5 }, { targetId: 'gregorius_body' }],
              targetInteraction: 'attack',
            },
          ],
          multiTarget: {
            startingPhaseIndex: 0,
            phaseTransitions: [],
            phaseDefaultFocus: {},
            perCastOverrides: [],
          },
        },
      },
      new Map([[maki.Id, maki]]),
      TEST_BOSSES,
    )
    expect('error' in badMakiImport).toBe(true)
  })

  it('UI MultiTargetGroupPicker renders "数据待核" badge for unknown-cap groups and omits count for unique targets', () => {
    const html = renderToStaticMarkup(
      createElement(MultiTargetGroupPicker, {
        bossId: 9,
        difficulty: 5,
        frame: 0,
        action: 'EX',
        interaction: 'attack',
        value: [
          { targetId: 'gregorius_choir', count: 5 },
          { targetId: 'gregorius_body' },
          { targetId: 'gregorius_choir', count: 1 },
        ],
        onChange: () => {},
      }),
    )
    expect(html).toContain('唱诗班')
    expect(html).toContain('额我略')
    expect(html).toContain('数据待核')
  })
})
