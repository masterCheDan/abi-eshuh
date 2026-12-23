import type { EffectAuditRecord, SkillRef } from '../engine'
import type { LanguagePack, SupportedLocale } from '../i18n'
import type { Student } from '../types/student'

const STAT_LABELS: Record<string, Record<SupportedLocale, string>> = {
  AttackPower: { zh: '攻击力', en: 'ATK', ja: '攻撃力' },
  DefensePower: { zh: '防御力', en: 'DEF', ja: '防御力' },
  MaxHP: { zh: '生命上限', en: 'Max HP', ja: '最大HP' },
  HealPower: { zh: '治愈力', en: 'Heal', ja: '治癒力' },
  HealEffectivenessRate: { zh: '受治疗率', en: 'Heal Recv', ja: '受回復率' },
  CriticalPoint: { zh: '暴击值', en: 'Crit', ja: '会心値' },
  CriticalDamageRate: { zh: '暴击伤害', en: 'Crit DMG', ja: '会心ダメージ' },
  CriticalChanceResistPoint: { zh: '暴击抵抗', en: 'Crit Res', ja: '会心抵抗' },
  CriticalDamageResistRate: { zh: '暴伤抵抗', en: 'Crit DMG Res', ja: '会心ダメ抵抗' },
  AccuracyPoint: { zh: '命中值', en: 'Accuracy', ja: '命中値' },
  DodgePoint: { zh: '回避值', en: 'Evasion', ja: '回避値' },
  AttackSpeed: { zh: '攻击速度', en: 'ATK SPD', ja: '攻撃速度' },
  MoveSpeed: { zh: '移动速度', en: 'Move SPD', ja: '移動速度' },
  RegenCost: { zh: '回费速度', en: 'Cost Regen', ja: 'コスト回復' },
  DefensePenetration: { zh: '防御穿透', en: 'DEF Pen', ja: '防御貫通' },
  StabilityPoint: { zh: '稳定值', en: 'Stability', ja: '安定値' },
  AmmoCount: { zh: '装弹数', en: 'Ammo', ja: '装弾数' },
  Range: { zh: '射程', en: 'Range', ja: '射程' },
  BlockRate: { zh: '掩体格挡率', en: 'Block Rate', ja: '遮蔽成功率' },
  OppressionPower: { zh: 'CC 强化力', en: 'CC Power', ja: 'CC強化力' },
  OppressionResist: { zh: 'CC 抵抗力', en: 'CC Resist', ja: 'CC抵抗力' },
  EnhanceExplosionRate: { zh: '爆发克制加成', en: 'Explosive Eff', ja: '爆発特効' },
  EnhancePierceRate: { zh: '贯穿克制加成', en: 'Piercing Eff', ja: '貫通特効' },
  EnhanceMysticRate: { zh: '神秘克制加成', en: 'Mystic Eff', ja: '神秘特効' },
  EnhanceSonicRate: { zh: '振动克制加成', en: 'Sonic Eff', ja: '振動特効' },
  EnhanceExDamageRate: { zh: 'EX 伤害加成', en: 'EX DMG Bonus', ja: 'EXダメ加算' },
  EnhanceBasicsDamageRate: { zh: '基础伤害加成', en: 'Basic DMG Bonus', ja: '基本ダメ加算' },
  DamagedRatio2: { zh: '受到伤害', en: 'DMG Taken', ja: '被ダメージ' },
  DamageRatio2: { zh: '造成伤害', en: 'DMG Dealt', ja: '与ダメージ' },
  ReduceWeakDamagedRate: { zh: '克制减伤', en: 'Weakness Red', ja: '弱点軽減' },
  ChillDamagedIncrease: { zh: '恶寒增伤', en: 'Chill Amp', ja: '悪寒増幅' },
  ExtendBuffDuration: { zh: '强化延长', en: 'Buff Dur', ja: '強化延長' },
  ExtendDebuffDuration: { zh: '弱化延长', en: 'Debuff Dur', ja: '弱体延長' },
}

/** Attributes using _Base that are still 1/10000 percentages in BA skill tables. */
const RATE_BASE_STATS = new Set([
  'EnhanceExplosionRate_Base',
  'EnhancePierceRate_Base',
  'EnhanceMysticRate_Base',
  'EnhanceSonicRate_Base',
  'EnhanceExDamageRate_Base',
  'EnhanceBasicsDamageRate_Base',
  'HealEffectivenessRate_Base',
  'CriticalDamageRate_Base',
  'CriticalDamageResistRate_Base',
  'BlockRate_Base',
  'ReduceWeakDamagedRate_Base',
  'DamageRatio2_Base',
])

const EFFECT_TYPE_LABELS: Record<string, Record<SupportedLocale, string>> = {
  Buff: { zh: '属性修正', en: 'Buff', ja: 'バフ' },
  Damage: { zh: '伤害', en: 'Damage', ja: 'ダメージ' },
  DamageDebuff: { zh: '持续伤害', en: 'DoT', ja: '持続ダメ' },
  Heal: { zh: '治疗', en: 'Heal', ja: '回復' },
  Shield: { zh: '护盾', en: 'Shield', ja: 'シールド' },
  Regen: { zh: '持续回复', en: 'HoT', ja: '持続回復' },
  CrowdControl: { zh: '控制', en: 'CC', ja: 'CC' },
  Summon: { zh: '召唤', en: 'Summon', ja: '召喚' },
  CostChange: { zh: '费用修正', en: 'Cost Mod', ja: 'コスト変化' },
  CostGrant: { zh: '获得费用', en: 'Cost Grant', ja: 'コスト獲得' },
  CostDebt: { zh: '欠费结算', en: 'Cost Debt', ja: 'コスト前借' },
  CardOrder: { zh: '牌序机制', en: 'Deck Rule', ja: 'スキル札' },
  Special: { zh: '特殊状态', en: 'Special', ja: '特殊状態' },
  Dispel: { zh: '净化/驱散', en: 'Dispel', ja: '解除' },
  ConcentratedTarget: { zh: '集中攻击', en: 'Focus Fire', ja: '集中砲火' },
  Knockback: { zh: '击退', en: 'Knockback', ja: 'ノックバック' },
  Accumulation: { zh: '伤害蓄积', en: 'Accumulation', ja: '蓄積' },
}

export function formatAuditFrame(frame: number): string {
  const seconds = Math.floor(frame / 30)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} F${String(frame % 30).padStart(2, '0')}`
}

export function formatSkillSlotBadge(ref?: SkillRef): string {
  if (!ref) return 'EX'
  switch (ref.kind) {
    case 'ex':
    case 'extra_ex':
      return 'EX'
    case 'public':
      return 'NS'
    case 'gear_public':
      return 'NS+'
    case 'passive':
      return 'PS'
    case 'weapon_passive':
      return 'WP'
    case 'extra_passive':
      return 'SS'
  }
}

export function formatStatChange(stat: string, value: number | undefined, locale: SupportedLocale = 'zh'): string {
  const stem = stat.replace(/_(Coefficient|BaseOuter|Base)$/, '')
  const label = STAT_LABELS[stem]?.[locale] ?? stem
  if (value == null || !Number.isFinite(value)) return label
  const sign = value > 0 ? '+' : ''
  const isPercent = stat.endsWith('_Coefficient') || RATE_BASE_STATS.has(stat)
  if (isPercent) {
    const pct = (value / 100).toFixed(2).replace(/\.?0+$/, '')
    return `${label} ${sign}${pct}%`
  }
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '')
  return `${label} ${sign}${rounded}`
}

export function formatAuditAction(
  action: EffectAuditRecord['action'],
  t: LanguagePack,
): { label: string; color: string; bg: string } {
  switch (action) {
    case 'applied':
      return { label: t.audit.action_applied, color: 'var(--ok)', bg: 'var(--ok-soft)' }
    case 'expired':
      return { label: t.audit.action_expired, color: 'var(--text-muted)', bg: 'var(--bg-control)' }
    case 'replaced':
      return { label: t.audit.action_replaced, color: 'var(--warn)', bg: 'var(--warn-soft)' }
    case 'consumed':
      return { label: t.audit.action_consumed, color: 'var(--accent)', bg: 'var(--accent-soft)' }
    case 'used':
      return { label: t.audit.action_used, color: 'var(--accent)', bg: 'var(--accent-soft)' }
    case 'dispelled':
      return { label: t.audit.action_dispelled, color: 'var(--type-purple)', bg: 'color-mix(in srgb, var(--type-purple) 14%, transparent)' }
    case 'rejected':
      return { label: t.audit.action_rejected, color: 'var(--danger)', bg: 'var(--danger-soft)' }
    case 'scheduled':
    default:
      return { label: t.audit.action_scheduled, color: 'var(--text-secondary)', bg: 'var(--bg-control)' }
  }
}

export function formatAuditSummary(record: EffectAuditRecord, locale: SupportedLocale = 'zh'): string {
  if (record.effectType === 'Buff' && record.stat) {
    return formatStatChange(record.stat, record.value, locale)
  }
  if (record.effectType === 'CostDebt') {
    if (record.action === 'consumed') return locale === 'en' ? 'Debt repaid' : locale === 'ja' ? '前借完済' : '欠费已还清'
    const num = (record.value ?? 0).toFixed(2).replace(/\.?0+$/, '')
    return `${EFFECT_TYPE_LABELS.CostDebt[locale]} -${num} Cost`
  }
  if (record.effectType === 'Special' && record.detail?.startsWith('CostOverload=')) {
    return locale === 'en'
      ? `Borrow up to ${record.value ?? 5} Cost`
      : locale === 'ja'
        ? `最大 ${record.value ?? 5} Cost 前借可`
        : `可欠费 ${record.value ?? 5} Cost`
  }
  if (record.effectType === 'CostChange' && record.value != null) {
    const val = record.valueType === 'Coefficient'
      ? `${record.value > 0 ? '+' : ''}${record.value / 100}%`
      : `${record.value > 0 ? '+' : ''}${record.value} Cost`
    const uses = record.uses == null ? '' : locale === 'en' ? ` (${record.uses}x)` : ` (${record.uses}次)`
    return `EX ${val}${uses}`
  }
  if (record.effectType === 'CardOrder' && record.detail) {
    return record.detail
      .replace('self_redraw', '重抓自身卡')
      .replace('fixed_sequence:complete', '固定序列完成')
      .replace('fixed_sequence', '固定卡序列')
      .replace('rapid_fire', '连射牌序')
      .replace('timeout_to_tail', '超时移至牌尾')
      .replace('end_to_tail', '移至牌尾')
      .replace('copy:used_and_reverted', '复制卡已还原')
      .replace('copy_at', '复制生效')
      .replace('card_owner:ibuki:executor:toramaru', '伊吹 → 虎丸执行')
  }
  if ((record.effectType === 'Damage' || record.effectType === 'DamageDebuff' || record.effectType === 'Heal' || record.effectType === 'Shield') && record.value != null) {
    const pct = (record.value / 100).toFixed(1).replace(/\.0$/, '')
    return `${EFFECT_TYPE_LABELS[record.effectType]?.[locale] ?? record.effectType} (${pct}%)`
  }
  const baseLabel = EFFECT_TYPE_LABELS[record.effectType]?.[locale] ?? record.effectType
  if (record.detail) {
    // Strip raw stat=value duplication if already covered
    const eqMatch = record.detail.match(/^([A-Za-z0-9_]+)=(-?\d+(?:\.\d+)?)$/)
    if (eqMatch && (eqMatch[1].endsWith('_Coefficient') || eqMatch[1].endsWith('_Base'))) {
      return formatStatChange(eqMatch[1], Number(eqMatch[2]), locale)
    }
    return `${baseLabel} · ${record.detail}`
  }
  return baseLabel
}

export interface ResolvedAuditTarget {
  key: string
  label: string
  icon?: string
  isBoss?: boolean
}

export function resolveAuditTargets(
  targetIds: ReadonlyArray<number | string>,
  getStudent: (id: number) => Student | null | undefined,
  bossLabel: string,
  summonPrefix: string,
): ResolvedAuditTarget[] {
  return targetIds.map((id) => {
    if (id === -1) return { key: 'boss', label: bossLabel, isBoss: true }
    if (typeof id === 'string') {
      const shortId = id.replace(/^summon-[^-]+-/, '#')
      return { key: id, label: `${summonPrefix} ${shortId}` }
    }
    const student = getStudent(id)
    if (student) return { key: String(id), label: student.Name, icon: student.Icon }
    return { key: String(id), label: `#${id}` }
  })
}
