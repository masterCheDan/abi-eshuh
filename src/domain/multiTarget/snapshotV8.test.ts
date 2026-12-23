import { describe, expect, it } from 'vitest'
import {
  countExpandedHits,
  expandTargetGroups,
  migrateLegacySnapshotToV8,
  resolvePhaseAtFrame,
  validatePhaseTransitions,
  validateSnapshotV8,
  validateTargetGroups,
} from './snapshotV8'
import type { MultiTargetTimelineSnapshotV8 } from './types'

describe('v8 snapshot, unmerged target groups, transitions, and legacy migration', () => {
  it('preserves unmerged segments [{唱诗班,5},{格里高利},{唱诗班,1}] and expands in exact player order', () => {
    const groups = [
      { targetId: 'gregorius_choir', count: 5 },
      { targetId: 'gregorius_body' },
      { targetId: 'gregorius_choir', count: 1 },
    ] as const

    const validation = validateTargetGroups(9, 5, 0, groups, { action: 'EX', interaction: 'attack' })
    expect(validation.valid).toBe(true)
    expect(validation.totalHits).toBe(7)
    expect(validation.hasUnverifiedCap).toBe(true)

    const expanded = expandTargetGroups(groups)
    expect(expanded).toHaveLength(7)
    expect(expanded.slice(0, 5).every((h) => h.targetId === 'gregorius_choir' && h.groupIndex === 0)).toBe(true)
    expect(expanded[5]).toMatchObject({ hitOrder: 5, groupIndex: 1, targetId: 'gregorius_body' })
    expect(expanded[6]).toMatchObject({ hitOrder: 6, groupIndex: 2, targetId: 'gregorius_choir' })
  })

  it('enforces 3+3 cap rule: rejects over known cap 5, allows 3+3=6 and >16 when cap is unknown, and guards unbounded array expansion', () => {
    // Perorodzilla INS (diff=5): unified minion known cap = 5 -> 3 + 3 = 6 MUST be rejected
    const knownCapReject = validateTargetGroups(
      6,
      5,
      0,
      [
        { targetId: 'perorodzilla_minion', count: 3 },
        { targetId: 'perorodzilla_minion', count: 3 },
      ],
      { action: 'EX', interaction: 'attack' },
    )
    expect(knownCapReject.valid).toBe(false)
    expect(knownCapReject.issues.some((i) => i.code === 'exceeds_known_cap')).toBe(true)

    // Gregorius choir has unknown cap -> 3 + 3 = 6 allowed with unverified_cap warning
    const unknownCapOk = validateTargetGroups(
      9,
      5,
      0,
      [
        { targetId: 'gregorius_choir', count: 3 },
        { targetId: 'gregorius_choir', count: 3 },
      ],
      { action: 'EX', interaction: 'attack' },
    )
    expect(unknownCapOk.valid).toBe(true)
    expect(unknownCapOk.totalHits).toBe(6)
    expect(unknownCapOk.hasUnverifiedCap).toBe(true)
    expect(unknownCapOk.issues.some((i) => i.code === 'unverified_cap')).toBe(true)

    // Group exceeding 16 units (e.g. 20) is allowed without expanding into legacy student slots
    const over16 = validateTargetGroups(
      9,
      5,
      1,
      [{ targetId: 'gregorius_choir_p2', count: 20 }],
      { action: 'EX', interaction: 'attack' },
    )
    expect(over16.valid).toBe(true)
    expect(over16.totalHits).toBe(20)

    // Huge unknown-cap positive integer validates & counts in O(1), while expandTargetGroups refuses unbounded allocation
    const hugeGroup = [{ targetId: 'gregorius_choir_p2', count: 1_000_000 }] as const
    expect(validateTargetGroups(9, 5, 1, hugeGroup, { action: 'EX', interaction: 'attack' }).valid).toBe(true)
    expect(countExpandedHits(hugeGroup)).toBe(1_000_000)
    expect(() => expandTargetGroups(hugeGroup)).toThrow(RangeError)
  })

  it('rejects single-target selecting 2, unique target with count, and zero/negative/decimal counts', () => {
    const singleTargetTwo = validateTargetGroups(
      9,
      5,
      0,
      [{ targetId: 'gregorius_choir', count: 2 }],
      { action: 'EX', interaction: 'attack', maxTotalHits: 1 },
    )
    expect(singleTargetTwo.valid).toBe(false)
    expect(singleTargetTwo.issues.some((i) => i.code === 'exceeds_skill_max_targets')).toBe(true)

    const uniqueWithCount = validateTargetGroups(
      9,
      5,
      0,
      [{ targetId: 'gregorius_body', count: 1 }],
      { action: 'EX', interaction: 'attack' },
    )
    expect(uniqueWithCount.valid).toBe(false)
    expect(uniqueWithCount.issues.some((i) => i.code === 'unique_target_count_forbidden')).toBe(true)

    for (const badCount of [0, -1, 1.5, Number.NaN]) {
      const res = validateTargetGroups(
        9,
        5,
        0,
        [{ targetId: 'gregorius_choir', count: badCount }],
        { action: 'EX', interaction: 'attack' },
      )
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.code === 'invalid_group_count')).toBe(true)
    }
  })

  it('rejects cross-phase and cross-battle targets (e.g. Hovercraft P2 rejects Swimsuit Wakamo and Goz)', () => {
    const crossPhase = validateTargetGroups(
      10,
      5,
      1,
      [{ targetId: 'hovercraft_wakamo' }],
      { action: 'EX', interaction: 'attack' },
    )
    expect(crossPhase.valid).toBe(false)
    expect(crossPhase.issues.some((i) => i.code === 'target_not_in_phase')).toBe(true)

    const crossBoss = validateTargetGroups(
      10,
      5,
      1,
      [{ targetId: 'goz_body_p1' }],
      { action: 'EX', interaction: 'attack' },
    )
    expect(crossBoss.valid).toBe(false)
    expect(crossBoss.issues.some((i) => i.code === 'target_not_in_phase')).toBe(true)

    // Hovercraft P2 consecutive missile 1 -> ship -> missile 2 is valid for EX
    const hovercraftSeq = validateTargetGroups(
      10,
      5,
      1,
      [
        { targetId: 'hovercraft_missile_1', count: 1 },
        { targetId: 'hovercraft_ship' },
        { targetId: 'hovercraft_missile_2', count: 1 },
      ],
      { action: 'EX', interaction: 'attack' },
    )
    expect(hovercraftSeq.valid).toBe(true)
    expect(hovercraftSeq.totalHits).toBe(3)
  })

  it('enforces strictly monotonic one-way phase transitions and same-frame completion priority', () => {
    expect(validatePhaseTransitions(2, 0, [{ toPhaseIndex: 1, completeFrame: 900 }])).toEqual([])

    // Returning to P1 is rejected
    const backwards = validatePhaseTransitions(2, 0, [
      { toPhaseIndex: 1, completeFrame: 900 },
      { toPhaseIndex: 0, completeFrame: 1200 },
    ])
    expect(backwards.some((i) => i.code === 'non_one_way_phase_transition')).toBe(true)

    // Non-increasing frame is rejected
    const nonMonotonic = validatePhaseTransitions(3, 0, [
      { toPhaseIndex: 1, completeFrame: 900 },
      { toPhaseIndex: 2, completeFrame: 900 },
    ])
    expect(nonMonotonic.some((i) => i.code === 'non_monotonic_transition_frame')).toBe(true)

    // Same-frame transition completes FIRST
    expect(resolvePhaseAtFrame(0, [{ toPhaseIndex: 1, completeFrame: 900 }], 899)).toBe(0)
    expect(resolvePhaseAtFrame(0, [{ toPhaseIndex: 1, completeFrame: 900 }], 900)).toBe(1)
  })

  it('migrates legacy v6/v7 snapshots without reading external transitions and rejects corrupted v8 data', () => {
    // 1. Legacy v6 Hovercraft with no transition recorded, valid bossPhaseIndex=1 -> starts at P2 + notice
    const hoverV6 = migrateLegacySnapshotToV8({
      sourceVersion: 6,
      bossId: 10,
      difficulty: 5,
      bossPhaseIndex: 1,
      events: [
        { eventId: 'ev1', studentId: 10000, action: 'EX', startFrame: 300, targetIds: [-1], targetSummonIds: ['sum_1'] },
      ],
    })
    expect(hoverV6.snapshot.startingPhaseIndex).toBe(1)
    expect(hoverV6.snapshot.phaseTransitions).toEqual([])
    expect(hoverV6.snapshot.events[0].groups).toEqual([{ targetId: 'hovercraft_ship' }])
    expect(hoverV6.preservedNonEnemyTargets['ev1'].summonTargetIds).toEqual(['sum_1'])
    expect(hoverV6.notices.some((n) => n.code === 'unrecorded_phase_transitions')).toBe(true)

    // 2. Legacy v7 Oil Crab explicit steel claw preserved
    const crabV7 = migrateLegacySnapshotToV8({
      sourceVersion: 7,
      bossId: 14,
      difficulty: 6,
      crabConfig: { p2Frame: 1200 },
      events: [
        { eventId: 'ev_steel', studentId: 10000, action: 'EX', startFrame: 1300, targetIds: [-1], crabTarget: 'steel' },
      ],
    })
    expect(crabV7.snapshot.phaseTransitions).toEqual([{ toPhaseIndex: 1, completeFrame: 1200 }])
    expect(crabV7.snapshot.events[0].groups).toEqual([{ targetId: 'oilcrab_steel_claw' }])
    expect(crabV7.snapshot.events[0].selectionStatus).toBe('resolved')

    // 3. Legacy KAITEN P1 placeholder -1 has no unique primary -> marked pending_selection & preserved
    const kaitenLegacy = migrateLegacySnapshotToV8({
      sourceVersion: 6,
      bossId: 5,
      difficulty: 5,
      bossPhaseIndex: 0,
      events: [
        { eventId: 'ev_k1', studentId: 10000, action: 'EX', startFrame: 200, targetIds: [-1, 10001] },
      ],
    })
    expect(kaitenLegacy.snapshot.events[0].selectionStatus).toBe('pending_selection')
    expect(kaitenLegacy.snapshot.events[0].groups).toBeUndefined()
    expect(kaitenLegacy.preservedNonEnemyTargets['ev_k1'].studentTargetIds).toEqual([10001])

    // 4. Corrupted v8 snapshot is rejected cleanly
    expect(validateSnapshotV8(null).valid).toBe(false)
    expect(validateSnapshotV8({ version: 7 }).valid).toBe(false)

    const validSnap: MultiTargetTimelineSnapshotV8 = {
      version: 8,
      bossId: 10,
      difficulty: 5,
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      phaseDefaultFocus: { 0: 'hovercraft_wakamo', 1: 'hovercraft_ship' },
      perCastOverrides: [
        {
          castId: 'ns_heal_turret_1020',
          studentId: 10025,
          action: 'NS',
          interaction: 'buff',
          frame: 1020,
          phaseIndex: 1,
          groups: [{ targetId: 'hovercraft_turret_right' }],
        },
      ],
      events: [
        { eventId: 'e1', studentId: 10000, action: 'EX', interaction: 'attack', startFrame: 890, groups: [{ targetId: 'hovercraft_wakamo' }] },
        { eventId: 'e2', studentId: 10001, action: 'EX', interaction: 'attack', startFrame: 900, groups: [{ targetId: 'hovercraft_ship' }] },
        // P0 regression: EX heal targeting ally turret must validate and round-trip cleanly
        { eventId: 'e3', studentId: 10025, action: 'EX', interaction: 'heal', startFrame: 960, groups: [{ targetId: 'hovercraft_turret_left' }] },
      ],
    }
    const roundTrip = JSON.parse(JSON.stringify(validSnap)) as MultiTargetTimelineSnapshotV8
    expect(validateSnapshotV8(roundTrip).valid).toBe(true)
    expect(roundTrip.events[2]).toMatchObject({
      action: 'EX',
      interaction: 'heal',
      groups: [{ targetId: 'hovercraft_turret_left' }],
    })

    // Override with illegal eligibility (AA attacking missile) or corrupted fields MUST be rejected
    const badOverrideSnap: MultiTargetTimelineSnapshotV8 = {
      ...validSnap,
      perCastOverrides: [
        {
          castId: 'aa_bad_missile',
          studentId: 10000,
          action: 'AA',
          interaction: 'attack',
          frame: 1050,
          phaseIndex: 1,
          groups: [{ targetId: 'hovercraft_missile_1', count: 1 }],
        },
      ],
    }
    const badOverrideRes = validateSnapshotV8(badOverrideSnap)
    expect(badOverrideRes.valid).toBe(false)
    expect(badOverrideRes.issues.some((i) => i.code === 'target_ineligible')).toBe(true)
  })
})
