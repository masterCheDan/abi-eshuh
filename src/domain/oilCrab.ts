import {
  OIL_CRAB_BASE_DEFENSE,
  OIL_CRAB_DIFFICULTY_RULES,
  OIL_CRAB_DRUM_BUFF_DURATION_FRAMES,
  OIL_CRAB_DRUM_MIN_STACKS,
  OIL_CRAB_DRUM_VULN_PER_STACK,
  OIL_CRAB_GLOBAL_DAMAGE_TAKEN_MULTIPLIER,
  OIL_CRAB_PART_ARMOR,
  clampCrabDifficulty,
  oilCrabDrumMaxStacks,
} from './oilCrabData'
import type { CrabArmor, CrabBreakablePart, CrabDifficulty, CrabPart } from './oilCrabData'

export type { CrabArmor, CrabBreakablePart, CrabDifficulty, CrabDifficultyLabel, CrabPart, OilCrabDifficultyRule } from './oilCrabData'
export {
  OIL_CRAB_BASE_DEFENSE,
  OIL_CRAB_BOSS_ID,
  OIL_CRAB_DIFFICULTY_INSANE,
  OIL_CRAB_DIFFICULTY_RULES,
  OIL_CRAB_DIFFICULTY_TORMENT,
  OIL_CRAB_DRUM_ATK_BUFF_COEFF,
  OIL_CRAB_DRUM_ASPD_BUFF_COEFF,
  OIL_CRAB_DRUM_BUFF_DURATION_FRAMES,
  OIL_CRAB_DRUM_BUFF_DURATION_SECONDS,
  OIL_CRAB_DRUM_MAX_STACKS,
  OIL_CRAB_DRUM_MIN_STACKS,
  OIL_CRAB_DRUM_VULN_PER_STACK,
  OIL_CRAB_GLOBAL_DAMAGE_TAKEN_MULTIPLIER,
  OIL_CRAB_P1_BASE_DEFENSE,
  OIL_CRAB_P2_BASE_DEFENSE,
  OIL_CRAB_PART_ARMOR,
  OIL_CRAB_RAID_CODE,
  oilCrabDrumMaxStacks,
} from './oilCrabData'

export type CrabAction = 'EX' | 'NS' | 'AA'
export type CrabWindowKind = 'left' | 'right' | 'steel' | 'groggy'

export interface CrabWindow {
  kind: CrabWindowKind
  start: number
  end: number
}

export interface CrabTargetRule {
  frame: number
  part: CrabPart
  action: CrabAction | 'all'
  studentId?: number
}

export interface CrabDrumEvent {
  frame: number
  stacks: number
}

export interface CrabConfig {
  p2Frame?: number
  transitionStart?: number
  broken?: Partial<Record<CrabBreakablePart, number>>
  windows?: CrabWindow[]
  targets?: CrabTargetRule[]
  drums?: CrabDrumEvent[]
}

export interface CrabState {
  part: CrabPart
  armor: CrabArmor
  phase: 1 | 2
  blocked?: string
  defense: number
  damageTaken: number
  exMultiplier: number
  weakMultiplier: number
  defenseMultiplier: number
  groggy: boolean
  drumBuff: boolean
}

function roundRatio(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function isWindowActive(windows: readonly CrabWindow[] | undefined, kind: CrabWindowKind, frame: number): boolean {
  if (!windows || windows.length === 0) return false
  for (const w of windows) {
    if (w.kind === kind && frame >= w.start && frame < w.end) {
      return true
    }
  }
  return false
}

function resolveP1EndFrame(config: CrabConfig): number {
  if (config.transitionStart !== undefined && config.p2Frame !== undefined) {
    return Math.min(config.transitionStart, config.p2Frame)
  }
  if (config.transitionStart !== undefined) return config.transitionStart
  if (config.p2Frame !== undefined) return config.p2Frame
  return Infinity
}

function isPartBrokenAtFrame(
  broken: Partial<Record<CrabBreakablePart, number>> | undefined,
  part: CrabBreakablePart,
  frame: number,
  p1EndFrame: number,
): boolean {
  const brokenFrame = broken?.[part]
  return brokenFrame !== undefined && brokenFrame < p1EndFrame && frame >= brokenFrame
}

function isAllPartsBrokenAtFrame(
  broken: Partial<Record<CrabBreakablePart, number>> | undefined,
  frame: number,
  p1EndFrame: number,
): boolean {
  return (
    isPartBrokenAtFrame(broken, 'left', frame, p1EndFrame) &&
    isPartBrokenAtFrame(broken, 'right', frame, p1EndFrame) &&
    isPartBrokenAtFrame(broken, 'ship', frame, p1EndFrame)
  )
}

function targetSpecificity(rule: CrabTargetRule): number {
  return (rule.studentId !== undefined ? 2 : 0) + (rule.action !== 'all' ? 1 : 0)
}

function resolveTargetPart(
  targets: readonly CrabTargetRule[] | undefined,
  phase: 1 | 2,
  p2Frame: number | undefined,
  frame: number,
  action: CrabAction,
  studentId: number,
): CrabPart {
  if (!targets || targets.length === 0) return 'belly'

  const phaseStartFrame = phase === 2 && p2Frame !== undefined ? p2Frame : -Infinity
  let chosen: CrabTargetRule | undefined
  let chosenSpecificity = -1

  for (const rule of targets) {
    if (rule.frame < phaseStartFrame || rule.frame > frame) continue
    if (rule.action !== 'all' && rule.action !== action) continue
    if (rule.studentId !== undefined && rule.studentId !== studentId) continue

    const spec = targetSpecificity(rule)
    if (
      !chosen ||
      rule.frame > chosen.frame ||
      (rule.frame === chosen.frame && spec >= chosenSpecificity)
    ) {
      chosen = rule
      chosenSpecificity = spec
    }
  }

  return chosen ? chosen.part : 'belly'
}

function normalizeDrumStacks(stacks: number, difficulty: CrabDifficulty): number {
  if (!Number.isFinite(stacks)) return 0
  const truncated = Math.trunc(stacks)
  if (truncated < OIL_CRAB_DRUM_MIN_STACKS) return 0
  return Math.min(oilCrabDrumMaxStacks(difficulty), truncated)
}

function resolveDrumState(
  drums: readonly CrabDrumEvent[] | undefined,
  phase: 1 | 2,
  p2Frame: number | undefined,
  frame: number,
  difficulty: CrabDifficulty,
): { stacks: number; buffActive: boolean } {
  if (phase !== 2 || !drums || drums.length === 0) {
    return { stacks: 0, buffActive: false }
  }

  // 同帧不重复叠：按帧去重，每次按难度限制上限（N–EX=1、INS=3、T/L=5）。
  const stacksByFrame = new Map<number, number>()

  for (const event of drums) {
    const normalized = normalizeDrumStacks(event.stacks, difficulty)
    if (normalized === 0) continue
    if (p2Frame !== undefined && event.frame < p2Frame) continue
    if (event.frame > frame) continue

    stacksByFrame.set(event.frame, normalized)
  }

  let stacks = 0
  let buffActive = false

  for (const [eventFrame, eventStacks] of stacksByFrame) {
    stacks += eventStacks
    if (frame < eventFrame + OIL_CRAB_DRUM_BUFF_DURATION_FRAMES) {
      buffActive = true
    }
  }

  return { stacks, buffActive }
}

function resolveBlockedReason(
  config: CrabConfig,
  phase: 1 | 2,
  part: CrabPart,
  frame: number,
  action: CrabAction,
  p1EndFrame: number,
): string | undefined {
  const inTransition =
    config.transitionStart !== undefined &&
    frame >= config.transitionStart &&
    (config.p2Frame === undefined || frame < config.p2Frame)

  if (inTransition) {
    return 'transition'
  }

  if (phase === 1) {
    if (part === 'steel') {
      return 'steel_unavailable_in_p1'
    }
    if ((part === 'left' || part === 'right' || part === 'ship') && isPartBrokenAtFrame(config.broken, part, frame, p1EndFrame)) {
      return 'part_broken'
    }
    if (part === 'left' || part === 'right') {
      if (action !== 'EX') {
        return 'ex_only'
      }
      // 第2步已确认：同阶段内部剥离开放窗口拦截，保留技能种类限制（双螯仅 EX）。
    }
    return undefined
  }

  // Phase 2
  if (part === 'left' || part === 'right' || part === 'ship') {
    return 'part_unavailable_in_p2'
  }
  if (part === 'steel') {
    if (action !== 'EX') {
      return 'ex_only'
    }
    // 第2步已确认：同阶段内部剥离开放窗口拦截，保留技能种类限制（钢螯仅 EX）。
  }
  return undefined
}

export function crabState(
  config: CrabConfig,
  difficulty: number,
  frame: number,
  action: CrabAction,
  studentId: number,
): CrabState {
  const diff = clampCrabDifficulty(difficulty)
  const rule = OIL_CRAB_DIFFICULTY_RULES[diff]
  const phase: 1 | 2 = config.p2Frame !== undefined && frame >= config.p2Frame ? 2 : 1
  const p1EndFrame = resolveP1EndFrame(config)
  const part = resolveTargetPart(config.targets, phase, config.p2Frame, frame, action, studentId)
  const armor = OIL_CRAB_PART_ARMOR[part]
  const groggy = phase === 2 && isWindowActive(config.windows, 'groggy', frame)
  const blocked = resolveBlockedReason(config, phase, part, frame, action, p1EndFrame)

  const allBroken = isAllPartsBrokenAtFrame(config.broken, frame, p1EndFrame)
  const { stacks: drumStacks, buffActive: drumBuff } = resolveDrumState(config.drums, phase, config.p2Frame, frame, diff)

  let damagedRatio = 1

  if (phase === 1 && part === 'belly') {
    damagedRatio += rule.p1BellyDamagedRatioDelta
  }

  if (
    phase === 1 &&
    (part === 'left' || part === 'right' || part === 'ship') &&
    !isPartBrokenAtFrame(config.broken, part, frame, p1EndFrame)
  ) {
    damagedRatio += rule.shellIntactDamagedRatioDelta
  }

  if (allBroken) {
    damagedRatio += rule.allBrokenDamagedRatioDelta
  }

  if (drumStacks > 0) {
    damagedRatio += drumStacks * OIL_CRAB_DRUM_VULN_PER_STACK
  }

  const damageTaken = roundRatio(OIL_CRAB_GLOBAL_DAMAGE_TAKEN_MULTIPLIER * Math.max(0, damagedRatio))

  let exMultiplier = 1
  if (action === 'EX') {
    if (phase === 1 && part === 'ship') {
      exMultiplier = rule.shipExMultiplier
    } else if (phase === 2 && part === 'belly') {
      exMultiplier = rule.p2BellyExMultiplier
    }
  }

  let weakMultiplier = 1
  if (phase === 1 && part === 'ship') {
    weakMultiplier = rule.shipWeakMultiplier
  } else if (phase === 2 && part === 'steel') {
    weakMultiplier = rule.steelWeakMultiplier
  }

  const defense = OIL_CRAB_BASE_DEFENSE[diff][phase][part]
  const defenseMultiplier = phase === 2 && part === 'steel' ? rule.steelDefenseMultiplier : 1

  const result: CrabState = {
    part,
    armor,
    phase,
    defense,
    damageTaken,
    exMultiplier,
    weakMultiplier,
    defenseMultiplier,
    groggy,
    drumBuff,
  }

  if (blocked !== undefined) {
    result.blocked = blocked
  }

  return result
}
