import { useMemo, useRef, useState } from 'react'
import { useDamageStore } from '../../stores/useDamageStore'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useBossStore } from '../../stores/useBossStore'
import { useStudentStore } from '../../stores/useStudentStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import { useI18n } from '../../i18n'
import { OIL_CRAB_PART_ARMOR, type CrabPart } from '../../domain/oilCrab'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { summarizeOilCrabDamage } from './oilCrabTimeline'
import {
  defaultDamageProbability,
  defaultDamageStats,
  defaultDamageTimeWindow,
  defaultWeaponLevelForStar,
  frameToMs,
  maxBondForStar,
  resolveBossEnemyInfo,
  type DamageConfig,
  type DamageScopeMode,
  type DamageStudentStats,
} from '../../domain/damage'
import {
  computeSquadPreBattleStats,
  EQUIPMENT_DB,
  EQUIPMENT_UNLOCK_LEVELS,
  resolveEffectiveStudentGrowth,
  type SlotRankInput,
} from '../../domain/characterStats'
import {
  filterDamageEntries,
  GROGGY_BULLET_BY_ARMOR,
  summarizeDamage,
} from '../../engine/system/damageSummary'
import {
  buildDamageDistribution,
  evaluateTargetIntervalProbability,
  type DamageDistribution,
} from '../../engine/system/damageProbability'
import type { EquipmentCategory } from '../../types/student'
import { DualRangeSlider } from './DualRangeSlider'

const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 0 })
const percent = (value: number) => `${(value * 100).toFixed(1)}%`

function formatProbability(p: number): string {
  if (p <= 0) return '0.00%'
  if (p >= 1) return '100.00%'
  const pct = p * 100
  if (pct < 0.01) return '< 0.01%'
  if (pct > 99.99) return '> 99.99%'
  return `${pct.toFixed(2)}%`
}

const DIFFICULTY_NAMES = ['Normal', 'Hard', 'VeryHard', 'Hardcore', 'Extreme', 'Insane', 'Torment', 'Lunatic'] as const
const ADAPTATION_LABELS = ['D', 'C', 'B', 'A', 'S', 'SS'] as const

const SCOPE_OPTIONS: ReadonlyArray<{ mode: DamageScopeMode; label: string; shortLabel: string }> = [
  { mode: 'ex_only', label: '仅 EX', shortLabel: '仅 EX' },
  { mode: 'skills', label: 'EX + NS/SS', shortLabel: 'EX+NS/SS' },
  { mode: 'all_with_aa', label: '全部（含普攻）', shortLabel: '含普攻' },
]

const ARMOR_LABELS: Record<string, string> = {
  LightArmor: '轻型装甲',
  HeavyArmor: '重型装甲',
  Unarmed: '特殊装甲',
  ElasticArmor: '弹力装甲',
  CompositeArmor: '复合装甲',
}

const BULLET_LABELS: Record<string, string> = {
  Explosion: '爆发',
  Pierce: '贯穿',
  Mystic: '神秘',
  Sonic: '振动',
}

const TERRAIN_LABELS: Record<string, string> = {
  Street: '市街',
  Outdoor: '户外',
  Indoor: '室内',
}

const EQUIP_LABELS: Record<EquipmentCategory, string> = {
  Hat: '帽子',
  Gloves: '手套',
  Shoes: '鞋子',
  Bag: '背包',
  Badge: '徽章',
  Hairpin: '发卡',
  Charm: '护符',
  Watch: '手表',
  Necklace: '项链',
}

const SKILL_KIND_LABELS: Record<string, string> = {
  ex: 'EX',
  extra_ex: '派生EX',
  public: 'NS',
  gear_public: '爱用品NS',
  passive: 'PS',
  weapon_passive: '专武PS+',
  extra_passive: 'SS',
}

const enemyFields: Array<[keyof DamageConfig['enemy'], string, number, number, number?]> = [
  ['level', '目标等级', 1, 200],
  ['defense', '防御力', 0, 1e7],
  ['evasion', '回避值', 0, 1e7],
  ['criticalResistance', '暴击抵抗值', 0, 1e7],
  ['criticalDamageResistance', '暴伤抵抗率 (%)', 0, 10000, 100],
  ['hpPercent', '当前生命比例 (%)', 0, 100],
  ['damageMultiplier', '额外伤害倍率 (×)', 0, 100],
]

const studentFields: Array<[keyof DamageStudentStats, string, number, number, number?]> = [
  ['level', '等级', 1, 200],
  ['attack', '攻击力', 0, 1e7],
  ['defense', '防御力', 0, 1e7],
  ['accuracy', '命中值', 0, 1e7],
  ['critical', '暴击值', 0, 1e7],
  ['criticalDamage', '暴击伤害 (%)', 0, 100000, 100],
  ['stability', '稳定值', 0, 1e7],
]

function NumberField({
  label,
  value,
  min,
  max,
  integer = false,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  integer?: boolean
  onChange: (value: number) => void
}) {
  return (
    <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
      <span>{label}</span>
      <input
        type="number"
        aria-label={label}
        value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
        min={min}
        max={max}
        step={integer ? 1 : 'any'}
        onChange={event => {
          if (!event.target.value.trim()) return
          const raw = event.target.valueAsNumber
          if (!Number.isFinite(raw)) return
          const next = integer ? Math.trunc(raw) : raw
          if (next >= min && next <= max) onChange(next)
        }}
        className="w-full min-w-0 rounded border px-2 py-1 text-xs font-mono"
        style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
      />
    </label>
  )
}

function ProbabilityCurveChart({
  dist,
  lower,
  upper,
  invalidRange,
}: {
  dist: DamageDistribution
  lower: number | null
  upper: number | null
  invalidRange: boolean
}) {
  if (dist.curve.length < 2 || dist.maxDamage <= dist.minDamage) return null
  const W = 440
  const H = 86
  const padX = 8
  const padTop = 8
  const padBottom = 16
  const chartW = W - padX * 2
  const chartH = H - padTop - padBottom

  const minX = dist.curve[0].x
  const maxX = dist.curve[dist.curve.length - 1].x
  const spanX = Math.max(1, maxX - minX)
  const toX = (val: number) => padX + Math.min(1, Math.max(0, (val - minX) / spanX)) * chartW
  const toY = (relY: number) => padTop + (1 - Math.min(1, Math.max(0, relY))) * chartH
  const baseline = padTop + chartH

  const linePts = dist.curve.map(pt => `${toX(pt.x).toFixed(1)},${toY(pt.y).toFixed(1)}`).join(' ')
  const areaPts = `${toX(minX).toFixed(1)},${baseline} ${linePts} ${toX(maxX).toFixed(1)},${baseline}`

  const shadeLo = lower === null ? minX : Math.max(minX, lower)
  const shadeHi = upper === null ? maxX : Math.min(maxX, upper)
  const hasShade = !invalidRange && shadeHi >= shadeLo
  const shadeLeftPx = toX(shadeLo)
  const shadeWidthPx = Math.max(0, toX(shadeHi) - shadeLeftPx)

  return (
    <div className="rounded-lg border p-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-light)' }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[86px] block" role="img" aria-label="伤害概率密度分布">
        <defs>
          <clipPath id="prob-target-clip">
            <rect x={shadeLeftPx} y={padTop} width={shadeWidthPx} height={chartH} />
          </clipPath>
        </defs>
        <line x1={padX} y1={baseline} x2={W - padX} y2={baseline} stroke="var(--border)" strokeWidth="1" />
        <polygon points={areaPts} fill="var(--text-muted)" fillOpacity="0.16" />
        {hasShade && (
          <polygon points={areaPts} fill="var(--accent)" fillOpacity="0.45" clipPath="url(#prob-target-clip)" />
        )}
        <polyline points={linePts} fill="none" stroke="var(--accent)" strokeWidth="1.6" />
        <line
          x1={toX(dist.mean)}
          y1={padTop}
          x2={toX(dist.mean)}
          y2={baseline}
          stroke="var(--text-muted)"
          strokeWidth="1"
          strokeDasharray="3 2"
        />
        {lower !== null && lower >= minX && lower <= maxX && (
          <line x1={toX(lower)} y1={padTop} x2={toX(lower)} y2={baseline} stroke="#10b981" strokeWidth="1.5" />
        )}
        {upper !== null && upper >= minX && upper <= maxX && (
          <line x1={toX(upper)} y1={padTop} x2={toX(upper)} y2={baseline} stroke="#f59e0b" strokeWidth="1.5" />
        )}
        <text x={padX} y={H - 3} fontSize="9" fill="var(--text-muted)" fontFamily="monospace">
          {format(minX)}
        </text>
        <text x={W / 2} y={H - 3} fontSize="9" fill="var(--text-muted)" fontFamily="monospace" textAnchor="middle">
          期望 {format(dist.mean)}
        </text>
        <text x={W - padX} y={H - 3} fontSize="9" fill="var(--text-muted)" fontFamily="monospace" textAnchor="end">
          {format(maxX)}
        </text>
      </svg>
    </div>
  )
}

export function DamagePanel() {
  const { locale } = useI18n()
  const oilCrabCopy = useMemo(() => getOilCrabI18n(locale), [locale])
  const dialog = useRef<HTMLDialogElement>(null)
  const [showNormalAttacksInTable, setShowNormalAttacksInTable] = useState(false)
  const config = useDamageStore(s => s.config)
  const {
    setEnabled,
    setEnemy,
    setStudent,
    setSyncBoss,
    setBossPhaseIndex,
    setIncludeSupportTransfer,
    setScopeMode,
    setWeakTypeOnly,
    setTimeWindow,
    setProbability,
    setStudentGrowth,
    applyPresetToSquad,
  } = useDamageStore()

  const result = useSimulationStore(s => s.result)
  const computing = useSimulationStore(s => s.computing)
  const squadMode = useSquadStore(s => s.config.mode)
  const slots = useSquadStore(s => s.config.slots)
  const studentDb = useStudentStore(s => s.students)

  const bosses = useBossStore(s => s.bosses)
  const selectedBossId = useBossStore(s => s.selectedBossId)
  const difficulty = useBossStore(s => s.selectedDifficulty)
  const armor = useBossStore(s => s.selectedArmorType)
  const terrain = useBossStore(s => s.selectedTerrain)
  const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID
  const oilCrabRevision = useOilCrabStore(s => s.revision)
  const oilCrabByDifficulty = useOilCrabStore(s => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore(s => s.getConfig)

  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return isOilCrab ? getOilCrabConfig(difficulty) : null
  }, [isOilCrab, difficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])

  const scopeMode: DamageScopeMode = config.scopeMode ?? 'skills'
  const weakTypeOnly = Boolean(config.weakTypeOnly)
  const timeWindow = config.timeWindow ?? defaultDamageTimeWindow()
  const probabilityCfg = config.probability ?? defaultDamageProbability()
  const maxFrame = result?.maxFrame ?? 5400

  const selectedBoss = useMemo(() => {
    if (!bosses || selectedBossId === 0) return null
    return Object.values(bosses).find(b => b.Id === selectedBossId) ?? null
  }, [bosses, selectedBossId])

  const resolvedBoss = useMemo(
    () => resolveBossEnemyInfo(config, selectedBoss, difficulty),
    [config, selectedBoss, difficulty],
  )

  const occupiedSlots = useMemo(
    () => slots.filter((slot): slot is typeof slot & { student: NonNullable<typeof slot.student> } => slot.student != null),
    [slots],
  )

  const squadPreBattle = useMemo(() => {
    const rankSlots: SlotRankInput[] = occupiedSlots.map(slot => ({
      studentId: slot.student.Id,
      slotType: slot.slotType,
      starLevel: slot.starLevel,
      uniqueWeaponLevel: slot.uniqueWeaponLevel,
      gearLevel: slot.gearLevel,
    }))
    const fallbackDb = Object.fromEntries(occupiedSlots.map(s => [String(s.student.Id), s.student]))
    return computeSquadPreBattleStats({
      mode: squadMode,
      slots: rankSlots,
      students: studentDb ?? fallbackDb,
      config,
    })
  }, [occupiedSlots, squadMode, studentDb, config])

  const filtered = useMemo(() => {
    if (!config.enabled || computing || !result) {
      return filterDamageEntries({
        skillEntries: [],
        normalAttackEntries: [],
        scopeMode,
        weakTypeOnly,
        armorType: armor,
        students: studentDb,
        maxFrame,
        timeWindow,
      })
    }
    return filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode,
      weakTypeOnly,
      armorType: armor,
      students: studentDb,
      maxFrame: result.maxFrame,
      timeWindow,
    })
  }, [config.enabled, computing, result, scopeMode, weakTypeOnly, armor, studentDb, maxFrame, timeWindow])

  const summary = useMemo(
    () => summarizeDamage(filtered.entries, filtered.window.durationFrames, {
      enemyMaxHp: resolvedBoss.maxHp,
      groggyGauge: resolvedBoss.groggyGauge,
      weakTypeOnly,
    }),
    [filtered.entries, filtered.window.durationFrames, resolvedBoss.maxHp, resolvedBoss.groggyGauge, weakTypeOnly],
  )

  const oilCrabDamage = useMemo(() => {
    if (!isOilCrab || !oilCrabConfig || !config.enabled || computing) return null
    return summarizeOilCrabDamage(filtered.entries, oilCrabConfig, difficulty)
  }, [isOilCrab, oilCrabConfig, config.enabled, computing, filtered.entries, difficulty])

  const distribution = useMemo(
    () => (config.enabled && !computing && probabilityCfg.enabled)
      ? buildDamageDistribution(filtered.entries)
      : null,
    [config.enabled, computing, probabilityCfg.enabled, filtered.entries],
  )

  const probResult = useMemo(
    () => distribution
      ? evaluateTargetIntervalProbability(distribution, probabilityCfg.lower, probabilityCfg.upper)
      : null,
    [distribution, probabilityCfg.lower, probabilityCfg.upper],
  )

  const skillHitMarkers = useMemo(() => {
    if (!result) return []
    const seen = new Set<number>()
    for (const e of result.effectLedger) {
      if (e.targetId === -1 && ['Damage', 'DamageDebuff'].includes(e.effectType)) seen.add(e.frame)
    }
    return [...seen]
  }, [result])

  const visibleTableEntries = useMemo(() => {
    if (scopeMode !== 'all_with_aa' || showNormalAttacksInTable) return filtered.entries
    return filtered.entries.filter(e => e.sourceKind !== 'normal_attack')
  }, [filtered.entries, scopeMode, showNormalAttacksInTable])

  const name = (id: number) => occupiedSlots.find(s => s.student.Id === id)?.student.Name ?? studentDb?.[String(id)]?.Name ?? String(id)
  const baseUrl = import.meta.env.BASE_URL
  const scopeMeta = SCOPE_OPTIONS.find(o => o.mode === scopeMode) ?? SCOPE_OPTIONS[1]
  const requiredBulletLabel = GROGGY_BULLET_BY_ARMOR[armor] ? BULLET_LABELS[GROGGY_BULLET_BY_ARMOR[armor]] : null

  const progressPct = weakTypeOnly ? summary.groggyPercentDealt : summary.hpPercentDealt
  const progressFilled = progressPct != null && progressPct >= 100

  const probColor = !probResult || probResult.invalidRange
    ? 'var(--danger)'
    : probResult.probability >= 0.8
      ? '#10b981'
      : probResult.probability >= 0.3
        ? 'var(--accent)'
        : 'var(--warn)'

  return (
    <section className="ba-panel ba-cut-panel shrink-0 overflow-hidden">
      <div className="px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => dialog.current?.showModal()}
            className="flex items-center gap-1.5 text-left group"
          >
            <span className="ba-eyebrow">伤害计算</span>
            <span className="text-[10px] transition-opacity opacity-75 group-hover:opacity-100" style={{ color: 'var(--accent)' }}>
              参数与明细 ↗
            </span>
          </button>
          <button
            type="button"
            onClick={() => setEnabled(!config.enabled)}
            className="rounded px-2 py-0.5 text-[10px] font-semibold border transition-colors"
            style={{
              background: config.enabled ? 'var(--accent)' : 'var(--bg-control)',
              color: config.enabled ? '#fff' : 'var(--text-muted)',
              borderColor: config.enabled ? 'var(--accent)' : 'var(--border)',
            }}
          >
            {config.enabled ? '已启用' : '启用'}
          </button>
        </div>

        <button type="button" onClick={() => dialog.current?.showModal()} className="w-full text-left mt-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-bold" style={{ color: config.enabled ? 'var(--accent)' : 'var(--text-muted)' }}>
              {!config.enabled ? '未启用' : computing ? '计算中…' : format(summary.expected)}
            </span>
            {config.enabled && !computing && (
              <span className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {format(summary.dps)} /s
              </span>
            )}
          </div>

          {config.enabled && !computing && (
            <div className="flex flex-wrap items-center gap-1 mt-1">
              <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold" style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)' }}>
                {scopeMeta.shortLabel}
              </span>
              {isOilCrab && (
              <p className="text-[11px]" style={{ color: 'var(--accent)' }}>
                {oilCrabCopy.damage.dualArmorHint} · {oilCrabCopy.defenseSummary}
              </p>
            )}

            {weakTypeOnly && (
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  计量条{requiredBulletLabel ? `·${requiredBulletLabel}` : ''}
                </span>
              )}
              {filtered.window.sliced && (
                <span className="text-[9px] px-1.5 py-0.5 rounded font-mono" style={{ background: 'var(--bg-surface-alt)', color: 'var(--warn)' }}>
                  {timeWindow.displayUnit === 'ms'
                    ? `${frameToMs(filtered.window.startFrame)}–${frameToMs(filtered.window.endFrame)}ms`
                    : `${filtered.window.startFrame}F–${filtered.window.endFrame}F`}
                </span>
              )}
              {probResult && (probabilityCfg.lower !== null || probabilityCfg.upper !== null) && (
                <span className="text-[9px] px-1.5 py-0.5 rounded font-mono font-semibold" style={{ background: 'var(--bg-surface-alt)', color: probColor }}>
                  P={formatProbability(probResult.probability)}
                </span>
              )}
              {oilCrabDamage && oilCrabDamage.blockedEntries.length > 0 && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded font-semibold"
                  style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                >
                  {oilCrabCopy.damage.blockedBadge(oilCrabDamage.blockedEntries.length)}
                </span>
              )}
              {summary.transferredExpected > 0 && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded font-mono font-semibold"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  传伤 {format(summary.transferredExpected)}
                </span>
              )}
              {summary.incompleteCount > 0 && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded font-semibold"
                  style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                >
                  含 {summary.incompleteCount} 项待核/待指定（总伤不完整）
                </span>
              )}
            </div>
          )}

          {config.enabled && !computing && !oilCrabDamage && summary.byTarget.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 mt-1">
              {(summary.nonBodyDirectExpected > 0 || summary.sharedHpPoolExpected > 0 || summary.transferredExpected > 0) && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded font-mono font-semibold"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  本体贡献 {format(summary.bossHpContributionExpected)}
                  {summary.nonBodyDirectExpected > 0 ? ` · 非本体 ${format(summary.nonBodyDirectExpected)}` : ''}
                </span>
              )}
              {summary.byTarget.map((item) => (
                <span
                  key={item.targetCatalogId}
                  className="text-[9px] px-1.5 py-0.5 rounded font-mono"
                  style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)' }}
                >
                  {item.targetName ?? item.targetCatalogId} 直伤 {format(item.directExpected)}
                  {item.transferredExpected > 0 ? ` / 传伤 ${format(item.transferredExpected)}` : ''}
                </span>
              ))}
            </div>
          )}

          {config.enabled && !computing && oilCrabDamage && oilCrabDamage.byPart.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 mt-1">
              {oilCrabDamage.byPart.map((item) => {
                const col = item.armor === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
                return (
                  <span
                    key={item.part}
                    className="text-[9px] px-1.5 py-0.5 rounded font-mono"
                    style={{
                      background: `color-mix(in srgb, ${col} 12%, var(--bg-surface-alt))`,
                      color: col,
                    }}
                  >
                    {oilCrabCopy.partsShort[item.part]} {format(item.expected)}
                  </span>
                )
              })}
            </div>
          )}

          {config.enabled && !computing && progressPct != null && (
            <div className="mt-2">
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--bg-surface-alt)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.max(0, progressPct))}%`,
                    background: progressFilled ? '#10b981' : 'var(--accent)',
                  }}
                />
              </div>
              <div className="flex justify-between items-center text-[10px] mt-1">
                <span style={{ color: progressFilled ? '#10b981' : 'var(--text-secondary)' }}>
                  {weakTypeOnly
                    ? (progressFilled ? `已达失衡阈值 (${progressPct.toFixed(1)}%)` : `失衡进度 ${progressPct.toFixed(1)}%`)
                    : (progressFilled ? `已达击杀线 (${progressPct.toFixed(1)}%)` : `生命削减 ${progressPct.toFixed(1)}%`)}
                </span>
                <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                  {weakTypeOnly
                    ? (progressFilled ? `${(progressPct / 100).toFixed(2)}×` : `差额 ${format(summary.remainingGroggy ?? 0)}`)
                    : (progressFilled ? `${resolvedBoss.targetName || selectedBoss?.Name || 'Target'}` : `剩余 ${format(summary.remainingHp ?? 0)}`)}
                </span>
              </div>
            </div>
          )}

          <p className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {config.enabled
              ? `计入 ${summary.estimated} 项${summary.excluded > 0 ? ` · 排除 ${summary.excluded} 项` : ''}${resolvedBoss.synced && selectedBoss ? ` · ${selectedBoss.Name} (${DIFFICULTY_NAMES[difficulty] ?? difficulty})` : ''}`
              : '点击启用或配置统计范围与目标参数'}
          </p>
        </button>
      </div>

      <dialog
        ref={dialog}
        aria-labelledby="damage-title"
        className="m-auto rounded-xl border p-0 w-[min(1160px,96vw)] max-h-[92vh] overflow-auto backdrop:bg-black/60"
        style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
      >
        <div
          className="sticky top-0 z-20 flex items-center justify-between gap-3 px-5 py-3 border-b flex-wrap"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-3 flex-wrap">
            <h2 id="damage-title" className="font-semibold text-sm">伤害计算与统计分析</h2>
            <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded border"
              style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}>
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={event => setEnabled(event.target.checked)}
              />
              <span>启用伤害计算</span>
            </label>
            <span className="text-xs px-2 py-0.5 rounded" style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)' }}>
              {selectedBoss ? `${selectedBoss.Name} · ${DIFFICULTY_NAMES[difficulty] ?? difficulty}` : '未指定 Boss'} · {isOilCrab ? oilCrabCopy.dualArmorShort : (ARMOR_LABELS[armor] ?? armor)} · {TERRAIN_LABELS[terrain] ?? terrain}
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭窗口"
            onClick={() => dialog.current?.close()}
            className="rounded border px-3 py-1 text-xs"
            style={{ borderColor: 'var(--border)', background: 'var(--bg-control)' }}
          >
            关闭
          </button>
        </div>

        <div className="p-5 space-y-4">
          <section className="rounded-lg border p-3.5 space-y-3" style={{ borderColor: 'var(--border)', background: 'var(--bg-surface-alt)' }}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-semibold">统计范围</span>
                <div className="ba-segmented" role="radiogroup" aria-label="统计范围">
                  {SCOPE_OPTIONS.map(opt => (
                    <button
                      key={opt.mode}
                      type="button"
                      role="radio"
                      aria-checked={scopeMode === opt.mode}
                      data-active={scopeMode === opt.mode}
                      onClick={() => setScopeMode(opt.mode)}
                      className="ba-segmented-item"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label
                className="inline-flex items-center gap-2 text-xs cursor-pointer px-2.5 py-1.5 rounded-lg border transition-colors"
                style={{
                  background: weakTypeOnly ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: weakTypeOnly ? 'var(--accent)' : 'var(--border)',
                  color: weakTypeOnly ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <input
                  type="checkbox"
                  checked={weakTypeOnly}
                  onChange={e => setWeakTypeOnly(e.target.checked)}
                />
                <span className="font-semibold">仅统计失衡计量条有效伤害</span>
                {isOilCrab && (
              <p className="text-[11px]" style={{ color: 'var(--accent)' }}>
                {oilCrabCopy.damage.dualArmorHint} · {oilCrabCopy.defenseSummary}
              </p>
            )}

            {weakTypeOnly && (
                  <span className="text-[11px] font-mono">
                    {requiredBulletLabel
                      ? `${ARMOR_LABELS[armor] ?? armor} / ${requiredBulletLabel}`
                      : '无对应克制属性'}
                  </span>
                )}
              </label>
            </div>

            {isOilCrab && (
              <p className="text-[11px]" style={{ color: 'var(--accent)' }}>
                {oilCrabCopy.damage.dualArmorHint} · {oilCrabCopy.defenseSummary}
              </p>
            )}

            {weakTypeOnly && (
              <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {requiredBulletLabel
                  ? `有效属性：${requiredBulletLabel}${filtered.excludedByWeakType > 0 ? ` · 已排除非克制命中 ${filtered.excludedByWeakType} 项` : ''} · 失衡阈值：${resolvedBoss.groggyGauge ? format(resolvedBoss.groggyGauge) : '不适用（机制型失衡）'}`
                  : '复合装甲无对应 2.0× 克制攻击属性，当前过滤结果为 0。'}
              </p>
            )}

            <div className="grid grid-cols-1 gap-3 pt-1">
              <div className="rounded-lg border p-3" style={{ background: 'var(--bg-surface)', borderColor: timeWindow.enabled ? 'var(--accent)' : 'var(--border)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={timeWindow.enabled}
                      onChange={e => setTimeWindow({ enabled: e.target.checked })}
                    />
                    <span>时间窗口截取</span>
                    <span className="font-normal text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      仅统计指定时间区间内生效的命中，前置增益与状态正常累计
                    </span>
                  </label>
                  {timeWindow.enabled && (
                    <span className="text-[11px] font-mono" style={{ color: 'var(--accent)' }}>
                      区间命中 {filtered.entries.length} 项
                    </span>
                  )}
                </div>

                {timeWindow.enabled && (
                  <div className="mt-3 pt-2 border-t" style={{ borderColor: 'var(--border-light)' }}>
                    <DualRangeSlider
                      maxFrame={maxFrame}
                      startFrame={filtered.window.startFrame}
                      endFrame={filtered.window.endFrame}
                      displayUnit={timeWindow.displayUnit}
                      markers={skillHitMarkers}
                      onChangeRange={(startFrame, endFrame) => setTimeWindow({ startFrame, endFrame })}
                      onChangeUnit={displayUnit => setTimeWindow({ displayUnit })}
                      onReset={() => setTimeWindow({ startFrame: null, endFrame: null })}
                    />
                  </div>
                )}
              </div>

              <div className="rounded-lg border p-3" style={{ background: 'var(--bg-surface)', borderColor: probabilityCfg.enabled ? 'var(--accent)' : 'var(--border)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={probabilityCfg.enabled}
                      onChange={e => setProbability({ enabled: e.target.checked })}
                    />
                    <span>目标区间概率分析</span>
                    <span className="font-normal text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      计算总伤害落入指定区间的概率；留空表示不设限
                    </span>
                  </label>
                  {probabilityCfg.enabled && distribution && (
                    <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      子段样本数 {distribution.subHitCount}
                    </span>
                  )}
                </div>

                {probabilityCfg.enabled && (
                  <div className="mt-3 pt-3 border-t space-y-3" style={{ borderColor: 'var(--border-light)' }}>
                    <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-3 items-start">
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              <label htmlFor="prob-lower-input">伤害下限（可选）</label>
                              {probabilityCfg.lower !== null && (
                                <button
                                  type="button"
                                  onClick={() => setProbability({ lower: null })}
                                  className="underline hover:opacity-80"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  清除
                                </button>
                              )}
                            </div>
                            <input
                              id="prob-lower-input"
                              type="number"
                              aria-label="伤害下限"
                              placeholder="不设下限"
                              min={0}
                              step="any"
                              value={probabilityCfg.lower ?? ''}
                              onChange={e => {
                                const raw = e.target.value.trim()
                                if (!raw) { setProbability({ lower: null }); return }
                                const num = Number(raw)
                                if (Number.isFinite(num) && num >= 0) setProbability({ lower: num })
                              }}
                              className="w-full rounded border px-2.5 py-1.5 text-xs font-mono"
                              style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
                            />
                          </div>

                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              <label htmlFor="prob-upper-input">伤害上限（可选）</label>
                              {probabilityCfg.upper !== null && (
                                <button
                                  type="button"
                                  onClick={() => setProbability({ upper: null })}
                                  className="underline hover:opacity-80"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  清除
                                </button>
                              )}
                            </div>
                            <input
                              id="prob-upper-input"
                              type="number"
                              aria-label="伤害上限"
                              placeholder="不设上限"
                              min={0}
                              step="any"
                              value={probabilityCfg.upper ?? ''}
                              onChange={e => {
                                const raw = e.target.value.trim()
                                if (!raw) { setProbability({ upper: null }); return }
                                const num = Number(raw)
                                if (Number.isFinite(num) && num >= 0) setProbability({ upper: num })
                              }}
                              className="w-full rounded border px-2.5 py-1.5 text-xs font-mono"
                              style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span style={{ color: 'var(--text-muted)' }}>快速取值：</span>
                          {weakTypeOnly && resolvedBoss.groggyGauge && (
                            <>
                              <button
                                type="button"
                                onClick={() => setProbability({ lower: resolvedBoss.groggyGauge!, upper: null })}
                                className="rounded border px-2 py-0.5 hover:opacity-85"
                                style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                              >
                                下限 = 失衡阈值 ({format(resolvedBoss.groggyGauge)})
                              </button>
                              <button
                                type="button"
                                onClick={() => setProbability({ lower: null, upper: resolvedBoss.groggyGauge! })}
                                className="rounded border px-2 py-0.5 hover:opacity-85"
                                style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                              >
                                上限 = 失衡阈值
                              </button>
                            </>
                          )}
                          {!weakTypeOnly && resolvedBoss.maxHp && (
                            <button
                              type="button"
                              onClick={() => setProbability({ lower: resolvedBoss.maxHp!, upper: null })}
                              className="rounded border px-2 py-0.5 hover:opacity-85"
                              style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                            >
                              下限 = 敌方生命上限 ({format(resolvedBoss.maxHp)})
                            </button>
                          )}
                          {summary.expected > 0 && (
                            <button
                              type="button"
                              onClick={() => setProbability({ lower: Math.round(summary.expected), upper: null })}
                              className="rounded border px-2 py-0.5 hover:opacity-85"
                              style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                            >
                              下限 = 当前期望值 ({format(summary.expected)})
                            </button>
                          )}
                          {(probabilityCfg.lower !== null || probabilityCfg.upper !== null) && (
                            <button
                              type="button"
                              onClick={() => setProbability({ lower: null, upper: null })}
                              className="rounded border px-2 py-0.5 hover:opacity-85"
                              style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                            >
                              清空边界
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg border p-3 flex flex-col justify-between gap-2" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                        {!config.enabled ? (
                          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>启用伤害计算后可查看区间概率分布。</p>
                        ) : probResult?.invalidRange ? (
                          <p className="text-xs font-semibold" style={{ color: 'var(--danger)' }}>
                            参数无效：下限高于上限。
                          </p>
                        ) : distribution && probResult ? (
                          <>
                            <div className="flex items-baseline justify-between gap-2">
                              <div>
                                <div className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                                  {probabilityCfg.lower === null && probabilityCfg.upper === null
                                    ? '全定义域累计概率'
                                    : probabilityCfg.lower !== null && probabilityCfg.upper === null
                                      ? `P(D ≥ ${format(probabilityCfg.lower)})`
                                      : probabilityCfg.lower === null && probabilityCfg.upper !== null
                                        ? `P(D ≤ ${format(probabilityCfg.upper)})`
                                        : `P(${format(probabilityCfg.lower!)} ≤ D ≤ ${format(probabilityCfg.upper!)})`}
                                </div>
                                <div className="font-mono text-2xl font-bold mt-0.5" style={{ color: probColor }}>
                                  {formatProbability(probResult.probability)}
                                </div>
                              </div>
                              <div className="text-right text-[10px] font-mono leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                <div>中位数 P50：{format(distribution.p50)}</div>
                                <div>标准差 σ：±{format(distribution.stdDev)}</div>
                              </div>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 text-[10px] font-mono pt-1.5 border-t" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                              <span>P10 {format(distribution.p10)}</span>
                              <span>P90 {format(distribution.p90)}</span>
                              <span>理论边界 [{format(distribution.minDamage)}, {format(distribution.maxDamage)}]</span>
                            </div>
                          </>
                        ) : (
                          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>当前筛选范围内无有效命中样本。</p>
                        )}
                      </div>
                    </div>

                    {distribution && probResult && (
                      <ProbabilityCurveChart
                        dist={distribution}
                        lower={probabilityCfg.lower}
                        upper={probabilityCfg.upper}
                        invalidRange={probResult.invalidRange}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 1. 敌方目标参数 */}
          <section className="rounded-lg border p-3.5 space-y-3" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-xs font-semibold">1. 敌方目标参数</h3>
                <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.syncBoss)}
                    onChange={e => setSyncBoss(e.target.checked)}
                  />
                  <span>同步目标配置参数</span>
                </label>
              </div>
              {config.syncBoss && !selectedBoss && (
                <span className="text-[11px]" style={{ color: 'var(--warn)' }}>
                  未指定 Boss，当前使用手动目标参数
                </span>
              )}
            </div>

            {resolvedBoss.synced && selectedBoss ? (
              <div className="space-y-3">
                {resolvedBoss.phases.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-xs">
                    <span style={{ color: 'var(--text-muted)' }}>统计目标：</span>
                    {resolvedBoss.phases.map((phase, idx) => {
                      const active = idx === resolvedBoss.activePhaseIndex
                      return (
                        <button
                          key={phase.id}
                          type="button"
                          onClick={() => setBossPhaseIndex(idx)}
                          className="px-2.5 py-1 rounded border text-xs transition-colors"
                          style={{
                            background: active ? 'var(--accent)' : 'var(--bg-surface-alt)',
                            color: active ? '#fff' : 'var(--text-primary)',
                            borderColor: active ? 'var(--accent)' : 'var(--border)',
                          }}
                        >
                          {phase.name}
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                  {[
                    ['目标 / 等级', `${resolvedBoss.targetName || selectedBoss.Name} · Lv.${resolvedBoss.enemy.level}`],
                    ['生命上限', format(resolvedBoss.maxHp ?? 0)],
                    [
                      '防御力 (减伤率)',
                      `${format(resolvedBoss.enemy.defense)} (${((1 - 1 / (1 + resolvedBoss.enemy.defense * 0.0006)) * 100).toFixed(1)}%)`,
                    ],
                    ['回避值', format(resolvedBoss.enemy.evasion)],
                    ['暴击抵抗 / 暴伤抵抗', `${format(resolvedBoss.enemy.criticalResistance)} / ${(resolvedBoss.enemy.criticalDamageResistance / 100).toFixed(0)}%`],
                    ['失衡阈值', resolvedBoss.groggyGauge ? format(resolvedBoss.groggyGauge) : '不适用'],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded px-2.5 py-2 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{k}</div>
                      <div className="font-mono font-semibold mt-0.5 truncate" title={v}>{v}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <NumberField
                    label="目标当前生命比例 (%)"
                    min={0}
                    max={100}
                    value={config.enemy.hpPercent}
                    onChange={value => setEnemy({ hpPercent: value })}
                  />
                  <NumberField
                    label="额外伤害倍率 (×)"
                    min={0}
                    max={100}
                    value={config.enemy.damageMultiplier}
                    onChange={value => setEnemy({ damageMultiplier: value })}
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {enemyFields.map(([key, label, min, max, divisor = 1]) => (
                  <NumberField
                    key={key}
                    label={label}
                    min={min}
                    max={max}
                    integer={key === 'level'}
                    value={config.enemy[key] / divisor}
                    onChange={value => setEnemy({ [key]: value * divisor })}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 2. 战前属性配置 */}
          <details className="rounded-lg border p-3.5 space-y-3" style={{ borderColor: 'var(--border)' }} open>
            <summary className="flex items-center justify-between gap-3 flex-wrap cursor-pointer list-none">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-xs font-semibold">2. 战前属性配置 · {occupiedSlots.length} 名角色</h3>
                <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer" onClick={e => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={config.includeSupportTransfer ?? true}
                    onChange={e => setIncludeSupportTransfer(e.target.checked)}
                  />
                  <span>
                    计入 SPECIAL 属性支援
                    <span className="font-mono ml-1" style={{ color: 'var(--accent)' }}>
                      (+{format(squadPreBattle.supportTotalBonus.attack)} ATK / +{format(squadPreBattle.supportTotalBonus.maxHp)} HP · {squadMode === 'total_assault' ? '6+4 5%' : '4+2 10%'})
                    </span>
                  </span>
                </label>
              </div>

              {occupiedSlots.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() =>
                      applyPresetToSquad(
                        occupiedSlots.map(s => ({ studentId: s.student.Id, starLevel: s.starLevel })),
                        'standard_max',
                      )
                    }
                    className="rounded border px-2.5 py-1 text-[11px] transition-colors"
                    style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                  >
                    批量设为 Lv.90 / T10 / 羁绊 20
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyPresetToSquad(
                        occupiedSlots.map(s => ({ studentId: s.student.Id, starLevel: s.starLevel })),
                        'whale_max',
                      )
                    }
                    className="rounded border px-2.5 py-1 text-[11px] transition-colors"
                    style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
                  >
                    批量设为 Lv.90 / T10 / 羁绊 50 / 解放 25
                  </button>
                </div>
              )}
            </summary>

            <p className="text-[11px] leading-relaxed mt-2" style={{ color: 'var(--text-muted)' }}>
              星级、专武与爱用品同步自编队配置；被动技能（PS / 专武 PS+）与战斗增益在命中帧自动结算。切换为手动覆写时，请填写不含被动与战斗增益的战前基础属性。
            </p>

            {occupiedSlots.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>编队中尚未配置角色。</p>
            ) : (
              <div className="space-y-2.5 mt-2">
                {occupiedSlots.map(slot => {
                  const student = slot.student
                  const pre = squadPreBattle.byStudent.get(student.Id)
                  const { mode, growth } = resolveEffectiveStudentGrowth(student, slot.starLevel, config)
                  const maxBond = maxBondForStar(slot.starLevel)
                  const maxWeaponLv = defaultWeaponLevelForStar(slot.uniqueWeaponLevel)
                  const terrainBase = student[terrain] ?? 2
                  const terrainEffective = pre?.terrain[terrain] ?? terrainBase
                  const terrainUpgraded = terrainEffective > terrainBase
                  const manualStats = config.students[student.Id] ?? (pre ? {
                    level: pre.level,
                    attack: pre.totals.attack,
                    defense: pre.totals.defense,
                    accuracy: pre.totals.accuracy,
                    critical: pre.totals.critical,
                    criticalDamage: pre.totals.criticalDamage,
                    stability: pre.totals.stability,
                  } : defaultDamageStats(student))

                  return (
                    <div
                      key={slot.index}
                      className="rounded-lg border p-3 space-y-2.5"
                      style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <img
                            src={`${baseUrl}icons/${student.Icon}.webp`}
                            alt=""
                            className="w-7 h-7 rounded-full object-cover border"
                            style={{ borderColor: 'var(--border)' }}
                          />
                          <span className="font-semibold text-xs">{student.Name}</span>
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded font-mono"
                            style={{
                              background: 'var(--bg-surface)',
                              color: slot.slotType === 'Main' ? 'var(--accent-2)' : 'var(--accent)',
                            }}
                          >
                            {slot.slotType === 'Main' ? 'STRIKER' : 'SPECIAL'}
                          </span>
                          <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                            ★{slot.starLevel}
                            {slot.starLevel === 5 && slot.uniqueWeaponLevel > 0 ? ` · 专武★${slot.uniqueWeaponLevel}` : ''}
                            {student.HasGear ? (slot.gearLevel > 0 ? ` · 爱用品 T${slot.gearLevel}` : ' · 爱用品未装备') : ''}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {pre && mode === 'auto' && (
                            <div className="flex items-center gap-2.5 text-[11px] font-mono px-2.5 py-1 rounded border"
                              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
                              <span title={`属性构成: (${pre.tuples.AttackPower[0]} + ${pre.tuples.AttackPower[1]}) × ${(pre.tuples.AttackPower[2] * 100).toFixed(0)}%`}>
                                ATK <strong style={{ color: 'var(--accent)' }}>{format(pre.totals.attack)}</strong>
                                {pre.supportBonus.attack > 0 && (
                                  <span className="text-[10px] ml-0.5" style={{ color: 'var(--text-muted)' }}>
                                    (+{format(pre.supportBonus.attack)})
                                  </span>
                                )}
                              </span>
                              <span>暴击 {format(pre.totals.critical)}</span>
                              <span>暴伤 {(pre.totals.criticalDamage / 100).toFixed(0)}%</span>
                              <span>命中 {format(pre.totals.accuracy)}</span>
                              <span className="inline-flex items-center gap-1">
                                <img
                                  src={`${baseUrl}ui/Adaptresult${terrainEffective}.png`}
                                  alt=""
                                  className="w-3.5 h-3.5"
                                />
                                {ADAPTATION_LABELS[terrainEffective] ?? terrainEffective}
                                {terrainUpgraded && (
                                  <span className="text-[10px]" style={{ color: 'var(--accent)' }}>+1</span>
                                )}
                              </span>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              if (mode === 'auto') {
                                setStudentGrowth(student, slot.starLevel, { mode: 'manual' }, manualStats)
                              } else {
                                setStudentGrowth(student, slot.starLevel, { mode: 'auto' })
                                setStudent(student.Id, undefined)
                              }
                            }}
                            className="rounded border px-2 py-0.5 text-[11px]"
                            style={{
                              background: mode === 'manual' ? 'var(--accent)' : 'var(--bg-surface)',
                              color: mode === 'manual' ? '#fff' : 'var(--text-secondary)',
                              borderColor: mode === 'manual' ? 'var(--accent)' : 'var(--border)',
                            }}
                          >
                            {mode === 'auto' ? '手动覆写' : '恢复自动计算'}
                          </button>
                        </div>
                      </div>

                      {mode === 'auto' ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 items-end">
                          <NumberField
                            label="角色等级"
                            min={1}
                            max={100}
                            integer
                            value={growth.level}
                            onChange={level => setStudentGrowth(student, slot.starLevel, { level })}
                          />

                          {[0, 1, 2].map(eqIdx => {
                            const cat = student.Equipment?.[eqIdx]
                            const unlocked = growth.level >= EQUIPMENT_UNLOCK_LEVELS[eqIdx]
                            const currentTier = growth.equipment[eqIdx] ?? 10
                            const tierName = cat && currentTier > 0 ? EQUIPMENT_DB[cat]?.[String(currentTier)]?.name : undefined
                            return (
                              <label
                                key={eqIdx}
                                className="flex flex-col gap-1 text-[11px]"
                                style={{ color: 'var(--text-muted)', opacity: unlocked ? 1 : 0.5 }}
                                title={tierName ? `${EQUIP_LABELS[cat!]} T${currentTier}: ${tierName}` : undefined}
                              >
                                <span className="inline-flex items-center gap-1 truncate">
                                  {cat && (
                                    <img
                                      src={`${baseUrl}ui/Icon_Inven_${cat}.png`}
                                      alt=""
                                      className="w-3.5 h-3.5 shrink-0"
                                    />
                                  )}
                                  <span>{cat ? EQUIP_LABELS[cat] : `装备槽 ${eqIdx + 1}`}</span>
                                </span>
                                <select
                                  aria-label={`${student.Name} ${cat ? EQUIP_LABELS[cat] : `装备槽 ${eqIdx + 1}`}`}
                                  disabled={!unlocked || !cat}
                                  value={unlocked ? currentTier : 0}
                                  onChange={e => {
                                    const nextEquip = [...growth.equipment] as [number, number, number]
                                    nextEquip[eqIdx] = Number(e.target.value)
                                    setStudentGrowth(student, slot.starLevel, { equipment: nextEquip })
                                  }}
                                  className="w-full rounded border px-1.5 py-1 text-xs font-mono"
                                  style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
                                >
                                  <option value={0}>未装备</option>
                                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(tier => (
                                    <option key={tier} value={tier}>T{tier}</option>
                                  ))}
                                </select>
                              </label>
                            )
                          })}

                          <NumberField
                            label={maxWeaponLv > 0 ? `专武等级 (≤${maxWeaponLv})` : '专武（未解锁）'}
                            min={maxWeaponLv > 0 ? 1 : 0}
                            max={maxWeaponLv > 0 ? maxWeaponLv : 0}
                            integer
                            value={maxWeaponLv > 0 ? Math.min(growth.weaponLevel ?? maxWeaponLv, maxWeaponLv) : 0}
                            onChange={weaponLevel => {
                              if (maxWeaponLv > 0) setStudentGrowth(student, slot.starLevel, { weaponLevel })
                            }}
                          />

                          <NumberField
                            label={`羁绊等级 (≤${maxBond})`}
                            min={1}
                            max={maxBond}
                            integer
                            value={Math.min(growth.bondLevel, maxBond)}
                            onChange={bondLevel => setStudentGrowth(student, slot.starLevel, { bondLevel })}
                          />

                          <NumberField
                            label="能力解放 ATK"
                            min={0}
                            max={25}
                            integer
                            value={growth.level >= 90 ? growth.potential.atk : 0}
                            onChange={atk => {
                              if (growth.level >= 90) {
                                setStudentGrowth(student, slot.starLevel, {
                                  potential: { ...growth.potential, atk },
                                })
                              }
                            }}
                          />

                          <div className="flex flex-col justify-between gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            <span>能力解放 HP / 换装</span>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                aria-label={`${student.Name} 能力解放 HP`}
                                title="能力解放 HP / 治愈力等级 (0–25)"
                                min={0}
                                max={25}
                                step={1}
                                disabled={growth.level < 90}
                                value={growth.level >= 90 ? growth.potential.hp : 0}
                                onChange={e => {
                                  const hp = Math.trunc(e.target.valueAsNumber)
                                  if (Number.isFinite(hp) && hp >= 0 && hp <= 25) {
                                    setStudentGrowth(student, slot.starLevel, {
                                      potential: { ...growth.potential, hp, heal: hp },
                                    })
                                  }
                                }}
                                className="w-14 rounded border px-1.5 py-1 text-xs font-mono"
                                style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
                              />
                              {student.FavorAlts && student.FavorAlts.length > 0 && (
                                <label
                                  className="inline-flex items-center gap-1 text-[10px] cursor-pointer whitespace-nowrap"
                                  title="计入同角色其他换装羁绊加成（按 Lv.20 计算）"
                                >
                                  <input
                                    type="checkbox"
                                    checked={Boolean(growth.includeAltBonds)}
                                    onChange={e => setStudentGrowth(student, slot.starLevel, { includeAltBonds: e.target.checked })}
                                  />
                                  <span>换装 (+{student.FavorAlts.length})</span>
                                </label>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                          {studentFields.map(([key, label, min, max, divisor = 1]) => (
                            <NumberField
                              key={key}
                              label={label}
                              min={min}
                              max={max}
                              integer={key === 'level'}
                              value={manualStats[key] / divisor}
                              onChange={value => setStudent(student.Id, { ...manualStats, [key]: value * divisor })}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </details>

          {/* 3. 统计结果与逐次命中明细 */}
          {!config.enabled ? (
            <p className="text-xs py-3" style={{ color: 'var(--text-muted)' }}>
              勾选上方「启用伤害计算」以查看伤害汇总、概率分布与命中明细。
            </p>
          ) : computing ? (
            <p role="status" className="text-xs py-3">正在更新推演与伤害统计…</p>
          ) : (
            <section className="space-y-4">
              {!!result?.errors.length && (
                <p role="status" className="rounded border p-3 text-xs" style={{ color: 'var(--warn)', borderColor: 'var(--border)' }}>
                  时间轴存在 {result.errors.length} 项校验冲突；未成功执行的技能不纳入统计。
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg p-3 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {weakTypeOnly ? '计量条有效期望值' : '期望总伤害'}
                  </p>
                  <p className="font-mono text-lg font-bold mt-1" style={{ color: 'var(--accent)' }}>{format(summary.expected)}</p>
                  <p className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {scopeMode === 'all_with_aa'
                      ? `技能 ${format(summary.skillExpected)} / 普攻 ${format(summary.normalAttackExpected)}`
                      : `暴击均值总和 ${format(summary.critical)}`}
                  </p>
                </div>

                <div className="rounded-lg p-3 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {filtered.window.sliced ? '区间 DPS' : '全程 DPS'}
                  </p>
                  <p className="font-mono text-lg font-bold mt-1" style={{ color: 'var(--accent)' }}>{format(summary.dps)}</p>
                  <p className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    跨度 {filtered.window.durationSec.toFixed(2)}s ({filtered.window.durationFrames}F)
                  </p>
                </div>

                <div className="rounded-lg p-3 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {weakTypeOnly ? '失衡计量条进度' : '目标生命削减'}
                  </p>
                  <p
                    className="font-mono text-lg font-bold mt-1"
                    style={{ color: progressFilled ? '#10b981' : progressPct != null ? 'var(--accent)' : 'var(--text-muted)' }}
                  >
                    {progressPct != null ? `${progressPct.toFixed(1)}%` : '—'}
                  </p>
                  <p className="text-[10px] font-mono mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {weakTypeOnly
                      ? (progressPct != null
                        ? (progressFilled ? `${(progressPct / 100).toFixed(2)}× 阈值` : `差额 ${format(summary.remainingGroggy ?? 0)}`)
                        : '不适用')
                      : (progressPct != null
                        ? (progressFilled ? `超出 ${format(summary.expected - (summary.enemyMaxHp ?? 0))}` : `剩余 ${format(summary.remainingHp ?? 0)}`)
                        : '未关联目标生命上限')}
                  </p>
                </div>

                <div className="rounded-lg p-3 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>有效命中项</p>
                  <p className="font-mono text-lg font-bold mt-1" style={{ color: 'var(--accent)' }}>
                    {summary.estimated} <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>项计入</span>
                  </p>
                  <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    排除 {summary.excluded} 项{filtered.normalAttackCount > 0 ? ` · 含普攻 ${filtered.normalAttackCount} 项` : ''}
                  </p>
                </div>
              </div>

              {oilCrabDamage && oilCrabDamage.blockedEntries.length > 0 && (
                <div
                  role="alert"
                  className="rounded-lg border p-3 space-y-1.5"
                  style={{
                    background: 'var(--danger-soft)',
                    borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--border))',
                    color: 'var(--danger)',
                  }}
                >
                  <h3 className="text-xs font-semibold">
                    {oilCrabCopy.damage.blockedTitle(oilCrabDamage.blockedEntries.length)}
                  </h3>
                  <div className="space-y-1 max-h-32 overflow-y-auto text-[11px]">
                    {oilCrabDamage.blockedEntries.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2 flex-wrap font-mono">
                        <span>{(item.entry.frame / 30).toFixed(2)}s ({item.entry.frame}F)</span>
                        <span className="font-sans font-medium">{name(item.entry.issuerId)}</span>
                        <span>[{item.action}]</span>
                        <span className="font-sans">
                          {oilCrabCopy.damage.phaseLabel(item.phase)} · {oilCrabCopy.parts[item.part]}
                        </span>
                        <span className="font-sans font-semibold">— {item.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {oilCrabDamage && oilCrabDamage.byPart.length > 0 && (
                <div className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border)' }}>
                  <h3 className="text-xs font-semibold">{oilCrabCopy.damage.byPartTitle}</h3>
                  {oilCrabDamage.byPart.map((item) => {
                    const col = item.armor === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
                    return (
                      <div key={item.part} className="text-xs">
                        <div className="flex justify-between items-center mb-1 gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full" style={{ background: col }} />
                            <span className="font-medium">{oilCrabCopy.parts[item.part]}</span>
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {ARMOR_LABELS[item.armor] ?? item.armor} · {oilCrabCopy.damage.hitsCount(item.count)}
                            </span>
                          </span>
                          <span className="font-mono">
                            {format(item.expected)}{' '}
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              ({item.share.toFixed(1)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2 rounded overflow-hidden" style={{ background: 'var(--bg-surface-alt)' }}>
                          <div className="h-full rounded" style={{ width: `${item.share}%`, background: col }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {!oilCrabDamage && (summary.byTarget.length > 0 || summary.incompleteCount > 0) && (
                <div className="rounded-lg border p-3 space-y-2.5" style={{ borderColor: 'var(--border)' }} data-testid="multi-target-damage-breakdown">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="text-xs font-semibold">多目标伤害归属</h3>
                    {summary.incompleteCount > 0 && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded font-semibold"
                        style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                      >
                        含 {summary.incompleteCount} 项待指定或缺失面板（未计入确定总伤）
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded px-2.5 py-1.5 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>本体 / 共享血池贡献</div>
                      <div className="font-mono font-semibold mt-0.5" style={{ color: 'var(--accent)' }}>
                        {format(summary.bossHpContributionExpected)}
                      </div>
                    </div>
                    <div className="rounded px-2.5 py-1.5 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>非本体直伤（分身/小怪/柱）</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {format(summary.nonBodyDirectExpected)}
                      </div>
                    </div>
                    <div className="rounded px-2.5 py-1.5 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>向本体传递伤害</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {format(summary.transferredExpected)}
                      </div>
                    </div>
                    <div className="rounded px-2.5 py-1.5 border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border-light)' }}>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>共享血池合计（不重复扣本体）</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {format(summary.sharedHpPoolExpected)}
                      </div>
                    </div>
                  </div>
                  {(summary.directShotExpected > 0 || summary.splashExpected > 0) && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] px-1" style={{ color: 'var(--text-secondary)' }}>
                      <span>直击合计：<strong className="font-mono">{format(summary.directShotExpected)}</strong></span>
                      <span>爆炸溅射合计：<strong className="font-mono">{format(summary.splashExpected)}</strong></span>
                    </div>
                  )}

                  {summary.byTarget.length > 0 && (
                    <div className="space-y-1.5">
                      {summary.byTarget.map((item) => {
                        const share = summary.expected > 0 ? (item.directExpected / summary.expected) * 100 : 0
                        const roleLabel =
                          item.role === 'shared_hp_pool'
                            ? '共享血池'
                            : item.role === 'non_body'
                              ? '非本体（分身/小怪/柱）'
                              : '本体'
                        const barColor =
                          item.role === 'non_body'
                            ? 'var(--warn)'
                            : item.role === 'shared_hp_pool'
                              ? 'var(--type-blue)'
                              : 'var(--accent)'
                        return (
                          <div key={item.targetCatalogId} className="text-xs">
                            <div className="flex justify-between items-center mb-1 gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full" style={{ background: barColor }} />
                                <span className="font-medium">{item.targetName ?? item.targetCatalogId}</span>
                                <span
                                  className="text-[9px] px-1.5 py-px rounded"
                                  style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-muted)' }}
                                >
                                  {roleLabel}
                                </span>
                                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  {item.count} 次命中
                                </span>
                              </span>
                              <span className="font-mono">
                                直伤 {format(item.directExpected)}
                                {item.transferredExpected > 0 ? ` · 传伤 ${format(item.transferredExpected)}` : ''}
                                {' '}
                                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                  ({share.toFixed(1)}%)
                                </span>
                              </span>
                            </div>
                            <div className="h-2 rounded overflow-hidden" style={{ background: 'var(--bg-surface-alt)' }}>
                              <div className="h-full rounded" style={{ width: `${share}%`, background: barColor }} />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {summary.students.length > 0 && (
                <div className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border)' }}>
                  <h3 className="text-xs font-semibold">角色伤害构成</h3>
                  {summary.students.map(student => {
                    const share = summary.expected > 0 ? (student.expected / summary.expected) * 100 : 0
                    return (
                      <div key={student.studentId} className="text-xs">
                        <div className="flex justify-between items-center mb-1 gap-2 flex-wrap">
                          <span>
                            {name(student.studentId)}
                            <span className="text-[10px] ml-1.5" style={{ color: 'var(--text-muted)' }}>
                              {student.count} 次命中
                              {scopeMode === 'all_with_aa' && student.normalAttackExpected > 0
                                ? `（技能 ${format(student.skillExpected)} / 普攻 ${format(student.normalAttackExpected)}）`
                                : ''}
                            </span>
                          </span>
                          <span className="font-mono">
                            {format(student.expected)}{' '}
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              ({share.toFixed(1)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2 rounded overflow-hidden" style={{ background: 'var(--bg-surface-alt)' }}>
                          <div className="h-full rounded" style={{ width: `${share}%`, background: 'var(--accent)' }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  普通均值与暴击均值为命中条件下稳定度取中位时的单次期望；期望伤害已综合命中率与暴击率（不含召唤物独立普攻）。
                </p>
                {scopeMode === 'all_with_aa' && filtered.normalAttackCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showNormalAttacksInTable}
                      onChange={e => setShowNormalAttacksInTable(e.target.checked)}
                    />
                    <span>显示普攻逐发记录 ({filtered.normalAttackCount} 项)</span>
                  </label>
                )}
              </div>

              <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <table className="w-full text-xs text-left">
                  <thead style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-muted)' }}>
                    <tr>
                      {['生效时刻', '角色 / 来源', '普通均值', '暴击均值', '期望伤害', '结算因子与说明'].map(label => (
                        <th key={label} className="p-2.5 border-b font-semibold" style={{ borderColor: 'var(--border)' }}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTableEntries.map((entry, index) => {
                      const damage = entry.damage
                      const isAa = entry.sourceKind === 'normal_attack'
                      const kindLabel = isAa
                        ? `普攻 (${entry.detail ?? 'AA'})`
                        : (SKILL_KIND_LABELS[entry.skillRef.kind] ?? entry.skillRef.kind)
                      const crab = oilCrabDamage?.entryStates.get(entry)
                      const resolvedCrabPart = (entry as typeof entry & { crabPart?: CrabPart }).crabPart ?? crab?.part
                      const crabCol = resolvedCrabPart
                        ? (OIL_CRAB_PART_ARMOR[resolvedCrabPart] === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)')
                        : undefined
                      return (
                        <tr key={index} className="align-top border-b" style={{ borderColor: 'var(--border-light)' }}>
                          <td className="p-2.5 whitespace-nowrap font-mono">
                            {(entry.frame / 30).toFixed(2)}s
                            <span className="block text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {entry.frame}F · {frameToMs(entry.frame)}ms
                            </span>
                          </td>
                          <td className="p-2.5">
                            <span className="font-medium">{name(entry.issuerId)}</span>
                            <span className="block text-[10px]" style={{ color: isAa ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                              {kindLabel}{entry.effectType === 'DamageDebuff' ? ' · 持续伤害' : ''}
                            </span>
                            {!crab && (entry.targetCatalogId || entry.damageIncompleteReason) && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {entry.targetCatalogId && (
                                  <span
                                    className="text-[9px] px-1.5 py-px rounded font-medium"
                                    style={{
                                      background: entry.targetContributionRole === 'non_body' ? 'var(--warn-soft)' : 'var(--accent-soft)',
                                      color: entry.targetContributionRole === 'non_body' ? 'var(--warn)' : 'var(--accent)',
                                    }}
                                  >
                                    {entry.lockedPhaseIndex !== undefined ? `P${entry.lockedPhaseIndex + 1} · ` : ''}
                                    {entry.targetCatalogName ?? entry.targetCatalogId}
                                    {entry.targetContributionRole === 'shared_hp_pool'
                                      ? '（共享血池）'
                                      : entry.targetContributionRole === 'non_body'
                                        ? '（非本体）'
                                        : ''}
                                  </span>
                                )}
                                {entry.damageSubKind === 'direct' && (
                                  <span
                                    className="text-[9px] px-1.5 py-px rounded font-medium"
                                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                                  >
                                    直击{entry.hitOrder !== undefined ? ` #${entry.hitOrder + 1}` : ''}
                                  </span>
                                )}
                                {entry.damageSubKind === 'splash' && (
                                  <span
                                    className="text-[9px] px-1.5 py-px rounded font-medium"
                                    style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                                  >
                                    爆炸{entry.hitOrder !== undefined ? ` #${entry.hitOrder + 1}` : ''}
                                  </span>
                                )}
                                {entry.transferredExpected !== undefined && entry.transferredExpected > 0 && (
                                  <span
                                    className="text-[9px] px-1.5 py-px rounded font-mono"
                                    style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                                  >
                                    传伤 {format(entry.transferredExpected)}
                                  </span>
                                )}
                                {entry.damageIncompleteReason && (
                                  <span
                                    className="text-[9px] px-1.5 py-px rounded font-medium"
                                    style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                                  >
                                    待核/待指定
                                  </span>
                                )}
                              </div>
                            )}
                            {crab && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                <span
                                  className="text-[9px] px-1.5 py-px rounded font-medium"
                                  style={{
                                    color: crabCol,
                                    background: `color-mix(in srgb, ${crabCol} 14%, transparent)`,
                                  }}
                                >
                                  {oilCrabCopy.damage.phaseLabel(crab.phase)} · {oilCrabCopy.parts[resolvedCrabPart ?? crab.part]}
                                </span>
                                {crab.groggy && (
                                  <span
                                    className="text-[9px] px-1 py-px rounded font-medium"
                                    style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                                  >
                                    {oilCrabCopy.damage.groggyTag}
                                  </span>
                                )}
                                {crab.drumBuff && (
                                  <span
                                    className="text-[9px] px-1 py-px rounded font-medium"
                                    style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                                  >
                                    {oilCrabCopy.damage.drumTag}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          {[
                            damage?.status === 'estimated' ? damage.normal : null,
                            damage?.status === 'estimated' ? damage.critical : null,
                            damage?.status === 'estimated' ? damage.expected : null,
                          ].map((value, i) => (
                            <td
                              key={i}
                              className="p-2.5 font-mono"
                              style={i === 2 ? { color: 'var(--accent)', fontWeight: 600 } : undefined}
                            >
                              {value == null ? '—' : format(value)}
                            </td>
                          ))}
                          <td className="p-2.5 min-w-52">
                            {crab?.blocked ? (
                              <span className="font-medium" style={{ color: 'var(--danger)' }}>
                                {crab.blocked}
                              </span>
                            ) : damage?.status === 'estimated' ? (
                              <details>
                                <summary className="cursor-pointer" style={{ color: 'var(--accent)' }}>
                                  查看结算因子{damage.warnings.length ? ` (${damage.warnings.length})` : ''}
                                </summary>
                                <div className="mt-2 space-y-0.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                  <p>来源属性 {format(damage.factors.attack)} · 倍率 {percent(damage.factors.scale)} · 段权重和 {damage.factors.hitWeight.toFixed(4)}</p>
                                  <p>属性克制 ×{damage.factors.armorMultiplier.toFixed(2)} · 地形 ×{damage.factors.terrainMultiplier.toFixed(2)} · 等级系数 ×{damage.factors.levelMultiplier.toFixed(2)}</p>
                                  <p>有效防御 {format(damage.factors.defense)} · 防御系数 {percent(damage.factors.defenseMultiplier)} · 稳定下限 {percent(damage.factors.stabilityMin)}</p>
                                  <p>暴击率 {percent(damage.factors.criticalChance)} · 暴击倍率 ×{damage.factors.criticalMultiplier.toFixed(2)} · 命中率 {percent(damage.factors.hitChance)}</p>
                                  <p>生命比例系数 ×{damage.factors.hpMultiplier.toFixed(2)} · 综合增伤 ×{damage.factors.damageMultiplier.toFixed(2)}</p>
                                  <p>全命中区间：[{format(damage.minimum)}, {format(damage.maximum)}]</p>
                                  {damage.warnings.map(warning => (
                                    <p key={warning} style={{ color: 'var(--text-muted)' }}>• {warning}</p>
                                  ))}
                                </div>
                              </details>
                            ) : (
                              <span style={{ color: 'var(--danger)' }}>
                                {damage?.status === 'unsupported' ? damage.reasons.join('；') : '未纳入统计'}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {visibleTableEntries.length === 0 && (
                <p className="text-xs py-3" style={{ color: 'var(--text-muted)' }}>
                  {filtered.normalAttackCount > 0 && !showNormalAttacksInTable
                    ? `当前包含 ${filtered.normalAttackCount} 项普攻记录（已折叠，勾选「显示普攻逐发记录」可展开查看）。`
                    : '当前筛选范围内无有效伤害记录。'}
                </p>
              )}
            </section>
          )}
        </div>
      </dialog>
    </section>
  )
}
