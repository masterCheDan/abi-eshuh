/**
 * 油桶蟹（Boss 14）单技能部位目标解析与文案模型（纯 TS，零 React 依赖）
 *
 * - 统一消费 src/domain/oilCrab.ts 的 CrabPart 与 crabState
 * - 显式 crabTarget 优先于原按帧切换规则，仅作用于当前技能事件
 * - crabTarget === undefined 时沿用原自动规则
 * - 不支持的时段返回 blocked 原因，绝不静默回退到其他部位
 */

import {
  crabState,
  OIL_CRAB_PART_ARMOR,
  type CrabAction,
  type CrabArmor,
  type CrabConfig,
  type CrabPart,
  type CrabState,
} from '../../domain/oilCrab'
import type { SupportedLocale } from '../../i18n'
import type { SkillBlock } from '../../types/timeline'
import { getOilCrabI18n } from './oilCrabI18n'

export type SkillBlockWithCrabTarget = SkillBlock & { crabTarget?: CrabPart }

export interface OilCrabPartOptionMeta {
  part: CrabPart
  armor: CrabArmor
  phase: 'P1/P2' | 'P1' | 'P2'
  exOnly: boolean
}

export const OIL_CRAB_PART_OPTIONS: readonly OilCrabPartOptionMeta[] = [
  { part: 'belly', armor: OIL_CRAB_PART_ARMOR.belly, phase: 'P1/P2', exOnly: false },
  { part: 'left', armor: OIL_CRAB_PART_ARMOR.left, phase: 'P1', exOnly: true },
  { part: 'right', armor: OIL_CRAB_PART_ARMOR.right, phase: 'P1', exOnly: true },
  { part: 'ship', armor: OIL_CRAB_PART_ARMOR.ship, phase: 'P1', exOnly: false },
  { part: 'steel', armor: OIL_CRAB_PART_ARMOR.steel, phase: 'P2', exOnly: true },
] as const

const VALID_CRAB_PARTS: ReadonlySet<string> = new Set<CrabPart>([
  'belly',
  'left',
  'right',
  'ship',
  'steel',
])

export function isCrabPart(value: unknown): value is CrabPart {
  return typeof value === 'string' && VALID_CRAB_PARTS.has(value)
}

export function getSkillCrabTarget(skill: SkillBlock | SkillBlockWithCrabTarget): CrabPart | undefined {
  const raw = (skill as SkillBlockWithCrabTarget).crabTarget
  return isCrabPart(raw) ? raw : undefined
}

export function skillTargetsEnemy(skill: SkillBlock): boolean {
  if (skill.targetIds && skill.targetIds.length > 0) {
    return skill.targetIds.includes(-1)
  }
  return skill.targetId === -1
}

export function skillTypeToCrabAction(
  type: SkillBlock['type'],
  skillRefKind?: string,
): CrabAction {
  if (type === 'ex' || skillRefKind === 'ex' || skillRefKind === 'extra_ex') {
    return 'EX'
  }
  return 'NS'
}

/**
 * 评估某次技能在给定帧的油桶蟹部位状态。
 * - crabTarget 显式指定时，强制优先使用该部位（不回退），仅影响本次评估
 * - crabTarget 为 undefined 时，沿用 config.targets 自动规则（默认蟹腹）
 */
export function evaluateOilCrabTargetState(params: {
  config: CrabConfig
  difficulty: number
  frame: number
  action: CrabAction
  studentId: number
  crabTarget?: CrabPart
}): CrabState {
  const { config, difficulty, frame, action, studentId, crabTarget } = params
  if (crabTarget !== undefined) {
    const overrideConfig: CrabConfig = {
      ...config,
      targets: [{ frame, part: crabTarget, action: 'all' }],
    }
    return crabState(overrideConfig, difficulty, frame, action, studentId)
  }
  return crabState(config, difficulty, frame, action, studentId)
}

export function formatOilCrabBlockedReason(
  reason: string | undefined,
  locale: SupportedLocale,
): string | null {
  if (!reason) return null
  const reasons = getOilCrabI18n(locale).selector.blockedReasons
  switch (reason) {
    case 'transition':
      return reasons.transition
    case 'steel_unavailable_in_p1':
      return reasons.steel_unavailable_in_p1
    case 'part_unavailable_in_p2':
      return reasons.part_unavailable_in_p2
    case 'part_broken':
      return reasons.part_broken
    case 'ex_only':
      return reasons.ex_only
    case 'window_closed':
      return reasons.window_closed
    default:
      return reasons.unknown
  }
}

export interface OilCrabTargetLabelView {
  text: string
  part: CrabPart
  armor: CrabArmor
  phase: 1 | 2
  explicit: boolean
  blocked: boolean
  blockedText: string | null
  armorColor: string
}

export function formatOilCrabTargetLabel(params: {
  crabTarget?: CrabPart
  state: CrabState
  locale: SupportedLocale
  compact?: boolean
}): OilCrabTargetLabelView {
  const { crabTarget, state, locale, compact = false } = params
  const copy = getOilCrabI18n(locale)
  const part = crabTarget ?? state.part
  const armor = OIL_CRAB_PART_ARMOR[part]
  const partName = compact ? copy.partsShort[part] : copy.parts[part]
  const explicit = crabTarget !== undefined
  const text = explicit ? partName : copy.selector.autoResolved(partName)
  const blocked = Boolean(state.blocked)
  const blockedText = formatOilCrabBlockedReason(state.blocked, locale)
  const armorColor = armor === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'

  return {
    text,
    part,
    armor,
    phase: state.phase,
    explicit,
    blocked,
    blockedText,
    armorColor,
  }
}
