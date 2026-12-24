/**
 * P0 · Share Code v8 Snapshot, unmerged target group validation,
 * monotonic one-way phase transitions, and legacy (v1-v7) migration.
 */

import type { CrabPart } from '../oilCrab'
import { OIL_CRAB_BOSS_ID } from '../oilCrabData'
import {
  evaluateTargetEligibility,
  findTargetInPhase,
  getBossDifficultyCatalog,
  getBossPhaseCatalog,
} from './catalog'
import type {
  ExpandedTargetHit,
  LegacyImportMigrationInput,
  LegacyImportMigrationResult,
  MultiTargetTimelineSnapshotV8,
  PhaseTransitionEvent,
  SkillActionKind,
  SkillEventTargetsV8,
  SkillInteractionKind,
  SnapshotValidationResult,
  TargetGroupEntry,
  TargetGroupValidationResult,
  ValidationIssue,
} from './types'

export interface TargetGroupValidationConstraints {
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  /** Optional multi-interaction list for mixed skills (e.g. Koharu EX ['attack', 'heal']). */
  readonly interactions?: readonly SkillInteractionKind[]
  /** Maximum total hits allowed by the skill itself (e.g. 1 for single-target skills). */
  readonly maxTotalHits?: number
  readonly requireDirectSelectable?: boolean
}

export const DEFAULT_MAX_EXPAND_HITS = 1024

const VALID_ACTIONS: ReadonlySet<string> = new Set<SkillActionKind>(['EX', 'NS', 'SS', 'AA'])
const VALID_INTERACTIONS: ReadonlySet<string> = new Set<SkillInteractionKind>(['attack', 'heal', 'shield', 'buff', 'cc'])

function isValidAction(value: unknown): value is SkillActionKind {
  return typeof value === 'string' && VALID_ACTIONS.has(value)
}

function isValidInteraction(value: unknown): value is SkillInteractionKind {
  return typeof value === 'string' && VALID_INTERACTIONS.has(value)
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

/**
 * Validates that phase transitions are strictly monotonic in frame and strictly
 * one-way in phase index (cannot jump backward or repeat the same phase).
 */
export function validatePhaseTransitions(
  phasesCount: number,
  startingPhaseIndex: number,
  transitions: readonly PhaseTransitionEvent[],
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = []

  if (!isNonNegativeSafeInt(startingPhaseIndex) || startingPhaseIndex >= phasesCount) {
    issues.push({
      code: 'invalid_starting_phase',
      severity: 'error',
      message: `起始阶段 ${String(startingPhaseIndex)} 超出合法范围 [0, ${phasesCount - 1}]。`,
      path: 'startingPhaseIndex',
    })
    return issues
  }

  let currentPhase = startingPhaseIndex
  let prevFrame = -1

  for (let i = 0; i < transitions.length; i++) {
    const tr = transitions[i]
    if (!tr || typeof tr !== 'object') {
      issues.push({
        code: 'invalid_transition_entry',
        severity: 'error',
        message: `第 ${i + 1} 条转场记录损坏。`,
        path: `phaseTransitions[${i}]`,
      })
      continue
    }

    if (!isNonNegativeSafeInt(tr.completeFrame)) {
      issues.push({
        code: 'invalid_transition_frame',
        severity: 'error',
        message: `转场完成帧必须为非负整数（收到 ${String(tr.completeFrame)}）。`,
        path: `phaseTransitions[${i}].completeFrame`,
      })
    } else if (tr.completeFrame <= prevFrame) {
      issues.push({
        code: 'non_monotonic_transition_frame',
        severity: 'error',
        message: `转场完成帧必须严格递增（${tr.completeFrame} <= ${prevFrame}）。`,
        path: `phaseTransitions[${i}].completeFrame`,
      })
    } else {
      prevFrame = tr.completeFrame
    }

    if (!isNonNegativeSafeInt(tr.toPhaseIndex) || tr.toPhaseIndex >= phasesCount) {
      issues.push({
        code: 'invalid_transition_phase',
        severity: 'error',
        message: `目标阶段 ${String(tr.toPhaseIndex)} 超出合法范围 [0, ${phasesCount - 1}]。`,
        path: `phaseTransitions[${i}].toPhaseIndex`,
      })
    } else if (tr.toPhaseIndex <= currentPhase) {
      issues.push({
        code: 'non_one_way_phase_transition',
        severity: 'error',
        message: `转阶段为单向事件，不能从阶段 ${currentPhase} 转至阶段 ${tr.toPhaseIndex}。`,
        path: `phaseTransitions[${i}].toPhaseIndex`,
      })
    } else {
      currentPhase = tr.toPhaseIndex
    }
  }

  return issues
}

/**
 * Resolves the active 0-based phase index at `frame`.
 * Same-frame transition completes FIRST: a cast at `frame === completeFrame`
 * already belongs to `toPhaseIndex`.
 */
export function resolvePhaseAtFrame(
  startingPhaseIndex: number,
  transitions: readonly PhaseTransitionEvent[],
  frame: number,
): number {
  let activePhase = startingPhaseIndex
  for (const tr of transitions) {
    if (frame >= tr.completeFrame && tr.toPhaseIndex > activePhase) {
      activePhase = tr.toPhaseIndex
    }
  }
  return activePhase
}

/**
 * Validates ordered unmerged target groups against the boss/difficulty/phase catalog
 * and skill-level constraints.
 *
 * Rules enforced:
 * - Preserves separate segments of the same targetId without merging or reordering.
 * - Rejects zero, negative, NaN, and non-integer counts.
 * - Unique targets MUST omit `count`.
 * - Single-target skills (`maxTotalHits: 1`) cannot select total hits > 1.
 * - Known caps are checked against the SUM across all segments of the same targetId
 *   (and shared cap groups such as Perorodzilla normal + shiny).
 * - Unknown caps allow any positive integer (including >16) without truncating by
 *   witnessedLowerBound, and emit an `'unverified_cap'` warning ("数据待核").
 */
export function validateTargetGroups(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  groups: readonly TargetGroupEntry[],
  constraints: TargetGroupValidationConstraints,
): TargetGroupValidationResult {
  const issues: ValidationIssue[] = []
  let totalHits = 0
  let hasUnverifiedCap = false
  let hasUnverifiedEligibility = false

  const phase = getBossPhaseCatalog(bossId, difficulty, phaseIndex)
  if (!phase) {
    issues.push({
      code: 'invalid_boss_or_phase',
      severity: 'error',
      message: `未找到 Boss ${bossId}（难度 ${difficulty}）的阶段 ${phaseIndex}。`,
    })
    return { valid: false, issues, totalHits: 0, hasUnverifiedCap: false, hasUnverifiedEligibility: false }
  }

  if (groups.length === 0) {
    issues.push({
      code: 'empty_target_groups',
      severity: 'error',
      message: '目标列表不能为空。',
    })
    return { valid: false, issues, totalHits: 0, hasUnverifiedCap: false, hasUnverifiedEligibility: false }
  }

  const perTargetSum = new Map<string, number>()
  const perSharedGroupSum = new Map<string, { sum: number; max: number }>()

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i]
    const path = `groups[${i}]`

    if (!group || typeof group !== 'object' || typeof group.targetId !== 'string' || group.targetId.length === 0) {
      issues.push({
        code: 'invalid_group_entry',
        severity: 'error',
        message: `第 ${i + 1} 段目标格式非法。`,
        path,
      })
      continue
    }

    const entry = findTargetInPhase(bossId, difficulty, phaseIndex, group.targetId)
    if (!entry) {
      issues.push({
        code: 'target_not_in_phase',
        severity: 'error',
        message: `目标 ${group.targetId} 不属于当前战斗的阶段 ${phase.code}（禁止跨战斗/跨阶段指定）。`,
        path,
      })
      continue
    }

    const interactionsToCheck =
      constraints.interactions && constraints.interactions.length > 0
        ? constraints.interactions
        : [constraints.interaction]
    const eligResults = interactionsToCheck.map((inter) =>
      evaluateTargetEligibility(entry, constraints.action, inter, {
        requireDirectSelectable: constraints.requireDirectSelectable,
      }),
    )
    const elig =
      eligResults.find((r) => r.status === 'allowed') ??
      eligResults.find((r) => r.status === 'unverified') ??
      eligResults[0]
    if (elig.status === 'forbidden') {
      issues.push({
        code: 'target_ineligible',
        severity: 'error',
        message: elig.reason ?? `目标 ${entry.name} 不符合该技能的选取资格。`,
        path,
      })
      continue
    }
    if (elig.status === 'unverified') {
      hasUnverifiedEligibility = true
      issues.push({
        code: 'unverified_eligibility',
        severity: 'warning',
        message: elig.reason ?? `目标 ${entry.name} 资格待核，仅作手动试选。`,
        path,
      })
    }

    let segmentCount: number
    if (entry.cap.kind === 'unique') {
      if (group.count !== undefined) {
        issues.push({
          code: 'unique_target_count_forbidden',
          severity: 'error',
          message: `唯一目标「${entry.name}」必须省略数量字段。`,
          path: `${path}.count`,
        })
        continue
      }
      segmentCount = 1
    } else {
      if (group.count === undefined) {
        issues.push({
          code: 'missing_group_count',
          severity: 'error',
          message: `群体目标「${entry.name}」必须填写正整数数量。`,
          path: `${path}.count`,
        })
        continue
      }
      if (!isPositiveSafeInt(group.count)) {
        issues.push({
          code: 'invalid_group_count',
          severity: 'error',
          message: `目标「${entry.name}」数量必须为正整数（拒绝 0、负数和小数，收到 ${String(group.count)}）。`,
          path: `${path}.count`,
        })
        continue
      }
      segmentCount = group.count
    }

    totalHits += segmentCount
    const nextTargetSum = (perTargetSum.get(entry.id) ?? 0) + segmentCount
    perTargetSum.set(entry.id, nextTargetSum)

    if (entry.cap.kind === 'known') {
      if (nextTargetSum > entry.cap.maxOnScreen) {
        issues.push({
          code: 'exceeds_known_cap',
          severity: 'error',
          message: `目标「${entry.name}」各段合计 ${nextTargetSum} 超过已确认同屏上限 ${entry.cap.maxOnScreen}。`,
          path,
        })
      }
      if (entry.cap.sharedCapGroupId && entry.cap.sharedCapMax !== undefined) {
        const prev = perSharedGroupSum.get(entry.cap.sharedCapGroupId)
        const nextShared = (prev?.sum ?? 0) + segmentCount
        perSharedGroupSum.set(entry.cap.sharedCapGroupId, {
          sum: nextShared,
          max: entry.cap.sharedCapMax,
        })
        if (nextShared > entry.cap.sharedCapMax) {
          issues.push({
            code: 'exceeds_shared_cap',
            severity: 'error',
            message: `共用上限组「${entry.cap.sharedCapGroupId}」合计 ${nextShared} 超过已确认上限 ${entry.cap.sharedCapMax}。`,
            path,
          })
        }
      }
    } else if (entry.cap.kind === 'unknown') {
      hasUnverifiedCap = true
      issues.push({
        code: 'unverified_cap',
        severity: 'warning',
        message: `目标「${entry.name}」同屏上限数据待核，保留当前数量 ${segmentCount} 并允许结算。`,
        path,
      })
    } else if (entry.cap.kind === 'unique' && nextTargetSum > 1) {
      issues.push({
        code: 'duplicate_unique_target',
        severity: 'error',
        message: `唯一目标「${entry.name}」在单次施放中重复出现了 ${nextTargetSum} 次。`,
        path,
      })
    }
  }

  if (constraints.maxTotalHits !== undefined && totalHits > constraints.maxTotalHits) {
    issues.push({
      code: 'exceeds_skill_max_targets',
      severity: 'error',
      message: `合计选中 ${totalHits} 个目标，超过该技能自身目标上限 ${constraints.maxTotalHits}。`,
    })
  }

  const hasError = issues.some((issue) => issue.severity === 'error')
  return {
    valid: !hasError,
    issues,
    totalHits,
    hasUnverifiedCap,
    hasUnverifiedEligibility,
  }
}

/**
 * Counts total expanded hits in O(groups.length) without allocating per-hit objects.
 * Safe for arbitrarily large positive integer counts on unknown-cap targets.
 */
export function countExpandedHits(groups: readonly TargetGroupEntry[]): number {
  let total = 0
  for (const group of groups) {
    const repeat = group.count ?? 1
    if (!isPositiveSafeInt(repeat)) continue
    total += repeat
  }
  return total
}

/**
 * Expands ordered unmerged target groups into per-hit records in exact player order.
 * Does NOT merge or reorder segments of the same targetId.
 *
 * Guards against unbounded array allocation when an unknown-cap target has a huge
 * positive integer count: throws `RangeError` if total hits exceed `maxExpandedHits`.
 */
export function expandTargetGroups(
  groups: readonly TargetGroupEntry[],
  maxExpandedHits = DEFAULT_MAX_EXPAND_HITS,
): readonly ExpandedTargetHit[] {
  const total = countExpandedHits(groups)
  if (total > maxExpandedHits) {
    throw new RangeError(
      `展开目标总数 ${total} 超过安全上限 ${maxExpandedHits}，请避免对未知上限的超大数量执行逐命中数组展开。`,
    )
  }

  const expanded: ExpandedTargetHit[] = []
  let hitOrder = 0

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex]
    const repeat = group.count ?? 1
    if (!isPositiveSafeInt(repeat)) continue

    for (let indexInGroup = 0; indexInGroup < repeat; indexInGroup++) {
      expanded.push({
        hitOrder,
        groupIndex,
        indexInGroup,
        targetId: group.targetId,
      })
      hitOrder += 1
    }
  }

  return expanded
}

/**
 * Validates a full v8 multi-target timeline snapshot.
 * Corrupted or structurally invalid data is rejected cleanly with errors.
 */
export function validateSnapshotV8(snapshot: unknown): SnapshotValidationResult {
  const issues: ValidationIssue[] = []

  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return {
      valid: false,
      issues: [{ code: 'corrupted_snapshot', severity: 'error', message: '快照数据损坏：非有效对象。' }],
    }
  }

  const s = snapshot as Partial<MultiTargetTimelineSnapshotV8>

  if (s.version !== 8) {
    issues.push({
      code: 'unsupported_version',
      severity: 'error',
      message: `快照版本必须为 8（收到 ${String(s.version)}）。`,
      path: 'version',
    })
  }

  const catalog =
    typeof s.bossId === 'number' && typeof s.difficulty === 'number'
      ? getBossDifficultyCatalog(s.bossId, s.difficulty)
      : null

  if (!catalog) {
    issues.push({
      code: 'unknown_boss_difficulty',
      severity: 'error',
      message: `未找到 Boss ${String(s.bossId)} 难度 ${String(s.difficulty)} 的目标目录。`,
      path: 'bossId',
    })
    return { valid: false, issues }
  }

  if (!Array.isArray(s.phaseTransitions)) {
    issues.push({
      code: 'invalid_phase_transitions',
      severity: 'error',
      message: 'phaseTransitions 必须为数组。',
      path: 'phaseTransitions',
    })
    return { valid: false, issues }
  }

  issues.push(
    ...validatePhaseTransitions(
      catalog.phases.length,
      s.startingPhaseIndex as number,
      s.phaseTransitions,
    ),
  )

  if (s.phaseDefaultFocus && typeof s.phaseDefaultFocus === 'object' && !Array.isArray(s.phaseDefaultFocus)) {
    for (const [phaseKey, targetId] of Object.entries(s.phaseDefaultFocus)) {
      const phaseIdx = Number(phaseKey)
      if (!isNonNegativeSafeInt(phaseIdx) || phaseIdx >= catalog.phases.length) {
        issues.push({
          code: 'invalid_focus_phase',
          severity: 'error',
          message: `阶段默认焦点引用了非法阶段 ${phaseKey}。`,
          path: `phaseDefaultFocus.${phaseKey}`,
        })
        continue
      }
      if (typeof targetId !== 'string' || !findTargetInPhase(catalog.bossId, catalog.difficulty, phaseIdx, targetId)) {
        issues.push({
          code: 'invalid_focus_target',
          severity: 'error',
          message: `阶段 ${phaseIdx} 默认焦点 ${String(targetId)} 不属于该阶段。`,
          path: `phaseDefaultFocus.${phaseKey}`,
        })
      }
    }
  } else {
    issues.push({
      code: 'invalid_phase_default_focus',
      severity: 'error',
      message: 'phaseDefaultFocus 必须为对象映射。',
      path: 'phaseDefaultFocus',
    })
  }

  const transitions = s.phaseTransitions
  const startPhase = isNonNegativeSafeInt(s.startingPhaseIndex) ? s.startingPhaseIndex : 0

  if (s.studentPhaseDefaultFocus !== undefined) {
    if (!s.studentPhaseDefaultFocus || typeof s.studentPhaseDefaultFocus !== 'object' || Array.isArray(s.studentPhaseDefaultFocus)) {
      issues.push({
        code: 'invalid_student_phase_default_focus',
        severity: 'error',
        message: 'studentPhaseDefaultFocus 必须为按学生 ID 索引的对象映射。',
        path: 'studentPhaseDefaultFocus',
      })
    } else {
      for (const [studentKey, phaseMap] of Object.entries(s.studentPhaseDefaultFocus)) {
        const studentId = Number(studentKey)
        if (!isPositiveSafeInt(studentId) || !phaseMap || typeof phaseMap !== 'object' || Array.isArray(phaseMap)) {
          issues.push({
            code: 'invalid_student_focus_entry',
            severity: 'error',
            message: `学生 ${studentKey} 的阶段起点目标格式非法。`,
            path: `studentPhaseDefaultFocus.${studentKey}`,
          })
          continue
        }
        for (const [phaseKey, targetId] of Object.entries(phaseMap)) {
          const phaseIdx = Number(phaseKey)
          if (!isNonNegativeSafeInt(phaseIdx) || phaseIdx >= catalog.phases.length) {
            issues.push({
              code: 'invalid_focus_phase',
              severity: 'error',
              message: `学生 ${studentId} 阶段起点目标引用了非法阶段 ${phaseKey}。`,
              path: `studentPhaseDefaultFocus.${studentKey}.${phaseKey}`,
            })
            continue
          }
          const entry = typeof targetId === 'string' ? findTargetInPhase(catalog.bossId, catalog.difficulty, phaseIdx, targetId) : null
          if (!entry) {
            issues.push({
              code: 'invalid_focus_target',
              severity: 'error',
              message: `学生 ${studentId} 阶段 ${phaseIdx} 起点目标 ${String(targetId)} 不属于该阶段。`,
              path: `studentPhaseDefaultFocus.${studentKey}.${phaseKey}`,
            })
            continue
          }
          if (!evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true }).autoSelectable) {
            issues.push({
              code: 'invalid_focus_target_ineligible',
              severity: 'error',
              message: `学生 ${studentId} 阶段 ${phaseIdx} 起点目标 ${entry.name} 不可作为自动攻击目标。`,
              path: `studentPhaseDefaultFocus.${studentKey}.${phaseKey}`,
            })
          }
        }
      }
    }
  }

  if (s.autoTargetSwitches !== undefined) {
    if (!Array.isArray(s.autoTargetSwitches)) {
      issues.push({
        code: 'invalid_auto_target_switches',
        severity: 'error',
        message: 'autoTargetSwitches 必须为数组。',
        path: 'autoTargetSwitches',
      })
    } else {
      const seenSwitchKeys = new Set<string>()
      for (let i = 0; i < s.autoTargetSwitches.length; i++) {
        const sw = s.autoTargetSwitches[i]
        const path = `autoTargetSwitches[${i}]`
        if (
          !sw ||
          typeof sw !== 'object' ||
          !isNonNegativeSafeInt(sw.frame) ||
          typeof sw.targetId !== 'string' ||
          sw.targetId.length === 0 ||
          (sw.studentId !== undefined && !isPositiveSafeInt(sw.studentId))
        ) {
          issues.push({
            code: 'corrupted_auto_target_switch',
            severity: 'error',
            message: `第 ${i + 1} 条自动攻击目标切换端点格式非法。`,
            path,
          })
          continue
        }
        const switchKey = `${sw.studentId ?? 'team'}:${sw.frame}`
        if (seenSwitchKeys.has(switchKey)) {
          issues.push({
            code: 'duplicate_auto_target_switch_frame',
            severity: 'error',
            message: `${sw.studentId !== undefined ? `学生 ${sw.studentId} 在` : ''}帧 ${sw.frame} 存在重复的自动攻击目标切换端点。`,
            path: `${path}.frame`,
          })
          continue
        }
        seenSwitchKeys.add(switchKey)
        const phaseAtSwitch = resolvePhaseAtFrame(startPhase, transitions, sw.frame)
        const phaseStartFrame =
          phaseAtSwitch <= startPhase
            ? 0
            : (transitions.find((tr) => tr.toPhaseIndex === phaseAtSwitch)?.completeFrame ?? 0)
        if (sw.frame === phaseStartFrame) {
          issues.push({
            code: 'auto_target_switch_at_phase_start',
            severity: 'error',
            message: `切换端点 F${sw.frame} 与阶段 P${phaseAtSwitch + 1} 起点同帧，请直接设置阶段起点目标。`,
            path: `${path}.frame`,
          })
          continue
        }
        const entry = findTargetInPhase(catalog.bossId, catalog.difficulty, phaseAtSwitch, sw.targetId)
        if (!entry) {
          issues.push({
            code: 'auto_target_switch_target_not_in_phase',
            severity: 'error',
            message: `切换端点 F${sw.frame} 目标 ${sw.targetId} 不属于当前阶段 P${phaseAtSwitch + 1}。`,
            path: `${path}.targetId`,
          })
          continue
        }
        const elig = evaluateTargetEligibility(entry, 'AA', 'attack', { requireDirectSelectable: true })
        if (!elig.autoSelectable) {
          issues.push({
            code: 'auto_target_switch_target_ineligible',
            severity: 'error',
            message: elig.reason ?? `切换端点 F${sw.frame} 目标 ${entry.name} 不可作为普攻/自动 NS 目标。`,
            path: `${path}.targetId`,
          })
        }
      }
    }
  }

  if (!Array.isArray(s.events)) {
    issues.push({
      code: 'invalid_events_array',
      severity: 'error',
      message: 'events 必须为数组。',
      path: 'events',
    })
    return { valid: false, issues }
  }

  const seenEventIds = new Set<string>()

  for (let i = 0; i < s.events.length; i++) {
    const ev = s.events[i]
    const path = `events[${i}]`
    if (!ev || typeof ev !== 'object') {
      issues.push({ code: 'corrupted_event', severity: 'error', message: `事件 ${i} 损坏。`, path })
      continue
    }
    if (typeof ev.eventId !== 'string' || ev.eventId.length === 0) {
      issues.push({ code: 'missing_event_id', severity: 'error', message: '事件缺少稳定 eventId。', path })
    } else if (seenEventIds.has(ev.eventId)) {
      issues.push({ code: 'duplicate_event_id', severity: 'error', message: `重复的事件 ID: ${ev.eventId}。`, path })
    } else {
      seenEventIds.add(ev.eventId)
    }
    if (!isPositiveSafeInt(ev.studentId)) {
      issues.push({ code: 'invalid_event_student', severity: 'error', message: `事件学生 ID 非法: ${String(ev.studentId)}。`, path })
    }
    if (!isValidAction(ev.action)) {
      issues.push({ code: 'invalid_event_action', severity: 'error', message: `事件动作类型非法: ${String(ev.action)}。`, path })
      continue
    }
    if (!isValidInteraction(ev.interaction)) {
      issues.push({ code: 'invalid_event_interaction', severity: 'error', message: `事件交互类型非法: ${String(ev.interaction)}。`, path })
      continue
    }
    if (!isNonNegativeSafeInt(ev.startFrame)) {
      issues.push({ code: 'invalid_event_frame', severity: 'error', message: `事件帧数非法: ${String(ev.startFrame)}。`, path })
      continue
    }

    const phaseAtCast = resolvePhaseAtFrame(startPhase, transitions, ev.startFrame)
    if (ev.groups !== undefined) {
      if (!Array.isArray(ev.groups)) {
        issues.push({ code: 'corrupted_event_groups', severity: 'error', message: '事件目标分组必须为数组。', path: `${path}.groups` })
      } else if (ev.groups.length > 0) {
        const groupCheck = validateTargetGroups(
          catalog.bossId,
          catalog.difficulty,
          phaseAtCast,
          ev.groups,
          {
            action: ev.action,
            interaction: ev.interaction,
            ...(ev.interactions && ev.interactions.length > 0 ? { interactions: ev.interactions } : {}),
          },
        )
        for (const gi of groupCheck.issues) {
          issues.push({
            ...gi,
            path: gi.path ? `${path}.${gi.path}` : path,
          })
        }
      }
    }
  }

  if (!Array.isArray(s.perCastOverrides)) {
    issues.push({
      code: 'invalid_per_cast_overrides',
      severity: 'error',
      message: 'perCastOverrides 必须为数组。',
      path: 'perCastOverrides',
    })
  } else {
    for (let i = 0; i < s.perCastOverrides.length; i++) {
      const ov = s.perCastOverrides[i]
      const path = `perCastOverrides[${i}]`
      if (
        !ov ||
        typeof ov !== 'object' ||
        typeof ov.castId !== 'string' ||
        ov.castId.length === 0 ||
        !isPositiveSafeInt(ov.studentId) ||
        !isValidAction(ov.action) ||
        !isValidInteraction(ov.interaction) ||
        !isNonNegativeSafeInt(ov.frame) ||
        !isNonNegativeSafeInt(ov.phaseIndex) ||
        !Array.isArray(ov.groups)
      ) {
        issues.push({ code: 'corrupted_override', severity: 'error', message: `逐次覆盖 ${i} 损坏或缺少合法字段。`, path })
        continue
      }
      const expectedPhase = resolvePhaseAtFrame(startPhase, transitions, ov.frame)
      if (ov.phaseIndex !== expectedPhase) {
        issues.push({
          code: 'override_phase_mismatch',
          severity: 'error',
          message: `逐次覆盖 ${ov.castId} 阶段 ${ov.phaseIndex} 与帧 ${ov.frame} 所在阶段 ${expectedPhase} 不一致。`,
          path,
        })
        continue
      }
      const overrideGroupCheck = validateTargetGroups(
        catalog.bossId,
        catalog.difficulty,
        ov.phaseIndex,
        ov.groups,
        { action: ov.action, interaction: ov.interaction },
      )
      for (const gi of overrideGroupCheck.issues) {
        issues.push({
          ...gi,
          path: gi.path ? `${path}.${gi.path}` : path,
        })
      }
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
  }
}

/* ============================================================================
 * Legacy (v1–v7) Migration to v8 Snapshot
 * ============================================================================ */

function mapCrabPartToTargetId(part: CrabPart, phaseIndex: number): string | null {
  if (phaseIndex === 0) {
    if (part === 'belly') return 'oilcrab_belly_p1'
    if (part === 'left') return 'oilcrab_left_claw'
    if (part === 'right') return 'oilcrab_right_claw'
    if (part === 'ship') return 'oilcrab_ship'
    return null
  }
  if (phaseIndex === 1) {
    if (part === 'belly') return 'oilcrab_belly_p2'
    if (part === 'steel') return 'oilcrab_steel_claw'
    return null
  }
  return null
}

/**
 * Migrates a legacy v1–v7 plan/share payload into a v8 multi-target snapshot.
 *
 * Rules enforced:
 * - Preserves students (`targetId > 0`), summons (`targetSummonIds`), and v7 explicit `crabTarget`.
 * - Uses valid `bossPhaseIndex` when no transitions are recorded; otherwise starts at P1 (0)
 *   and emits a notice that transitions were not recorded.
 * - Never reads transitions from another plan.
 * - Maps legacy enemy placeholder `-1` ONLY to an unambiguous legal primary target in the
 *   resolved phase; otherwise marks the event `'pending_selection'` ("待指定") and preserves it.
 */
export function migrateLegacySnapshotToV8(
  legacy: LegacyImportMigrationInput,
): LegacyImportMigrationResult {
  const notices: ValidationIssue[] = []
  const catalog = getBossDifficultyCatalog(legacy.bossId, legacy.difficulty)
  const phasesCount = catalog?.phases.length ?? 1

  const phaseTransitions: PhaseTransitionEvent[] = []
  let startingPhaseIndex = 0

  if (
    legacy.bossId === OIL_CRAB_BOSS_ID &&
    legacy.crabConfig?.p2Frame !== undefined &&
    isNonNegativeSafeInt(legacy.crabConfig.p2Frame) &&
    phasesCount > 1
  ) {
    phaseTransitions.push({ toPhaseIndex: 1, completeFrame: legacy.crabConfig.p2Frame })
  } else if (
    legacy.bossPhaseIndex !== undefined &&
    isNonNegativeSafeInt(legacy.bossPhaseIndex) &&
    legacy.bossPhaseIndex < phasesCount
  ) {
    startingPhaseIndex = legacy.bossPhaseIndex
    if (phasesCount > 1) {
      notices.push({
        code: 'unrecorded_phase_transitions',
        severity: 'warning',
        message: `旧版码未记录转场时刻，沿用阶段 ${startingPhaseIndex}（P${startingPhaseIndex + 1}）。`,
      })
    }
  } else {
    startingPhaseIndex = 0
    if (phasesCount > 1) {
      notices.push({
        code: 'unrecorded_phase_transitions',
        severity: 'warning',
        message: '旧版码未记录转场与有效阶段，默认从 P1 开始。',
      })
    }
  }

  const preservedNonEnemyTargets: Record<string, {
    readonly studentTargetIds: readonly number[]
    readonly summonTargetIds: readonly string[]
  }> = {}

  const events: SkillEventTargetsV8[] = []

  for (let i = 0; i < legacy.events.length; i++) {
    const ev = legacy.events[i]
    const eventId = ev.eventId && ev.eventId.length > 0 ? ev.eventId : `legacy_ev_${i}_${ev.studentId}_${ev.startFrame}`

    const studentTargetIds = (ev.targetIds ?? []).filter((id) => id > 0)
    const summonTargetIds = [...(ev.targetSummonIds ?? [])]
    if (studentTargetIds.length > 0 || summonTargetIds.length > 0) {
      preservedNonEnemyTargets[eventId] = { studentTargetIds, summonTargetIds }
    }

    const interaction: SkillInteractionKind = ev.interaction ?? 'attack'
    const phaseAtCast = resolvePhaseAtFrame(startingPhaseIndex, phaseTransitions, ev.startFrame)

    // v7 explicit Oil Crab part takes priority for bossId === 14
    if (legacy.bossId === OIL_CRAB_BOSS_ID && ev.crabTarget !== undefined) {
      let targetPhase = phaseAtCast
      let mappedId = mapCrabPartToTargetId(ev.crabTarget, targetPhase)

      // If legacy v7 had no p2Frame recorded, a steel claw target unambiguously indicates P2
      if (!mappedId && ev.crabTarget === 'steel' && phaseTransitions.length === 0 && startingPhaseIndex === 0) {
        targetPhase = 1
        mappedId = mapCrabPartToTargetId('steel', 1)
      }

      if (mappedId) {
        const entry = findTargetInPhase(legacy.bossId, legacy.difficulty, targetPhase, mappedId)
        const elig = entry ? evaluateTargetEligibility(entry, ev.action, interaction) : null
        if (entry && elig && elig.manualSelectable) {
          events.push({
            eventId,
            studentId: ev.studentId,
            action: ev.action,
            interaction,
            startFrame: ev.startFrame,
            groups: [{ targetId: mappedId }],
            selectionStatus: 'resolved',
          })
          continue
        }
      }

      events.push({
        eventId,
        studentId: ev.studentId,
        action: ev.action,
        interaction,
        startFrame: ev.startFrame,
        selectionStatus: 'pending_selection',
        selectionReason: `旧版 v7 部位 ${ev.crabTarget} 在阶段 P${phaseAtCast + 1} 下不合法，已标记待指定。`,
      })
      notices.push({
        code: 'legacy_crab_target_pending',
        severity: 'warning',
        message: `事件 ${eventId} 的旧部位 ${ev.crabTarget} 无法直接映射，已保留事件并标记待指定。`,
      })
      continue
    }

    const hasLegacyEnemyPlaceholder = (ev.targetIds ?? []).includes(-1)
    if (!hasLegacyEnemyPlaceholder) {
      events.push({
        eventId,
        studentId: ev.studentId,
        action: ev.action,
        interaction,
        startFrame: ev.startFrame,
        selectionStatus: 'resolved',
      })
      continue
    }

    // Map legacy -1 ONLY to an unambiguous legal primary target in the resolved phase
    const phaseDef = getBossPhaseCatalog(legacy.bossId, legacy.difficulty, phaseAtCast)
    const legalPrimaries = (phaseDef?.targets ?? []).filter((t) => {
      if (!t.isPrimary || t.faction !== 'enemy') return false
      const elig = evaluateTargetEligibility(t, ev.action, interaction)
      return elig.status === 'allowed'
    })

    if (legalPrimaries.length === 1) {
      events.push({
        eventId,
        studentId: ev.studentId,
        action: ev.action,
        interaction,
        startFrame: ev.startFrame,
        groups: [{ targetId: legalPrimaries[0].id }],
        selectionStatus: 'resolved',
      })
    } else {
      events.push({
        eventId,
        studentId: ev.studentId,
        action: ev.action,
        interaction,
        startFrame: ev.startFrame,
        selectionStatus: 'pending_selection',
        selectionReason: `阶段 P${phaseAtCast + 1} 不存在唯一合法主目标，旧占位 -1 已标为待指定。`,
      })
      notices.push({
        code: 'legacy_enemy_placeholder_pending',
        severity: 'warning',
        message: `事件 ${eventId} 的旧敌方占位 -1 无法确定唯一合法主目标，已保留事件并标记待指定。`,
      })
    }
  }

  return {
    snapshot: {
      version: 8,
      bossId: legacy.bossId,
      difficulty: legacy.difficulty,
      startingPhaseIndex,
      phaseTransitions,
      phaseDefaultFocus: {},
      studentPhaseDefaultFocus: {},
      autoTargetSwitches: [],
      perCastOverrides: [],
      ...(legacy.crabConfig ? { crabConfig: legacy.crabConfig } : {}),
      events,
    },
    preservedNonEnemyTargets,
    notices,
  }
}
