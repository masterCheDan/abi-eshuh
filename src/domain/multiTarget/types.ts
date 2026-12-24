/**
 * Multi-target domain contracts (Step 1).
 *
 * Pure domain types shared by the 15-boss / 118-difficulty target catalog,
 * v8 snapshot & migration validators, cast-time target locking & damage attribution,
 * auto-target resolution (AA / auto NS), and sub-unit stat/eligibility checks.
 */

import type { BossArmorType, BossDifficulty } from '../../types/boss'
import type { CrabConfig, CrabPart } from '../oilCrab'

export type RaidDifficulty = BossDifficulty

export type TargetFaction = 'enemy' | 'ally' | 'device'

/**
 * How a target can be selected or hit:
 * - 'direct': directly selectable by single-target or AoE skills (subject to skill eligibility).
 * - 'aoe_only': cannot be directly targeted, only hit by area effects.
 * - 'non_targetable': cannot be targeted by student skills (e.g. Yesod support drone, Binah missiles).
 */
export type TargetSelectionMode = 'direct' | 'aoe_only' | 'non_targetable'

export type SkillActionKind = 'EX' | 'NS' | 'SS' | 'AA'

export type SkillInteractionKind = 'attack' | 'heal' | 'shield' | 'buff' | 'cc'

export type EligibilityStatus = 'allowed' | 'forbidden' | 'unverified'

export type EvidenceStatus = 'confirmed' | 'unverified' | 'candidate'

export interface TargetSkillEligibility {
  /** Per action kind eligibility (EX / NS / SS / AA). */
  readonly actions: Readonly<Record<SkillActionKind, EligibilityStatus>>
  /** Per interaction kind eligibility (attack / heal / shield / cc). */
  readonly interactions: Readonly<Record<SkillInteractionKind, EligibilityStatus>>
  /** Optional note explaining special constraints (e.g., Lunatic red relic EX-only). */
  readonly note?: string
  /** Source evidence or reference summary. */
  readonly evidence: string
}

export type TargetCapRule =
  | {
      readonly kind: 'unique'
      readonly maxOnScreen: 1
      readonly evidence: string
    }
  | {
      readonly kind: 'known'
      readonly maxOnScreen: number
      /**
       * Optional shared cap group ID within the same phase.
       * Example: Perorodzilla normal + shiny Peroro share total cap 4 / 5 / 6.
       */
      readonly sharedCapGroupId?: string
      readonly sharedCapMax?: number
      readonly evidence: string
    }
  | {
      readonly kind: 'unknown'
      /** Known witnessed lower bound (never used to truncate user input). */
      readonly witnessedLowerBound?: number
      readonly evidence: string
    }

/**
 * Explicit binding to existing verified stat sources.
 * Never fabricates missing numbers: if an enemy/device lacks verified stats in
 * `bosses.min.json` or `oilCrabData.ts`, it MUST use `source: 'missing'`.
 */
export type TargetStatsBinding =
  | {
      readonly source: 'boss_primary'
      readonly armorTypeOverride?: BossArmorType
      readonly evidence: string
    }
  | {
      readonly source: 'boss_phase'
      /** 0-based index into `BossDifficultyStats.phases`. */
      readonly bossPhaseIndex: number
      readonly armorTypeOverride?: BossArmorType
      readonly evidence: string
    }
  | {
      readonly source: 'boss_unit'
      /** Matches a unit in `BossDifficultyStats.units` by `id % 100`. */
      readonly matchUnitIdSuffix?: number
      /** Matches a unit in `BossDifficultyStats.units` by `Math.floor((id % 1000) / 10)`. */
      readonly matchUnitIdTensGroup?: number
      /** Matches a unit in `BossDifficultyStats.units` by 0-based `EnemyList` index. */
      readonly matchUnitIndex?: number
      readonly armorTypeOverride?: BossArmorType
      readonly evidence: string
    }
  | {
      readonly source: 'oil_crab_part'
      readonly part: CrabPart
      readonly phase: 1 | 2
      readonly evidence: string
    }
  | {
      readonly source: 'fixed_verified'
      readonly armorType?: BossArmorType
      /** Explicit confirmed numeric stats (e.g. confirmed 0 defense, distinct from missing). */
      readonly defense?: number
      readonly evasion?: number
      readonly criticalResistance?: number
      readonly criticalDamageResistance?: number
      readonly evidence: string
    }
  | {
      readonly source: 'missing'
      readonly armorType?: BossArmorType
      readonly missingFields: readonly ('armorType' | 'defense' | 'evasion' | 'criticalResistance' | 'criticalDamageResistance')[]
      readonly evidence: string
    }

export type PropagationEffectCategory =
  | 'damage_transfer'
  | 'shared_hp'
  | 'stat_debuff_copy'
  | 'dot_damage'
  | 'buff_sync'
  | 'phase_debuff_clear'

export type PropagationDirection = 'one_way' | 'bidirectional' | 'pool' | 'phase_boundary'

export interface PropagationRule {
  readonly id: string
  readonly category: PropagationEffectCategory
  /** Source targetId (or '*' for all targets in phase). */
  readonly sourceTargetId: string
  /** Receiver targetId (or shared pool ID when category === 'shared_hp'). */
  readonly receiverTargetId: string
  readonly direction: PropagationDirection
  /** Damage transfer ratio (e.g. 1.0 = 100%) when category is 'damage_transfer'. */
  readonly ratio?: number
  /** Shared HP pool identifier when category is 'shared_hp'. */
  readonly sharedHpPoolId?: string
  /** Explicit clear condition (e.g. phase transition). */
  readonly clearCondition?: string
  readonly status: EvidenceStatus
  readonly evidence: string
}

export interface TargetCatalogEntry {
  /** Stable target ID within a boss battle (e.g. 'hovercraft_wakamo', 'gregorius_choir'). */
  readonly id: string
  /** Display name in Chinese matching local boss data / terminology. */
  readonly name: string
  readonly faction: TargetFaction
  readonly selectionMode: TargetSelectionMode
  /** True if this entry is the unambiguous primary boss target in its phase. */
  readonly isPrimary?: boolean
  readonly cap: TargetCapRule
  readonly eligibility: TargetSkillEligibility
  readonly stats: TargetStatsBinding
  /** Optional shared HP pool ID if this target shares HP with other targets in the phase. */
  readonly sharedHpPoolId?: string
  /** Optional difficulty/mechanic note (e.g. CC duration, hit-count destroy threshold). */
  readonly mechanicNote?: string
}

export interface BossPhaseDefinition {
  /** 0-based phase index (0 = P1, 1 = P2, ...). */
  readonly phaseIndex: number
  readonly code: string
  readonly name: string
  readonly targets: readonly TargetCatalogEntry[]
  readonly propagationRules: readonly PropagationRule[]
}

export interface BossDifficultyTargetCatalog {
  readonly bossId: number
  readonly pathName: string
  readonly bossName: string
  readonly difficulty: RaidDifficulty
  readonly phases: readonly BossPhaseDefinition[]
  /** Optional battle-level mechanic notes (e.g. Oil Crab drum stack counts N-EX=1, INS=3, T/L=5). */
  readonly battleNotes?: readonly string[]
}

/* ============================================================================
 * P0 · Share Code v8 & Local Snapshot Contracts
 * ============================================================================ */

/**
 * One segment in an ordered target selection list.
 * Same targetId in separate segments is preserved without merging or reordering:
 * e.g. [{ targetId: 'gregorius_choir', count: 5 }, { targetId: 'gregorius_body' }, { targetId: 'gregorius_choir', count: 1 }]
 */
export interface TargetGroupEntry {
  readonly targetId: string
  /**
   * Required positive integer for multi-unit targets (`kind: 'known' | 'unknown'`).
   * Must be omitted for unique targets (`kind: 'unique'`).
   */
  readonly count?: number
}

/** Monotonic one-way phase transition completed at `completeFrame`. */
export interface PhaseTransitionEvent {
  /** Destination 0-based phase index (strictly greater than previous phase). */
  readonly toPhaseIndex: number
  /** Frame at which the transition finishes; casts at `frame >= completeFrame` belong to `toPhaseIndex`. */
  readonly completeFrame: number
}

/**
 * An auto-target (AA / free auto-NS / automatic offensive SS) switch point at a specific release frame.
 * Bound to a specific student (`studentId > 0`); takes effect at `frame` (strictly after phase start)
 * until that student's next switch point in the same phase or until a phase transition resets to
 * that student's new-phase starting target.
 * `studentId` is omitted only for legacy team-wide switch points imported from older v8 plans.
 */
export interface AutoTargetSwitchPoint {
  /** Release frame (30fps, non-negative integer) at which the target switch takes effect. */
  readonly frame: number
  /** Target catalog entry ID (must be legal for the active phase at `frame`). */
  readonly targetId: string
  /** Owning student ID (omitted only for legacy team-wide switch points). */
  readonly studentId?: number
}

/** Per-student per-phase primary attack target map: studentId -> (phaseIndex -> targetId). */
export type StudentPhaseDefaultFocusMap = Readonly<Record<number, Readonly<Record<number, string>>>>

export interface PerCastTargetOverride {
  /** Stable attack/event ID bound to a specific cast; never silently re-bound on reorder. */
  readonly castId: string
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  readonly frame: number
  readonly phaseIndex: number
  readonly groups: readonly TargetGroupEntry[]
}

export interface SkillEventTargetsV8 {
  readonly eventId: string
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  /** Optional multi-interaction list for mixed skills (e.g. Koharu EX: ['attack', 'heal']). */
  readonly interactions?: readonly SkillInteractionKind[]
  readonly startFrame: number
  /** Ordered unmerged target groups; omitted or empty when pending manual selection. */
  readonly groups?: readonly TargetGroupEntry[]
  /** Explicit pending state when legacy import or auto-resolution cannot determine a unique legal target. */
  readonly selectionStatus?: 'resolved' | 'pending_selection'
  readonly selectionReason?: string
  /** Optional per-shot splash coverage indices (Haruna NY EX: 5 shots, 0-based expanded target indices). */
  readonly shotSplashIndices?: readonly (readonly number[])[]
}

export interface MultiTargetTimelineSnapshotV8 {
  readonly version: 8
  readonly bossId: number
  readonly difficulty: RaidDifficulty
  readonly startingPhaseIndex: number
  /** Strictly increasing frames and strictly increasing one-way `toPhaseIndex`. */
  readonly phaseTransitions: readonly PhaseTransitionEvent[]
  /** Legacy team-wide default focus targetId per 0-based phase index (fallback when student has no personal focus). */
  readonly phaseDefaultFocus: Readonly<Record<number, string>>
  /** Per-student phase starting primary attack target: studentId -> (phaseIndex -> targetId). */
  readonly studentPhaseDefaultFocus?: StudentPhaseDefaultFocusMap
  /** Per-student (and legacy team-wide) auto-target switch points, unique per (studentId, frame). */
  readonly autoTargetSwitches?: readonly AutoTargetSwitchPoint[]
  /** Per-cast manual overrides for AA / auto-NS (legacy compatibility; new plans do not generate). */
  readonly perCastOverrides: readonly PerCastTargetOverride[]
  /** Oil Crab specific config (when bossId === 14). */
  readonly crabConfig?: CrabConfig
  /** Ordered skill events referencing stable eventId and unmerged target groups. */
  readonly events: readonly SkillEventTargetsV8[]
}

export interface ValidationIssue {
  readonly code: string
  readonly severity: 'error' | 'warning'
  readonly message: string
  readonly path?: string
}

export interface TargetGroupValidationResult {
  readonly valid: boolean
  readonly issues: readonly ValidationIssue[]
  readonly totalHits: number
  /** True when at least one selected group has an unknown cap ("数据待核"). */
  readonly hasUnverifiedCap: boolean
  /** True when at least one selected target has unverified skill eligibility (manual trial allowed). */
  readonly hasUnverifiedEligibility: boolean
}

export interface SnapshotValidationResult {
  readonly valid: boolean
  readonly issues: readonly ValidationIssue[]
}

export interface ExpandedTargetHit {
  /** 0-based hit order across the entire cast. */
  readonly hitOrder: number
  /** 0-based index of the originating TargetGroupEntry. */
  readonly groupIndex: number
  /** 0-based occurrence index within that segment. */
  readonly indexInGroup: number
  readonly targetId: string
}

export interface LegacySkillEventInput {
  readonly eventId?: string
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction?: SkillInteractionKind
  readonly startFrame: number
  /** Legacy targetIds (-1 = enemy placeholder, >0 = studentId). */
  readonly targetIds?: readonly number[]
  /** Legacy summon target IDs / refs preserved untouched. */
  readonly targetSummonIds?: readonly string[]
  /** Legacy v7 explicit Oil Crab part. */
  readonly crabTarget?: CrabPart
}

export interface LegacyImportMigrationInput {
  readonly sourceVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7
  readonly bossId: number
  readonly difficulty: RaidDifficulty
  readonly bossPhaseIndex?: number
  readonly crabConfig?: CrabConfig
  readonly events: readonly LegacySkillEventInput[]
}

export interface LegacyImportMigrationResult {
  readonly snapshot: MultiTargetTimelineSnapshotV8
  /** Preserved non-enemy student/summon bindings by eventId. */
  readonly preservedNonEnemyTargets: Readonly<Record<string, {
    readonly studentTargetIds: readonly number[]
    readonly summonTargetIds: readonly string[]
  }>>
  readonly notices: readonly ValidationIssue[]
}

/* ============================================================================
 * P0 · Cast-Time Target Lock & Damage Attribution Contracts
 * ============================================================================ */

export interface LockedTransferTarget {
  readonly receiverTargetId: string
  readonly ratio: number
  readonly ruleId: string
}

export interface LockedHitTarget {
  readonly hitOrder: number
  readonly groupIndex: number
  readonly indexInGroup: number
  readonly targetId: string
  /** Phase-scoped entity instance key isolating entities across phases. */
  readonly entityKey: string
  readonly sharedHpPoolId?: string
  readonly transfers: readonly LockedTransferTarget[]
  readonly statResolution: StatResolutionResult
  readonly eligibilityStatus: EligibilityStatus
}

export interface CastTargetLock {
  readonly eventId: string
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  readonly castFrame: number
  /** Phase locked at castFrame (after same-frame transitions & clears). */
  readonly lockedPhaseIndex: number
  readonly targets: readonly LockedHitTarget[]
}

export interface ActiveDebuffRecord {
  readonly debuffId: string
  readonly targetEntityKey: string
  readonly appliedFrame: number
  readonly expiresFrame: number
  readonly clearedAtPhaseTransition?: boolean
}

export interface PendingDotInstance {
  readonly dotId: string
  readonly sourceEventId: string
  readonly studentId: number
  readonly appliedFrame: number
  readonly lockedPhaseIndex: number
  readonly targetId: string
  readonly targetEntityKey: string
  /** Exact hit count recorded at application; subsequent hits do not shrink or expand it. */
  readonly hitCountAtApplication: number
  readonly tickFrames: readonly number[]
}

export interface PerHitDamageInput {
  readonly hitOrder: number
  /** Direct damage computed for this hit (null when stats/eligibility prevent confirmed computation). */
  readonly directDamage: number | null
  /** True when the damage could not be confirmed due to missing stats or unverified eligibility. */
  readonly unverifiedReason?: string
}

export interface HitAttributionRecord {
  readonly hitOrder: number
  readonly targetId: string
  readonly entityKey: string
  readonly confirmed: boolean
  readonly directDamage: number
  readonly transferredDamages: readonly {
    readonly receiverTargetId: string
    readonly amount: number
    readonly ruleId: string
  }[]
  /** Final HP-deduction target (shared HP pool ID if pooled, transfer receiver if transferred, else targetId). */
  readonly finalHpTargetId: string
  readonly unverifiedReason?: string
}

export interface DamageAttributionSummary {
  readonly eventId: string
  readonly lockedPhaseIndex: number
  readonly hits: readonly HitAttributionRecord[]
  readonly confirmedDirectTotal: number
  readonly confirmedTransferredTotal: number
  readonly unverifiedDirectCount: number
  readonly unverifiedTransferredCount: number
  /** Final HP deducted per HP pool / target ID, deduplicated per hit on shared HP pools. */
  readonly hpDeductionByTarget: Readonly<Record<string, number>>
  readonly totalIncomplete: boolean
}

/* ============================================================================
 * P1 · Auto-Target Resolution (AA & Auto NS) Contracts
 * ============================================================================ */

export type AutoTargetConditionKind =
  | 'free'
  | 'forced_rule'
  | 'nearest'
  | 'lowest_hp'
  | 'highest_atk'
  | 'random'

export interface ForcedTargetDirective {
  readonly targetId: string
  readonly ruleId: string
  readonly evidence: string
  /** Action kinds this forced directive applies to. */
  readonly applicableActions: readonly SkillActionKind[]
}

export interface AutoTargetContext {
  readonly bossId: number
  readonly difficulty: RaidDifficulty
  readonly frame: number
  readonly startingPhaseIndex: number
  readonly phaseTransitions: readonly PhaseTransitionEvent[]
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  readonly condition: AutoTargetConditionKind
  /**
   * Concrete verified target ID resolved from spatial/HP/stat evidence for non-free conditions
   * (nearest / lowest_hp / highest_atk / random). Must be a legal candidate in the current phase;
   * if omitted or illegal, non-free targeting remains 'pending_selection' and never falls back
   * to phaseDefaultFocus or primary_target.
   */
  readonly conditionResolvedTargetId?: string
  readonly forcedDirective?: ForcedTargetDirective
  /** Legacy team-wide phase starting focus (fallback when student has no personal setting). */
  readonly phaseDefaultFocus?: Readonly<Record<number, string>>
  /** Per-student phase starting primary attack target: studentId -> (phaseIndex -> targetId). */
  readonly studentPhaseDefaultFocus?: StudentPhaseDefaultFocusMap
  /** Per-student (and legacy team-wide) auto-target switch points (reset on phase transition). */
  readonly autoTargetSwitches?: readonly AutoTargetSwitchPoint[]
  readonly perCastOverride?: PerCastTargetOverride
  /** Expected castId of this attack instance to verify override binding. */
  readonly castId?: string
}

export type AutoTargetResolution =
  | {
      readonly status: 'resolved'
      readonly phaseIndex: number
      readonly targetId: string
      readonly source:
        | 'forced_rule'
        | 'per_cast_override'
        | 'condition_evidence'
        | 'auto_target_switch'
        | 'phase_focus'
        | 'unique_legal'
        | 'primary_target'
        | 'default_order'
      readonly advanceAttackCycle: true
      readonly allowStateTrigger: true
      readonly includeInConfirmedDamage: true
    }
  | {
      readonly status: 'pending_selection'
      readonly phaseIndex: number
      readonly reason:
        | 'ambiguous_candidates'
        | 'missing_condition_data'
        | 'focus_invalid_for_phase_or_skill'
        | 'override_binding_mismatch'
        | 'override_target_illegal'
        | 'no_legal_target'
      readonly candidateTargetIds: readonly string[]
      /** AA / ammo / reload / attack-count NS still advance normally. */
      readonly advanceAttackCycle: true
      /** Unknown target must not trigger unconfirmed target states or hit counters. */
      readonly allowStateTrigger: false
      /** Related damage is excluded from confirmed total until resolved. */
      readonly includeInConfirmedDamage: false
    }

/* ============================================================================
 * P1 · Sub-unit Stats & Device Eligibility Resolution Contracts
 * ============================================================================ */

export interface ResolvedTargetStats {
  readonly armorType?: BossArmorType
  readonly defense?: number
  readonly evasion?: number
  readonly criticalResistance?: number
  readonly criticalDamageResistance?: number
  readonly maxHp?: number
  readonly level?: number
}

export interface StatResolutionResult {
  readonly status: 'complete' | 'partial' | 'missing'
  readonly stats: ResolvedTargetStats
  /** Explicitly lists fields that are missing (never defaulted to 0 or inherited from boss body). */
  readonly missingFields: readonly string[]
  readonly source: TargetStatsBinding['source']
  readonly evidence: string
}

export interface EligibilityCheckResult {
  readonly status: EligibilityStatus
  /** True when user can select (allowed, or unverified manual trial). False when forbidden. */
  readonly manualSelectable: boolean
  /** True ONLY when status === 'allowed'. Unverified targets are never auto-selected. */
  readonly autoSelectable: boolean
  readonly reason?: string
}
