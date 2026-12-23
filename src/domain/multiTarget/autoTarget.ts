/**
 * P1 · Normal Attack (AA) & Auto-NS Target Resolution (Step 1).
 *
 * Pure resolution functions that strictly enforce phase/faction/skill eligibility,
 * never substitute primary targets for missing spatial/HP conditions, never auto-select
 * unverified targets, and keep AA/ammo/reload/attack-count NS advancing when pending.
 */

import { evaluateTargetEligibility, findTargetInPhase, listSelectableTargets } from './catalog'
import { resolvePhaseAtFrame } from './snapshotV8'
import type {
  AutoTargetContext,
  AutoTargetResolution,
  PerCastTargetOverride,
  PhaseTransitionEvent,
  SkillActionKind,
  SkillInteractionKind,
  TargetFaction,
} from './types'

function defaultFactionsForInteraction(interaction: SkillInteractionKind): readonly TargetFaction[] {
  if (interaction === 'heal' || interaction === 'shield' || interaction === 'buff') {
    return ['ally', 'device']
  }
  return ['enemy', 'device']
}

function pending(
  phaseIndex: number,
  reason: Extract<AutoTargetResolution, { status: 'pending_selection' }>['reason'],
  candidateTargetIds: readonly string[],
): AutoTargetResolution {
  return {
    status: 'pending_selection',
    phaseIndex,
    reason,
    candidateTargetIds,
    advanceAttackCycle: true,
    allowStateTrigger: false,
    includeInConfirmedDamage: false,
  }
}

/**
 * Resolves the target for an AA or auto-NS attack at `context.frame`.
 *
 * Priority order:
 * 1. Confirmed forced directive (e.g. ConcentratedTarget / taunt) applicable to this action
 * 2. Explicit per-cast override (verified against castId, studentId, action, phase, eligibility)
 * 3. If condition is non-free (nearest / lowest_hp / highest_atk / random) and >1 legal candidate
 *    exists without condition evidence -> 'pending_selection' (NEVER falls back to primary target)
 * 4. Player-configured phase default focus (must be legal for this phase & action)
 * 5. Unique legal candidate in the phase
 * 6. Unambiguous primary target (`isPrimary: true`) when condition is 'free'
 * 7. Otherwise -> 'pending_selection' (advances attack cycle, blocks unconfirmed state triggers,
 *    excludes damage from confirmed totals)
 */
export function resolveAutoTarget(context: AutoTargetContext): AutoTargetResolution {
  const phaseIndex = resolvePhaseAtFrame(
    context.startingPhaseIndex,
    context.phaseTransitions,
    context.frame,
  )

  // Only confirmed 'allowed' targets are eligible for automatic selection;
  // 'unverified' targets are NEVER auto-selected.
  const autoLegalEntries = listSelectableTargets(
    context.bossId,
    context.difficulty,
    phaseIndex,
    {
      action: context.action,
      interaction: context.interaction,
      factions: defaultFactionsForInteraction(context.interaction),
      includeUnverifiedForManual: false,
      requireDirectSelectable: true,
    },
  )

  const candidateIds = autoLegalEntries.map((item) => item.entry.id)

  if (candidateIds.length === 0) {
    return pending(phaseIndex, 'no_legal_target', [])
  }

  // 1. Confirmed forced directive (e.g., taunt / ConcentratedTarget)
  if (
    context.forcedDirective &&
    context.forcedDirective.applicableActions.includes(context.action)
  ) {
    const forcedId = context.forcedDirective.targetId
    if (candidateIds.includes(forcedId)) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: forcedId,
        source: 'forced_rule',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
  }

  // 2. Explicit per-cast override (must strictly match bound castId / student / action / phase)
  if (context.perCastOverride) {
    const ov = context.perCastOverride
    const bindingMatches =
      (context.castId === undefined || ov.castId === context.castId) &&
      ov.studentId === context.studentId &&
      ov.action === context.action &&
      ov.phaseIndex === phaseIndex &&
      ov.frame === context.frame

    if (!bindingMatches) {
      return pending(phaseIndex, 'override_binding_mismatch', candidateIds)
    }

    const firstGroup = ov.groups[0]
    if (!firstGroup) {
      return pending(phaseIndex, 'override_target_illegal', candidateIds)
    }

    const entry = findTargetInPhase(context.bossId, context.difficulty, phaseIndex, firstGroup.targetId)
    if (!entry) {
      return pending(phaseIndex, 'override_target_illegal', candidateIds)
    }

    const elig = evaluateTargetEligibility(entry, context.action, context.interaction, {
      requireDirectSelectable: true,
    })
    if (!elig.manualSelectable) {
      return pending(phaseIndex, 'override_target_illegal', candidateIds)
    }

    return {
      status: 'resolved',
      phaseIndex,
      targetId: entry.id,
      source: 'per_cast_override',
      advanceAttackCycle: true,
      allowStateTrigger: true,
      includeInConfirmedDamage: true,
    }
  }

  // 3. Non-free conditions (nearest / lowest_hp / highest_atk / random)
  if (context.condition !== 'free') {
    if (candidateIds.length === 1) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: candidateIds[0],
        source: 'unique_legal',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    if (
      context.conditionResolvedTargetId !== undefined &&
      candidateIds.includes(context.conditionResolvedTargetId)
    ) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: context.conditionResolvedTargetId,
        source: 'condition_evidence',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    // Never fall back to phaseDefaultFocus or primary_target when spatial/HP/stat evidence is absent or illegal
    return pending(phaseIndex, 'missing_condition_data', candidateIds)
  }

  // 4. Player-configured phase default focus
  const focusTargetId = context.phaseDefaultFocus?.[phaseIndex]
  if (focusTargetId !== undefined) {
    if (candidateIds.includes(focusTargetId)) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: focusTargetId,
        source: 'phase_focus',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    return pending(phaseIndex, 'focus_invalid_for_phase_or_skill', candidateIds)
  }

  // 5. Unique legal candidate
  if (candidateIds.length === 1) {
    return {
      status: 'resolved',
      phaseIndex,
      targetId: candidateIds[0],
      source: 'unique_legal',
      advanceAttackCycle: true,
      allowStateTrigger: true,
      includeInConfirmedDamage: true,
    }
  }

  // 6. Unambiguous primary target (free targeting only)
  const primaries = autoLegalEntries.filter((item) => item.entry.isPrimary)
  if (primaries.length === 1) {
    return {
      status: 'resolved',
      phaseIndex,
      targetId: primaries[0].entry.id,
      source: 'primary_target',
      advanceAttackCycle: true,
      allowStateTrigger: true,
      includeInConfirmedDamage: true,
    }
  }

  // 7. Ambiguous candidates (e.g. KAITEN P1 5 rangers without focus)
  return pending(phaseIndex, 'ambiguous_candidates', candidateIds)
}

export interface TimelineAttackIdentity {
  readonly castId: string
  readonly studentId: number
  readonly action: SkillActionKind
  readonly frame: number
}

export interface OverrideBindingCheck {
  readonly override: PerCastTargetOverride
  readonly valid: boolean
  readonly reason?: 'missing_cast' | 'student_or_action_mismatch' | 'frame_drifted' | 'phase_changed'
}

/**
 * Validates per-cast overrides after timeline edits/re-ordering.
 * Ensures an override is NEVER silently shifted onto a different attack instance.
 */
export function validatePerCastOverrides(
  overrides: readonly PerCastTargetOverride[],
  attacks: readonly TimelineAttackIdentity[],
  startingPhaseIndex: number,
  phaseTransitions: readonly PhaseTransitionEvent[],
): readonly OverrideBindingCheck[] {
  const byCastId = new Map<string, TimelineAttackIdentity>()
  for (const atk of attacks) {
    byCastId.set(atk.castId, atk)
  }

  return overrides.map((override) => {
    const bound = byCastId.get(override.castId)
    if (!bound) {
      return { override, valid: false, reason: 'missing_cast' }
    }
    if (bound.studentId !== override.studentId || bound.action !== override.action) {
      return { override, valid: false, reason: 'student_or_action_mismatch' }
    }
    if (bound.frame !== override.frame) {
      return { override, valid: false, reason: 'frame_drifted' }
    }
    const phaseNow = resolvePhaseAtFrame(startingPhaseIndex, phaseTransitions, bound.frame)
    if (phaseNow !== override.phaseIndex) {
      return { override, valid: false, reason: 'phase_changed' }
    }
    return { override, valid: true }
  })
}
