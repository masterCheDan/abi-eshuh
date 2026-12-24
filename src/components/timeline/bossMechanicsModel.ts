/**
 * Boss 机制背景层领域模型、时间裁剪、缩放度量、主题配色与按 Boss+难度持久化
 *
 * 纯 TypeScript 模块（零 React 依赖），供 Overlay / BossTrack / Popover / 单测共同复用。
 */

import type { BossData, BossPhaseTarget } from '../../types/boss'
import type { SupportedLocale } from '../../i18n'
import { getBossDifficultyCatalog } from '../../domain/multiTarget'
import {
  getBossMechanicsProfile,
  type BossMechanicsProfile,
  type BossSpecialStateTemplate,
  type PhaseTriggerType,
  type SpecialStateKind,
} from '../../data/bossMechanicsData'

export const FPS = 30
export const BOSS_CALIBRATION_LS_KEY = 'abi-boss-mechanics-calibration-v1'
export const BOSS_MECHANICS_VISIBLE_LS_KEY = 'abi-boss-mechanics-visible-v1'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface CalibratedTransition {
  /** 目标阶段序号（1-based：1 = P1→P2，2 = P2→P3） */
  phaseIndex: number
  /** 转场/新阶段开始帧（整数 >= 0） */
  startFrame: number
  /** 可选：转场持续帧数（整数 >= 0，默认 0 表示瞬时分界线） */
  durationFrames?: number
}

export interface CalibratedSpecialState {
  id: string
  templateId?: string
  kind: SpecialStateKind
  label?: string
  startFrame: number
  endFrame: number
}

export interface BossDifficultyCalibration {
  bossId: number
  difficulty: number
  transitions: CalibratedTransition[]
  specialStates: CalibratedSpecialState[]
  updatedAt: number
}

export interface BossCalibrationStoreData {
  version: 1
  entries: Record<string, BossDifficultyCalibration>
}

export interface ResolvedPhaseSlot {
  phaseIndex: number
  name: string
  fromDb: boolean
  triggerType: PhaseTriggerType
  startFrame: number | null
  transitionDurationFrames: number
  source: 'data' | 'manual' | 'missing'
  maxHp?: number
  defense?: number
  groggyGauge?: number
}

export interface RenderedPhaseBand {
  phaseIndex: number
  name: string
  fromDb: boolean
  startFrame: number
  endFrame: number
  originalStartFrame: number
  originalEndFrame: number
  clippedLeft: boolean
  clippedRight: boolean
  source: 'data' | 'manual'
  maxHp?: number
  defense?: number
}

export interface RenderedTransition {
  fromPhaseIndex: number
  toPhaseIndex: number
  fromName: string
  toName: string
  startFrame: number
  endFrame: number
  clippedLeft: boolean
  clippedRight: boolean
  source: 'data' | 'manual'
}

export interface RenderedSpecialState {
  id: string
  templateId?: string
  skillId?: string
  kind: SpecialStateKind
  label: string
  startFrame: number
  endFrame: number
  originalStartFrame: number
  originalEndFrame: number
  clippedLeft: boolean
  clippedRight: boolean
  source: 'data' | 'manual'
  /** 仅标预计（例如可能因击毁/实战变化而未触发） */
  estimated?: boolean
  /** 规则说明（悬浮提示展示） */
  note?: string
}

export interface PendingPeriodicRuleInfo {
  ruleId: string
  skillId: string
  anchorPhaseIndex: number
  estimated: boolean
  note: string
}

export interface BossMechanicsLayerModel {
  bossId: number
  difficulty: number
  totalFrames: number
  clipStart: number
  clipEnd: number
  phaseSlots: ResolvedPhaseSlot[]
  phases: RenderedPhaseBand[]
  transitions: RenderedTransition[]
  specialStates: RenderedSpecialState[]
  pendingPeriodicRules: PendingPeriodicRuleInfo[]
  templates: BossSpecialStateTemplate[]
  uncalibratedPhaseCount: number
  calibratedCount: number
}

export interface PlanPhaseTransitionInput {
  toPhaseIndex: number
  completeFrame: number
  /** Optional transition band duration (e.g. Oil Crab transitionStart -> p2Frame). */
  durationFrames?: number
}

export interface PlanPhaseTransitionState {
  startingPhaseIndex: number
  transitions: readonly PlanPhaseTransitionInput[]
}

export interface ResolveBossMechanicsInput {
  boss: BossData | null
  difficulty: number
  totalFrames: number
  locale: SupportedLocale
  calibration?: BossDifficultyCalibration | null
  /**
   * Unified plan-level phase transitions (from `useMultiTargetStore` / `useOilCrabStore`).
   * When provided, real phases are derived from `multiTarget` catalog (not raw `DifficultyStats.phases`),
   * and phase transition timestamps come exclusively from this plan state rather than `calibration.transitions`.
   */
  planPhaseState?: PlanPhaseTransitionState | null
  /** 可选自定义裁剪窗口（默认 [0, totalFrames]） */
  clipWindow?: { startFrame: number; endFrame: number } | null
  /** 仅用于测试或扩展：覆盖内置 Boss 机制档案 */
  profileOverride?: BossMechanicsProfile | null
}

// ═══════════════════════════════════════════════════
// 1. 时间格式化与解析
// ═══════════════════════════════════════════════════

export function formatFramesToTime(frames: number): string {
  const safe = Math.max(0, Math.round(frames))
  const wholeSec = Math.floor(safe / FPS)
  const rem = safe % FPS
  const mins = Math.floor(wholeSec / 60)
  const secs = wholeSec % 60
  const base = `${mins}:${String(secs).padStart(2, '0')}`
  if (rem === 0) return base
  const fracStr = String(Math.round((rem * 100) / FPS))
    .padStart(2, '0')
    .replace(/0+$/, '')
  return `${base}.${fracStr}`
}

/**
 * 解析用户输入时间为帧（30fps）。
 * 支持格式：
 * - `m:ss` / `m:ss.d`（如 `1:15`, `1:15.5`）
 * - 纯秒数（如 `75`, `75.5`）
 * - 帧数（如 `2250f`, `2250F`）
 */
export function parseTimeInputToFrames(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const frameMatch = /^(\d+)\s*[fF]$/.exec(trimmed)
  if (frameMatch) {
    const val = Number(frameMatch[1])
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null
  }

  const mmssMatch = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(trimmed)
  if (mmssMatch) {
    const mins = Number(mmssMatch[1])
    const secs = Number(mmssMatch[2])
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60 || secs < 0) return null
    return Math.round((mins * 60 + secs) * FPS)
  }

  const secMatch = /^(\d+(?:\.\d+)?)$/.exec(trimmed)
  if (secMatch) {
    const secs = Number(secMatch[1])
    if (!Number.isFinite(secs) || secs < 0) return null
    return Math.round(secs * FPS)
  }

  return null
}

// ═══════════════════════════════════════════════════
// 2. 持久化（按 Boss + 难度）
// ═══════════════════════════════════════════════════

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // storage may be unavailable in restricted environments
  }
  return null
}

export function calibrationKey(bossId: number, difficulty: number): string {
  return `${bossId}:${difficulty}`
}

function createEmptyStore(): BossCalibrationStoreData {
  return { version: 1, entries: {} }
}

function isValidKind(kind: unknown): kind is SpecialStateKind {
  return kind === 'groggy'
    || kind === 'vulnerable'
    || kind === 'shield'
    || kind === 'hazard'
    || kind === 'field'
    || kind === 'custom'
}

function sanitizeCalibration(raw: unknown): BossDifficultyCalibration | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const bossId = Number(obj.bossId)
  const difficulty = Number(obj.difficulty)
  if (!Number.isInteger(bossId) || bossId <= 0 || !Number.isInteger(difficulty) || difficulty < 0) {
    return null
  }

  const transitions: CalibratedTransition[] = Array.isArray(obj.transitions)
    ? obj.transitions
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map((item) => {
        const phaseIndex = Number(item.phaseIndex)
        const startFrame = Number(item.startFrame)
        const durationFrames = item.durationFrames == null ? 0 : Number(item.durationFrames)
        if (!Number.isInteger(phaseIndex) || phaseIndex < 1 || !Number.isFinite(startFrame) || startFrame < 0) {
          return null
        }
        return {
          phaseIndex,
          startFrame: Math.round(startFrame),
          ...(Number.isFinite(durationFrames) && durationFrames > 0
            ? { durationFrames: Math.round(durationFrames) }
            : {}),
        }
      })
      .filter((item): item is CalibratedTransition => item !== null)
    : []

  const specialStates: CalibratedSpecialState[] = Array.isArray(obj.specialStates)
    ? obj.specialStates
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map((item) => {
        const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null
        const startFrame = Number(item.startFrame)
        const endFrame = Number(item.endFrame)
        if (!id || !isValidKind(item.kind) || !Number.isFinite(startFrame) || !Number.isFinite(endFrame)) {
          return null
        }
        const s = Math.max(0, Math.round(startFrame))
        const e = Math.max(0, Math.round(endFrame))
        if (e <= s) return null
        return {
          id,
          ...(typeof item.templateId === 'string' && item.templateId ? { templateId: item.templateId } : {}),
          kind: item.kind,
          ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label.trim() } : {}),
          startFrame: s,
          endFrame: e,
        }
      })
      .filter((item): item is CalibratedSpecialState => item !== null)
    : []

  return {
    bossId,
    difficulty,
    transitions,
    specialStates,
    updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : Date.now(),
  }
}

export function loadCalibrationStore(storage: StorageLike | null = getDefaultStorage()): BossCalibrationStoreData {
  if (!storage) return createEmptyStore()
  try {
    const raw = storage.getItem(BOSS_CALIBRATION_LS_KEY)
    if (!raw) return createEmptyStore()
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || parsed.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object') {
      return createEmptyStore()
    }
    const entries: Record<string, BossDifficultyCalibration> = {}
    for (const [key, val] of Object.entries(parsed.entries as Record<string, unknown>)) {
      const sanitized = sanitizeCalibration(val)
      if (sanitized) entries[key] = sanitized
    }
    return { version: 1, entries }
  } catch {
    return createEmptyStore()
  }
}

export function saveCalibrationStore(
  store: BossCalibrationStoreData,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(BOSS_CALIBRATION_LS_KEY, JSON.stringify(store))
  } catch {
    // ignore quota / privacy mode errors
  }
}

export function getBossCalibration(
  bossId: number,
  difficulty: number,
  storage: StorageLike | null = getDefaultStorage(),
): BossDifficultyCalibration | null {
  const store = loadCalibrationStore(storage)
  return store.entries[calibrationKey(bossId, difficulty)] ?? null
}

function ensureEntry(
  store: BossCalibrationStoreData,
  bossId: number,
  difficulty: number,
): BossDifficultyCalibration {
  const key = calibrationKey(bossId, difficulty)
  const existing = store.entries[key]
  if (existing) return existing
  return {
    bossId,
    difficulty,
    transitions: [],
    specialStates: [],
    updatedAt: Date.now(),
  }
}

export function upsertPhaseTransitionCalibration(
  bossId: number,
  difficulty: number,
  transition: CalibratedTransition,
  storage: StorageLike | null = getDefaultStorage(),
): BossDifficultyCalibration {
  const store = loadCalibrationStore(storage)
  const entry = ensureEntry(store, bossId, difficulty)
  const normalized: CalibratedTransition = {
    phaseIndex: Math.max(1, Math.round(transition.phaseIndex)),
    startFrame: Math.max(0, Math.round(transition.startFrame)),
    ...(transition.durationFrames && transition.durationFrames > 0
      ? { durationFrames: Math.round(transition.durationFrames) }
      : {}),
  }
  const filtered = entry.transitions.filter((t) => t.phaseIndex !== normalized.phaseIndex)
  const next: BossDifficultyCalibration = {
    ...entry,
    transitions: [...filtered, normalized].sort((a, b) => a.phaseIndex - b.phaseIndex),
    updatedAt: Date.now(),
  }
  store.entries[calibrationKey(bossId, difficulty)] = next
  saveCalibrationStore(store, storage)
  return next
}

export function removePhaseTransitionCalibration(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  storage: StorageLike | null = getDefaultStorage(),
): BossDifficultyCalibration | null {
  const store = loadCalibrationStore(storage)
  const key = calibrationKey(bossId, difficulty)
  const entry = store.entries[key]
  if (!entry) return null
  const nextTransitions = entry.transitions.filter((t) => t.phaseIndex !== phaseIndex)
  if (nextTransitions.length === 0 && entry.specialStates.length === 0) {
    delete store.entries[key]
    saveCalibrationStore(store, storage)
    return null
  }
  const next: BossDifficultyCalibration = {
    ...entry,
    transitions: nextTransitions,
    updatedAt: Date.now(),
  }
  store.entries[key] = next
  saveCalibrationStore(store, storage)
  return next
}

export function upsertSpecialStateCalibration(
  bossId: number,
  difficulty: number,
  state: CalibratedSpecialState,
  storage: StorageLike | null = getDefaultStorage(),
): BossDifficultyCalibration {
  const store = loadCalibrationStore(storage)
  const entry = ensureEntry(store, bossId, difficulty)
  const startFrame = Math.max(0, Math.round(state.startFrame))
  const endFrame = Math.max(startFrame + 1, Math.round(state.endFrame))
  const normalized: CalibratedSpecialState = {
    ...state,
    startFrame,
    endFrame,
  }
  const filtered = entry.specialStates.filter((s) => s.id !== normalized.id)
  const next: BossDifficultyCalibration = {
    ...entry,
    specialStates: [...filtered, normalized].sort((a, b) => a.startFrame - b.startFrame),
    updatedAt: Date.now(),
  }
  store.entries[calibrationKey(bossId, difficulty)] = next
  saveCalibrationStore(store, storage)
  return next
}

export function removeSpecialStateCalibration(
  bossId: number,
  difficulty: number,
  stateId: string,
  storage: StorageLike | null = getDefaultStorage(),
): BossDifficultyCalibration | null {
  const store = loadCalibrationStore(storage)
  const key = calibrationKey(bossId, difficulty)
  const entry = store.entries[key]
  if (!entry) return null
  const nextStates = entry.specialStates.filter((s) => s.id !== stateId)
  if (entry.transitions.length === 0 && nextStates.length === 0) {
    delete store.entries[key]
    saveCalibrationStore(store, storage)
    return null
  }
  const next: BossDifficultyCalibration = {
    ...entry,
    specialStates: nextStates,
    updatedAt: Date.now(),
  }
  store.entries[key] = next
  saveCalibrationStore(store, storage)
  return next
}

export function clearBossCalibration(
  bossId: number,
  difficulty: number,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  const store = loadCalibrationStore(storage)
  const key = calibrationKey(bossId, difficulty)
  if (key in store.entries) {
    delete store.entries[key]
    saveCalibrationStore(store, storage)
  }
}

/** 仅清空手动标定的特殊状态条纹，保留转场记录（避免误清油桶蟹 p2Frame） */
export function clearSpecialStateCalibrations(
  bossId: number,
  difficulty: number,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  const store = loadCalibrationStore(storage)
  const key = calibrationKey(bossId, difficulty)
  const entry = store.entries[key]
  if (!entry || entry.specialStates.length === 0) return
  if (entry.transitions.length === 0) {
    delete store.entries[key]
  } else {
    store.entries[key] = {
      ...entry,
      specialStates: [],
      updatedAt: Date.now(),
    }
  }
  saveCalibrationStore(store, storage)
}

export function loadBossMechanicsVisible(storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return true
  try {
    const raw = storage.getItem(BOSS_MECHANICS_VISIBLE_LS_KEY)
    if (raw === '0' || raw === 'false') return false
    return true
  } catch {
    return true
  }
}

export function saveBossMechanicsVisible(
  visible: boolean,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(BOSS_MECHANICS_VISIBLE_LS_KEY, visible ? '1' : '0')
  } catch {
    // ignore
  }
}

// ═══════════════════════════════════════════════════
// 3. 机制背景层计算与时间裁剪
// ═══════════════════════════════════════════════════

function buildPhaseSlots(
  boss: BossData,
  difficulty: number,
  locale: SupportedLocale,
  profile: BossMechanicsProfile | null,
  calibration: BossDifficultyCalibration | null,
): ResolvedPhaseSlot[] {
  const diffStats = boss.DifficultyStats?.[difficulty] ?? null
  const dbPhases: BossPhaseTarget[] =
    diffStats?.phases && diffStats.phases.length > 1 && profile?.dbPhasesMode !== 'terrain_variants'
      ? diffStats.phases
      : []

  const calByPhase = new Map<number, CalibratedTransition>()
  for (const t of calibration?.transitions ?? []) {
    calByPhase.set(t.phaseIndex, t)
  }

  // 1) 优先读取 Boss 数据库 DifficultyStats.phases
  if (dbPhases.length > 1) {
    return dbPhases.map((phase, index) => {
      const known = profile?.knownPhases?.[index]
      if (index === 0) {
        return {
          phaseIndex: 0,
          name: phase.name || known?.label[locale] || 'P1',
          fromDb: true,
          triggerType: 'battle_start',
          startFrame: 0,
          transitionDurationFrames: 0,
          source: 'data',
          maxHp: phase.maxHp,
          defense: phase.defense,
          groggyGauge: phase.groggyGauge,
        }
      }
      const manual = calByPhase.get(index)
      if (manual) {
        return {
          phaseIndex: index,
          name: phase.name || known?.label[locale] || `P${index + 1}`,
          fromDb: true,
          triggerType: known?.triggerType ?? 'hp_threshold',
          startFrame: manual.startFrame,
          transitionDurationFrames: manual.durationFrames ?? 0,
          source: 'manual',
          maxHp: phase.maxHp,
          defense: phase.defense,
          groggyGauge: phase.groggyGauge,
        }
      }
      if (typeof known?.fixedStartFrame === 'number') {
        return {
          phaseIndex: index,
          name: phase.name || known.label[locale],
          fromDb: true,
          triggerType: 'fixed_time',
          startFrame: known.fixedStartFrame,
          transitionDurationFrames: known.fixedTransitionDurationFrames ?? 0,
          source: 'data',
          maxHp: phase.maxHp,
          defense: phase.defense,
          groggyGauge: phase.groggyGauge,
        }
      }
      return {
        phaseIndex: index,
        name: phase.name || known?.label[locale] || `P${index + 1}`,
        fromDb: true,
        triggerType: known?.triggerType ?? 'hp_threshold',
        startFrame: null,
        transitionDurationFrames: 0,
        source: 'missing',
        maxHp: phase.maxHp,
        defense: phase.defense,
        groggyGauge: phase.groggyGauge,
      }
    })
  }

  // 2) 数据库仅单实体但档案声明了已知多阶段（绝不虚构固定时刻或后续阶段 HP）
  if (profile?.knownPhases && profile.knownPhases.length > 0) {
    return profile.knownPhases.map((meta, index) => {
      const resolvedMaxHp = meta.omitDbStats ? undefined : diffStats?.maxHp
      const resolvedDefense = meta.fixedDefense ?? (meta.omitDbStats ? undefined : diffStats?.defense)
      const resolvedGroggy = meta.omitDbStats ? undefined : diffStats?.groggyGauge
      if (index === 0) {
        return {
          phaseIndex: 0,
          name: meta.label[locale],
          fromDb: false,
          triggerType: 'battle_start',
          startFrame: 0,
          transitionDurationFrames: 0,
          source: 'data',
          maxHp: resolvedMaxHp,
          defense: resolvedDefense,
          groggyGauge: resolvedGroggy,
        }
      }
      const manual = calByPhase.get(index)
      if (manual) {
        return {
          phaseIndex: index,
          name: meta.label[locale],
          fromDb: false,
          triggerType: meta.triggerType,
          startFrame: manual.startFrame,
          transitionDurationFrames: manual.durationFrames ?? 0,
          source: 'manual',
          maxHp: resolvedMaxHp,
          defense: resolvedDefense,
          groggyGauge: resolvedGroggy,
        }
      }
      if (typeof meta.fixedStartFrame === 'number') {
        return {
          phaseIndex: index,
          name: meta.label[locale],
          fromDb: false,
          triggerType: 'fixed_time',
          startFrame: meta.fixedStartFrame,
          transitionDurationFrames: meta.fixedTransitionDurationFrames ?? 0,
          source: 'data',
          maxHp: resolvedMaxHp,
          defense: resolvedDefense,
          groggyGauge: resolvedGroggy,
        }
      }
      return {
        phaseIndex: index,
        name: meta.label[locale],
        fromDb: false,
        triggerType: meta.triggerType,
        startFrame: null,
        transitionDurationFrames: 0,
        source: 'missing',
        maxHp: resolvedMaxHp,
        defense: resolvedDefense,
        groggyGauge: resolvedGroggy,
      }
    })
  }

  // 3) 单阶段 Boss
  return [
    {
      phaseIndex: 0,
      name: diffStats?.name ?? boss.Name,
      fromDb: Boolean(diffStats),
      triggerType: 'battle_start',
      startFrame: 0,
      transitionDurationFrames: 0,
      source: 'data',
      maxHp: diffStats?.maxHp,
      defense: diffStats?.defense,
      groggyGauge: diffStats?.groggyGauge,
    },
  ]
}

function clipSpan(
  startFrame: number,
  endFrame: number,
  clipStart: number,
  clipEnd: number,
): { start: number; end: number; clippedLeft: boolean; clippedRight: boolean } | null {
  if (endFrame <= clipStart || startFrame >= clipEnd) return null
  const start = Math.max(clipStart, startFrame)
  const end = Math.min(clipEnd, endFrame)
  if (end <= start) return null
  return {
    start,
    end,
    clippedLeft: start > startFrame,
    clippedRight: end < endFrame,
  }
}

function buildPlanCatalogPhaseSlots(
  boss: BossData,
  difficulty: number,
  locale: SupportedLocale,
  profile: BossMechanicsProfile | null,
  planPhaseState: PlanPhaseTransitionState,
): ResolvedPhaseSlot[] | null {
  const catalog = getBossDifficultyCatalog(boss.Id, difficulty)
  if (!catalog || catalog.phases.length === 0) return null

  const diffStats = boss.DifficultyStats?.[difficulty] ?? null
  const dbPhases: BossPhaseTarget[] =
    diffStats?.phases && diffStats.phases.length > 1 && profile?.dbPhasesMode !== 'terrain_variants'
      ? diffStats.phases
      : []

  const maxPhase = catalog.phases.length - 1
  const safeStart = Math.max(0, Math.min(maxPhase, Math.trunc(planPhaseState.startingPhaseIndex)))
  const trByPhase = new Map<number, PlanPhaseTransitionInput>()
  for (const tr of planPhaseState.transitions) {
    if (tr.toPhaseIndex > safeStart && tr.toPhaseIndex <= maxPhase) {
      trByPhase.set(tr.toPhaseIndex, tr)
    }
  }

  const slots: ResolvedPhaseSlot[] = []
  for (const phaseDef of catalog.phases) {
    const idx = phaseDef.phaseIndex
    if (idx < safeStart) continue

    const dbPhase = dbPhases[idx]
    const known = profile?.knownPhases?.[idx]
    const name = phaseDef.name || dbPhase?.name || known?.label[locale] || phaseDef.code
    const maxHp = dbPhase?.maxHp ?? (idx === 0 && !known?.omitDbStats ? diffStats?.maxHp : undefined)
    const defense = known?.fixedDefense ?? dbPhase?.defense ?? (idx === 0 && !known?.omitDbStats ? diffStats?.defense : undefined)
    const groggyGauge = dbPhase?.groggyGauge ?? (idx === 0 && !known?.omitDbStats ? diffStats?.groggyGauge : undefined)
    const fromDb = Boolean(dbPhase || (idx === 0 && diffStats))

    if (idx === safeStart) {
      slots.push({
        phaseIndex: idx,
        name,
        fromDb,
        triggerType: 'battle_start',
        startFrame: 0,
        transitionDurationFrames: 0,
        source: 'data',
        maxHp,
        defense,
        groggyGauge,
      })
      continue
    }

    const tr = trByPhase.get(idx)
    if (tr) {
      const durationFrames =
        tr.durationFrames && tr.durationFrames > 0
          ? Math.min(Math.round(tr.completeFrame), Math.round(tr.durationFrames))
          : 0
      const startFrame = Math.max(0, Math.round(tr.completeFrame) - durationFrames)
      slots.push({
        phaseIndex: idx,
        name,
        fromDb,
        triggerType: known?.triggerType ?? 'hp_threshold',
        startFrame,
        transitionDurationFrames: durationFrames,
        source: 'manual',
        maxHp,
        defense,
        groggyGauge,
      })
      continue
    }

    slots.push({
      phaseIndex: idx,
      name,
      fromDb,
      triggerType: known?.triggerType ?? 'hp_threshold',
      startFrame: null,
      transitionDurationFrames: 0,
      source: 'missing',
      maxHp,
      defense,
      groggyGauge,
    })
  }

  return slots
}

export function resolveBossMechanicsLayer(input: ResolveBossMechanicsInput): BossMechanicsLayerModel | null {
  const { boss, difficulty, locale, calibration = null, planPhaseState = null } = input
  if (!boss) return null

  const totalFrames = Math.max(0, Math.round(input.totalFrames))
  const clipStart = input.clipWindow
    ? Math.max(0, Math.min(totalFrames, Math.round(input.clipWindow.startFrame)))
    : 0
  const clipEnd = input.clipWindow
    ? Math.max(clipStart, Math.min(totalFrames, Math.round(input.clipWindow.endFrame)))
    : totalFrames

  const profile = input.profileOverride !== undefined
    ? input.profileOverride
    : getBossMechanicsProfile(boss.Id)
  const diffStats = boss.DifficultyStats?.[difficulty] ?? null

  const phaseSlots =
    (planPhaseState ? buildPlanCatalogPhaseSlots(boss, difficulty, locale, profile, planPhaseState) : null) ??
    buildPhaseSlots(boss, difficulty, locale, profile, calibration)

  // 只对拥有可靠时间点或手动标定时间点的阶段生成底色带与转场；缺失时点绝不虚构
  const timedSlots = phaseSlots
    .filter((slot): slot is ResolvedPhaseSlot & { startFrame: number; source: 'data' | 'manual' } =>
      slot.startFrame !== null && slot.source !== 'missing',
    )
    .sort((a, b) => a.startFrame - b.startFrame || a.phaseIndex - b.phaseIndex)

  const phases: RenderedPhaseBand[] = []
  const transitions: RenderedTransition[] = []
  const phaseBodyBounds = new Map<number, { startFrame: number; endFrame: number; hasNextPhase: boolean }>()

  for (let i = 0; i < timedSlots.length; i++) {
    const current = timedSlots[i]
    const next = timedSlots[i + 1]

    // 转场区间（仅从第 2 个有序阶段开始）
    let bodyStart = current.startFrame
    if (i > 0) {
      const prev = timedSlots[i - 1]
      const rawTransStart = current.startFrame
      const naturalTransEnd = rawTransStart + Math.max(0, current.transitionDurationFrames)
      const rawTransEnd = next ? Math.min(next.startFrame, naturalTransEnd) : naturalTransEnd
      bodyStart = Math.min(totalFrames, rawTransEnd)

      if (rawTransEnd > rawTransStart) {
        const clippedTrans = clipSpan(rawTransStart, rawTransEnd, clipStart, clipEnd)
        if (clippedTrans) {
          transitions.push({
            fromPhaseIndex: prev.phaseIndex,
            toPhaseIndex: current.phaseIndex,
            fromName: prev.name,
            toName: current.name,
            startFrame: clippedTrans.start,
            endFrame: clippedTrans.end,
            clippedLeft: clippedTrans.clippedLeft,
            clippedRight: clippedTrans.clippedRight,
            source: current.source,
          })
        }
      } else if (rawTransStart >= clipStart && rawTransStart <= clipEnd) {
        transitions.push({
          fromPhaseIndex: prev.phaseIndex,
          toPhaseIndex: current.phaseIndex,
          fromName: prev.name,
          toName: current.name,
          startFrame: rawTransStart,
          endFrame: rawTransStart,
          clippedLeft: false,
          clippedRight: false,
          source: current.source,
        })
      }
    }

    const bodyEnd = next ? next.startFrame : totalFrames
    if (bodyEnd > bodyStart) {
      phaseBodyBounds.set(current.phaseIndex, {
        startFrame: bodyStart,
        endFrame: bodyEnd,
        hasNextPhase: Boolean(next),
      })
    }
    const clipped = clipSpan(bodyStart, bodyEnd, clipStart, clipEnd)
    if (clipped) {
      phases.push({
        phaseIndex: current.phaseIndex,
        name: current.name,
        fromDb: current.fromDb,
        startFrame: clipped.start,
        endFrame: clipped.end,
        originalStartFrame: bodyStart,
        originalEndFrame: bodyEnd,
        clippedLeft: clipped.clippedLeft,
        clippedRight: clipped.clippedRight,
        source: current.source,
        maxHp: current.maxHp,
        defense: current.defense,
      })
    }
  }

  // 特殊状态模板：结合档案 + 若数据库含 groggyGauge 则确保有失衡模板
  const baseTemplates = profile?.specialStateTemplates ?? []
  const templates: BossSpecialStateTemplate[] =
    baseTemplates.length > 0
      ? baseTemplates.filter((tpl) => tpl.minDifficulty == null || difficulty >= tpl.minDifficulty)
      : diffStats?.groggyGauge
        ? [{
            id: 'groggy',
            kind: 'groggy',
            label: { zh: '失衡虚弱 (Groggy)', en: 'Groggy / Down', ja: 'グロッキー' },
          }]
        : []

  const templateMap = new Map<string, BossSpecialStateTemplate>()
  for (const tpl of templates) templateMap.set(tpl.id, tpl)

  const specialStates: RenderedSpecialState[] = []
  const pendingPeriodicRules: PendingPeriodicRuleInfo[] = []

  // A0) 基于 raids.json 核对的阶段锚定周期机制（随锚定阶段起止自动展开和裁剪）
  for (const rule of profile?.periodicRules ?? []) {
    if (rule.minDifficulty != null && difficulty < rule.minDifficulty) continue
    if (rule.maxDifficulty != null && difficulty > rule.maxDifficulty) continue
    if (rule.intervalFrames <= 0 || rule.steps.length === 0) continue

    const anchor = phaseBodyBounds.get(rule.anchorPhaseIndex)
    if (!anchor) {
      pendingPeriodicRules.push({
        ruleId: rule.id,
        skillId: rule.skillId,
        anchorPhaseIndex: rule.anchorPhaseIndex,
        estimated: Boolean(rule.estimated),
        note: rule.note[locale],
      })
      continue
    }

    const phaseLimit = rule.clipToPhaseEnd === false ? totalFrames : anchor.endFrame
    const maxIterations = rule.maxCount != null ? Math.min(rule.maxCount, 200) : 200
    for (let idx = 0; idx < maxIterations; idx++) {
      const rawStart = anchor.startFrame + rule.startOffsetFrames + idx * rule.intervalFrames
      if (rawStart >= phaseLimit || rawStart >= totalFrames) break

      const rawEnd = rule.durationFrames != null && rule.durationFrames > 0
        ? rawStart + rule.durationFrames
        : rule.maxCount != null && idx + 1 >= rule.maxCount
          ? phaseLimit
          : rawStart + rule.intervalFrames

      // 仅按真实后续阶段边界截断；时间轴上限裁剪交给 clipSpan 以准确记录 clippedRight
      const boundedEnd = rule.clipToPhaseEnd !== false && anchor.hasNextPhase
        ? Math.min(rawEnd, phaseLimit)
        : rawEnd
      if (boundedEnd <= rawStart) continue

      const clipped = clipSpan(rawStart, boundedEnd, clipStart, clipEnd)
      if (!clipped) continue

      const step = rule.steps[idx % rule.steps.length]
      const baseLabel = step.label[locale]
      const label = rule.steps.length === 1 && (rule.maxCount == null || rule.maxCount > 1)
        ? `${baseLabel} #${idx + 1}`
        : baseLabel

      specialStates.push({
        id: `periodic-${rule.id}-${idx}`,
        skillId: rule.skillId,
        kind: step.kind,
        label,
        startFrame: clipped.start,
        endFrame: clipped.end,
        originalStartFrame: rawStart,
        originalEndFrame: boundedEnd,
        clippedLeft: clipped.clippedLeft,
        clippedRight: clipped.clippedRight,
        source: 'data',
        estimated: Boolean(rule.estimated),
        note: rule.note[locale],
      })
    }
  }

  // A) 来自可靠数据的确定性特殊状态（若有）
  for (const tpl of templates) {
    if (!tpl.fixedIntervals || tpl.fixedIntervals.length === 0) continue
    tpl.fixedIntervals.forEach((interval, idx) => {
      if (interval.minDifficulty != null && difficulty < interval.minDifficulty) return
      if (interval.maxDifficulty != null && difficulty > interval.maxDifficulty) return
      const clipped = clipSpan(interval.startFrame, interval.endFrame, clipStart, clipEnd)
      if (!clipped) return
      specialStates.push({
        id: `data-${tpl.id}-${idx}`,
        templateId: tpl.id,
        kind: tpl.kind,
        label: tpl.label[locale],
        startFrame: clipped.start,
        endFrame: clipped.end,
        originalStartFrame: interval.startFrame,
        originalEndFrame: interval.endFrame,
        clippedLeft: clipped.clippedLeft,
        clippedRight: clipped.clippedRight,
        source: 'data',
      })
    })
  }

  // B) 来自用户手动标定的特殊状态
  for (const cal of calibration?.specialStates ?? []) {
    const clipped = clipSpan(cal.startFrame, cal.endFrame, clipStart, clipEnd)
    if (!clipped) continue
    const tpl = cal.templateId ? templateMap.get(cal.templateId) : undefined
    specialStates.push({
      id: cal.id,
      templateId: cal.templateId,
      kind: cal.kind,
      label: cal.label || tpl?.label[locale] || cal.kind,
      startFrame: clipped.start,
      endFrame: clipped.end,
      originalStartFrame: cal.startFrame,
      originalEndFrame: cal.endFrame,
      clippedLeft: clipped.clippedLeft,
      clippedRight: clipped.clippedRight,
      source: 'manual',
    })
  }

  specialStates.sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame)

  const uncalibratedPhaseCount = phaseSlots.filter((slot) => slot.source === 'missing').length
  const calibratedCount =
    (planPhaseState ? planPhaseState.transitions.length : (calibration?.transitions.length ?? 0)) +
    (calibration?.specialStates.length ?? 0)

  return {
    bossId: boss.Id,
    difficulty,
    totalFrames,
    clipStart,
    clipEnd,
    phaseSlots,
    phases,
    transitions,
    specialStates,
    pendingPeriodicRules,
    templates,
    uncalibratedPhaseCount,
    calibratedCount,
  }
}

// ═══════════════════════════════════════════════════
// 4. 缩放像素度量 & 主题配色
// ═══════════════════════════════════════════════════

export interface BandPixelMetrics {
  leftPx: number
  widthPx: number
  labelMode: 'none' | 'compact' | 'full'
}

export function bandPixelMetrics(
  startFrame: number,
  endFrame: number,
  pxPerFrame: number,
  minWidthPx = 2,
): BandPixelMetrics {
  const leftPx = startFrame * pxPerFrame
  const rawWidth = Math.max(0, (endFrame - startFrame) * pxPerFrame)
  const widthPx = Math.max(minWidthPx, rawWidth)
  const labelMode: BandPixelMetrics['labelMode'] =
    widthPx < 36 ? 'none' : widthPx < 104 ? 'compact' : 'full'
  return { leftPx, widthPx, labelMode }
}

export interface PhaseThemeStyle {
  overlayBg: string
  trackBg: string
  border: string
  badgeBg: string
  badgeText: string
}

const PHASE_PALETTE_DARK: PhaseThemeStyle[] = [
  {
    overlayBg: 'rgba(56, 189, 248, 0.045)',
    trackBg: 'rgba(56, 189, 248, 0.12)',
    border: 'rgba(56, 189, 248, 0.35)',
    badgeBg: 'rgba(56, 189, 248, 0.20)',
    badgeText: '#7dd3fc',
  },
  {
    overlayBg: 'rgba(251, 191, 36, 0.055)',
    trackBg: 'rgba(251, 191, 36, 0.13)',
    border: 'rgba(251, 191, 36, 0.40)',
    badgeBg: 'rgba(251, 191, 36, 0.20)',
    badgeText: '#fde68a',
  },
  {
    overlayBg: 'rgba(192, 132, 252, 0.06)',
    trackBg: 'rgba(192, 132, 252, 0.14)',
    border: 'rgba(192, 132, 252, 0.42)',
    badgeBg: 'rgba(192, 132, 252, 0.22)',
    badgeText: '#e9d5ff',
  },
  {
    overlayBg: 'rgba(52, 211, 153, 0.055)',
    trackBg: 'rgba(52, 211, 153, 0.13)',
    border: 'rgba(52, 211, 153, 0.38)',
    badgeBg: 'rgba(52, 211, 153, 0.20)',
    badgeText: '#a7f3d0',
  },
]

const PHASE_PALETTE_LIGHT: PhaseThemeStyle[] = [
  {
    overlayBg: 'rgba(2, 132, 199, 0.055)',
    trackBg: 'rgba(2, 132, 199, 0.11)',
    border: 'rgba(2, 132, 199, 0.32)',
    badgeBg: 'rgba(2, 132, 199, 0.16)',
    badgeText: '#0369a1',
  },
  {
    overlayBg: 'rgba(217, 119, 6, 0.065)',
    trackBg: 'rgba(217, 119, 6, 0.12)',
    border: 'rgba(217, 119, 6, 0.36)',
    badgeBg: 'rgba(217, 119, 6, 0.16)',
    badgeText: '#b45309',
  },
  {
    overlayBg: 'rgba(147, 51, 234, 0.065)',
    trackBg: 'rgba(147, 51, 234, 0.12)',
    border: 'rgba(147, 51, 234, 0.36)',
    badgeBg: 'rgba(147, 51, 234, 0.16)',
    badgeText: '#7e22ce',
  },
  {
    overlayBg: 'rgba(5, 150, 105, 0.06)',
    trackBg: 'rgba(5, 150, 105, 0.11)',
    border: 'rgba(5, 150, 105, 0.34)',
    badgeBg: 'rgba(5, 150, 105, 0.16)',
    badgeText: '#047857',
  },
]

export function getPhaseThemeStyle(phaseIndex: number, theme: 'light' | 'dark'): PhaseThemeStyle {
  const palette = theme === 'light' ? PHASE_PALETTE_LIGHT : PHASE_PALETTE_DARK
  return palette[Math.abs(phaseIndex) % palette.length]
}

export interface TransitionThemeStyle {
  lineColor: string
  bandBg: string
  badgeBg: string
  badgeText: string
}

export function getTransitionThemeStyle(theme: 'light' | 'dark'): TransitionThemeStyle {
  if (theme === 'light') {
    return {
      lineColor: 'rgba(217, 119, 6, 0.85)',
      bandBg: 'repeating-linear-gradient(45deg, rgba(217, 119, 6, 0.16) 0px, rgba(217, 119, 6, 0.16) 4px, rgba(217, 119, 6, 0.04) 4px, rgba(217, 119, 6, 0.04) 8px)',
      badgeBg: 'rgba(254, 243, 199, 0.96)',
      badgeText: '#92400e',
    }
  }
  return {
    lineColor: 'rgba(251, 191, 36, 0.85)',
    bandBg: 'repeating-linear-gradient(45deg, rgba(251, 191, 36, 0.18) 0px, rgba(251, 191, 36, 0.18) 4px, rgba(251, 191, 36, 0.04) 4px, rgba(251, 191, 36, 0.04) 8px)',
    badgeBg: 'rgba(45, 32, 10, 0.92)',
    badgeText: '#fde68a',
  }
}

export interface SpecialStateThemeStyle {
  stripeBg: string
  border: string
  chipBg: string
  chipText: string
}

const STATE_RGB: Record<SpecialStateKind, { dark: string; light: string; textDark: string; textLight: string }> = {
  groggy: { dark: '52, 211, 153', light: '5, 150, 105', textDark: '#6ee7b7', textLight: '#047857' },
  vulnerable: { dark: '56, 189, 248', light: '2, 132, 199', textDark: '#7dd3fc', textLight: '#0369a1' },
  shield: { dark: '251, 191, 36', light: '217, 119, 6', textDark: '#fde68a', textLight: '#b45309' },
  hazard: { dark: '248, 113, 113', light: '220, 38, 38', textDark: '#fca5a5', textLight: '#b91c1c' },
  field: { dark: '192, 132, 252', light: '147, 51, 234', textDark: '#d8b4fe', textLight: '#7e22ce' },
  custom: { dark: '148, 163, 184', light: '71, 85, 105', textDark: '#cbd5e1', textLight: '#334155' },
}

export function getSpecialStateThemeStyle(kind: SpecialStateKind, theme: 'light' | 'dark'): SpecialStateThemeStyle {
  const entry = STATE_RGB[kind] ?? STATE_RGB.custom
  const rgb = theme === 'light' ? entry.light : entry.dark
  const stripeAlpha = theme === 'light' ? 0.16 : 0.15
  const baseAlpha = theme === 'light' ? 0.045 : 0.04
  return {
    stripeBg: `repeating-linear-gradient(135deg, rgba(${rgb}, ${stripeAlpha}) 0px, rgba(${rgb}, ${stripeAlpha}) 4px, rgba(${rgb}, ${baseAlpha}) 4px, rgba(${rgb}, ${baseAlpha}) 9px)`,
    border: `rgba(${rgb}, ${theme === 'light' ? 0.55 : 0.5})`,
    chipBg: `rgba(${rgb}, ${theme === 'light' ? 0.18 : 0.22})`,
    chipText: theme === 'light' ? entry.textLight : entry.textDark,
  }
}
