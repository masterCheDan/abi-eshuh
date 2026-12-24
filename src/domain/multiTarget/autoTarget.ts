/**
 * P1 · Normal Attack (AA) & Auto-NS Target Resolution (Step 1).
 *
 * Pure resolution functions that strictly enforce phase/faction/skill eligibility,
 * never substitute primary targets for missing spatial/HP conditions, never auto-select
 * unverified targets, and keep AA/ammo/reload/attack-count NS advancing when pending.
 */

import bossesJson from '../../data/bosses.min.json'
import type { BossData, BossUnitTarget } from '../../types/boss'
import type { SkillEffect, Student } from '../../types/student'
import { evaluateTargetEligibility, findTargetInPhase, listSelectableTargets } from './catalog'
import { resolvePhaseAtFrame } from './snapshotV8'
import type {
  AutoTargetContext,
  AutoTargetResolution,
  AutoTargetSwitchPoint,
  PerCastTargetOverride,
  PhaseTransitionEvent,
  SkillActionKind,
  SkillInteractionKind,
  TargetCatalogEntry,
  TargetFaction,
} from './types'

const AUTO_TARGET_BOSS_DB = bossesJson as unknown as Record<string, BossData>

function lookupBossData(bossId: number, bossData?: BossData | null): BossData | null {
  if (bossData) return bossData
  return (
    AUTO_TARGET_BOSS_DB[String(bossId)] ??
    Object.values(AUTO_TARGET_BOSS_DB).find((b) => b.Id === bossId) ??
    null
  )
}

/**
 * Resolves the real internal numeric unit ID for a catalog entry from `BossData`
 * (`BossUnitTarget.id`, `BossPhaseTarget.id`, or `BossDifficultyStats.id`).
 * Returns `null` when unavailable so callers fall back to explicit catalog order.
 */
export function resolveTargetInternalUnitId(
  entry: TargetCatalogEntry,
  bossId: number,
  difficulty: number,
  bossData?: BossData | null,
): number | null {
  const resolvedBoss = lookupBossData(bossId, bossData)
  const diffStats = resolvedBoss?.DifficultyStats?.[difficulty] ?? null
  if (!diffStats) return null

  const binding = entry.stats
  if (binding.source === 'boss_unit') {
    const units: readonly BossUnitTarget[] = diffStats.units ?? []
    let matched: BossUnitTarget | undefined
    if (binding.matchUnitIndex !== undefined) {
      matched = units[binding.matchUnitIndex]
    } else if (binding.matchUnitIdTensGroup !== undefined) {
      matched = units.find((u) => Math.floor((u.id % 1000) / 10) === binding.matchUnitIdTensGroup)
    } else if (binding.matchUnitIdSuffix !== undefined) {
      matched = units.find((u) => u.id % 100 === binding.matchUnitIdSuffix)
    }
    return typeof matched?.id === 'number' && Number.isFinite(matched.id) ? matched.id : null
  }

  if (binding.source === 'boss_phase') {
    const phaseStats = diffStats.phases?.[binding.bossPhaseIndex]
    return typeof phaseStats?.id === 'number' && Number.isFinite(phaseStats.id) ? phaseStats.id : null
  }

  if (binding.source === 'boss_primary') {
    return typeof diffStats.id === 'number' && Number.isFinite(diffStats.id) ? diffStats.id : null
  }

  return null
}

function pickBestDefaultEntry(
  entries: readonly TargetCatalogEntry[],
  bossId: number,
  difficulty: number,
  bossData?: BossData | null,
): { readonly entry: TargetCatalogEntry; readonly source: 'unique_legal' | 'primary_target' | 'default_order' } | null {
  if (entries.length === 0) return null
  if (entries.length === 1) {
    return { entry: entries[0], source: 'unique_legal' }
  }

  const pickByStableId = (pool: readonly TargetCatalogEntry[]): TargetCatalogEntry => {
    const indexed = pool.map((entry, catalogIndex) => ({
      entry,
      catalogIndex,
      unitId: resolveTargetInternalUnitId(entry, bossId, difficulty, bossData),
    }))
    indexed.sort((a, b) => {
      if (a.unitId !== null && b.unitId !== null && a.unitId !== b.unitId) {
        return a.unitId - b.unitId
      }
      if (a.unitId !== null && b.unitId === null) return -1
      if (a.unitId === null && b.unitId !== null) return 1
      return a.catalogIndex - b.catalogIndex
    })
    return indexed[0].entry
  }

  const primaries = entries.filter((e) => e.isPrimary)
  if (primaries.length > 0) {
    return { entry: pickByStableId(primaries), source: 'primary_target' }
  }

  return { entry: pickByStableId(entries), source: 'default_order' }
}

/**
 * Lists all confirmed legal direct-selectable targets for team-wide AA / free attack auto-NS
 * in the given boss/difficulty/phase.
 */
function effectTargetsEnemy(effect: SkillEffect): boolean {
  if (effect.Type === 'Damage' || effect.Type === 'DamageDebuff') return true
  const t = effect.Target
  if (t === 'Enemy') return true
  return Array.isArray(t) && t.includes('Enemy')
}

/**
 * Returns true if the student can automatically attack enemies during battle:
 * - All Main (STRIKER) students perform normal attacks (AA) and may also have auto NS/SS.
 * - Support (SPECIAL) students whose NS (P / G) or SS (EP) has enemy-targeting/damage effects.
 */
export function canStudentAutoAttackEnemy(student: Student): boolean {
  if (student.SquadType === 'Main') return true
  const autoEffects: SkillEffect[] = [
    ...(student.Skills?.P?.Effects ?? []),
    ...(student.Skills?.G?.Effects ?? []),
    ...(student.Skills?.EP?.Effects ?? []),
  ]
  return autoEffects.some(effectTargetsEnemy)
}

export function listTeamAutoTargetCandidates(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  options?: { readonly action?: 'AA' | 'NS'; readonly interaction?: SkillInteractionKind },
): readonly TargetCatalogEntry[] {
  const action = options?.action ?? 'AA'
  const interaction = options?.interaction ?? 'attack'
  return listSelectableTargets(bossId, difficulty, phaseIndex, {
    action,
    interaction,
    factions: defaultFactionsForInteraction(interaction),
    includeUnverifiedForManual: false,
    requireDirectSelectable: true,
  }).map((item) => item.entry)
}

/**
 * Resolves the automatic default target for a phase when the player has not chosen an explicit
 * starting target or switch point:
 * 1. Unique legal target (`unique_legal`)
 * 2. Legal primary boss target (`primary_target`)
 * 3. Stable internal unit ID ascending, falling back to explicit catalog order (`default_order`, e.g. KAITEN P1 red)
 */
export function resolvePhaseDefaultAutoTarget(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  options?: {
    readonly action?: 'AA' | 'NS'
    readonly interaction?: SkillInteractionKind
    readonly bossData?: BossData | null
  },
): {
  readonly entry: TargetCatalogEntry
  readonly source: 'unique_legal' | 'primary_target' | 'default_order'
  readonly legalEntries: readonly TargetCatalogEntry[]
} | null {
  const legalEntries = listTeamAutoTargetCandidates(bossId, difficulty, phaseIndex, options)
  const picked = pickBestDefaultEntry(legalEntries, bossId, difficulty, options?.bossData)
  if (!picked) return null
  return {
    entry: picked.entry,
    source: picked.source,
    legalEntries,
  }
}

/**
 * Returns the frame at which `phaseIndex` begins under `(startingPhaseIndex, phaseTransitions)`.
 * Switch points strictly earlier than this frame belong to a previous phase and are reset on transition.
 */
export function resolveActivePhaseStartFrame(
  startingPhaseIndex: number,
  phaseTransitions: readonly PhaseTransitionEvent[],
  phaseIndex: number,
): number {
  if (phaseIndex <= startingPhaseIndex) return 0
  const entered = phaseTransitions.find((tr) => tr.toPhaseIndex === phaseIndex)
  return entered ? entered.completeFrame : 0
}

/**
 * Finds the active switch point at `frame` within the current phase `(phaseStartFrame, frame]`.
 * When `studentId` is provided, matches only that student's switch points; when `studentId` is
 * `undefined`, matches only legacy team-wide switch points (`sw.studentId === undefined`).
 * Switch points strictly after `phaseStartFrame` take effect on their exact release frame
 * until the next switch point or phase transition. The phase starting target remains uniquely
 * authoritative at `phaseStartFrame` (frame 0 or any transition `completeFrame`).
 */
export function resolveActiveSwitchPointAtFrame(
  switches: readonly AutoTargetSwitchPoint[] | undefined,
  phaseStartFrame: number,
  frame: number,
  studentId?: number,
): AutoTargetSwitchPoint | null {
  if (!switches || switches.length === 0) return null
  let active: AutoTargetSwitchPoint | null = null
  for (const sw of switches) {
    if (studentId !== undefined ? sw.studentId !== studentId : sw.studentId !== undefined) continue
    if (sw.frame <= phaseStartFrame || sw.frame > frame) continue
    if (!active || sw.frame >= active.frame) {
      active = sw
    }
  }
  return active
}

export type AutoTargetSwitchValidationError =
  | { readonly code: 'invalid_frame' }
  | { readonly code: 'out_of_range'; readonly frame: number; readonly totalFrames: number }
  | { readonly code: 'duplicate_frame'; readonly frame: number; readonly studentId?: number }
  | { readonly code: 'phase_start_frame'; readonly frame: number; readonly phaseIndex: number }
  | { readonly code: 'single_target_phase'; readonly phaseIndex: number; readonly lockedTargetName: string }
  | { readonly code: 'illegal_target'; readonly phaseIndex: number; readonly targetId: string }

/**
 * Validates a single auto-target switch point before insertion/update:
 * - Non-negative safe integer frame within [0, totalFrames]
 * - Phase at `frame` must have >1 legal AA / free auto-NS / automatic SS targets (single-target phases auto-lock)
 * - Frame must NOT equal the active phase start frame (0 or a transition `completeFrame`)
 * - No duplicate (studentId, frame) pair — different students MAY switch on the same frame
 * - Target exists and is auto-selectable for AA / free auto-NS / automatic SS in the phase resolved at `frame`
 */
export function validateAutoTargetSwitchPoint(params: {
  readonly bossId: number
  readonly difficulty: number
  readonly totalFrames: number
  readonly startingPhaseIndex: number
  readonly phaseTransitions: readonly PhaseTransitionEvent[]
  readonly existingSwitches: readonly AutoTargetSwitchPoint[]
  readonly frame: number
  readonly targetId: string
  readonly studentId?: number
  readonly editingOriginalKey?: { readonly frame: number; readonly studentId?: number } | null
  readonly editingOriginalFrame?: number | null
}): AutoTargetSwitchValidationError | null {
  const { frame, targetId, studentId } = params
  if (!Number.isSafeInteger(frame) || frame < 0) {
    return { code: 'invalid_frame' }
  }
  const safeMax = Math.max(0, Math.round(params.totalFrames))
  if (frame > safeMax) {
    return { code: 'out_of_range', frame, totalFrames: safeMax }
  }
  const phaseIndex = resolvePhaseAtFrame(params.startingPhaseIndex, params.phaseTransitions, frame)
  const legalCandidates = listTeamAutoTargetCandidates(params.bossId, params.difficulty, phaseIndex)
  if (legalCandidates.length === 1) {
    return { code: 'single_target_phase', phaseIndex, lockedTargetName: legalCandidates[0].name }
  }
  const phaseStartFrame = resolveActivePhaseStartFrame(
    params.startingPhaseIndex,
    params.phaseTransitions,
    phaseIndex,
  )
  if (frame === phaseStartFrame) {
    return { code: 'phase_start_frame', frame, phaseIndex }
  }
  const origFrame = params.editingOriginalKey ? params.editingOriginalKey.frame : params.editingOriginalFrame
  const origStudentId = params.editingOriginalKey ? params.editingOriginalKey.studentId : studentId
  const hasDuplicate = params.existingSwitches.some(
    (sw) =>
      sw.frame === frame &&
      sw.studentId === studentId &&
      !(origFrame != null && sw.frame === origFrame && sw.studentId === origStudentId),
  )
  if (hasDuplicate) {
    return { code: 'duplicate_frame', frame, ...(studentId !== undefined ? { studentId } : {}) }
  }
  const entry = findTargetInPhase(params.bossId, params.difficulty, phaseIndex, targetId)
  if (!entry) {
    return { code: 'illegal_target', phaseIndex, targetId }
  }
  const elig = evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true })
  if (!elig.autoSelectable) {
    return { code: 'illegal_target', phaseIndex, targetId }
  }
  return null
}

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
 * Resolves the target for an AA or auto-NS attack at `context.frame` (release/cast time).
 *
 * Priority order:
 * 1. Confirmed forced directive (e.g. ConcentratedTarget / taunt) applicable to this action
 * 2. Explicit per-cast override (legacy compatibility; verified against castId, studentId, action, phase, eligibility)
 * 3. If condition is non-free (nearest / lowest_hp / highest_atk / random) and >1 legal candidate
 *    exists without condition evidence -> 'pending_selection' (NEVER falls back to primary target)
 * 4. Unique legal candidate in the phase (`unique_legal`: auto-locks immediately even if a phase focus
 *    or switch point points to another target)
 * 5. Active team-wide auto-target switch point in the current phase (`phaseStartFrame <= sw.frame <= frame`)
 * 6. Player-configured phase starting focus (`phaseDefaultFocus[phaseIndex]`, must be legal for this phase & action)
 * 7. Unambiguous legal primary target (`isPrimary: true`), else stable internal unit ID / catalog order
 *    (free AA and free auto-NS always lock a legal target and never stall on `ambiguous_candidates`)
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

  // 4. Unique legal candidate in the phase: auto-lock immediately (never pending even if a phase
  //    focus or switch point points elsewhere; forced directives and explicit overrides still take precedence above)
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

  // 5. Per-student active switch point within the current phase (reset on phase transition)
  const phaseStartFrame = resolveActivePhaseStartFrame(
    context.startingPhaseIndex,
    context.phaseTransitions,
    phaseIndex,
  )
  const studentActiveSwitch = resolveActiveSwitchPointAtFrame(
    context.autoTargetSwitches,
    phaseStartFrame,
    context.frame,
    context.studentId,
  )
  if (studentActiveSwitch) {
    if (candidateIds.includes(studentActiveSwitch.targetId)) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: studentActiveSwitch.targetId,
        source: 'auto_target_switch',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    return pending(phaseIndex, 'focus_invalid_for_phase_or_skill', candidateIds)
  }

  // 6. Per-student phase starting focus (overrides legacy team-wide config)
  const studentFocusTargetId = context.studentPhaseDefaultFocus?.[context.studentId]?.[phaseIndex]
  if (studentFocusTargetId !== undefined) {
    if (candidateIds.includes(studentFocusTargetId)) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: studentFocusTargetId,
        source: 'phase_focus',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    return pending(phaseIndex, 'focus_invalid_for_phase_or_skill', candidateIds)
  }

  // 7. Legacy team-wide active switch point (fallback when student has no personal switch or focus)
  const legacyActiveSwitch = resolveActiveSwitchPointAtFrame(
    context.autoTargetSwitches,
    phaseStartFrame,
    context.frame,
    undefined,
  )
  if (legacyActiveSwitch) {
    if (candidateIds.includes(legacyActiveSwitch.targetId)) {
      return {
        status: 'resolved',
        phaseIndex,
        targetId: legacyActiveSwitch.targetId,
        source: 'auto_target_switch',
        advanceAttackCycle: true,
        allowStateTrigger: true,
        includeInConfirmedDamage: true,
      }
    }
    return pending(phaseIndex, 'focus_invalid_for_phase_or_skill', candidateIds)
  }

  // 8. Legacy team-wide phase starting focus (fallback when student has no personal setting)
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

  // 9. Automatic default lock: primary boss -> stable internal unit ID / catalog order
  const defaultPick = pickBestDefaultEntry(
    autoLegalEntries.map((item) => item.entry),
    context.bossId,
    context.difficulty,
  )
  if (defaultPick) {
    return {
      status: 'resolved',
      phaseIndex,
      targetId: defaultPick.entry.id,
      source: defaultPick.source,
      advanceAttackCycle: true,
      allowStateTrigger: true,
      includeInConfirmedDamage: true,
    }
  }

  return pending(phaseIndex, 'no_legal_target', [])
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
