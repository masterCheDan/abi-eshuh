import type { Student } from '../types/student'
import type { BossData, BossPhaseTarget } from '../types/boss'

/** Inputs are pre-skill base stats. Equipment/bond/support bonuses may be entered here in manual mode. */
export interface DamageStudentStats {
  level: number
  attack: number
  defense: number
  accuracy: number
  critical: number
  criticalDamage: number
  stability: number
}

export interface StudentGrowthConfig {
  mode: 'auto' | 'manual'
  level: number
  equipment: [number, number, number]
  weaponLevel?: number
  bondLevel: number
  includeAltBonds?: boolean
  potential: { hp: number; atk: number; heal: number }
}

/** 恒开启且互斥的三选一伤害统计范围 */
export type DamageScopeMode = 'ex_only' | 'skills' | 'all_with_aa'

/** 时间截取的显示与编辑单位 */
export type TimeSliceDisplayUnit = 'ms' | 'frame'

/** 可选功能 2：时间轴区间截取（内部以无损整数帧存储，null 表示 0 帧 / 全轴末尾） */
export interface DamageTimeWindowConfig {
  enabled: boolean
  startFrame: number | null
  endFrame: number | null
  /** @deprecated Legacy optional field kept for old save / share-code compatibility. */
  displayUnit?: TimeSliceDisplayUnit
}

/** 可选功能 3：目标伤害区间概率预估（lower / upper 为 null 表示无下界 / 无上界） */
export interface DamageProbabilityConfig {
  enabled: boolean
  lower: number | null
  upper: number | null
}

export interface DamageConfig {
  version: 1
  enabled: boolean
  enemy: {
    level: number
    defense: number
    evasion: number
    criticalResistance: number
    criticalDamageResistance: number
    hpPercent: number
    damageMultiplier: number
  }
  students: Record<string, DamageStudentStats>
  /** When true, automatically sync enemy level/DEF/evasion/critRes/critDmgRes/maxHp from the selected Boss & difficulty. */
  syncBoss?: boolean
  /** Selected phase index (0-based) for multi-phase bosses when syncBoss is true. */
  bossPhaseIndex?: number
  /** When true (default), transfer SPECIAL pre-battle stats to STRIKERs in auto growth mode. */
  includeSupportTransfer?: boolean
  /** Per-student growth configuration for SchaleDB pre-battle stat synthesis. */
  growth?: Record<string, StudentGrowthConfig>
  /** Three-way mutually exclusive damage scope mode (defaults to 'skills'). */
  scopeMode?: DamageScopeMode
  /** Orthogonal optional dimension: count only weakness-matching damage that fills the boss Groggy Gauge. */
  weakTypeOnly?: boolean
  /** Optional time-window slice for damage summary & probability estimation. */
  timeWindow?: DamageTimeWindowConfig
  /** Optional target damage interval probability estimation. */
  probability?: DamageProbabilityConfig
}

export const FPS = 30

export function frameToMs(frame: number): number {
  return Math.round((frame * 1000) / FPS)
}

export function msToFrame(ms: number, maxFrame: number): number {
  return Math.min(Math.max(0, maxFrame), Math.max(0, Math.round((ms * FPS) / 1000)))
}

export function formatFrameTimestamp(frame: number): string {
  const totalMs = frameToMs(Math.max(0, frame))
  const mins = Math.floor(totalMs / 60000)
  const secs = Math.floor((totalMs % 60000) / 1000)
  const ms = totalMs % 1000
  return `${mins}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

export function defaultDamageTimeWindow(): DamageTimeWindowConfig {
  return { enabled: false, startFrame: null, endFrame: null }
}

export function defaultDamageProbability(): DamageProbabilityConfig {
  return { enabled: false, lower: null, upper: null }
}

export const MAX_BOND_BY_STAR = [10, 10, 20, 20, 50] as const

export function maxBondForStar(starLevel: number): number {
  const idx = Math.min(Math.max(Math.trunc(starLevel) - 1, 0), MAX_BOND_BY_STAR.length - 1)
  return MAX_BOND_BY_STAR[idx]
}

export function defaultWeaponLevelForStar(uniqueWeaponLevel: number): number {
  if (!(uniqueWeaponLevel >= 1)) return 0
  return 20 + Math.min(Math.trunc(uniqueWeaponLevel), 4) * 10
}

export function defaultStudentGrowth(
  starLevel = 5,
  preset: 'standard_max' | 'whale_max' = 'standard_max',
): StudentGrowthConfig {
  const maxBond = maxBondForStar(starLevel)
  if (preset === 'whale_max') {
    return {
      mode: 'auto',
      level: 90,
      equipment: [10, 10, 10],
      bondLevel: maxBond,
      includeAltBonds: true,
      potential: { hp: 25, atk: 25, heal: 25 },
    }
  }
  return {
    mode: 'auto',
    level: 90,
    equipment: [10, 10, 10],
    bondLevel: Math.min(20, maxBond),
    includeAltBonds: false,
    potential: { hp: 0, atk: 0, heal: 0 },
  }
}

export function defaultDamageConfig(): DamageConfig {
  return {
    version: 1,
    enabled: false,
    enemy: {
      level: 100,
      defense: 0,
      evasion: 0,
      criticalResistance: 100,
      criticalDamageResistance: 5000,
      hpPercent: 100,
      damageMultiplier: 1,
    },
    students: {},
  }
}

export function defaultDamageStats(student: Student): DamageStudentStats {
  return {
    level: 100,
    attack: student.ATK,
    defense: student.DEF,
    accuracy: student.Accuracy,
    critical: student.Crit,
    criticalDamage: student.CritDMG,
    stability: student.Stability ?? 0,
  }
}

export interface ResolvedBossEnemyInfo {
  enemy: DamageConfig['enemy']
  maxHp?: number
  groggyGauge?: number
  targetName?: string
  phases: BossPhaseTarget[]
  activePhaseIndex: number
  synced: boolean
}

export function resolveBossEnemyInfo(
  config: DamageConfig,
  boss: BossData | null | undefined,
  difficulty: number,
): ResolvedBossEnemyInfo {
  const diffStats = config.syncBoss ? boss?.DifficultyStats?.[difficulty] ?? null : null
  if (!diffStats) {
    return {
      enemy: config.enemy,
      phases: [],
      activePhaseIndex: 0,
      synced: false,
    }
  }
  const phases: BossPhaseTarget[] = diffStats.phases && diffStats.phases.length > 0
    ? diffStats.phases
    : [diffStats]
  const activePhaseIndex = Math.min(Math.max(Math.trunc(config.bossPhaseIndex ?? 0), 0), phases.length - 1)
  const target = phases[activePhaseIndex] ?? diffStats
  return {
    enemy: {
      level: diffStats.level,
      defense: target.defense,
      evasion: target.evasion,
      criticalResistance: target.criticalResistance,
      criticalDamageResistance: target.criticalDamageResistance,
      hpPercent: config.enemy.hpPercent,
      damageMultiplier: config.enemy.damageMultiplier,
    },
    maxHp: target.maxHp,
    groggyGauge: target.groggyGauge,
    targetName: target.name,
    phases,
    activePhaseIndex,
    synced: true,
  }
}

const object = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value)
const range = (value: unknown, max: number, min = 0) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const intRange = (value: unknown, max: number, min = 0) =>
  range(value, max, min) && Number.isInteger(value)

export function isStudentGrowthConfig(value: unknown): value is StudentGrowthConfig {
  if (!object(value)) return false
  const allowed = ['mode', 'level', 'equipment', 'weaponLevel', 'bondLevel', 'includeAltBonds', 'potential']
  if (Object.keys(value).some(k => !allowed.includes(k))) return false
  if (value.mode !== 'auto' && value.mode !== 'manual') return false
  if (!intRange(value.level, 200, 1)) return false
  if (!Array.isArray(value.equipment) || value.equipment.length !== 3 || !value.equipment.every(t => intRange(t, 10, 0))) return false
  if (value.weaponLevel !== undefined && !intRange(value.weaponLevel, 100, 0)) return false
  if (!intRange(value.bondLevel, 100, 1)) return false
  if (value.includeAltBonds !== undefined && typeof value.includeAltBonds !== 'boolean') return false
  if (!object(value.potential) || Object.keys(value.potential).length !== 3) return false
  if (!intRange(value.potential.hp, 25, 0) || !intRange(value.potential.atk, 25, 0) || !intRange(value.potential.heal, 25, 0)) return false
  return true
}

export function isDamageTimeWindowConfig(value: unknown): value is DamageTimeWindowConfig {
  if (!object(value)) return false
  const allowed = ['enabled', 'startFrame', 'endFrame', 'displayUnit']
  if (Object.keys(value).some(k => !allowed.includes(k))) return false
  if (typeof value.enabled !== 'boolean') return false
  if (value.startFrame !== null && !intRange(value.startFrame, 100_000, 0)) return false
  if (value.endFrame !== null && !intRange(value.endFrame, 100_000, 0)) return false
  if (value.displayUnit !== undefined && value.displayUnit !== 'ms' && value.displayUnit !== 'frame') return false
  return true
}

export function isDamageProbabilityConfig(value: unknown): value is DamageProbabilityConfig {
  if (!object(value)) return false
  const allowed = ['enabled', 'lower', 'upper']
  if (Object.keys(value).some(k => !allowed.includes(k))) return false
  if (typeof value.enabled !== 'boolean') return false
  if (value.lower !== null && !range(value.lower, 1e12, 0)) return false
  if (value.upper !== null && !range(value.upper, 1e12, 0)) return false
  return true
}

/** Shared by engine, local preferences and share import; invalid input is never coerced. */
export function isDamageConfig(value: unknown): value is DamageConfig {
  if (!object(value) || value.version !== 1 || typeof value.enabled !== 'boolean' || !object(value.enemy) || !object(value.students)) return false
  const allowedKeys = [
    'version', 'enabled', 'enemy', 'students',
    'syncBoss', 'bossPhaseIndex', 'includeSupportTransfer', 'growth',
    'scopeMode', 'weakTypeOnly', 'timeWindow', 'probability',
  ]
  if (Object.keys(value).some(key => !allowedKeys.includes(key))) return false
  const e = value.enemy
  if (Object.keys(e).length !== 7 || !intRange(e.level, 200, 1)
    || !range(e.defense, 1e7) || !range(e.evasion, 1e7) || !range(e.criticalResistance, 1e7)
    || !range(e.criticalDamageResistance, 1e6) || !range(e.hpPercent, 100) || !range(e.damageMultiplier, 100)) return false
  if (value.syncBoss !== undefined && typeof value.syncBoss !== 'boolean') return false
  if (value.bossPhaseIndex !== undefined && !intRange(value.bossPhaseIndex, 20, 0)) return false
  if (value.includeSupportTransfer !== undefined && typeof value.includeSupportTransfer !== 'boolean') return false
  if (value.scopeMode !== undefined && !['ex_only', 'skills', 'all_with_aa'].includes(String(value.scopeMode))) return false
  if (value.weakTypeOnly !== undefined && typeof value.weakTypeOnly !== 'boolean') return false
  if (value.timeWindow !== undefined && !isDamageTimeWindowConfig(value.timeWindow)) return false
  if (value.probability !== undefined && !isDamageProbabilityConfig(value.probability)) return false
  if (Object.keys(value.students).length > 1000) return false
  const studentsOk = Object.entries(value.students).every(([id, stats]) => /^\d+$/.test(id) && Number(id) > 0 && object(stats)
    && Object.keys(stats).length === 7 && intRange(stats.level, 200, 1)
    && ['attack', 'defense', 'accuracy', 'critical', 'criticalDamage', 'stability'].every(key => range(stats[key], 1e7)))
  if (!studentsOk) return false
  if (value.growth !== undefined) {
    if (!object(value.growth) || Object.keys(value.growth).length > 1000) return false
    const growthOk = Object.entries(value.growth).every(([id, g]) => /^\d+$/.test(id) && Number(id) > 0 && isStudentGrowthConfig(g))
    if (!growthOk) return false
  }
  return true
}

export interface DamageFactors {
  attack: number
  scale: number
  hitWeight: number
  /** Per-sub-hit weights (each = Hits[i] / 10000), used by exact sub-hit probability convolution. */
  hitWeights?: number[]
  bulletType?: string
  defense: number
  defenseMultiplier: number
  armorMultiplier: number
  terrainMultiplier: number
  levelMultiplier: number
  criticalChance: number
  criticalMultiplier: number
  hitChance: number
  stabilityMin: number
  hpMultiplier: number
  damageMultiplier: number
}

export type DamageEstimate = {
  status: 'estimated'
  /** Stability-averaged damage conditional on landing all hits. */
  normal: number
  critical: number
  /** Includes hit probability and eligible crit probability; no random sampling. */
  expected: number
  /** All-landed theoretical bounds, not confidence intervals. Misses may deal zero. */
  minimum: number
  maximum: number
  factors: DamageFactors
  warnings: string[]
} | { status: 'unsupported'; reasons: string[] }
