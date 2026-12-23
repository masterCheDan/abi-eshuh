/**
 * Boss 类型定义
 *
 * 数据来源: SchaleDB raids.json + enemies.json
 * 精简后: public/data/bosses.min.json
 */

export type BossDifficulty = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7
export type BossTerrain = 'Street' | 'Outdoor' | 'Indoor'
export type BossArmorType = 'LightArmor' | 'HeavyArmor' | 'Unarmed' | 'ElasticArmor' | 'CompositeArmor'

/** 单个 Boss 阶段/目标在特定难度下的战斗面板 */
export interface BossPhaseTarget {
    id: number
    name: string
    maxHp: number
    attack: number
    defense: number
    evasion: number
    criticalResistance: number
    criticalDamageResistance: number
    groggyGauge?: number
}

/** 单个难度（Normal..Lunatic, 0..7）的 Boss 真实面板 */
export interface BossDifficultyStats extends BossPhaseTarget {
    level: number
    /** 多阶段/多主体总力战（如黑白、回转、若藻气垫船、Yesod）的可选目标列表 */
    phases?: BossPhaseTarget[]
}

/** 单个 Boss 的精简数据 */
export interface BossData {
    /** Boss ID (1-15+) */
    Id: number
    /** 英文短名 (如 "binah", "kaiten") */
    PathName: string
    /** 显示名 (如 "Binah", "KAITEN FX Mk.0") */
    Name: string
    /** Boss 护甲类型 */
    ArmorType: BossArmorType
    /** Boss 攻击类型 (Normal=无克制) */
    BulletType: string
    /** Insane+ 攻击类型 */
    BulletTypeInsane: string
    /** 适用地形 */
    Terrain: BossTerrain[]
    /** 各难度战斗时长 (秒) */
    BattleDuration: number[]
    /** 各难度最高等级 (6=Torment, 7=Lunatic) */
    MaxDifficulty: number[]
    /** 各难度（0..7）敌方面板，缺失该难度时为 null */
    DifficultyStats?: (BossDifficultyStats | null)[]
}
