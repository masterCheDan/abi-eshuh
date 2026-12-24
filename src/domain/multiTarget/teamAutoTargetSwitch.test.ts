import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import studentsJson from '../../data/students.min.json'
import bossesJson from '../../../public/data/bosses.min.json' with { type: 'json' }
import type { BossData } from '../../types/boss'
import type { Student, StudentDB } from '../../types/student'
import { defaultDamageConfig } from '../damage'
import { baselineLanes, baselineSlots } from '../../engine/baseline/fixtures'
import { runSimulation } from '../../engine/bridge'
import { filterDamageEntries, summarizeDamage } from '../../engine/system/damageSummary'
import { exportPlanSnapshot, preparePlanImport } from '../../utils/planTransfer'
import { decodeShareCode } from '../../utils/shareCode'
import * as v8 from '../../utils/shareCode/v8'
import { createEmptyPlanRecord } from '../../stores/currentPlan'
import { restorePlanCodeIntoStores } from '../../stores/planTransfer'
import { assignStudent, removeStudent } from '../../stores/squadTimeline'
import {
  removeBossPhaseTransition,
  upsertBossPhaseTransition,
} from '../../stores/phaseTransitions'
import { useBossStore } from '../../stores/useBossStore'
import {
  MULTI_TARGET_LS_KEY,
  sanitizeMultiTargetPlanConfig,
  useMultiTargetStore,
} from '../../stores/useMultiTargetStore'
import { usePlanHistoryStore, withHistorySuspended } from '../../stores/usePlanHistoryStore'
import { usePlansStore } from '../../stores/usePlansStore'
import {
  resolveAutoTarget,
  resolvePhaseDefaultAutoTarget,
  validateAutoTargetSwitchPoint,
} from './autoTarget'
import { validateSnapshotV8 } from './snapshotV8'
import type { MultiTargetTimelineSnapshotV8 } from './types'

const studentsDb = studentsJson as unknown as StudentDB
const bossesDb = bossesJson as unknown as Record<string, BossData>

function createMemoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => {
      data.clear()
    },
  }
}

describe('team-wide auto-target (AA & free auto-NS) starting target & switch points', () => {
  it('auto-locks single-target bosses, primary bosses, and no-body multi-mob phases by real unit ID with catalog-order fallback', () => {
    // Single legal target: Binah P1, Hovercraft P1, KAITEN P2, Geburah P1
    const binah = resolvePhaseDefaultAutoTarget(1, 5, 0)
    expect(binah?.legalEntries).toHaveLength(1)
    expect(binah?.entry.id).toBe('binah_body')
    expect(binah?.source).toBe('unique_legal')

    const hoverP1 = resolvePhaseDefaultAutoTarget(10, 5, 0)
    expect(hoverP1?.legalEntries).toHaveLength(1)
    expect(hoverP1?.entry.id).toBe('hovercraft_wakamo')
    expect(hoverP1?.source).toBe('unique_legal')

    const kaitenP2 = resolvePhaseDefaultAutoTarget(5, 5, 1)
    expect(kaitenP2?.legalEntries).toHaveLength(1)
    expect(kaitenP2?.entry.id).toBe('kaiten_mk0')
    expect(kaitenP2?.source).toBe('unique_legal')

    // Multi-target with primary boss: Hovercraft P2 -> ship (missiles excluded)
    const hoverP2 = resolvePhaseDefaultAutoTarget(10, 5, 1)
    expect(hoverP2?.legalEntries.map((e) => e.id)).toEqual(['hovercraft_ship', 'hovercraft_guidance'])
    expect(hoverP2?.entry.id).toBe('hovercraft_ship')
    expect(hoverP2?.source).toBe('primary_target')

    // No-body multi-mob phases: KAITEN P1 -> red, Chesed P1 -> AR automata, Nightmare P1 -> driver
    const kaitenP1 = resolvePhaseDefaultAutoTarget(5, 5, 0)
    expect(kaitenP1?.entry.id).toBe('kaiten_red')
    expect(kaitenP1?.source).toBe('default_order')

    const chesedP1 = resolvePhaseDefaultAutoTarget(2, 5, 0)
    expect(chesedP1?.entry.id).toBe('chesed_ar_automata')
    expect(chesedP1?.source).toBe('default_order')

    const nightmareP1 = resolvePhaseDefaultAutoTarget(15, 5, 0)
    expect(nightmareP1?.entry.id).toBe('nightmare_driver')
    expect(nightmareP1?.source).toBe('default_order')

    // When BossData lacks units, falls back cleanly to explicit stable catalog order (still kaiten_red)
    const kaitenWithoutUnits: BossData = {
      ...bossesDb['5'],
      DifficultyStats: (bossesDb['5'].DifficultyStats ?? []).map((entry) =>
        entry ? { ...entry, units: undefined } : null,
      ),
    }
    const fallbackKaiten = resolvePhaseDefaultAutoTarget(5, 5, 0, { bossData: kaitenWithoutUnits })
    expect(fallbackKaiten?.entry.id).toBe('kaiten_red')
    expect(fallbackKaiten?.source).toBe('default_order')
  })

  it('activates switch points on exact release frame, chains multiple points, and resets on phase transition', () => {
    const transitions = [{ toPhaseIndex: 1, completeFrame: 900 }] as const
    const switches = [
      { frame: 300, targetId: 'kaiten_yellow' },
      { frame: 600, targetId: 'kaiten_pink' },
    ] as const

    const query = (frame: number, action: 'AA' | 'NS' = 'AA') =>
      resolveAutoTarget({
        bossId: 5,
        difficulty: 5,
        frame,
        startingPhaseIndex: 0,
        phaseTransitions: transitions,
        studentId: 10000,
        action,
        interaction: 'attack',
        condition: 'free',
        autoTargetSwitches: switches,
      })

    // Before first switch: auto-locked to kaiten_red
    expect(query(299)).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'kaiten_red', source: 'default_order' })
    // Exact frame 300: switches immediately to kaiten_yellow
    expect(query(300)).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'kaiten_yellow', source: 'auto_target_switch' })
    expect(query(599)).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'kaiten_yellow', source: 'auto_target_switch' })
    // Exact frame 600: switches to kaiten_pink (applies equally to free auto-NS)
    expect(query(600, 'NS')).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'kaiten_pink', source: 'auto_target_switch' })
    expect(query(899)).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'kaiten_pink', source: 'auto_target_switch' })
    // Frame 900 (P2 transition): P1 switch points reset -> P2 unique target kaiten_mk0
    expect(query(900)).toMatchObject({ status: 'resolved', phaseIndex: 1, targetId: 'kaiten_mk0', source: 'unique_legal' })
    expect(query(1200, 'NS')).toMatchObject({ status: 'resolved', phaseIndex: 1, targetId: 'kaiten_mk0', source: 'unique_legal' })

    // Hovercraft: P2 pre-configured starting focus = guidance, then switch at F1200 -> ship
    const hoverQuery = (frame: number) =>
      resolveAutoTarget({
        bossId: 10,
        difficulty: 5,
        frame,
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        condition: 'free',
        phaseDefaultFocus: { 1: 'hovercraft_guidance' },
        autoTargetSwitches: [{ frame: 1200, targetId: 'hovercraft_ship' }],
      })

    expect(hoverQuery(899)).toMatchObject({ status: 'resolved', phaseIndex: 0, targetId: 'hovercraft_wakamo', source: 'unique_legal' })
    expect(hoverQuery(900)).toMatchObject({ status: 'resolved', phaseIndex: 1, targetId: 'hovercraft_guidance', source: 'phase_focus' })
    expect(hoverQuery(1199)).toMatchObject({ status: 'resolved', phaseIndex: 1, targetId: 'hovercraft_guidance', source: 'phase_focus' })
    expect(hoverQuery(1200)).toMatchObject({ status: 'resolved', phaseIndex: 1, targetId: 'hovercraft_ship', source: 'auto_target_switch' })
  })

  it('validates switch-point bounds, duplicate frames, cross-phase targets, and AA-forbidden targets', () => {
    const base = {
      bossId: 10,
      difficulty: 5,
      totalFrames: 7200,
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      existingSwitches: [{ frame: 1200, targetId: 'hovercraft_guidance' }],
    }

    expect(validateAutoTargetSwitchPoint({ ...base, frame: -1, targetId: 'hovercraft_wakamo' })).toEqual({
      code: 'invalid_frame',
    })
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 7201, targetId: 'hovercraft_ship' })).toEqual({
      code: 'out_of_range',
      frame: 7201,
      totalFrames: 7200,
    })
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 1200, targetId: 'hovercraft_ship' })).toEqual({
      code: 'duplicate_frame',
      frame: 1200,
    })
    // Editing the existing frame in place is allowed
    expect(
      validateAutoTargetSwitchPoint({
        ...base,
        frame: 1200,
        targetId: 'hovercraft_ship',
        editingOriginalFrame: 1200,
      }),
    ).toBeNull()
    // Same frame for DIFFERENT students is allowed; same frame for SAME student is rejected
    expect(
      validateAutoTargetSwitchPoint({
        ...base,
        existingSwitches: [{ frame: 1200, targetId: 'hovercraft_guidance', studentId: 10000 }],
        frame: 1200,
        targetId: 'hovercraft_ship',
        studentId: 10084,
      }),
    ).toBeNull()
    expect(
      validateAutoTargetSwitchPoint({
        ...base,
        existingSwitches: [{ frame: 1200, targetId: 'hovercraft_guidance', studentId: 10000 }],
        frame: 1200,
        targetId: 'hovercraft_ship',
        studentId: 10000,
      }),
    ).toEqual({
      code: 'duplicate_frame',
      frame: 1200,
      studentId: 10000,
    })

    // Single-target phase (Hovercraft P1 @ F300, KAITEN P2 @ F1200) is rejected
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 300, targetId: 'hovercraft_wakamo' })).toEqual({
      code: 'single_target_phase',
      phaseIndex: 0,
      lockedTargetName: '若藻（泳装）',
    })
    expect(
      validateAutoTargetSwitchPoint({
        bossId: 5,
        difficulty: 5,
        totalFrames: 5400,
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        existingSwitches: [],
        frame: 1200,
        targetId: 'kaiten_mk0',
      }),
    ).toEqual({
      code: 'single_target_phase',
      phaseIndex: 1,
      lockedTargetName: 'KAITEN FX 0型',
    })

    // Phase start frame (F0 in P1, or exact transition completeFrame F900 in P2) is rejected
    expect(
      validateAutoTargetSwitchPoint({
        bossId: 5,
        difficulty: 5,
        totalFrames: 5400,
        startingPhaseIndex: 0,
        phaseTransitions: [],
        existingSwitches: [],
        frame: 0,
        targetId: 'kaiten_red',
      }),
    ).toEqual({
      code: 'phase_start_frame',
      frame: 0,
      phaseIndex: 0,
    })
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 900, targetId: 'hovercraft_ship' })).toEqual({
      code: 'phase_start_frame',
      frame: 900,
      phaseIndex: 1,
    })

    // Cross-phase target (P1 Wakamo in multi-target P2 frame 1500) is rejected
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 1500, targetId: 'hovercraft_wakamo' })).toEqual({
      code: 'illegal_target',
      phaseIndex: 1,
      targetId: 'hovercraft_wakamo',
    })
    // AA-forbidden target (Hovercraft P2 missile) is rejected
    expect(validateAutoTargetSwitchPoint({ ...base, frame: 1500, targetId: 'hovercraft_missile_1' })).toEqual({
      code: 'illegal_target',
      phaseIndex: 1,
      targetId: 'hovercraft_missile_1',
    })

    // Domain-level guarantee: phase starting target stays uniquely authoritative at F0 and transition completeFrame
    // even if a raw switch point sits on the exact start frame
    expect(
      resolveAutoTarget({
        bossId: 5,
        difficulty: 5,
        frame: 100,
        startingPhaseIndex: 0,
        phaseTransitions: [],
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        condition: 'free',
        phaseDefaultFocus: { 0: 'kaiten_black' },
        autoTargetSwitches: [{ frame: 0, targetId: 'kaiten_red' }],
      }),
    ).toMatchObject({ status: 'resolved', targetId: 'kaiten_black', source: 'phase_focus' })

    expect(
      resolveAutoTarget({
        bossId: 10,
        difficulty: 5,
        frame: 900,
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        condition: 'free',
        phaseDefaultFocus: { 1: 'hovercraft_guidance' },
        autoTargetSwitches: [{ frame: 900, targetId: 'hovercraft_ship' }],
      }),
    ).toMatchObject({ status: 'resolved', targetId: 'hovercraft_guidance', source: 'phase_focus' })

    // Snapshot v8 validation also rejects duplicate switch frames, phase-start switch frames, & illegal switch targets
    const badSnap: MultiTargetTimelineSnapshotV8 = {
      version: 8,
      bossId: 10,
      difficulty: 5,
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      phaseDefaultFocus: {},
      autoTargetSwitches: [
        { frame: 1000, targetId: 'hovercraft_ship' },
        { frame: 1000, targetId: 'hovercraft_guidance' },
      ],
      perCastOverrides: [],
      events: [],
    }
    expect(validateSnapshotV8(badSnap).issues.some((i) => i.code === 'duplicate_auto_target_switch_frame')).toBe(true)

    const phaseStartSnap: MultiTargetTimelineSnapshotV8 = {
      ...badSnap,
      autoTargetSwitches: [{ frame: 900, targetId: 'hovercraft_ship' }],
    }
    expect(validateSnapshotV8(phaseStartSnap).issues.some((i) => i.code === 'auto_target_switch_at_phase_start')).toBe(true)

    const illegalSnap: MultiTargetTimelineSnapshotV8 = {
      ...badSnap,
      autoTargetSwitches: [{ frame: 1000, targetId: 'hovercraft_missile_1' }],
    }
    expect(validateSnapshotV8(illegalSnap).issues.some((i) => i.code === 'auto_target_switch_target_ineligible')).toBe(true)
  })

  it('produces real simulation AA & auto-NS damage across KAITEN auto-red -> switch points -> P2 transition with zero pending damage', () => {
    const aru = structuredClone(studentsDb['10000']) // 阿露: Explosion Striker with periodic damaging NS
    const students = new Map<number, Student>([[aru.Id, aru]])
    const lanes = baselineLanes([aru])
    const slots = baselineSlots(lanes)
    slots[0] = { ...slots[0], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 }

    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.syncBoss = true

    const nsScheduling = {
      enabled: true,
      ruleVersion: 2,
      nsModes: ['automatic' as const],
    }

    const res = runSimulation({
      lanes,
      students,
      slotLevels: slots,
      bossId: 5, // KAITEN
      difficulty: 5, // Insane
      armorType: 'LightArmor',
      terrain: 1, // Outdoor
      maxFrame: 2400,
      damage,
      nsScheduling,
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        phaseDefaultFocus: {},
        autoTargetSwitches: [
          { frame: 300, targetId: 'kaiten_yellow' },
          { frame: 600, targetId: 'kaiten_pink' },
        ],
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const aaEntries = res.normalAttackLedger ?? []
    expect(aaEntries.length).toBeGreaterThan(10)
    // Zero pending / incomplete AA entries
    expect(aaEntries.every((e) => e.damage?.status === 'estimated' && !e.damageIncompleteReason)).toBe(true)

    const before300 = aaEntries.filter((e) => e.frame < 300)
    const between300And600 = aaEntries.filter((e) => e.frame >= 300 && e.frame < 600)
    const between600And900 = aaEntries.filter((e) => e.frame >= 600 && e.frame < 900)
    const after900 = aaEntries.filter((e) => e.frame >= 900)

    expect(before300.length).toBeGreaterThan(0)
    expect(between300And600.length).toBeGreaterThan(0)
    expect(between600And900.length).toBeGreaterThan(0)
    expect(after900.length).toBeGreaterThan(0)

    // Exact target progression: auto-red -> yellow -> pink -> P2 mk0
    expect(before300.every((e) => e.targetCatalogId === 'kaiten_red' && e.lockedPhaseIndex === 0)).toBe(true)
    expect(between300And600.every((e) => e.targetCatalogId === 'kaiten_yellow' && e.lockedPhaseIndex === 0)).toBe(true)
    expect(between600And900.every((e) => e.targetCatalogId === 'kaiten_pink' && e.lockedPhaseIndex === 0)).toBe(true)
    expect(after900.every((e) => e.targetCatalogId === 'kaiten_mk0' && e.lockedPhaseIndex === 1)).toBe(true)

    // Real stat difference: kaiten_red has higher DEF (1332) & EVA (300) than kaiten_yellow (DEF 333, EVA 100)
    const redShot = before300[0].damage!
    const yellowShot = between300And600[0].damage!
    expect(redShot.status).toBe('estimated')
    expect(yellowShot.status).toBe('estimated')
    if (redShot.status === 'estimated' && yellowShot.status === 'estimated') {
      expect(yellowShot.factors.defense).toBeLessThan(redShot.factors.defense)
      expect(yellowShot.expected).toBeGreaterThan(redShot.expected)
    }

    // Automatic NS also resolves cleanly without pending_selection and follows the active switch/phase at release frame
    const nsDamageEntries = res.effectLedger.filter(
      (e) => (e.skillRef.kind === 'public' || e.skillRef.kind === 'gear_public') && e.effectType === 'Damage',
    )
    expect(nsDamageEntries.length).toBeGreaterThan(0)
    expect(nsDamageEntries.every((e) => e.damage?.status === 'estimated' && !e.damageIncompleteReason)).toBe(true)
    const nsInP2 = nsDamageEntries.filter((e) => e.lockedPhaseIndex === 1)
    expect(nsInP2.length).toBeGreaterThan(0)
    expect(nsInP2.every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // Damage summary reports zero incomplete entries and non-zero AA + skill damage
    const filtered = filterDamageEntries({
      skillEntries: res.effectLedger,
      normalAttackEntries: res.normalAttackLedger,
      scopeMode: 'all_with_aa',
      maxFrame: 2400,
    })
    const summary = summarizeDamage(filtered.entries, 2400)
    expect(summary.incompleteCount).toBe(0)
    expect(summary.normalAttackExpected).toBeGreaterThan(0)
    expect(summary.skillExpected).toBeGreaterThan(0)
  })

  it('respects Hovercraft P2 guidance switch transfer and keeps explicit manual EX ordered groups prioritized', () => {
    const mika = structuredClone(studentsDb['10059']) // 未花: Pierce (EX cost 6)
    const aru = structuredClone(studentsDb['10000'])
    const haruna = structuredClone(studentsDb['10002'])
    const himari = structuredClone(studentsDb['20020'])
    const squad = [mika, aru, haruna, himari]
    const students = new Map<number, Student>(squad.map((s) => [s.Id, s]))
    const lanes = baselineLanes(squad)
    const slots = baselineSlots(lanes)
    slots[0] = { ...slots[0], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 0 }

    // Explicit manual EX at F1000 targeting hovercraft_ship while team AA is switched to hovercraft_guidance
    lanes[0].skills.push({
      eventId: 'manual-mika-ex',
      type: 'ex',
      name: mika.Skills.E.Name,
      startFrame: 1000,
      studentId: mika.Id,
      targetIds: [-1],
      targetGroups: [{ targetId: 'hovercraft_ship' }],
      targetInteraction: 'attack',
      targetSelectionStatus: 'resolved',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })

    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.syncBoss = true

    const res = runSimulation({
      lanes,
      students,
      slotLevels: slots,
      bossId: 10, // Hovercraft
      difficulty: 5,
      armorType: 'HeavyArmor',
      terrain: 1,
      maxFrame: 1400,
      damage,
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
        phaseDefaultFocus: { 1: 'hovercraft_guidance' },
        autoTargetSwitches: [{ frame: 1200, targetId: 'hovercraft_ship' }],
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const aa = res.normalAttackLedger ?? []
    expect(aa.filter((e) => e.frame < 900).every((e) => e.targetCatalogId === 'hovercraft_wakamo')).toBe(true)
    const guidanceAa = aa.filter((e) => e.frame >= 900 && e.frame < 1200)
    expect(guidanceAa.length).toBeGreaterThan(0)
    expect(guidanceAa.every((e) => e.targetCatalogId === 'hovercraft_guidance' && e.transferredToTargetId === 'hovercraft_ship')).toBe(true)
    const shipAa = aa.filter((e) => e.frame >= 1200)
    expect(shipAa.length).toBeGreaterThan(0)
    expect(shipAa.every((e) => e.targetCatalogId === 'hovercraft_ship')).toBe(true)

    // Explicit manual EX at F1000 MUST still hit hovercraft_ship (not overridden by team AA focus on guidance)
    const exHits = res.effectLedger.filter((e) => e.issuerId === mika.Id && e.skillRef.kind === 'ex' && e.effectType === 'Damage')
    expect(exHits.length).toBeGreaterThan(0)
    expect(exHits.every((e) => e.targetCatalogId === 'hovercraft_ship')).toBe(true)
  })

  it('isolates per-student targets & same-frame switches across AA, automatic NS, real automatic offensive SS, and keeps pure healer automatic ally heal unaffected', () => {
    const aru = structuredClone(studentsDb['10000']) // STRIKER: AA + periodic auto NS
    const ssAttacker = structuredClone(studentsDb['10084']) // STRIKER: AA + real automatic offensive SS (rule: 'attack')
    const karin = structuredClone(studentsDb['20001']) // SPECIAL: auto-attacking offensive NS
    const serina = structuredClone(studentsDb['26003']) // SPECIAL: pure ally healer (automatic Heal NS)

    const squad = [aru, ssAttacker, karin, serina]
    const students = new Map<number, Student>(squad.map((s) => [s.Id, s]))
    const lanes = baselineLanes(squad)
    const slots = baselineSlots(lanes)
    slots[0] = { ...slots[0], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 }
    slots[1] = { ...slots[1], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 1 }
    slots[2] = { ...slots[2], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 }
    slots[3] = { ...slots[3], starLevel: 5, uniqueWeaponLevel: 0, gearLevel: 0 }

    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.syncBoss = true

    const nsScheduling = {
      enabled: true,
      ruleVersion: 2,
      nsModes: ['automatic' as const, 'manual' as const, 'automatic' as const, 'automatic' as const],
      nsTargets: [undefined, undefined, undefined, [aru.Id]],
    }

    const res = runSimulation({
      lanes,
      students,
      slotLevels: slots,
      bossId: 5, // KAITEN
      difficulty: 5, // Insane
      armorType: 'LightArmor',
      terrain: 1,
      maxFrame: 3000,
      damage,
      nsScheduling,
      multiTarget: {
        startingPhaseIndex: 0,
        phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 1500 }],
        phaseDefaultFocus: {},
        studentPhaseDefaultFocus: {
          [aru.Id]: { 0: 'kaiten_black' },
          [ssAttacker.Id]: { 0: 'kaiten_green' },
          [karin.Id]: { 0: 'kaiten_yellow' },
          // Even when a pure healer SPECIAL has an enemy starting target + switch point configured,
          // her automatic ally-healing NS must remain completely unaffected
          [serina.Id]: { 0: 'kaiten_pink' },
        },
        autoTargetSwitches: [
          // Same frame (F300), two different students switch to different targets independently
          { frame: 300, targetId: 'kaiten_pink', studentId: aru.Id },
          { frame: 300, targetId: 'kaiten_red', studentId: ssAttacker.Id },
          // Karin (SPECIAL) switches independently at F600 without affecting Strikers
          { frame: 600, targetId: 'kaiten_black', studentId: karin.Id },
          // Serina (pure healer SPECIAL) can also hold a switch point without affecting her ally heal
          { frame: 900, targetId: 'kaiten_green', studentId: serina.Id },
        ],
        perCastOverrides: [],
      },
    })

    expect(res.errors).toEqual([])
    const aa = res.normalAttackLedger ?? []

    // 1. Aru AA: kaiten_black (<300) -> kaiten_pink ([300, 1500)) -> kaiten_mk0 (>=1500)
    const aruAa = aa.filter((e) => e.issuerId === aru.Id)
    expect(aruAa.filter((e) => e.frame < 300).length).toBeGreaterThan(0)
    expect(aruAa.filter((e) => e.frame < 300).every((e) => e.targetCatalogId === 'kaiten_black')).toBe(true)
    expect(aruAa.filter((e) => e.frame >= 300 && e.frame < 1500).length).toBeGreaterThan(0)
    expect(aruAa.filter((e) => e.frame >= 300 && e.frame < 1500).every((e) => e.targetCatalogId === 'kaiten_pink')).toBe(true)
    expect(aruAa.filter((e) => e.frame >= 1500).every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // 2. 10084 AA: kaiten_green (<300) -> kaiten_red ([300, 1500)) -> kaiten_mk0 (>=1500)
    const ssAa = aa.filter((e) => e.issuerId === ssAttacker.Id)
    expect(ssAa.filter((e) => e.frame < 300).length).toBeGreaterThan(0)
    expect(ssAa.filter((e) => e.frame < 300).every((e) => e.targetCatalogId === 'kaiten_green')).toBe(true)
    expect(ssAa.filter((e) => e.frame >= 300 && e.frame < 1500).length).toBeGreaterThan(0)
    expect(ssAa.filter((e) => e.frame >= 300 && e.frame < 1500).every((e) => e.targetCatalogId === 'kaiten_red')).toBe(true)
    expect(ssAa.filter((e) => e.frame >= 1500).every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // 3. 10084 REAL automatic offensive SS (skillRef.kind === 'extra_passive') follows 10084's own target & never stalls pending
    const ssHits = res.effectLedger.filter(
      (e) => e.issuerId === ssAttacker.Id && e.skillRef.kind === 'extra_passive' && e.effectType === 'Damage',
    )
    expect(ssHits.length).toBeGreaterThan(5)
    expect(ssHits.every((e) => e.damage?.status === 'estimated' && !e.damageIncompleteReason)).toBe(true)
    const ssBefore300 = ssHits.filter((e) => e.frame < 300)
    const ssBetween300And1500 = ssHits.filter((e) => e.frame >= 300 && e.frame < 1500)
    const ssAfter1500 = ssHits.filter((e) => e.frame >= 1500)
    expect(ssBefore300.length).toBeGreaterThan(0)
    expect(ssBetween300And1500.length).toBeGreaterThan(0)
    expect(ssAfter1500.length).toBeGreaterThan(0)
    expect(ssBefore300.every((e) => e.targetCatalogId === 'kaiten_green')).toBe(true)
    expect(ssBetween300And1500.every((e) => e.targetCatalogId === 'kaiten_red')).toBe(true)
    expect(ssAfter1500.every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // 4. Aru automatic NS follows Aru's personal target (kaiten_pink in [300, 1500), kaiten_mk0 >= 1500)
    const aruNs = res.effectLedger.filter(
      (e) => e.issuerId === aru.Id && (e.skillRef.kind === 'public' || e.skillRef.kind === 'gear_public') && e.effectType === 'Damage',
    )
    const aruNsP1 = aruNs.filter((e) => e.lockedPhaseIndex === 0)
    const aruNsP2 = aruNs.filter((e) => e.lockedPhaseIndex === 1)
    expect(aruNsP1.length).toBeGreaterThan(0)
    expect(aruNsP2.length).toBeGreaterThan(0)
    expect(aruNs.every((e) => e.damage?.status === 'estimated' && !e.damageIncompleteReason)).toBe(true)
    expect(aruNsP1.every((e) => e.targetCatalogId === 'kaiten_pink')).toBe(true)
    expect(aruNsP2.every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // 5. Karin (SPECIAL) automatic NS follows Karin's own target independently (kaiten_black in [600, 1500), kaiten_mk0 >= 1500)
    const karinNs = res.effectLedger.filter(
      (e) => e.issuerId === karin.Id && (e.skillRef.kind === 'public' || e.skillRef.kind === 'gear_public') && e.effectType === 'Damage',
    )
    const karinNsP1 = karinNs.filter((e) => e.lockedPhaseIndex === 0)
    const karinNsP2 = karinNs.filter((e) => e.lockedPhaseIndex === 1)
    expect(karinNsP1.length).toBeGreaterThan(0)
    expect(karinNsP2.length).toBeGreaterThan(0)
    expect(karinNs.every((e) => e.damage?.status === 'estimated' && !e.damageIncompleteReason)).toBe(true)
    expect(karinNsP1.every((e) => e.targetCatalogId === 'kaiten_black')).toBe(true)
    expect(karinNsP2.every((e) => e.targetCatalogId === 'kaiten_mk0')).toBe(true)

    // 6. Serina (pure healer SPECIAL) automatic ally-healing NS still heals ally student and is untouched by her enemy target/switch config
    const serinaHeals = res.effectLedger.filter(
      (e) => e.issuerId === serina.Id && e.effectType === 'Heal',
    )
    expect(serinaHeals.length).toBeGreaterThan(0)
    expect(serinaHeals.every((e) => e.targetId === aru.Id && e.targetCatalogId === undefined)).toBe(true)
  })

  it('preserves legacy team-wide focus/switches for uncustomized students while allowing personal overrides', () => {
    const legacyCfg = {
      bossId: 5,
      difficulty: 5 as const,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      action: 'AA' as const,
      interaction: 'attack' as const,
      condition: 'free' as const,
      phaseDefaultFocus: { 0: 'kaiten_yellow' },
      studentPhaseDefaultFocus: { 10000: { 0: 'kaiten_black' } },
      autoTargetSwitches: [
        { frame: 300, targetId: 'kaiten_pink' }, // legacy team-wide switch
        { frame: 450, targetId: 'kaiten_green', studentId: 10000 }, // personal switch for 10000
      ],
    }

    // Student 10000 has personal focus (overrides legacy team focus & legacy team switch) + own switch at F450
    expect(resolveAutoTarget({ ...legacyCfg, studentId: 10000, frame: 100 })).toMatchObject({
      status: 'resolved',
      targetId: 'kaiten_black',
      source: 'phase_focus',
    })
    expect(resolveAutoTarget({ ...legacyCfg, studentId: 10000, frame: 350 })).toMatchObject({
      status: 'resolved',
      targetId: 'kaiten_black',
      source: 'phase_focus',
    })
    expect(resolveAutoTarget({ ...legacyCfg, studentId: 10000, frame: 450 })).toMatchObject({
      status: 'resolved',
      targetId: 'kaiten_green',
      source: 'auto_target_switch',
    })

    // Student 10084 has no personal setting -> inherits legacy team focus (<300) and legacy team switch (>=300)
    expect(resolveAutoTarget({ ...legacyCfg, studentId: 10084, frame: 100 })).toMatchObject({
      status: 'resolved',
      targetId: 'kaiten_yellow',
      source: 'phase_focus',
    })
    expect(resolveAutoTarget({ ...legacyCfg, studentId: 10084, frame: 350 })).toMatchObject({
      status: 'resolved',
      targetId: 'kaiten_pink',
      source: 'auto_target_switch',
    })
  })
})

describe('team auto-target switches across v8 share codes, legacy overrides, undo/redo, refresh, and plan switching', () => {
  const aru = structuredClone(studentsDb['10000'])
  const students = new Map<number, Student>([[aru.Id, aru]])

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, students, { frameLimit: null })
    })
    usePlansStore.setState({
      plans: [],
      activePlanId: null,
      hydrated: false,
      storageError: null,
    })
    usePlanHistoryStore.getState().resetHistory()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('round-trips autoTargetSwitches via v8, supports undo/redo, localStorage refresh, plan switch, and phase/difficulty pruning', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const plan1Id = usePlansStore.getState().activePlanId!

    assignStudent(0, aru)
    useBossStore.getState().selectBoss(10) // Hovercraft
    useBossStore.getState().selectDifficulty(5)

    // Pre-configure P2 starting target BEFORE P2 transition is set
    useMultiTargetStore.getState().setPhaseDefaultFocus(1, 'hovercraft_guidance')
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus).toEqual({ 1: 'hovercraft_guidance' })

    // Add P2 transition at F900 and switch point at F1200 -> hovercraft_ship
    expect(
      upsertBossPhaseTransition({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 900,
      }),
    ).toBeNull()
    useMultiTargetStore.getState().upsertAutoTargetSwitch({ frame: 1200, targetId: 'hovercraft_ship' })

    // New plan generates zero perCastOverrides
    expect(useMultiTargetStore.getState().config.perCastOverrides).toEqual([])

    // Verify localStorage refresh durability
    const storedRaw = localStorage.getItem(MULTI_TARGET_LS_KEY)
    expect(storedRaw).toBeTruthy()
    const reloaded = sanitizeMultiTargetPlanConfig(JSON.parse(storedRaw!))
    expect(reloaded.autoTargetSwitches).toEqual([{ frame: 1200, targetId: 'hovercraft_ship' }])
    expect(reloaded.phaseDefaultFocus).toEqual({ 1: 'hovercraft_guidance' })

    // Edit switch point in place (1200 -> 1350, hovercraft_ship -> hovercraft_guidance)
    useMultiTargetStore.getState().upsertAutoTargetSwitch(
      { frame: 1350, targetId: 'hovercraft_guidance' },
      1200,
    )
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1350, targetId: 'hovercraft_guidance' },
    ])

    // Undo restores 1200/hovercraft_ship; redo reapplies 1350/hovercraft_guidance
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1200, targetId: 'hovercraft_ship' },
    ])
    expect(usePlanHistoryStore.getState().redo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1350, targetId: 'hovercraft_guidance' },
    ])

    // Plan switch isolates switches and restores on switch back
    const plan2 = usePlansStore.getState().createPlan(students, '方案 2')
    expect(plan2).not.toBeNull()
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])
    expect(usePlansStore.getState().switchPlan(plan1Id, students)).toBe(true)
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1350, targetId: 'hovercraft_guidance' },
    ])

    // Moving P2 transition onto the exact switch frame (900 -> 1350) prunes the F1350 switch so P2 starting focus stays uniquely authoritative!
    expect(
      upsertBossPhaseTransition({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1350,
      }),
    ).toBeNull()
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])
    expect(useMultiTargetStore.getState().config.phaseDefaultFocus).toEqual({ 1: 'hovercraft_guidance' })

    // Undo restores both F900 transition and F1350 switch atomically
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1350, targetId: 'hovercraft_guidance' },
    ])

    // Moving P2 transition later (900 -> 1500) invalidates the P2 switch at F1350 (now P1) -> pruned cleanly!
    expect(
      upsertBossPhaseTransition({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1500,
      }),
    ).toBeNull()
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])

    // Undo restores both F900 transition and F1350 switch atomically
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 1350, targetId: 'hovercraft_guidance' },
    ])

    // Removing P2 transition also prunes P2 switch point at F1350
    removeBossPhaseTransition({ bossId: 10, difficulty: 5, toPhaseIndex: 1 })
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])

    // Difficulty pruning: Chesed INS (diff=5) has chesed_sweeper; switching to EX (diff=4) prunes sweeper switch & focus
    useBossStore.getState().selectBoss(2)
    useBossStore.getState().selectDifficulty(5)
    useMultiTargetStore.getState().setStudentPhaseDefaultFocus(aru.Id, 0, 'chesed_sweeper')
    useMultiTargetStore.getState().upsertAutoTargetSwitch({ frame: 300, targetId: 'chesed_sweeper', studentId: aru.Id })
    useBossStore.getState().selectDifficulty(4)
    expect(useMultiTargetStore.getState().config.studentPhaseDefaultFocus).toEqual({})
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])

    // Removing a student from squad cleans up their personal focus & switches, and Undo restores them atomically
    useBossStore.getState().selectBoss(5)
    useBossStore.getState().selectDifficulty(5)
    useMultiTargetStore.getState().setStudentPhaseDefaultFocus(aru.Id, 0, 'kaiten_black')
    useMultiTargetStore.getState().upsertAutoTargetSwitch({ frame: 300, targetId: 'kaiten_pink', studentId: aru.Id })
    removeStudent(0)
    expect(useMultiTargetStore.getState().config.studentPhaseDefaultFocus).toEqual({})
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([])
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.studentPhaseDefaultFocus).toEqual({ [aru.Id]: { 0: 'kaiten_black' } })
    expect(useMultiTargetStore.getState().config.autoTargetSwitches).toEqual([
      { frame: 300, targetId: 'kaiten_pink', studentId: aru.Id },
    ])
  })

  it('remains backward compatible with legacy v8 share codes containing perCastOverrides without sw, and clears overrides in one click', () => {
    const lanes = baselineLanes([aru])
    const slots = baselineSlots(lanes)

    // Legacy v8 payload without `autoTargetSwitches` (simulating an existing v8 share code with perCastOverrides)
    const legacyV8Code = v8.encode(
      lanes,
      5, // KAITEN
      5,
      'LightArmor',
      1,
      undefined,
      slots,
      5400,
      undefined,
      undefined,
      'normal',
      5,
      {
        startingPhaseIndex: 0,
        phaseTransitions: [],
        phaseDefaultFocus: { 0: 'kaiten_black' },
        perCastOverrides: [
          {
            castId: 'aa_10000_f300',
            studentId: aru.Id,
            action: 'AA',
            interaction: 'attack',
            frame: 300,
            phaseIndex: 0,
            groups: [{ targetId: 'kaiten_pink' }],
          },
        ],
      },
    )

    const decoded = decodeShareCode(legacyV8Code)
    expect(decoded?.version).toBe('8.0.0')
    const prepared = preparePlanImport(decoded!, students, bossesDb)
    if ('error' in prepared) throw new Error(prepared.error)
    expect(prepared.plan.multiTarget.autoTargetSwitches).toEqual([])
    expect(prepared.plan.multiTarget.phaseDefaultFocus).toEqual({ 0: 'kaiten_black' })
    expect(prepared.plan.multiTarget.perCastOverrides).toHaveLength(1)

    // Legacy override still takes priority over phaseDefaultFocus & switch points when bound cast matches
    const overridden = resolveAutoTarget({
      bossId: 5,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: aru.Id,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      phaseDefaultFocus: prepared.plan.multiTarget.phaseDefaultFocus,
      autoTargetSwitches: [{ frame: 300, targetId: 'kaiten_yellow' }],
      perCastOverride: prepared.plan.multiTarget.perCastOverrides[0],
      castId: 'aa_10000_f300',
    })
    expect(overridden).toMatchObject({ status: 'resolved', targetId: 'kaiten_pink', source: 'per_cast_override' })

    // Restoring into stores + one-click clear removes all legacy overrides cleanly
    const restored = restorePlanCodeIntoStores(legacyV8Code, students)
    expect('error' in restored).toBe(false)
    expect(useMultiTargetStore.getState().config.perCastOverrides).toHaveLength(1)
    useMultiTargetStore.getState().clearPerCastOverrides()
    expect(useMultiTargetStore.getState().config.perCastOverrides).toEqual([])

    // Re-exporting with per-student focus & switches produces clean v8 with zero perCastOverrides
    useMultiTargetStore.getState().setStudentPhaseDefaultFocus(aru.Id, 0, 'kaiten_green')
    useMultiTargetStore.getState().upsertAutoTargetSwitch({ frame: 300, targetId: 'kaiten_yellow', studentId: aru.Id })
    const exported = exportPlanSnapshot({
      lanes,
      slots,
      deckOrder: null,
      env: { bossId: 5, difficulty: 5, armorType: 'LightArmor', terrain: 1, maxFrame: 5400 },
      multiTarget: useMultiTargetStore.getState().config,
    })
    expect(exported.version).toBe('8.0.0')
    const reDecoded = decodeShareCode(exported.code)
    expect(reDecoded?.version).toBe('8.0.0')
    const rePrepared = preparePlanImport(reDecoded!, students, bossesDb)
    if ('error' in rePrepared) throw new Error(rePrepared.error)
    expect(rePrepared.plan.multiTarget.perCastOverrides).toEqual([])
    expect(rePrepared.plan.multiTarget.studentPhaseDefaultFocus).toEqual({ [aru.Id]: { 0: 'kaiten_green' } })
    expect(rePrepared.plan.multiTarget.autoTargetSwitches).toEqual([
      { frame: 300, targetId: 'kaiten_yellow', studentId: aru.Id },
    ])
  })
})
