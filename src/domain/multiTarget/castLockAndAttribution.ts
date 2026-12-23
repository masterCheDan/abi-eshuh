/**
 * P0 · Cast-Time Target Lock, Phase-Boundary Debuff Isolation,
 * DoT Hit-Count Locking, and Damage Attribution (Step 1).
 */

import type { BossData } from '../../types/boss'
import {
  evaluateTargetEligibility,
  findTargetInPhase,
  getPropagationRules,
  resolveTargetStats,
} from './catalog'
import { DEFAULT_MAX_EXPAND_HITS, expandTargetGroups, resolvePhaseAtFrame } from './snapshotV8'
import type {
  ActiveDebuffRecord,
  CastTargetLock,
  DamageAttributionSummary,
  HitAttributionRecord,
  LockedHitTarget,
  LockedTransferTarget,
  PendingDotInstance,
  PerHitDamageInput,
  PhaseTransitionEvent,
  SkillActionKind,
  SkillInteractionKind,
  TargetGroupEntry,
} from './types'

export interface CreateCastTargetLockParams {
  readonly eventId: string
  readonly bossId: number
  readonly difficulty: number
  readonly bossData?: BossData | null
  readonly startingPhaseIndex: number
  readonly phaseTransitions: readonly PhaseTransitionEvent[]
  readonly studentId: number
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  readonly castFrame: number
  readonly groups: readonly TargetGroupEntry[]
  readonly maxExpandedHits?: number
}

/** Builds a phase-scoped entity key so targets in different phases never share state. */
export function buildPhaseEntityKey(bossId: number, phaseIndex: number, targetId: string): string {
  return `${bossId}:P${phaseIndex}:${targetId}`
}

/**
 * Locks phase, original entities, ordered hit indices, and confirmed damage-transfer
 * receivers at `castFrame`.
 *
 * Same-frame rule: transitions completing at `completeFrame <= castFrame` take effect
 * BEFORE the new cast is processed.
 */
export function createCastTargetLock(params: CreateCastTargetLockParams): CastTargetLock {
  const lockedPhaseIndex = resolvePhaseAtFrame(
    params.startingPhaseIndex,
    params.phaseTransitions,
    params.castFrame,
  )

  const expanded = expandTargetGroups(
    params.groups,
    params.maxExpandedHits ?? DEFAULT_MAX_EXPAND_HITS,
  )
  const rules = getPropagationRules(params.bossId, params.difficulty, lockedPhaseIndex)
  const confirmedTransfers = rules.filter(
    (r) => r.category === 'damage_transfer' && r.status === 'confirmed' && r.ratio !== undefined,
  )

  const targets: LockedHitTarget[] = []

  for (const hit of expanded) {
    const entry = findTargetInPhase(params.bossId, params.difficulty, lockedPhaseIndex, hit.targetId)
    if (!entry) {
      throw new Error(
        `Target ${hit.targetId} does not exist in boss ${params.bossId} difficulty ${params.difficulty} phase ${lockedPhaseIndex}`,
      )
    }

    const elig = evaluateTargetEligibility(entry, params.action, params.interaction)
    const statResolution = resolveTargetStats(entry, params.bossData, params.difficulty)
    const transfers: LockedTransferTarget[] = confirmedTransfers
      .filter((r) => r.sourceTargetId === entry.id)
      .map((r) => ({
        receiverTargetId: r.receiverTargetId,
        ratio: r.ratio ?? 1,
        ruleId: r.id,
      }))

    targets.push({
      hitOrder: hit.hitOrder,
      groupIndex: hit.groupIndex,
      indexInGroup: hit.indexInGroup,
      targetId: entry.id,
      entityKey: buildPhaseEntityKey(params.bossId, lockedPhaseIndex, entry.id),
      ...(entry.sharedHpPoolId ? { sharedHpPoolId: entry.sharedHpPoolId } : {}),
      transfers,
      statResolution,
      eligibilityStatus: elig.status,
    })
  }

  return {
    eventId: params.eventId,
    studentId: params.studentId,
    action: params.action,
    interaction: params.interaction,
    castFrame: params.castFrame,
    lockedPhaseIndex,
    targets,
  }
}

/**
 * Resolves which debuffs are active on a locked original entity at `hitFrame`.
 *
 * Enforces:
 * - Strict entity isolation across phases (matches `targetEntityKey` exactly).
 * - Dynamic state at `hitFrame`: debuffs/buffs applied before or at `hitFrame`
 *   (e.g. cast at 890, buff/debuff applied at 895, hit at 920) are visible on the entity.
 * - Confirmed `phase_debuff_clear` events clear prior debuffs at `completeFrame`;
 *   cleared debuffs NEVER revive on later hits.
 */
export function resolveActiveDebuffsAtHitFrame(params: {
  readonly bossId: number
  readonly difficulty: number
  readonly lockedPhaseIndex: number
  readonly targetEntityKey: string
  readonly hitFrame: number
  readonly phaseTransitions: readonly PhaseTransitionEvent[]
  readonly debuffs: readonly ActiveDebuffRecord[]
}): readonly ActiveDebuffRecord[] {
  // Check if any phase transition completing at or before hitFrame had a confirmed phase_debuff_clear
  const clearFrames: number[] = []
  for (const tr of params.phaseTransitions) {
    if (tr.completeFrame > params.hitFrame) continue
    // A transition into `toPhaseIndex` leaves `toPhaseIndex - 1` (or earlier); check rules on departing phase
    const departingPhase = Math.max(0, tr.toPhaseIndex - 1)
    const rules = getPropagationRules(params.bossId, params.difficulty, departingPhase)
    const hasPhaseClear = rules.some(
      (r) => r.category === 'phase_debuff_clear' && r.status === 'confirmed',
    )
    if (hasPhaseClear) {
      clearFrames.push(tr.completeFrame)
    }
  }

  return params.debuffs.filter((d) => {
    if (d.targetEntityKey !== params.targetEntityKey) return false
    if (d.clearedAtPhaseTransition) return false
    if (params.hitFrame < d.appliedFrame || params.hitFrame >= d.expiresFrame) return false

    // If any confirmed phase clear happened after the debuff was applied and at/before hitFrame, it is cleared
    for (const clearFrame of clearFrames) {
      if (d.appliedFrame < clearFrame && params.hitFrame >= clearFrame) {
        return false
      }
    }
    return true
  })
}

/**
 * Creates a DoT instance locking the exact hit count at application time.
 *
 * Example: Poison hits 5 Peroro chickens -> `hitCountAtApplication = 5`.
 * A later single-target AA hitting 1 chicken does NOT reduce the DoT tick count,
 * and shared debuffs never merge ticks into 1 or expand to unhit targets.
 */
export function createDotInstance(params: {
  readonly dotId: string
  readonly castLock: CastTargetLock
  readonly targetId: string
  readonly appliedFrame: number
  readonly tickFrames: readonly number[]
}): PendingDotInstance | null {
  const matchingHits = params.castLock.targets.filter((t) => t.targetId === params.targetId)
  if (matchingHits.length === 0) return null

  return {
    dotId: params.dotId,
    sourceEventId: params.castLock.eventId,
    studentId: params.castLock.studentId,
    appliedFrame: params.appliedFrame,
    lockedPhaseIndex: params.castLock.lockedPhaseIndex,
    targetId: params.targetId,
    targetEntityKey: matchingHits[0].entityKey,
    hitCountAtApplication: matchingHits.length,
    tickFrames: [...params.tickFrames],
  }
}

/**
 * Returns the number of target instances ticked by a DoT at `frame`
 * (always equal to `hitCountAtApplication` when `frame` is a scheduled tick).
 */
export function resolveDotTickMultiplier(dot: PendingDotInstance, frame: number): number {
  return dot.tickFrames.includes(frame) ? dot.hitCountAtApplication : 0
}

/**
 * Attributes per-hit damage to direct damage, transferred damage, and final HP-deduction pools.
 *
 * Rules enforced:
 * - Each hit on a shared HP pool (e.g. KAITEN P1 5 rangers) is settled individually and
 *   accounted into the shared pool ONCE — never double-counted onto a separate body.
 * - Transferred damage (e.g. Hovercraft guidance -> ship, Gregorius choir -> body) is
 *   reported separately from direct damage, and final HP deduction goes to the receiver.
 * - Hits whose stats or eligibility are incomplete/unverified are kept in the record with
 *   `confirmed: false`, counted in unverified counters, and flagged via `totalIncomplete: true`
 *   without fabricating zero defense or corrupting confirmed totals.
 */
export function attributeDamageHits(
  castLock: CastTargetLock,
  perHitDamages: readonly PerHitDamageInput[],
): DamageAttributionSummary {
  const damageByHitOrder = new Map<number, PerHitDamageInput>()
  for (const item of perHitDamages) {
    damageByHitOrder.set(item.hitOrder, item)
  }

  const hits: HitAttributionRecord[] = []
  let confirmedDirectTotal = 0
  let confirmedTransferredTotal = 0
  let unverifiedDirectCount = 0
  let unverifiedTransferredCount = 0
  const hpDeductionByTarget: Record<string, number> = {}

  for (const locked of castLock.targets) {
    const input = damageByHitOrder.get(locked.hitOrder)
    const missingStats = locked.statResolution.status !== 'complete'
    const unverifiedElig = locked.eligibilityStatus !== 'allowed'
    const hasUnverifiedInput = !input || input.directDamage === null || input.unverifiedReason !== undefined

    const finalHpTargetId =
      locked.sharedHpPoolId ??
      (locked.transfers.length > 0 ? locked.transfers[0].receiverTargetId : locked.targetId)

    if (missingStats || unverifiedElig || hasUnverifiedInput) {
      const reason =
        input?.unverifiedReason ??
        (missingStats
          ? `缺少必要属性：${locked.statResolution.missingFields.join(', ')}`
          : `目标 ${locked.targetId} 技能资格待核`)

      unverifiedDirectCount += 1
      if (locked.transfers.length > 0) {
        unverifiedTransferredCount += locked.transfers.length
      }

      hits.push({
        hitOrder: locked.hitOrder,
        targetId: locked.targetId,
        entityKey: locked.entityKey,
        confirmed: false,
        directDamage: 0,
        transferredDamages: [],
        finalHpTargetId,
        unverifiedReason: reason,
      })
      continue
    }

    const direct = input.directDamage
    confirmedDirectTotal += direct

    const transferredDamages = locked.transfers.map((tr) => {
      const amount = direct * tr.ratio
      confirmedTransferredTotal += amount
      return {
        receiverTargetId: tr.receiverTargetId,
        amount,
        ruleId: tr.ruleId,
      }
    })

    if (locked.sharedHpPoolId) {
      // Shared HP pool: each hit settles on its ranger and adds ONCE to the shared pool
      hpDeductionByTarget[locked.sharedHpPoolId] =
        (hpDeductionByTarget[locked.sharedHpPoolId] ?? 0) + direct
    } else if (transferredDamages.length > 0) {
      // Damage transfer: boss HP pool receives transferred amount (no double-count with sub-unit HP)
      for (const td of transferredDamages) {
        hpDeductionByTarget[td.receiverTargetId] =
          (hpDeductionByTarget[td.receiverTargetId] ?? 0) + td.amount
      }
    } else {
      hpDeductionByTarget[locked.targetId] = (hpDeductionByTarget[locked.targetId] ?? 0) + direct
    }

    hits.push({
      hitOrder: locked.hitOrder,
      targetId: locked.targetId,
      entityKey: locked.entityKey,
      confirmed: true,
      directDamage: direct,
      transferredDamages,
      finalHpTargetId,
    })
  }

  return {
    eventId: castLock.eventId,
    lockedPhaseIndex: castLock.lockedPhaseIndex,
    hits,
    confirmedDirectTotal,
    confirmedTransferredTotal,
    unverifiedDirectCount,
    unverifiedTransferredCount,
    hpDeductionByTarget,
    totalIncomplete: unverifiedDirectCount > 0 || unverifiedTransferredCount > 0,
  }
}
