import { describe, expect, it } from 'vitest'
import { resolveAutoTarget, validatePerCastOverrides } from './autoTarget'
import type { PerCastTargetOverride } from './types'

describe('P1 auto-target resolution (AA & auto NS)', () => {
  it('auto-locks KAITEN P1 red ranger by stable internal unit ID when no focus or switch is configured (never pending or missing damage)', () => {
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

    expect(res).toMatchObject({
      status: 'resolved',
      phaseIndex: 0,
      targetId: 'kaiten_red',
      source: 'default_order',
      advanceAttackCycle: true,
      allowStateTrigger: true,
      includeInConfirmedDamage: true,
    })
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

  it('auto-locks the unique legal target under free targeting even if phase focus or switch point points elsewhere, while preserving manual overrides and multi-target skill restrictions', () => {
    // Geburah P1 AA has only 1 legal target (geburah_body_p1; icicle is AA-forbidden, heater is ally).
    // Even if phaseDefaultFocus or autoTargetSwitches points to another target, free targeting auto-locks unique legal.
    const focusElsewhere = resolveAutoTarget({
      bossId: 12,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      phaseDefaultFocus: { 0: 'geburah_icicle' },
    })
    expect(focusElsewhere).toMatchObject({
      status: 'resolved',
      phaseIndex: 0,
      targetId: 'geburah_body_p1',
      source: 'unique_legal',
      includeInConfirmedDamage: true,
    })

    const switchElsewhere = resolveAutoTarget({
      bossId: 4, // Hieronymus P1 INS: AA/NS attack only has hieronymus_body (purple relic forbids AA/NS)
      difficulty: 5,
      frame: 400,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'NS',
      interaction: 'attack',
      condition: 'free',
      autoTargetSwitches: [{ frame: 300, targetId: 'hieronymus_purple_relic' }],
    })
    expect(switchElsewhere).toMatchObject({
      status: 'resolved',
      phaseIndex: 0,
      targetId: 'hieronymus_body',
      source: 'unique_legal',
      includeInConfirmedDamage: true,
    })

    // Explicit manual per-cast override on a 1-target phase still takes precedence (valid -> per_cast_override, illegal -> override_target_illegal)
    const validManualOverride = resolveAutoTarget({
      bossId: 12,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      castId: 'aa_10000_f300',
      perCastOverride: {
        castId: 'aa_10000_f300',
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        frame: 300,
        phaseIndex: 0,
        groups: [{ targetId: 'geburah_body_p1' }],
      },
    })
    expect(validManualOverride).toMatchObject({
      status: 'resolved',
      targetId: 'geburah_body_p1',
      source: 'per_cast_override',
    })

    const illegalManualOverride = resolveAutoTarget({
      bossId: 12,
      difficulty: 5,
      frame: 300,
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      castId: 'aa_10000_f300',
      perCastOverride: {
        castId: 'aa_10000_f300',
        studentId: 10000,
        action: 'AA',
        interaction: 'attack',
        frame: 300,
        phaseIndex: 0,
        groups: [{ targetId: 'geburah_icicle', count: 1 }],
      },
    })
    expect(illegalManualOverride.status).toBe('pending_selection')
    if (illegalManualOverride.status === 'pending_selection') {
      expect(illegalManualOverride.reason).toBe('override_target_illegal')
    }

    // Multi-target phase (>1 legal AA targets, e.g. Hovercraft P2 ship + guidance) with switch pointing to AA-forbidden missile still enforces skill restriction
    const illegalMultiSwitch = resolveAutoTarget({
      bossId: 10,
      difficulty: 5,
      frame: 1000,
      startingPhaseIndex: 0,
      phaseTransitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      studentId: 10000,
      action: 'AA',
      interaction: 'attack',
      condition: 'free',
      autoTargetSwitches: [{ frame: 950, targetId: 'hovercraft_missile_1' }],
    })
    expect(illegalMultiSwitch.status).toBe('pending_selection')
    if (illegalMultiSwitch.status === 'pending_selection') {
      expect(illegalMultiSwitch.reason).toBe('focus_invalid_for_phase_or_skill')
    }
  })
})
