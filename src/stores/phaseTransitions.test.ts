import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baselineStudent } from '../engine/baseline/fixtures'
import { resolvePhaseAtFrame } from '../domain/multiTarget'
import type { Student } from '../types/student'
import { clearSpecialStateCalibrations, upsertSpecialStateCalibration } from '../components/timeline/bossMechanicsModel'
import { captureCurrentPlanRecord, createEmptyPlanRecord } from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'
import {
  getEffectivePhaseTransitions,
  isMultiPhaseBoss,
  removeBossPhaseTransition,
  setOilCrabPhaseTimingSynced,
  upsertBossPhaseTransition,
  validatePhaseTransitionList,
} from './phaseTransitions'
import { assignStudent } from './squadTimeline'
import { useBossStore } from './useBossStore'
import { useMultiTargetStore } from './useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from './useOilCrabStore'
import { usePlanHistoryStore, withHistorySuspended } from './usePlanHistoryStore'
import { usePlansStore } from './usePlansStore'
import { useTimelineStore } from './useTimelineStore'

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

describe('phaseTransitions unified orchestration', () => {
  const base = baselineStudent(900001)
  const s1: Student = {
    ...base,
    Skills: {
      ...base.Skills,
      E: {
        ...base.Skills.E,
        Effects: [{ Type: 'Damage', Target: 'Enemy', Scale: [500] }],
      },
    },
  }
  const students = new Map<number, Student>([[s1.Id, s1]])

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, students, { frameLimit: null })
    })
    useOilCrabStore.setState({ byDifficulty: {}, revision: 0 })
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

  it('classifies single-phase vs multi-phase bosses strictly by multiTarget catalog', () => {
    // Single-phase bosses (no invalid transition button)
    for (const singleId of [1, 4, 6, 11]) {
      expect(isMultiPhaseBoss(singleId, 5)).toBe(false)
    }
    // Multi-phase bosses (including Gregorius 9, Geburah 12, Yesod 13, Oil Crab 14, Nightmare 15)
    for (const multiId of [2, 3, 5, 7, 8, 9, 10, 12, 13, 14, 15]) {
      expect(isMultiPhaseBoss(multiId, 5)).toBe(true)
    }
  })

  it('strictly validates frame range [0, totalFrames] and forward order', () => {
    expect(
      validatePhaseTransitionList({
        bossId: 1,
        difficulty: 5,
        totalFrames: 5400,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      }),
    ).toEqual({ code: 'not_multi_phase' })

    expect(
      validatePhaseTransitionList({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: -1 }],
      }),
    ).toMatchObject({ code: 'invalid_frame' })

    expect(
      validatePhaseTransitionList({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 7201 }],
      }),
    ).toEqual({ code: 'out_of_range', frame: 7201, totalFrames: 7200 })

    expect(
      validatePhaseTransitionList({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 900.5 }],
      }),
    ).toMatchObject({ code: 'invalid_frame' })

    // Valid exact boundary & normal frame
    expect(
      validatePhaseTransitionList({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      }),
    ).toBeNull()
    expect(
      validatePhaseTransitionList({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 7200 }],
      }),
    ).toBeNull()
  })

  it('revalidates skills and perCastOverrides on transition modify/delete without silent target switching, and supports atomic undo/redo/v8/plan-switch', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const plan1Id = usePlansStore.getState().activePlanId!

    assignStudent(0, s1)
    useBossStore.getState().selectBoss(10) // Hovercraft (灾厄之狐)
    useBossStore.getState().selectDifficulty(5)

    // Add P2 transition at F900 (0:30)
    expect(
      upsertBossPhaseTransition({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 900,
      }),
    ).toBeNull()

    // Same-frame rule: F899 is P1, F900 is P2
    const transitionsAt900 = useMultiTargetStore.getState().config.phaseTransitions
    expect(resolvePhaseAtFrame(0, transitionsAt900, 899)).toBe(0)
    expect(resolvePhaseAtFrame(0, transitionsAt900, 900)).toBe(1)

    // Place a skill at F900 targeting P2 ship + a per-cast override at F900 (P2)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'ev-at-900',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 900,
      studentId: s1.Id,
      targetIds: [-1],
      targetGroups: [{ targetId: 'hovercraft_ship' }],
      targetInteraction: 'attack',
      targetSelectionStatus: 'resolved',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    useMultiTargetStore.getState().upsertPerCastOverride({
      castId: 'aa_900001_f900',
      studentId: s1.Id,
      action: 'AA',
      interaction: 'attack',
      frame: 900,
      phaseIndex: 1,
      groups: [{ targetId: 'hovercraft_ship' }],
    })

    // Modify P2 transition from F900 -> F1200: F900 skill & override are now in P1 -> invalidated
    expect(
      upsertBossPhaseTransition({
        bossId: 10,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1200,
      }),
    ).toBeNull()

    const skillAfterMove = useTimelineStore.getState().lanes[0].skills[0]
    expect(skillAfterMove.targetGroups).toBeUndefined()
    expect(skillAfterMove.targetSelectionStatus).toBe('pending_selection')
    // Per-cast override at F900 (phase 1) must be revalidated & removed
    expect(useMultiTargetStore.getState().config.perCastOverrides).toEqual([])

    // v8 capture must succeed cleanly after revalidation
    const capturedAt1200 = captureCurrentPlanRecord()
    expect(capturedAt1200.ok).toBe(true)

    // Undo restores F900 transition, valid P2 targetGroups, AND perCastOverride atomically
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 900 },
    ])
    expect(useTimelineStore.getState().lanes[0].skills[0].targetGroups).toEqual([
      { targetId: 'hovercraft_ship' },
    ])
    expect(useMultiTargetStore.getState().config.perCastOverrides).toHaveLength(1)

    // Redo re-applies F1200 and pending_selection
    expect(usePlanHistoryStore.getState().redo(students)).toBe(true)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 1200 },
    ])
    expect(useTimelineStore.getState().lanes[0].skills[0].targetSelectionStatus).toBe('pending_selection')

    // Plan switch isolates transitions and restores on switch back
    const plan2 = usePlansStore.getState().createPlan(students, '方案 2')
    expect(plan2).not.toBeNull()
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([])

    expect(usePlansStore.getState().switchPlan(plan1Id, students)).toBe(true)
    expect(useBossStore.getState().selectedBossId).toBe(10)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 1200 },
    ])

    // Deleting transition clears it cleanly
    removeBossPhaseTransition({ bossId: 10, difficulty: 5, toPhaseIndex: 1 })
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([])
  })

  it('syncs Oil Crab (Boss 14) p2Frame across useOilCrabStore, useMultiTargetStore, undo/redo, and preserves p2Frame when clearing special states', () => {
    useBossStore.getState().selectBoss(OIL_CRAB_BOSS_ID)
    useBossStore.getState().selectDifficulty(5)

    // Edit via unified transition API
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 2100,
      }),
    ).toBeNull()

    expect(useOilCrabStore.getState().getConfig(5).p2Frame).toBe(2100)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 2100 },
    ])
    expect(getEffectivePhaseTransitions(OIL_CRAB_BOSS_ID, 5).phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 2100 },
    ])

    // Edit via OilCrabPanel synced helper (with transitionStart)
    setOilCrabPhaseTimingSynced(5, 2280, 2100)
    expect(useOilCrabStore.getState().getConfig(5)).toMatchObject({
      transitionStart: 2100,
      p2Frame: 2280,
    })
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 2280 },
    ])

    // Clearing special states in BossMechanicsPopover must NOT wipe Oil Crab p2Frame
    upsertSpecialStateCalibration(OIL_CRAB_BOSS_ID, 5, {
      id: 'st-crab-1',
      kind: 'groggy',
      label: 'Test Groggy',
      startFrame: 2400,
      endFrame: 2700,
    })
    clearSpecialStateCalibrations(OIL_CRAB_BOSS_ID, 5)
    expect(useOilCrabStore.getState().getConfig(5).p2Frame).toBe(2280)

    // Undo reverts to 2100 in both stores
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useOilCrabStore.getState().getConfig(5).p2Frame).toBe(2100)
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([
      { toPhaseIndex: 1, completeFrame: 2100 },
    ])

    // Remove clears both stores
    removeBossPhaseTransition({ bossId: OIL_CRAB_BOSS_ID, difficulty: 5, toPhaseIndex: 1 })
    expect(useOilCrabStore.getState().getConfig(5).p2Frame).toBeUndefined()
    expect(useMultiTargetStore.getState().config.phaseTransitions).toEqual([])
  })

  it('shifts Oil Crab transitionStart to preserve duration when editing p2Frame, and rejects out-of-range start without silently clearing', () => {
    useBossStore.getState().selectBoss(OIL_CRAB_BOSS_ID)
    useBossStore.getState().selectDifficulty(5)

    // Existing transition: start=2100, p2=2280 (duration 180F)
    setOilCrabPhaseTimingSynced(5, 2280, 2100)
    expect(useOilCrabStore.getState().getConfig(5)).toMatchObject({
      transitionStart: 2100,
      p2Frame: 2280,
    })

    // Shift p2Frame later (2280 -> 2500): transitionStart shifts to 2320, preserving 180F duration
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 2500,
      }),
    ).toBeNull()
    expect(useOilCrabStore.getState().getConfig(5)).toMatchObject({
      transitionStart: 2320,
      p2Frame: 2500,
    })

    // Shift p2Frame earlier (2500 -> 1800): transitionStart shifts to 1620, preserving 180F duration
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1800,
      }),
    ).toBeNull()
    expect(useOilCrabStore.getState().getConfig(5)).toMatchObject({
      transitionStart: 1620,
      p2Frame: 1800,
    })

    // Shift p2Frame to 100 (< 180F duration => start would be -80 < 0): reject & preserve existing values
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 100,
      }),
    ).toEqual({
      code: 'transition_start_out_of_range',
      minCompleteFrame: 180,
      durationFrames: 180,
    })
    expect(useOilCrabStore.getState().getConfig(5)).toMatchObject({
      transitionStart: 1620,
      p2Frame: 1800,
    })
  })

  it('marks invalidated explicit Oil Crab crabTarget as pending_selection when crossing P1/P2 phase boundary and restores on undo', () => {
    assignStudent(0, s1)
    useBossStore.getState().selectBoss(OIL_CRAB_BOSS_ID)
    useBossStore.getState().selectDifficulty(5)

    // Set P2 at F1800
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1800,
      }),
    ).toBeNull()

    // Place P2-only 'steel' at F1800 and P1/P2 'belly' at F1800
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'crab-steel-1800',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 1800,
      studentId: s1.Id,
      targetIds: [-1],
      crabTarget: 'steel',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'crab-belly-1800',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 1800,
      studentId: s1.Id,
      targetIds: [-1],
      crabTarget: 'belly',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })

    // Move P2 later to F2100 => F1800 is now P1 => 'steel' invalidated & marked pending_selection; 'belly' stays valid
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 2100,
      }),
    ).toBeNull()
    const [steelAfter, bellyAfter] = useTimelineStore.getState().lanes[0].skills
    expect(steelAfter.crabTarget).toBeUndefined()
    expect(steelAfter.targetSelectionStatus).toBe('pending_selection')
    expect(bellyAfter.crabTarget).toBe('belly')

    // Undo restores p2Frame=1800 AND crabTarget='steel'
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useOilCrabStore.getState().getConfig(5).p2Frame).toBe(1800)
    expect(useTimelineStore.getState().lanes[0].skills[0].crabTarget).toBe('steel')

    // Place P1-only 'left' at F1600, then move P2 earlier to F1500 => F1600 is now P2 => 'left' marked pending_selection
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'crab-left-1600',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 1600,
      studentId: s1.Id,
      targetIds: [-1],
      crabTarget: 'left',
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    expect(
      upsertBossPhaseTransition({
        bossId: OIL_CRAB_BOSS_ID,
        difficulty: 5,
        totalFrames: 7200,
        toPhaseIndex: 1,
        completeFrame: 1500,
      }),
    ).toBeNull()
    const leftAfter = useTimelineStore.getState().lanes[0].skills[2]
    expect(leftAfter.crabTarget).toBeUndefined()
    expect(leftAfter.targetSelectionStatus).toBe('pending_selection')
  })
})
