import type { Student } from '../../types/student'
import type { DamageScopeMode, DamageTimeWindowConfig } from '../../domain/damage'
import { FPS } from '../../domain/damage'
import { OIL_CRAB_PART_ARMOR } from '../../domain/oilCrab'
import type { EffectLedgerEntry } from '../model/types'

/** 护甲类型 → 积攒失衡计量条（Groggy Gauge）所需的同色克制攻击属性 */
export const GROGGY_BULLET_BY_ARMOR: Readonly<Record<string, string>> = {
  LightArmor: 'Explosion',
  HeavyArmor: 'Pierce',
  Unarmed: 'Mystic',
  ElasticArmor: 'Sonic',
}

export interface ResolvedDamageWindow {
  startFrame: number
  endFrame: number
  durationFrames: number
  durationSec: number
  sliced: boolean
}

export function resolveDamageFrameWindow(
  maxFrame: number,
  timeWindow?: DamageTimeWindowConfig,
): ResolvedDamageWindow {
  const safeMax = Math.max(0, Math.trunc(maxFrame))
  if (!timeWindow?.enabled) {
    return {
      startFrame: 0,
      endFrame: safeMax,
      durationFrames: safeMax,
      durationSec: safeMax / FPS,
      sliced: false,
    }
  }
  const rawStart = timeWindow.startFrame == null ? 0 : Math.min(safeMax, Math.max(0, Math.trunc(timeWindow.startFrame)))
  const rawEnd = timeWindow.endFrame == null ? safeMax : Math.min(safeMax, Math.max(0, Math.trunc(timeWindow.endFrame)))
  const startFrame = Math.min(rawStart, rawEnd)
  const endFrame = Math.max(rawStart, rawEnd)
  const durationFrames = Math.max(0, endFrame - startFrame)
  return {
    startFrame,
    endFrame,
    durationFrames,
    durationSec: durationFrames / FPS,
    sliced: true,
  }
}

export interface DamageFilterResult {
  entries: EffectLedgerEntry[]
  window: ResolvedDamageWindow
  requiredBulletType: string | null
  excludedByWeakType: number
  normalAttackCount: number
}

function lookupStudentBullet(
  entry: EffectLedgerEntry,
  students?: ReadonlyMap<number, Student> | Record<string, Student> | null,
): string | undefined {
  if (entry.damage?.status === 'estimated' && entry.damage.factors.bulletType) {
    return entry.damage.factors.bulletType
  }
  if (!students) return undefined
  if ('get' in students && typeof students.get === 'function') {
    return (students as ReadonlyMap<number, Student>).get(entry.issuerId)?.BulletType
  }
  return (students as Record<string, Student>)[String(entry.issuerId)]?.BulletType
}

export function filterDamageEntries(input: {
  skillEntries: readonly EffectLedgerEntry[]
  normalAttackEntries?: readonly EffectLedgerEntry[]
  scopeMode?: DamageScopeMode
  weakTypeOnly?: boolean
  armorType?: string
  students?: ReadonlyMap<number, Student> | Record<string, Student> | null
  maxFrame: number
  timeWindow?: DamageTimeWindowConfig
}): DamageFilterResult {
  const scopeMode: DamageScopeMode = input.scopeMode ?? 'skills'
  const weakTypeOnly = Boolean(input.weakTypeOnly)
  const window = resolveDamageFrameWindow(input.maxFrame, input.timeWindow)
  const requiredBulletType = weakTypeOnly && input.armorType
    ? (GROGGY_BULLET_BY_ARMOR[input.armorType] ?? null)
    : null

  const enemySkills = input.skillEntries.filter(
    e => e.targetId === -1 && ['Damage', 'DamageDebuff'].includes(e.effectType),
  )

  let scoped: EffectLedgerEntry[]
  if (scopeMode === 'ex_only') {
    scoped = enemySkills.filter(e => e.skillRef.kind === 'ex' || e.skillRef.kind === 'extra_ex')
  } else if (scopeMode === 'all_with_aa') {
    const aa = (input.normalAttackEntries ?? []).filter(e => e.targetId === -1 && e.effectType === 'Damage')
    scoped = [...enemySkills, ...aa].sort((a, b) => a.frame - b.frame)
  } else {
    scoped = enemySkills
  }

  const inWindow = window.sliced
    ? scoped.filter(e => e.frame >= window.startFrame && e.frame <= window.endFrame)
    : scoped

  let excludedByWeakType = 0
  const entries = weakTypeOnly
    ? inWindow.filter(entry => {
      const entryArmor = entry.crabPart ? OIL_CRAB_PART_ARMOR[entry.crabPart] : input.armorType
      const entryRequiredBullet = entryArmor ? (GROGGY_BULLET_BY_ARMOR[entryArmor] ?? null) : null
      if (!entryRequiredBullet) {
        excludedByWeakType++
        return false
      }
      const bullet = lookupStudentBullet(entry, input.students)
      if (bullet === entryRequiredBullet) return true
      excludedByWeakType++
      return false
    })
    : inWindow

  const normalAttackCount = entries.filter(e => e.sourceKind === 'normal_attack').length
  return {
    entries,
    window,
    requiredBulletType,
    excludedByWeakType,
    normalAttackCount,
  }
}

export interface DamageSummaryResult {
  expected: number
  normal: number
  critical: number
  skillExpected: number
  normalAttackExpected: number
  /** 明确标记为直击的期望伤害合计（如晴奈正月 EX 5 发直击、绿 EX 5 发）。 */
  directShotExpected: number
  /** 明确标记为独立爆炸溅射的期望伤害合计（如晴奈正月 EX 5 段爆炸）。 */
  splashExpected: number
  /** 已确认传递至本体/接收方的期望伤害合计（与直伤分列，不重复计入）。 */
  transferredExpected: number
  /** 直接命中 Boss 本体的期望伤害（含未标记角色类别的旧单体条目）。 */
  bossBodyDirectExpected: number
  /** 直接命中共享血池单位（如 KAITEN P1 五色回转者）的期望伤害，按每次命中合并一次，不重复扣本体。 */
  sharedHpPoolExpected: number
  /** 直接命中非本体对象（分身、小怪、侵蚀之柱、导弹、引导装置等）的期望伤害。 */
  nonBodyDirectExpected: number
  /** 实际削减 Boss 本体 / 共享血池的总贡献 = 本体直伤 + 共享血池合计 + 向本体传递伤害。 */
  bossHpContributionExpected: number
  /** 按共享血池 ID 汇总的扣血合计（逐人结算后合并扣一次）。 */
  bySharedPool: Array<{
    poolId: string
    expected: number
    count: number
  }>
  /** 因目标待指定或面板缺失未能纳入确定总伤的条目数。 */
  incompleteCount: number
  /** 按目标目录 ID 汇总的直伤与传伤贡献。 */
  byTarget: Array<{
    targetCatalogId: string
    targetName?: string
    role?: 'boss_body' | 'shared_hp_pool' | 'non_body'
    sharedHpPoolId?: string
    directExpected: number
    transferredExpected: number
    transferredToTargetId?: string
    count: number
  }>
  estimated: number
  excluded: number
  dps: number
  students: Array<{
    studentId: number
    expected: number
    normal: number
    critical: number
    skillExpected: number
    normalAttackExpected: number
    count: number
  }>
  enemyMaxHp?: number
  hpPercentDealt?: number
  remainingHp?: number
  groggyGauge?: number
  groggyPercentDealt?: number
  remainingGroggy?: number
}

export interface SummarizeDamageOptions {
  enemyMaxHp?: number
  groggyGauge?: number
  weakTypeOnly?: boolean
}

export function summarizeDamage(
  entries: readonly EffectLedgerEntry[],
  durationFrames: number,
  enemyMaxHpOrOptions?: number | SummarizeDamageOptions,
): DamageSummaryResult {
  const opts: SummarizeDamageOptions = typeof enemyMaxHpOrOptions === 'number'
    ? { enemyMaxHp: enemyMaxHpOrOptions }
    : (enemyMaxHpOrOptions ?? {})

  const students = new Map<number, {
    studentId: number
    expected: number
    normal: number
    critical: number
    skillExpected: number
    normalAttackExpected: number
    count: number
  }>()
  let expected = 0
  let normal = 0
  let critical = 0
  let skillExpected = 0
  let normalAttackExpected = 0
  let directShotExpected = 0
  let splashExpected = 0
  let transferredExpected = 0
  let bossBodyDirectExpected = 0
  let sharedHpPoolExpected = 0
  let nonBodyDirectExpected = 0
  let incompleteCount = 0
  let estimated = 0
  let excluded = 0
  const bySharedPoolMap = new Map<string, { poolId: string; expected: number; count: number }>()
  const byTargetMap = new Map<string, {
    targetCatalogId: string
    targetName?: string
    role?: 'boss_body' | 'shared_hp_pool' | 'non_body'
    sharedHpPoolId?: string
    directExpected: number
    transferredExpected: number
    transferredToTargetId?: string
    count: number
  }>()

  for (const entry of entries) {
    if (!['Damage', 'DamageDebuff'].includes(entry.effectType) || entry.targetId !== -1) continue
    if (entry.damage?.status !== 'estimated') {
      excluded++
      if (entry.damageIncompleteReason) incompleteCount++
      continue
    }
    const value = entry.damage
    const isAa = entry.sourceKind === 'normal_attack'
    expected += value.expected
    normal += value.normal
    critical += value.critical
    if (isAa) normalAttackExpected += value.expected
    else skillExpected += value.expected
    if (entry.damageSubKind === 'direct') directShotExpected += value.expected
    else if (entry.damageSubKind === 'splash') splashExpected += value.expected

    const role = entry.targetContributionRole ?? (entry.sharedHpPoolId ? 'shared_hp_pool' : 'boss_body')
    if (role === 'shared_hp_pool') {
      sharedHpPoolExpected += value.expected
      const poolId = entry.sharedHpPoolId ?? 'shared_hp_pool'
      const pool = bySharedPoolMap.get(poolId) ?? { poolId, expected: 0, count: 0 }
      pool.expected += value.expected
      pool.count++
      bySharedPoolMap.set(poolId, pool)
    } else if (role === 'non_body') {
      nonBodyDirectExpected += value.expected
    } else {
      bossBodyDirectExpected += value.expected
    }

    if (entry.transferredExpected !== undefined && entry.transferredExpected > 0) {
      transferredExpected += entry.transferredExpected
    }
    if (entry.targetCatalogId) {
      const bucket = byTargetMap.get(entry.targetCatalogId) ?? {
        targetCatalogId: entry.targetCatalogId,
        ...(entry.targetCatalogName ? { targetName: entry.targetCatalogName } : {}),
        role,
        ...(entry.sharedHpPoolId ? { sharedHpPoolId: entry.sharedHpPoolId } : {}),
        directExpected: 0,
        transferredExpected: 0,
        ...(entry.transferredToTargetId ? { transferredToTargetId: entry.transferredToTargetId } : {}),
        count: 0,
      }
      if (!bucket.targetName && entry.targetCatalogName) bucket.targetName = entry.targetCatalogName
      bucket.directExpected += value.expected
      if (entry.transferredExpected !== undefined) {
        bucket.transferredExpected += entry.transferredExpected
      }
      bucket.count++
      byTargetMap.set(entry.targetCatalogId, bucket)
    }
    estimated++

    const student = students.get(entry.issuerId) ?? {
      studentId: entry.issuerId,
      expected: 0,
      normal: 0,
      critical: 0,
      skillExpected: 0,
      normalAttackExpected: 0,
      count: 0,
    }
    student.expected += value.expected
    student.normal += value.normal
    student.critical += value.critical
    if (isAa) student.normalAttackExpected += value.expected
    else student.skillExpected += value.expected
    student.count++
    students.set(entry.issuerId, student)
  }

  const hasBossHp = typeof opts.enemyMaxHp === 'number' && Number.isFinite(opts.enemyMaxHp) && opts.enemyMaxHp > 0
  const hasGroggy = Boolean(opts.weakTypeOnly)
    && typeof opts.groggyGauge === 'number'
    && Number.isFinite(opts.groggyGauge)
    && opts.groggyGauge > 0

  const bossHpContributionExpected = bossBodyDirectExpected + sharedHpPoolExpected + transferredExpected

  return {
    expected,
    normal,
    critical,
    skillExpected,
    normalAttackExpected,
    directShotExpected,
    splashExpected,
    transferredExpected,
    bossBodyDirectExpected,
    sharedHpPoolExpected,
    nonBodyDirectExpected,
    bossHpContributionExpected,
    bySharedPool: [...bySharedPoolMap.values()].sort((a, b) => b.expected - a.expected),
    incompleteCount,
    byTarget: [...byTargetMap.values()].sort((a, b) => b.directExpected - a.directExpected),
    estimated,
    excluded,
    dps: durationFrames > 0 ? expected / (durationFrames / FPS) : 0,
    students: [...students.values()].sort((a, b) => b.expected - a.expected),
    ...(hasBossHp
      ? {
          enemyMaxHp: opts.enemyMaxHp,
          hpPercentDealt: (expected / opts.enemyMaxHp!) * 100,
          remainingHp: Math.max(0, opts.enemyMaxHp! - expected),
        }
      : {}),
    ...(hasGroggy
      ? {
          groggyGauge: opts.groggyGauge,
          groggyPercentDealt: (expected / opts.groggyGauge!) * 100,
          remainingGroggy: Math.max(0, opts.groggyGauge! - expected),
        }
      : {}),
  }
}
