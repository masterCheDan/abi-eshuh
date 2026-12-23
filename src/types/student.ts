// ==================== 战斗相关枚举 ====================

export type School =
  | 'Abydos' | 'Arius' | 'ETC' | 'Gehenna' | 'Highlander'
  | 'Hyakkiyako' | 'Millennium' | 'RedWinter' | 'SRT' | 'Sakugawa'
  | 'Shanhaijing' | 'Tokiwadai' | 'Trinity' | 'Valkyrie' | 'WildHunt'

export type TacticRole = 'DamageDealer' | 'Healer' | 'Supporter' | 'Tanker' | 'Vehicle'

export type Position = 'Front' | 'Middle' | 'Back'

export type BulletType = 'Explosion' | 'Mystic' | 'Pierce' | 'Sonic'

export type ArmorType = 'CompositeArmor' | 'ElasticArmor' | 'HeavyArmor' | 'LightArmor' | 'Unarmed'

export type SquadType = 'Main' | 'Support'

export type WeaponType = 'AR' | 'FT' | 'GL' | 'HG' | 'MG' | 'MT' | 'RG' | 'RL' | 'SG' | 'SMG' | 'SR'

export type BattleAdaptation = 0 | 1 | 2 | 3 | 4 | 5

export type EquipmentCategory =
  | 'Hat' | 'Gloves' | 'Shoes'
  | 'Bag' | 'Badge' | 'Hairpin'
  | 'Charm' | 'Watch' | 'Necklace'

// ==================== 技能相关 ====================

/**
 * 技能效果
 *
 * ⏱️ 时间单位：
 *   - ApplyFrame → 帧（30帧 = 1秒）
 *   - Duration、Period → 毫秒（1000ms = 1秒）
 */
export interface SkillEffect {
  Type: string
  /** 生效延迟（帧） */
  ApplyFrame?: number
  /** 效果持续时间（毫秒） */
  Duration?: number
  /** 伤害/治疗倍率 */
  Scale?: number[]
  /** 各伤害段的权重；不是普攻次数，也不提供各段生效帧 */
  Hits?: number[]
  /** 目标类型 — 可为单字符串或字符串数组 */
  Target?: string | string[]
  /** 目标数量类型（如 "SingleTarget" / "MultiTarget"） */
  TargetCount?: string
  /** 影响属性 */
  Stat?: string
  /** 属性值（各等级） */
  Value?: number[][]
  /** 周期间隔（毫秒） */
  Period?: number
  /** 召唤单位 ID */
  SummonId?: number
  /** 触发概率 (10000 = 100%) */
  Chance?: number
  /** 触发条件描述 */
  Condition?: unknown
  /** 叠层标签 */
  StackLabel?: string
  StackSame?: boolean | number
  // ── 以下为推导引擎额外需要的字段 ──
  /** 多段伤害分组标记 */
  Block?: number
  /** 是否可暴击 ("Check" = 可暴击) */
  CriticalCheck?: string
  /** Buff/Debuff 分组 Channel (同 Channel 不可叠加) */
  Channel?: number
  /** CC/DoT 图标 (如 "Stunned", "Burn") */
  Icon?: string
  /** Special 效果 Key (如 "FormChange") */
  Key?: string
  /** Summon 施法者属性来源 */
  CasterStat?: string
  /** Regen 额外属性来源 (如 "TargetLostHP") */
  ExtraStatSource?: string
  /** Regen 额外属性倍率 */
  ExtraStatRate?: number
  /** CostChange 值类型 */
  ValueType?: string
  /** CostChange 可用次数 */
  Uses?: number
  /** 描述参数 ID (映射到父技能 Parameters 数组) */
  DescParamId?: number
  /** Damage metadata retained from the source; IgnoreDef is the remaining DEF fraction /10000. */
  IgnoreDef?: number[]
  SourceStat?: string
  ApplyStability?: boolean
  OverrideSkillDamageType?: string
  TargetHpRateModifier?: { MinHpRate: number; MaxHpRate: number; MultiplierMin: number; MultiplierMax: number }
  StatModifier?: { Stat: string; Source: string; MinStatValue: number; MaxStatValue: number; MultiplierMin: number; MultiplierMax: number }
}

export interface ExSkill {
  Name: string
  Desc: string
  Parameters: string[][]
  Cost: number[]
  /** 动画时长（帧） */
  Duration: number
  Range: number
  Radius?: { Type: string; Radius: number }[]
  Icon: string
  /** 技能目标数量类型（如 "SingleTarget" / "MultiTarget"） */
  TargetCount?: string
  Effects: SkillEffect[]
  /** 形态切换后的替代技能 */
  ExtraSkills?: ExtraSkill[]
}

/** 变形后的 EX 技能（结构同 ExSkill, 独立 Cost/Duration, 部分学生 Cost/Duration 可能为空） */
export interface ExtraSkill {
  /** 技能唯一 ID（部分学生有多个变形技能） */
  Id?: string
  Name: string
  Desc: string
  Parameters: string[][]
  Cost: number[]
  Duration: number
  Range: number
  Radius?: { Type: string; Radius: number }[]
  Icon: string
  TargetCount?: string
  Effects: SkillEffect[]
}

export interface PublicSkill {
  Name: string
  Desc: string
  Parameters: string[][]
  /** 动画时长（帧） */
  Duration: number
  Range: number
  Radius?: { Type: string; Radius: number }[]
  Icon: string
  TargetCount?: string
  Effects: SkillEffect[]
}

export interface PassiveSkill {
  Name: string
  Desc: string
  Parameters: string[][]
  Icon: string
  TargetCount?: string
  Effects: SkillEffect[]
}

/** 保留原始普攻数据；这些伤害字段尚不代表已经参与战斗数值结算。 */
export interface NormalAttackEffect extends SkillEffect {
  IgnoreDef?: number[]
  OverrideSkillDamageType?: string
  AdditionalDamage?: boolean
  ExcludeDesc?: boolean
  StatModifier?: {
    Stat: string
    Source: string
    MinStatValue: number
    MaxStatValue: number
    MultiplierMin: number
    MultiplierMax: number
  }
}

export interface NormalAttack {
  /** 旧快照可能缺失；缺失不等于空效果，更不能据此开放自动调度。 */
  Effects?: NormalAttackEffect[]
  FormChange?: NormalAttack
  FixedFrameRate?: number
  /** 帧数据（单位：帧） */
  Frames: {
    AttackEnterDuration: number
    AttackStartDuration: number
    AttackEndDuration: number
    AttackBurstRoundOverDelay: number
    AttackIngDuration: number
    AttackReloadDuration: number
    AttackReadyStartDuration?: number
    AttackReadyEndDuration?: number
  }
  Radius?: { Type: string; Radius?: number; Degree?: number; Width?: number; Height?: number }[]
}

export interface StudentSkills {
  /** Normal attack */
  N: NormalAttack
  /** EX skill */
  E: ExSkill
  /** Public skill (auto) */
  P: PublicSkill
  /** Gear-enhanced public skill */
  G: PublicSkill
  /** Passive skill */
  PS: PassiveSkill
  /** Weapon passive skill */
  WP: PassiveSkill
  /** Extra passive skill (sub skill) */
  EP: PassiveSkill
}

// ==================== 学生主数据（精简版） ====================

export interface Student {
  Id: number
  Name: string
  Icon: string

  School: School
  SquadType: SquadType
  TacticRole: TacticRole
  Position: Position
  StarGrade: number

  BulletType: BulletType
  ArmorType: ArmorType
  WeaponType: WeaponType
  Cover: boolean

  /** 街道战适性 */
  Street: BattleAdaptation
  /** 户外战适性 */
  Outdoor: BattleAdaptation
  /** 室内战适性 */
  Indoor: BattleAdaptation

  /** 攻击力（1级 / 满级100） */
  ATK1?: number
  ATK: number
  /** 生命值（1级 / 满级100） */
  HP1?: number
  HP: number
  /** 防御力（1级 / 满级100） */
  DEF1?: number
  DEF: number
  /** 治愈力（1级 / 满级100） */
  HEAL1?: number
  HEAL: number
  Dodge: number
  Accuracy: number
  Crit: number
  CritDMG: number
  /** Source stability; absent in legacy data, not silently inferred from weapon type. */
  Stability?: number

  /** 弹药数 */
  Ammo: number
  /** 原始 AmmoCost；消耗时点由动作规则定义，不从 Hits 推导 */
  AmmoCost: number
  Range: number
  Sight: number
  /** COST 恢复速度 */
  Regen: number

  /** 好感度属性加成 */
  Favor: { t: string; v: number[] }[]
  /** 同角色换装学生 ID 列表（用于换装羁绊加成） */
  FavorAlts?: number[]
  /** 3 个装备槽类别 */
  Equipment?: EquipmentCategory[]

  Skills: StudentSkills

  /** 该学生可由技能生成的召唤单位（来自 SchaleDB Summons）。 */
  Summons?: Array<{
    Id: number
    SourceSkill: 'Ex' | 'Public' | string
    ObstacleMaxHP1?: number
    ObstacleMaxHP100?: number
    ObstacleSize?: [number, number]
  }>

  Weapon: {
    ATK1?: number
    ATK: number
    HP1?: number
    HP: number
    HEAL1?: number
    HEAL: number
    AdaptationType?: 'Street' | 'Outdoor' | 'Indoor'
    AdaptationValue?: number
    StatLevelUpType?: string
  }

  HasGear: boolean
  /** 爱用品属性词条（T1 取 [i][0]，T2 取 [i][1]） */
  GearStats?: {
    StatType: string[]
    StatValue: number[][]
  }
}

/** 以 ID 为 key 的学生字典 */
export type StudentDB = Record<string, Student>

export interface MinifiedEquipmentTier {
  tier: number
  name: string
  statType: string[]
  maxValues: number[]
}

export type EquipmentDB = Record<EquipmentCategory, Record<string, MinifiedEquipmentTier>>
