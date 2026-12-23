import { crabState, type CrabConfig, type CrabPart } from '../../domain/oilCrab'
import type { BattleEnv, SkillRef } from '../model/types'

export const OIL_CRAB_BOSS_ID = 14

const VALID_CRAB_PARTS: ReadonlySet<string> = new Set<CrabPart>(['belly', 'left', 'right', 'ship', 'steel'])

const CRAB_BLOCKED_LABELS: Readonly<Record<string, string>> = {
  transition: '转场期间不可攻击',
  steel_unavailable_in_p1: 'P1 阶段不可选中钢螯',
  part_unavailable_in_p2: 'P2 阶段不可选中 P1 部位',
  part_broken: '该部位已破坏',
  ex_only: '该部位仅支持 EX 技能',
  window_closed: '当前时段该部位窗口未开放',
}

export type CrabState = ReturnType<typeof crabState>
export type CrabAction = 'EX' | 'NS' | 'AA'

export function isValidCrabPart(value: unknown): value is CrabPart {
  return typeof value === 'string' && VALID_CRAB_PARTS.has(value)
}

export function formatCrabBlockedError(part: CrabPart, blocked: string): string {
  const label = CRAB_BLOCKED_LABELS[blocked] ?? blocked
  return `invalid crab target (${part}): ${label} [${blocked}]`
}

export function isOilCrabEnv(env?: BattleEnv): env is BattleEnv {
  return env?.bossId === OIL_CRAB_BOSS_ID
}

export function oilCrabConfig(env?: BattleEnv): CrabConfig {
  return env?.oilCrab ?? {}
}

export function crabActionForSkill(
  skillRef: SkillRef,
  isNormalAttack = false,
  fallback: CrabAction = 'NS',
): CrabAction {
  if (isNormalAttack) return 'AA'
  if (skillRef.kind === 'ex' || skillRef.kind === 'extra_ex') return 'EX'
  if (skillRef.kind === 'public' || skillRef.kind === 'gear_public') return 'NS'
  return fallback
}

export function resolveOilCrabState(
  env: BattleEnv,
  frame: number,
  action: CrabAction,
  studentId: number,
  overridePart?: CrabPart,
): CrabState {
  const base = oilCrabConfig(env)
  const config = overridePart
    ? { ...base, targets: [{ frame, part: overridePart, action: 'all' as const }] }
    : base
  return crabState(config, env.difficulty, frame, action, studentId)
}
