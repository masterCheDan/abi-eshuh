/**
 * Boss 14（油桶蟹 / Drumbarka）独立校准 Store
 *
 * - 按难度（0..7）本地持久化（独立于分享码，不随分享码导入导出）
 * - P2 与转场时点复用既有 Boss 机制校准（abi-boss-mechanics-calibration-v1），保持单一事实来源
 * - 变更后递增 revision，供 useSimulationStore 立即重算并刷新时间轴/伤害面板
 */

import { create } from 'zustand'
import {
  OIL_CRAB_BOSS_ID,
  OIL_CRAB_DRUM_MAX_STACKS,
  OIL_CRAB_DRUM_MIN_STACKS,
  OIL_CRAB_P1_BASE_DEFENSE,
  OIL_CRAB_P2_BASE_DEFENSE,
  OIL_CRAB_PART_ARMOR,
  oilCrabDrumMaxStacks,
  type CrabConfig,
  type CrabPart,
} from '../domain/oilCrab'
import {
  getBossCalibration,
  removePhaseTransitionCalibration,
  upsertPhaseTransitionCalibration,
  type BossDifficultyCalibration,
  type CalibratedTransition,
  type StorageLike,
} from '../components/timeline/bossMechanicsModel'

export {
  OIL_CRAB_BOSS_ID,
  OIL_CRAB_DRUM_MAX_STACKS,
  OIL_CRAB_DRUM_MIN_STACKS,
  OIL_CRAB_P1_BASE_DEFENSE,
  OIL_CRAB_P2_BASE_DEFENSE,
  OIL_CRAB_PART_ARMOR,
}
export const OIL_CRAB_LS_KEY = 'abi-oil-crab-calibration-v1'
export const OIL_CRAB_MIN_DRUM_STACKS = OIL_CRAB_DRUM_MIN_STACKS
export const OIL_CRAB_MAX_DRUM_STACKS = OIL_CRAB_DRUM_MAX_STACKS

export type OilCrabConsistencyWarning =
  | { code: 'break_after_transition'; part: OilCrabBreakPart; frame: number; p1End: number }
  | { code: 'groggy_without_p2'; start: number; end: number }
  | { code: 'groggy_before_p2'; start: number; end: number; p2Frame: number }

export type OilCrabBreakPart = 'left' | 'right' | 'ship'
export type OilCrabWindowKind = 'left' | 'right' | 'steel' | 'groggy'
export type OilCrabActionScope = 'EX' | 'NS' | 'AA' | 'all'
export type OilCrabWindow = NonNullable<CrabConfig['windows']>[number]
export type OilCrabTargetRule = NonNullable<CrabConfig['targets']>[number]
export type OilCrabDrumEntry = NonNullable<CrabConfig['drums']>[number]

export interface OilCrabStorageData {
  version: 1
  byDifficulty: Record<string, CrabConfig>
}

const VALID_PARTS: ReadonlySet<string> = new Set<CrabPart>(['belly', 'left', 'right', 'ship', 'steel'])
const VALID_BREAK_PARTS: ReadonlyArray<OilCrabBreakPart> = ['left', 'right', 'ship']
const VALID_WINDOW_KINDS: ReadonlySet<string> = new Set<OilCrabWindowKind>(['left', 'right', 'steel', 'groggy'])
const VALID_ACTIONS: ReadonlySet<string> = new Set<OilCrabActionScope>(['EX', 'NS', 'AA', 'all'])

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // storage may be unavailable
  }
  return null
}

function nonNegInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value)
}

export function sanitizeCrabConfig(raw: unknown, difficulty?: number): CrabConfig {
  if (!raw || typeof raw !== 'object') return {}
  const obj = raw as Record<string, unknown>
  const out: CrabConfig = {}
  const maxDrumStacks = difficulty !== undefined ? oilCrabDrumMaxStacks(difficulty) : OIL_CRAB_MAX_DRUM_STACKS

  const p2Frame = nonNegInt(obj.p2Frame)
  const transitionStart = nonNegInt(obj.transitionStart)
  if (transitionStart !== undefined) out.transitionStart = transitionStart
  if (p2Frame !== undefined) out.p2Frame = p2Frame

  if (obj.broken && typeof obj.broken === 'object') {
    const rawBroken = obj.broken as Record<string, unknown>
    const broken: Partial<Record<OilCrabBreakPart, number>> = {}
    for (const part of VALID_BREAK_PARTS) {
      const frame = nonNegInt(rawBroken[part])
      if (frame !== undefined) broken[part] = frame
    }
    if (Object.keys(broken).length > 0) out.broken = broken
  }

  if (Array.isArray(obj.windows)) {
    const windows: OilCrabWindow[] = []
    for (const item of obj.windows) {
      if (!item || typeof item !== 'object') continue
      const w = item as Record<string, unknown>
      const start = nonNegInt(w.start)
      const end = nonNegInt(w.end)
      if (typeof w.kind === 'string' && VALID_WINDOW_KINDS.has(w.kind) && start !== undefined && end !== undefined && end > start) {
        windows.push({ kind: w.kind as OilCrabWindowKind, start, end })
      }
    }
    windows.sort((a, b) => a.start - b.start || a.end - b.end || a.kind.localeCompare(b.kind))
    if (windows.length > 0) out.windows = windows
  }

  if (Array.isArray(obj.targets)) {
    const targets: OilCrabTargetRule[] = []
    for (const item of obj.targets) {
      if (!item || typeof item !== 'object') continue
      const t = item as Record<string, unknown>
      const frame = nonNegInt(t.frame)
      const studentId = t.studentId == null ? undefined : nonNegInt(t.studentId)
      if (
        frame !== undefined
        && typeof t.part === 'string' && VALID_PARTS.has(t.part)
        && typeof t.action === 'string' && VALID_ACTIONS.has(t.action)
      ) {
        targets.push({
          frame,
          part: t.part as CrabPart,
          action: t.action as OilCrabActionScope,
          ...(studentId && studentId > 0 ? { studentId } : {}),
        })
      }
    }
    targets.sort((a, b) => a.frame - b.frame || a.action.localeCompare(b.action) || (a.studentId ?? 0) - (b.studentId ?? 0))
    if (targets.length > 0) out.targets = targets
  }

  if (Array.isArray(obj.drums)) {
    const byFrame = new Map<number, number>()
    for (const item of obj.drums) {
      if (!item || typeof item !== 'object') continue
      const d = item as Record<string, unknown>
      const frame = nonNegInt(d.frame)
      const stacks = nonNegInt(d.stacks)
      if (
        frame !== undefined
        && stacks !== undefined
        && stacks >= OIL_CRAB_MIN_DRUM_STACKS
        && stacks <= maxDrumStacks
      ) {
        // 同帧避免重复：保留最后一次录入
        byFrame.set(frame, stacks)
      }
    }
    const drums: OilCrabDrumEntry[] = [...byFrame.entries()]
      .map(([frame, stacks]) => ({ frame, stacks }))
      .sort((a, b) => a.frame - b.frame)
    if (drums.length > 0) out.drums = drums
  }

  return out
}

export function loadOilCrabStorage(storage: StorageLike | null = getDefaultStorage()): Record<number, CrabConfig> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(OIL_CRAB_LS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || parsed.version !== 1 || !parsed.byDifficulty || typeof parsed.byDifficulty !== 'object') {
      return {}
    }
    const result: Record<number, CrabConfig> = {}
    for (const [k, v] of Object.entries(parsed.byDifficulty as Record<string, unknown>)) {
      const diff = Number(k)
      if (!Number.isInteger(diff) || diff < 0 || diff > 15) continue
      const sanitized = sanitizeCrabConfig(v, diff)
      if (Object.keys(sanitized).length > 0) {
        result[diff] = sanitized
      }
    }
    return result
  } catch {
    return {}
  }
}

export function saveOilCrabStorage(
  byDifficulty: Record<number, CrabConfig>,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return
  try {
    const serialized: Record<string, CrabConfig> = {}
    for (const [k, v] of Object.entries(byDifficulty)) {
      const sanitized = sanitizeCrabConfig(v, Number(k))
      if (Object.keys(sanitized).length > 0) {
        serialized[k] = sanitized
      }
    }
    const payload: OilCrabStorageData = { version: 1, byDifficulty: serialized }
    storage.setItem(OIL_CRAB_LS_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota / restricted storage errors
  }
}

/** 从既有 Boss 机制校准提取 P2 与转场开始帧 */
export function extractPhaseFromBossCalibration(
  calibration: BossDifficultyCalibration | null,
): { p2Frame?: number; transitionStart?: number } {
  const p2 = calibration?.transitions.find((t) => t.phaseIndex === 1)
  if (!p2) return {}
  const start = Math.max(0, Math.round(p2.startFrame))
  const dur = p2.durationFrames && p2.durationFrames > 0 ? Math.round(p2.durationFrames) : 0
  if (dur > 0) {
    return {
      transitionStart: start,
      p2Frame: start + dur,
    }
  }
  return { p2Frame: start }
}

/** 将油桶蟹 P2 / 转场输入转换为既有 Boss 机制校准条目 */
export function phaseToBossTransition(
  p2Frame?: number,
  transitionStart?: number,
): CalibratedTransition | null {
  const safeP2 = nonNegInt(p2Frame)
  const safeTrans = nonNegInt(transitionStart)
  if (safeP2 === undefined && safeTrans === undefined) return null
  if (safeTrans !== undefined && safeP2 !== undefined && safeP2 > safeTrans) {
    return {
      phaseIndex: 1,
      startFrame: safeTrans,
      durationFrames: safeP2 - safeTrans,
    }
  }
  if (safeP2 !== undefined) {
    return { phaseIndex: 1, startFrame: safeP2 }
  }
  return { phaseIndex: 1, startFrame: safeTrans! }
}

/** 合并本地油桶蟹配置与既有 Boss 14 阶段校准，产出传给 Engine / crabState 的完整 CrabConfig */
export function resolveOilCrabConfig(
  difficulty: number,
  byDifficulty: Readonly<Record<number, CrabConfig>>,
  storage: StorageLike | null = getDefaultStorage(),
): CrabConfig {
  const base = sanitizeCrabConfig(byDifficulty[difficulty] ?? {}, difficulty)
  const bossCal = getBossCalibration(OIL_CRAB_BOSS_ID, difficulty, storage)
  const phase = extractPhaseFromBossCalibration(bossCal)
  return {
    ...base,
    ...(phase.transitionStart !== undefined ? { transitionStart: phase.transitionStart } : {}),
    ...(phase.p2Frame !== undefined ? { p2Frame: phase.p2Frame } : {}),
  }
}

export function isOilCrabConfigEmpty(config: CrabConfig): boolean {
  return (
    config.p2Frame === undefined
    && config.transitionStart === undefined
    && (!config.broken || Object.keys(config.broken).length === 0)
    && (!config.windows || config.windows.length === 0)
    && (!config.targets || config.targets.length === 0)
    && (!config.drums || config.drums.length === 0)
  )
}

/**
 * 核查油桶蟹配置的时间一致性：
 * - P1 部位（左螯/右螯/损坏的船体）破坏时刻不应跨越转场或进入 P2
 * - P2 起重机虚弱窗口 [start, end) 需位于已校准的 P2 时段内
 */
export function getOilCrabConsistencyWarnings(config: CrabConfig): OilCrabConsistencyWarning[] {
  const warnings: OilCrabConsistencyWarning[] = []
  const p1End = config.transitionStart ?? config.p2Frame

  if (p1End !== undefined && config.broken) {
    for (const part of VALID_BREAK_PARTS) {
      const frame = config.broken[part]
      if (frame !== undefined && frame >= p1End) {
        warnings.push({ code: 'break_after_transition', part, frame, p1End })
      }
    }
  }

  for (const win of config.windows ?? []) {
    if (win.kind !== 'groggy') continue
    if (config.p2Frame === undefined) {
      warnings.push({ code: 'groggy_without_p2', start: win.start, end: win.end })
    } else if (win.start < config.p2Frame) {
      warnings.push({ code: 'groggy_before_p2', start: win.start, end: win.end, p2Frame: config.p2Frame })
    }
  }

  return warnings
}

interface OilCrabStoreState {
  byDifficulty: Record<number, CrabConfig>
  revision: number
  getConfig: (difficulty: number) => CrabConfig
  setPhaseTiming: (difficulty: number, p2Frame?: number, transitionStart?: number) => void
  syncFromBossCalibration: (difficulty?: number) => void
  setBrokenPart: (difficulty: number, part: OilCrabBreakPart, frame?: number) => void
  addWindow: (difficulty: number, win: OilCrabWindow) => void
  removeWindow: (difficulty: number, index: number) => void
  upsertTarget: (difficulty: number, target: OilCrabTargetRule, replaceIndex?: number) => void
  removeTarget: (difficulty: number, index: number) => void
  upsertDrum: (difficulty: number, entry: OilCrabDrumEntry, replaceIndex?: number) => void
  removeDrum: (difficulty: number, index: number) => void
  replaceDifficultyConfig: (difficulty: number, config: CrabConfig | undefined) => void
  resetDifficulty: (difficulty: number) => void
}

function updateDifficultyConfig(
  prev: Record<number, CrabConfig>,
  difficulty: number,
  updater: (current: CrabConfig) => CrabConfig,
): Record<number, CrabConfig> {
  const current = sanitizeCrabConfig(prev[difficulty] ?? {}, difficulty)
  const updated = sanitizeCrabConfig(updater(current), difficulty)
  delete updated.p2Frame
  delete updated.transitionStart
  const next = { ...prev }
  if (Object.keys(updated).length === 0) {
    delete next[difficulty]
  } else {
    next[difficulty] = updated
  }
  saveOilCrabStorage(next)
  return next
}

export const useOilCrabStore = create<OilCrabStoreState>((set, get) => ({
  byDifficulty: loadOilCrabStorage(),
  revision: 0,

  getConfig: (difficulty) => resolveOilCrabConfig(difficulty, get().byDifficulty),

  setPhaseTiming: (difficulty, p2Frame, transitionStart) => {
    const trans = phaseToBossTransition(p2Frame, transitionStart)
    if (trans) {
      upsertPhaseTransitionCalibration(OIL_CRAB_BOSS_ID, difficulty, trans)
    } else {
      removePhaseTransitionCalibration(OIL_CRAB_BOSS_ID, difficulty, 1)
    }
    set((s) => ({ revision: s.revision + 1 }))
  },

  syncFromBossCalibration: () => {
    set((s) => ({ revision: s.revision + 1 }))
  },

  setBrokenPart: (difficulty, part, frame) => {
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => {
        const broken = { ...(cur.broken ?? {}) }
        const safe = nonNegInt(frame)
        if (safe === undefined) delete broken[part]
        else broken[part] = safe
        return { ...cur, broken }
      })
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  addWindow: (difficulty, win) => {
    const start = nonNegInt(win.start)
    const end = nonNegInt(win.end)
    if (start === undefined || end === undefined || end <= start) return
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => ({
        ...cur,
        windows: [...(cur.windows ?? []), { kind: win.kind, start, end }],
      }))
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  removeWindow: (difficulty, index) => {
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => ({
        ...cur,
        windows: (cur.windows ?? []).filter((_, i) => i !== index),
      }))
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  upsertTarget: (difficulty, target, replaceIndex) => {
    const frame = nonNegInt(target.frame)
    if (frame === undefined) return
    const normalized: OilCrabTargetRule = {
      frame,
      part: target.part,
      action: target.action,
      ...(target.studentId && target.studentId > 0 ? { studentId: Math.round(target.studentId) } : {}),
    }
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => {
        const list = [...(cur.targets ?? [])]
        if (replaceIndex !== undefined && replaceIndex >= 0 && replaceIndex < list.length) {
          list[replaceIndex] = normalized
        } else {
          list.push(normalized)
        }
        return { ...cur, targets: list }
      })
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  removeTarget: (difficulty, index) => {
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => ({
        ...cur,
        targets: (cur.targets ?? []).filter((_, i) => i !== index),
      }))
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  upsertDrum: (difficulty, entry, replaceIndex) => {
    const frame = nonNegInt(entry.frame)
    const stacks = nonNegInt(entry.stacks)
    const maxStacks = oilCrabDrumMaxStacks(difficulty)
    if (
      frame === undefined
      || stacks === undefined
      || stacks < OIL_CRAB_MIN_DRUM_STACKS
      || stacks > maxStacks
    ) {
      return
    }
    const normalized: OilCrabDrumEntry = { frame, stacks }
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => {
        const list = [...(cur.drums ?? [])]
        if (replaceIndex !== undefined && replaceIndex >= 0 && replaceIndex < list.length) {
          list[replaceIndex] = normalized
        } else {
          const sameFrameIdx = list.findIndex((item) => item.frame === frame)
          if (sameFrameIdx >= 0) list[sameFrameIdx] = normalized
          else list.push(normalized)
        }
        return { ...cur, drums: list }
      })
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  removeDrum: (difficulty, index) => {
    set((s) => {
      const byDifficulty = updateDifficultyConfig(s.byDifficulty, difficulty, (cur) => ({
        ...cur,
        drums: (cur.drums ?? []).filter((_, i) => i !== index),
      }))
      return { byDifficulty, revision: s.revision + 1 }
    })
  },

  replaceDifficultyConfig: (difficulty, config) => {
    const sanitized = config ? sanitizeCrabConfig(config, difficulty) : {}
    const trans = phaseToBossTransition(sanitized.p2Frame, sanitized.transitionStart)
    if (trans) {
      upsertPhaseTransitionCalibration(OIL_CRAB_BOSS_ID, difficulty, trans)
    } else {
      removePhaseTransitionCalibration(OIL_CRAB_BOSS_ID, difficulty, 1)
    }
    const localOnly: CrabConfig = { ...sanitized }
    delete localOnly.p2Frame
    delete localOnly.transitionStart
    set((s) => {
      const next = { ...s.byDifficulty }
      if (Object.keys(localOnly).length === 0) delete next[difficulty]
      else next[difficulty] = localOnly
      saveOilCrabStorage(next)
      return { byDifficulty: next, revision: s.revision + 1 }
    })
  },

  resetDifficulty: (difficulty) => {
    removePhaseTransitionCalibration(OIL_CRAB_BOSS_ID, difficulty, 1)
    set((s) => {
      const next = { ...s.byDifficulty }
      delete next[difficulty]
      saveOilCrabStorage(next)
      return { byDifficulty: next, revision: s.revision + 1 }
    })
  },
}))
