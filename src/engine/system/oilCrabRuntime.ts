import { crabState, type CrabConfig, type CrabPart } from '../../domain/oilCrab'
import type { BattleEnv, SkillRef } from '../model/types'

export const OIL_CRAB_BOSS_ID = 14

export type CrabState = ReturnType<typeof crabState>
export type CrabAction = 'EX' | 'NS' | 'AA'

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
