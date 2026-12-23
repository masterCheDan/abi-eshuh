import { FPS } from './damage'

export type CrabPart = 'belly' | 'left' | 'right' | 'ship' | 'steel'
export type CrabBreakablePart = 'left' | 'right' | 'ship'
export type CrabArmor = 'Unarmed' | 'LightArmor'
export type CrabDifficulty = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7

export type CrabDifficultyLabel =
  | 'Normal'
  | 'Hard'
  | 'VeryHard'
  | 'Hardcore'
  | 'Extreme'
  | 'Insane'
  | 'Torment'
  | 'Lunatic'

export interface OilCrabDifficultyRule {
  readonly difficulty: CrabDifficulty
  readonly label: CrabDifficultyLabel
  /** P1 蟹腹承伤修正（T 及以上 -50%）。 */
  readonly p1BellyDamagedRatioDelta: number
  /** P1 左右螯及船外壳完好时的 DamagedRatio 修正（INS 起 -30%，其余 -10%）。 */
  readonly shellIntactDamagedRatioDelta: number
  /** 两螯及船全破后全体 DamagedRatio 加成（INS 起 +300%，其余 +50%），持续至战斗结束。 */
  readonly allBrokenDamagedRatioDelta: number
  /** 船受到 EX 伤害的倍率（INS 起 0.6，T 起 0.2）。 */
  readonly shipExMultiplier: number
  /** P2 蟹腹受到 EX 伤害的倍率（同船，INS 起 0.6，T 起 0.2）。 */
  readonly p2BellyExMultiplier: number
  /** 船受克制伤害时的额外倍率。 */
  readonly shipWeakMultiplier: number
  /** P2 钢螯受克制伤害时的额外倍率（T 起 x4，其余 x2）。 */
  readonly steelWeakMultiplier: number
  /** P2 钢螯防御倍率（T 起防御 +400%，即 5 倍）。 */
  readonly steelDefenseMultiplier: number
}

export const OIL_CRAB_BOSS_ID = 14
export const OIL_CRAB_RAID_CODE = 'EN0022'

export const OIL_CRAB_MIN_DIFFICULTY: CrabDifficulty = 0
export const OIL_CRAB_MAX_DIFFICULTY: CrabDifficulty = 7
export const OIL_CRAB_DIFFICULTY_INSANE: CrabDifficulty = 5
export const OIL_CRAB_DIFFICULTY_TORMENT: CrabDifficulty = 6

/** 全局 50% 免伤乘数。 */
export const OIL_CRAB_GLOBAL_DAMAGE_TAKEN_MULTIPLIER = 0.5

/** P2 每移除 1 层油桶，全体易伤 +5%。 */
export const OIL_CRAB_DRUM_VULN_PER_STACK = 0.05

/** P2 单次（同帧）油桶移除允许的层数范围（按难度 N–EX=1, INS=3, T/L=5）。 */
export const OIL_CRAB_DRUM_MIN_STACKS = 1
export const OIL_CRAB_DRUM_MAX_STACKS = 5

/** EN0022Original02SteelDrumPassive06：各难度油桶层数上限（N–EX=1、INS=3、T/L=5）。 */
export function oilCrabDrumMaxStacks(difficulty: number): number {
  const diff = clampCrabDifficulty(difficulty)
  if (diff <= 4) return 1
  if (diff === 5) return 3
  return 5
}

/** P2 油桶解除后赋予的攻击 +25%、攻速 +75%（持续 35 秒，不叠加）。 */
export const OIL_CRAB_DRUM_ATK_BUFF_COEFF = 2500
export const OIL_CRAB_DRUM_ASPD_BUFF_COEFF = 7500
export const OIL_CRAB_DRUM_BUFF_DURATION_SECONDS = 35
export const OIL_CRAB_DRUM_BUFF_DURATION_FRAMES = OIL_CRAB_DRUM_BUFF_DURATION_SECONDS * FPS

/** 各部位护甲类型（特殊装甲 = Unarmed，轻装甲 = LightArmor）。 */
export const OIL_CRAB_PART_ARMOR: Readonly<Record<CrabPart, CrabArmor>> = {
  belly: 'Unarmed',
  left: 'Unarmed',
  right: 'Unarmed',
  ship: 'LightArmor',
  steel: 'LightArmor',
}

/** 难度 0..7（Normal..Lunatic，INS=5，T=6）对应的油桶蟹领域规则表。 */
export const OIL_CRAB_DIFFICULTY_RULES: readonly OilCrabDifficultyRule[] = [
  {
    difficulty: 0,
    label: 'Normal',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.1,
    allBrokenDamagedRatioDelta: 0.5,
    shipExMultiplier: 1,
    p2BellyExMultiplier: 1,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 1,
    label: 'Hard',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.1,
    allBrokenDamagedRatioDelta: 0.5,
    shipExMultiplier: 1,
    p2BellyExMultiplier: 1,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 2,
    label: 'VeryHard',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.1,
    allBrokenDamagedRatioDelta: 0.5,
    shipExMultiplier: 1,
    p2BellyExMultiplier: 1,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 3,
    label: 'Hardcore',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.1,
    allBrokenDamagedRatioDelta: 0.5,
    shipExMultiplier: 1,
    p2BellyExMultiplier: 1,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 4,
    label: 'Extreme',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.1,
    allBrokenDamagedRatioDelta: 0.5,
    shipExMultiplier: 1,
    p2BellyExMultiplier: 1,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 5,
    label: 'Insane',
    p1BellyDamagedRatioDelta: 0,
    shellIntactDamagedRatioDelta: -0.3,
    allBrokenDamagedRatioDelta: 3,
    shipExMultiplier: 0.6,
    p2BellyExMultiplier: 0.6,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 2,
    steelDefenseMultiplier: 1,
  },
  {
    difficulty: 6,
    label: 'Torment',
    p1BellyDamagedRatioDelta: -0.5,
    shellIntactDamagedRatioDelta: -0.3,
    allBrokenDamagedRatioDelta: 3,
    shipExMultiplier: 0.2,
    p2BellyExMultiplier: 0.2,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 4,
    steelDefenseMultiplier: 5,
  },
  {
    difficulty: 7,
    label: 'Lunatic',
    p1BellyDamagedRatioDelta: -0.5,
    shellIntactDamagedRatioDelta: -0.3,
    allBrokenDamagedRatioDelta: 3,
    shipExMultiplier: 0.2,
    p2BellyExMultiplier: 0.2,
    shipWeakMultiplier: 2,
    steelWeakMultiplier: 4,
    steelDefenseMultiplier: 5,
  },
] as const

/**
 * 各难度（0..7）按阶段与部位记录的基础防御力数据表（来源：enemies.json EN0022）。
 * P1 部位（belly/left/right/ship）基础防御均为 1200；P2 部位（belly/steel）基础防御均为 2000。
 */
export const OIL_CRAB_P1_BASE_DEFENSE = 1200
export const OIL_CRAB_P2_BASE_DEFENSE = 2000

const DIFFICULTY_DEFENSE_ENTRY: Readonly<Record<1 | 2, Readonly<Record<CrabPart, number>>>> = {
  1: { belly: 1200, left: 1200, right: 1200, ship: 1200, steel: 2000 },
  2: { belly: 2000, left: 1200, right: 1200, ship: 1200, steel: 2000 },
}

export const OIL_CRAB_BASE_DEFENSE: readonly Readonly<Record<1 | 2, Readonly<Record<CrabPart, number>>>>[] = [
  DIFFICULTY_DEFENSE_ENTRY, // 0: Normal
  DIFFICULTY_DEFENSE_ENTRY, // 1: Hard
  DIFFICULTY_DEFENSE_ENTRY, // 2: VeryHard
  DIFFICULTY_DEFENSE_ENTRY, // 3: Hardcore
  DIFFICULTY_DEFENSE_ENTRY, // 4: Extreme
  DIFFICULTY_DEFENSE_ENTRY, // 5: Insane
  DIFFICULTY_DEFENSE_ENTRY, // 6: Torment
  DIFFICULTY_DEFENSE_ENTRY, // 7: Lunatic
] as const

export function clampCrabDifficulty(difficulty: number): CrabDifficulty {
  if (!Number.isFinite(difficulty)) return OIL_CRAB_MIN_DIFFICULTY
  const truncated = Math.trunc(difficulty)
  if (truncated <= OIL_CRAB_MIN_DIFFICULTY) return OIL_CRAB_MIN_DIFFICULTY
  if (truncated >= OIL_CRAB_MAX_DIFFICULTY) return OIL_CRAB_MAX_DIFFICULTY
  return truncated as CrabDifficulty
}
