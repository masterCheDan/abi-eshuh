import { describe, expect, it } from 'vitest'
import { resolveAutoTarget, validatePerCastOverrides } from './autoTarget'
import type { PerCastTargetOverride } from './types'

describe('P1 auto-target resolution (AA & auto NS)', () => {
  it('returns pending_selection for KAITEN P1 5 rangers with no focus while advancing attack cycle and blocking unconfirmed state triggers', () => {
    const res = resolveAutoTarget({
      bossId: 5,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
    })

    expect(res.status).toBe('pending_selection')
    if (res.status === 'pending_selection') {
      expect(res.reason).toBe('ambiguous_candidates')
      expect(res.candidateTargetIds).toHaveLength(5)
      expect(res.advanceAttackCycle).toBe(true)
      expect(res.allowStateTrigger).toBe(false)
      expect(res.includeInConfirmedDamage).toBe(false)
    }
  })

  it('uses phase default focus when valid, and flags focus_invalid_for_phase_or_skill when focus becomes illegal', () => {
    // Valid focus on KAITEN P1
    const ok = resolveAutoTarget({
      bossId: 5,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      phaseDefaultFocus: { 0: 'kaiten_red' },
    })
    expect(ok).toMatchObject({ status: 'resolved', targetId: 'kaiten_red', source: 'phase_focus' })

    // Invalid focus: Hovercraft P2 missile is forbidden for AA
    const invalidFocus = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      phaseDefaultFocus: { 1: 'hovercraft_missile_1' },
    })
    expect(invalidFocus.status).toBe('pending_selection')
    if (invalidFocus.status === 'pending_selection') {
      expect(invalidFocus.reason).toBe('focus_invalid_for_phase_or_skill')
      expect(invalidFocus.candidateTargetIds).not.toContain('hovercraft_missile_1')
    }
  })

  it('excludes AA-forbidden missiles and icicles, and never substitutes primary target when nearest/lowest_hp lacks data', () => {
    // Hovercraft P2 AA free targeting: excludes all 3 missiles, resolves primary ship
    const freeP2 = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 1,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
    })
    expect(freeP2).toMatchObject({ status: 'resolved', targetId: 'hovercraft_ship', source: 'primary_target' })

    // Hovercraft P2 AA with condition='nearest' and >1 legal AA enemy (ship + guidance)
    // Even if phaseDefaultFocus is set, missing concrete conditionResolvedTargetId MUST stay pending_selection
    const nearestNoData = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 1,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'nearest',
      phaseDefaultFocus: { 1: 'hovercraft_ship' },
    })
    expect(nearestNoData.status).toBe('pending_selection')
    if (nearestNoData.status === 'pending_selection') {
      expect(nearestNoData.reason).toBe('missing_condition_data')
      expect(nearestNoData.candidateTargetIds).toEqual(['hovercraft_ship', 'hovercraft_guidance'])
    }

    // With concrete verified legal candidate ID -> resolves via condition_evidence
    const nearestResolved = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 1,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'nearest',
      phaseDefaultFocus: { 1: 'hovercraft_ship' },
      conditionResolvedTargetId: 'hovercraft_guidance',
    })
    expect(nearestResolved).toMatchObject({
      status: 'resolved',
      targetId: 'hovercraft_guidance',
      source: 'condition_evidence',
    })

    // With illegal conditionResolvedTargetId (e.g. AA-forbidden missile) -> remains pending_selection
    const nearestIllegal = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 1,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'nearest',
      phaseDefaultFocus: { 1: 'hovercraft_ship' },
      conditionResolvedTargetId: 'hovercraft_missile_1',
    })
    expect(nearestIllegal.status).toBe('pending_selection')
    if (nearestIllegal.status === 'pending_selection') {
      expect(nearestIllegal.reason).toBe('missing_condition_data')
    }
  })

  it('validates per-cast override bindings after timeline re-order so overrides never shift onto another attack', () => {
    const overrides: PerCastTargetOverride[] = [
      {
        castId: 'aa_10000_f300',
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        frame: 300,
        phaseIndex: 0,
        groups: [{ targetId: 'kaiten_red' }],
      },
      {
        castId: 'aa_10000_f600',
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        frame: 600,
        phaseIndex: 0,
        groups: [{ targetId: 'kaiten_pink' }],
      },
    ]

    const checks = validatePerCastOverrides(
      overrides,
      [
        // First attack stayed at frame 300
        { castId: 'aa_10000_f300', studentId: 10000, action: 'AA', frame: 300 },
        // Second attack drifted to frame 645 after re-order
        { castId: 'aa_10000_f600', studentId: 10000, action: 'AA', frame: 645 },
      ],
      0,
      [],
    )

    expect(checks[0].valid).toBe(true)
    expect(checks[1].valid).toBe(false)
    expect(checks[1].reason).toBe('frame_drifted')

    // Passing a mismatched override into resolveAutoTarget returns override_binding_mismatch
    const mismatch = resolveAutoTarget({
      bossId: 5,
      difficulty: 5,
      frame: 645,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      castId: 'aa_10000_f600',
      perCastOverride: overrides[1],
    })
    expect(mismatch.status).toBe('pending_selection')
    if (mismatch.status === 'pending_selection') {
      expect(mismatch.reason).toBe('override_binding_mismatch')
    }
  })

  it('prioritizes confirmed forced rules (e.g. taunt / ConcentratedTarget) over phase focus when applicable', () => {
    const res = resolveAutoTarget({
      bossId: 5,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      phaseDefaultFocus: { 0: 'kaiten_red' },
      forcedDirective: {
        targetId: 'kaiten_green',
        ruleId: 'concentrated_target_test',
        evidence: '已确认集火状态',
        applicableActions: ['AA', 'NS'],
      },
    })
    expect(res).toMatchObject({ status: 'resolved', targetId: 'kaiten_green', source: 'forced_rule' })
  })
})
