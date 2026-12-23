/**
 * 15-boss / 118-difficulty phase-scoped target catalog (Step 1).
 *
 * Reuses existing verified stats from `public/data/bosses.min.json` (via `BossData`)
 * and `src/domain/oilCrabData.ts` (`OIL_CRAB_BASE_DEFENSE`, `OIL_CRAB_PART_ARMOR`).
 * Never fabricates missing sub-unit stats or unverified on-screen caps.
 */

import type { BossData, BossUnitTarget } from '../../types/boss'
import { OIL_CRAB_BASE_DEFENSE, OIL_CRAB_PART_ARMOR, clampCrabDifficulty } from '../oilCrabData'
import type {
  BossDifficultyTargetCatalog,
  BossPhaseDefinition,
  EligibilityCheckResult,
  EligibilityStatus,
  PropagationRule,
  RaidDifficulty,
  SkillActionKind,
  SkillInteractionKind,
  StatResolutionResult,
  TargetCatalogEntry,
  TargetFaction,
  TargetSkillEligibility,
} from './types'

const ALL_8_DIFFS: readonly RaidDifficulty[] = [0, 1, 2, 3, 4, 5, 6, 7]
const FIRST_7_DIFFS: readonly RaidDifficulty[] = [0, 1, 2, 3, 4, 5, 6]

const ALL_MISSING_FIELDS = [
  'armorType',
  'defense',
  'evasion',
  'criticalResistance',
  'criticalDamageResistance',
] as const

function enemyStandardEligibility(evidence: string, note?: string): TargetSkillEligibility {
  return {
    actions: { EX: 'allowed', NS: 'allowed', SS: 'allowed', AA: 'allowed' },
    interactions: { attack: 'allowed', heal: 'forbidden', shield: 'forbidden', buff: 'forbidden', cc: 'allowed' },
    evidence,
    ...(note ? { note } : {}),
  }
}

function enemyExOnlyEligibility(evidence: string, note?: string): TargetSkillEligibility {
  return {
    actions: { EX: 'allowed', NS: 'forbidden', SS: 'forbidden', AA: 'forbidden' },
    interactions: { attack: 'allowed', heal: 'forbidden', shield: 'forbidden', buff: 'forbidden', cc: 'unverified' },
    evidence,
    ...(note ? { note } : {}),
  }
}

function enemyNoAaNsEligibility(
  evidence: string,
  cc: EligibilityStatus = 'unverified',
  note?: string,
): TargetSkillEligibility {
  return {
    actions: { EX: 'allowed', NS: 'forbidden', SS: 'unverified', AA: 'forbidden' },
    interactions: { attack: 'allowed', heal: 'forbidden', shield: 'forbidden', buff: 'forbidden', cc },
    evidence,
    ...(note ? { note } : {}),
  }
}

function allyHealDeviceEligibility(
  evidence: string,
  options: { exOnly?: boolean; shield?: EligibilityStatus; buff?: EligibilityStatus; note?: string } = {},
): TargetSkillEligibility {
  const exOnly = options.exOnly ?? false
  return {
    actions: {
      EX: 'allowed',
      NS: exOnly ? 'forbidden' : 'allowed',
      SS: exOnly ? 'forbidden' : 'allowed',
      AA: 'forbidden',
    },
    interactions: {
      attack: 'forbidden',
      heal: 'allowed',
      shield: options.shield ?? 'unverified',
      buff: options.buff ?? 'unverified',
      cc: 'forbidden',
    },
    evidence,
    ...(options.note ? { note: options.note } : {}),
  }
}

function nonTargetableEligibility(evidence: string, note?: string): TargetSkillEligibility {
  return {
    actions: { EX: 'forbidden', NS: 'forbidden', SS: 'forbidden', AA: 'forbidden' },
    interactions: { attack: 'forbidden', heal: 'forbidden', shield: 'forbidden', buff: 'forbidden', cc: 'forbidden' },
    evidence,
    ...(note ? { note } : {}),
  }
}

/* ============================================================================
 * Per-Boss Builders (1..15)
 * ============================================================================ */

function buildBinah(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  return {
    bossId: 1,
    pathName: 'binah',
    bossName: 'Binah',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: 'Binah',
        targets: [
          {
            id: 'binah_body',
            name: 'Binah',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'Binah 单体总力战；导弹与掩体不作为敌方可选目标。' },
            eligibility: enemyStandardEligibility('appmedia Binah 核查：单体敌方目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[1].DifficultyStats' },
          },
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildChesed(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const hasSweeper = difficulty >= 5
  const minionTemplates: TargetCatalogEntry[] = [
    {
      id: 'chesed_ar_automata',
      name: '实验用自动机（AR）',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', witnessedLowerBound: 5, evidence: '第一房第二波上门追加 AR 5；追加量不能代替同屏上限。' },
      eligibility: enemyStandardEligibility('Chesed N–T 常规小兵模板。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 1, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 01: 实验用自动机（AR）)' },
    },
    {
      id: 'chesed_drone_missile',
      name: '实验用无人机（Missile）',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', evidence: 'Chesed 逐房资料未给出跨波同屏上限，按待核处理。' },
      eligibility: enemyStandardEligibility('Chesed N–T 常规小兵模板。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 03: 实验用无人机（Missile）)' },
    },
    {
      id: 'chesed_drone_vulcan',
      name: '实验用无人机（Vulcan）',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', evidence: 'Chesed 逐房资料未给出同屏上限，按待核处理。' },
      eligibility: enemyStandardEligibility('Chesed N–T 常规小兵模板。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 5, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 05: 实验用无人机（Vulcan）)' },
    },
    {
      id: 'chesed_turret',
      name: '防卫炮台',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', witnessedLowerBound: 2, evidence: '单波两座炮台可见，不能推出跨波峰值。' },
      eligibility: enemyStandardEligibility('Chesed N–T 常规小兵模板。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 7, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 07: 防卫炮台)' },
    },
    {
      id: 'chesed_goliath',
      name: '歌利亚',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', witnessedLowerBound: 1, evidence: '单波一只歌利亚可见，不能推出跨波峰值。' },
      eligibility: enemyStandardEligibility('Chesed N–T 常规小兵模板。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 9, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 09: 歌利亚)' },
    },
  ]

  if (hasSweeper) {
    minionTemplates.push({
      id: 'chesed_sweeper',
      name: '清扫器',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unknown', evidence: 'INS/T 击杀生成清扫器；同屏上限待核。' },
      eligibility: enemyStandardEligibility('Chesed 清扫器规则（INS/T）。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 11, evidence: 'data/raids.json[2].EnemyList -> data/enemies.json (suffix 11)' },
    })
  }

  return {
    bossId: 2,
    pathName: 'chesed',
    bossName: 'Chesed',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '道中清杂',
        targets: minionTemplates,
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '本体战',
        targets: [
          {
            id: 'chesed_body',
            name: 'Chesed',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'Chesed 本体唯一。' },
            eligibility: enemyStandardEligibility('Chesed 本体目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[2].DifficultyStats' },
          },
          ...minionTemplates,
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildShiroKuro(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const shiroNote = difficulty >= 5 ? '滚动炸弹 2 枚（机制物，非敌方可选目标）' : '滚动炸弹 1 枚（机制物，非敌方可选目标）'
  const kuroNote = difficulty >= 6 ? 'T 有追踪弹（机制物，非敌方可选目标）' : '炸弹为机制物，不作为敌方可选目标'
  return {
    bossId: 3,
    pathName: 'shirokuro',
    bossName: '白＆黑',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '白',
        targets: [
          {
            id: 'shirokuro_shiro',
            name: '白',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 仅白为敌方目标。' },
            eligibility: enemyStandardEligibility('白＆黑 P1 敌方主体。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 0, evidence: 'public/data/bosses.min.json[3].DifficultyStats.phases[0]' },
            mechanicNote: shiroNote,
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '黑',
        targets: [
          {
            id: 'shirokuro_kuro',
            name: '黑',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 仅黑为敌方目标。' },
            eligibility: enemyStandardEligibility('白＆黑 P2 敌方主体。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 1, evidence: 'public/data/bosses.min.json[3].DifficultyStats.phases[1]' },
            mechanicNote: kuroNote,
          },
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildHieronymus(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const targets: TargetCatalogEntry[] = [
    {
      id: 'hieronymus_body',
      name: '希罗尼穆斯',
      faction: 'enemy',
      selectionMode: 'direct',
      isPrimary: true,
      cap: { kind: 'unique', maxOnScreen: 1, evidence: '希罗尼穆斯本体唯一。' },
      eligibility: enemyStandardEligibility('希罗尼穆斯本体目标。'),
      stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[4].DifficultyStats' },
    },
    {
      id: 'hieronymus_green_relic',
      name: '绿色圣遗物',
      faction: 'ally',
      selectionMode: 'direct',
      cap: { kind: 'unique', maxOnScreen: 1, evidence: '全难度场内唯一绿色圣遗物。' },
      eligibility: allyHealDeviceEligibility('圣遗物核查：绿色圣遗物接受治疗，不接受攻击。', {
        shield: 'forbidden',
        note: '治疗触发易伤机制，区分治疗与破坏。',
      }),
      stats: { source: 'boss_unit', matchUnitIdTensGroup: 90, evidence: 'data/raids.json[4].EnemyList -> data/enemies.json (730390x)' },
    },
  ]

  // N-EX (0..4): 绿红; INS/T (5..6): 绿紫; L (7): 绿红紫 (L 红仅 EX)
  if (difficulty <= 4 || difficulty === 7) {
    const isLunatic = difficulty === 7
    targets.push({
      id: 'hieronymus_red_relic',
      name: '红色圣遗物',
      faction: 'ally',
      selectionMode: 'direct',
      cap: { kind: 'unique', maxOnScreen: 1, evidence: isLunatic ? 'L 难度存在红圣遗物（仅 EX）。' : 'N–EX 存在红圣遗物。' },
      eligibility: allyHealDeviceEligibility(
        isLunatic ? '希罗尼穆斯 L 难度核查：红圣遗物仅 EX 可选。' : '希罗尼穆斯 N–EX 核查：红圣遗物接受治疗。',
        {
          exOnly: isLunatic,
          shield: 'forbidden',
          note: isLunatic ? 'Lunatic 红圣遗物仅 EX 可选。' : '治疗触发机制。',
        },
      ),
      stats: { source: 'boss_unit', matchUnitIdTensGroup: 91, evidence: 'data/raids.json[4].EnemyList -> data/enemies.json (730391x)' },
    })
  }

  if (difficulty >= 5) {
    targets.push({
      id: 'hieronymus_purple_relic',
      name: '紫色圣遗物',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unique', maxOnScreen: 1, evidence: 'INS/T/L 存在紫色圣遗物。' },
      eligibility: enemyNoAaNsEligibility(
        '希罗尼穆斯 INS/T/L 核查：紫圣遗物为破坏目标，不能成为普攻或 NS 目标。',
        'forbidden',
        '区分治疗与破坏；排除普攻与 NS。',
      ),
      stats: { source: 'boss_unit', matchUnitIdTensGroup: 92, evidence: 'data/raids.json[4].EnemyList -> data/enemies.json (730392x)' },
    })
  }

  return {
    bossId: 4,
    pathName: 'hieronymus',
    bossName: '希罗尼穆斯',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '希罗尼穆斯',
        targets,
        propagationRules: [],
      },
    ],
  }
}

function buildKaiten(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const rangers = [
    { id: 'kaiten_red', name: '回转者-红', suffix: 2 },
    { id: 'kaiten_black', name: '回转者-黑', suffix: 3 },
    { id: 'kaiten_green', name: '回转者-绿', suffix: 4 },
    { id: 'kaiten_yellow', name: '回转者-黄', suffix: 5 },
    { id: 'kaiten_pink', name: '回转者-粉', suffix: 6 },
  ] as const

  const sharedHpRules: PropagationRule[] = rangers.map((r) => ({
    id: `kaiten_shared_hp_${r.id}`,
    category: 'shared_hp',
    sourceTargetId: r.id,
    receiverTargetId: 'kaiten_p1_shared_hp',
    direction: 'pool',
    sharedHpPoolId: 'kaiten_p1_shared_hp',
    status: 'confirmed',
    evidence: 'KAITEN 核查：P1 五色回转者共享血量，逐人结算后合并扣一次共享血池。',
  }))

  return {
    bossId: 5,
    pathName: 'kaiten',
    bossName: 'KAITEN FX 0型',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '回转者 (P1)',
        targets: rangers.map((r) => ({
          id: r.id,
          name: r.name,
          faction: 'enemy',
          selectionMode: 'direct',
          cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 五色各一，同屏唯一。' },
          eligibility: enemyStandardEligibility('KAITEN P1 五色回转者均可选。'),
          stats: {
            source: 'boss_unit',
            matchUnitIdSuffix: r.suffix,
            evidence: `data/raids.json[5].EnemyList -> data/enemies.json (suffix 0${r.suffix}: ${r.name}，各色防御/回避独立)`,
          },
          sharedHpPoolId: 'kaiten_p1_shared_hp',
        })),
        propagationRules: sharedHpRules,
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: 'KAITEN FX 0型',
        targets: [
          {
            id: 'kaiten_mk0',
            name: 'KAITEN FX 0型',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 机甲唯一；组件不可单独点名。' },
            eligibility: enemyStandardEligibility('KAITEN P2 机甲主体。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 1, evidence: 'public/data/bosses.min.json[5].DifficultyStats.phases[1]' },
          },
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildPerorodzilla(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const isLunatic = difficulty === 7
  const minionCapMax = difficulty <= 4 ? 4 : difficulty === 5 ? 5 : 6
  const minionCap = isLunatic
    ? ({
        kind: 'unknown',
        witnessedLowerBound: 6,
        evidence: 'L 难度常规佩洛洛小鸡数量尚需单场佐证，不据此截断输入。',
      } as const)
    : ({
        kind: 'known',
        maxOnScreen: minionCapMax,
        evidence: `佩洛洛数量攻略与 T 实战：EX 及以下 4、INS 5、T 6（普通与闪光统一为一种可选小鸡，合计上限 ${minionCapMax}）。`,
      } as const)

  const targets: TargetCatalogEntry[] = [
    {
      id: 'perorodzilla_body',
      name: '佩洛洛斯拉',
      faction: 'enemy',
      selectionMode: 'direct',
      isPrimary: true,
      cap: { kind: 'unique', maxOnScreen: 1, evidence: '佩洛洛斯拉本体唯一，不同地形不重复列本体。' },
      eligibility: enemyStandardEligibility('佩洛洛斯拉本体目标。'),
      stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[6].DifficultyStats' },
    },
    {
      id: 'perorodzilla_minion',
      name: '佩洛洛小鸡',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: minionCap,
      eligibility: enemyStandardEligibility('普通与闪光佩洛洛小鸡按需求统一为一种可选类型录入。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 1, evidence: 'data/raids.json[6].EnemyList -> data/enemies.json (suffix 01)' },
      mechanicNote: difficulty >= 5 ? '包含普通与闪光小鸡，共用同一录入类型与同屏上限。' : '常规佩洛洛小鸡。',
    },
    {
      id: 'perorodzilla_minion_small',
      name: '吐出小型佩洛洛',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'known', maxOnScreen: 5, evidence: '攻略核查：吐出小型佩洛洛同屏上限 5。' },
      eligibility: enemyStandardEligibility('吐出小型佩洛洛独立目标类型。'),
      stats: { source: 'boss_unit', matchUnitIdSuffix: 90, evidence: 'data/raids.json[6].EnemyList -> data/enemies.json (suffix 90)' },
    },
  ]

  const propagationRules: PropagationRule[] = [
    {
      id: 'peroro_minion_transfer',
      category: 'damage_transfer',
      sourceTargetId: 'perorodzilla_minion',
      receiverTargetId: 'perorodzilla_body',
      direction: 'one_way',
      ratio: 1,
      status: 'confirmed',
      evidence: 'Perorozilla01Ex03：召唤单位伤害 100% 回传本体。',
    },
    {
      id: 'peroro_small_transfer',
      category: 'damage_transfer',
      sourceTargetId: 'perorodzilla_minion_small',
      receiverTargetId: 'perorodzilla_body',
      direction: 'one_way',
      ratio: 1,
      status: 'confirmed',
      evidence: 'Perorozilla01Ex03：吐出小型佩洛洛伤害 100% 回传本体。',
    },
    {
      id: 'peroro_minion_debuff_candidate',
      category: 'stat_debuff_copy',
      sourceTargetId: 'perorodzilla_minion',
      receiverTargetId: 'perorodzilla_minion',
      direction: 'bidirectional',
      status: 'candidate',
      evidence: '小鸡间减益共享无确认证据，仅作为该战候选简化，不可默认开启。',
    },
  ]

  return {
    bossId: 6,
    pathName: 'perorodzilla',
    bossName: '佩洛洛斯拉',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '佩洛洛斯拉',
        targets,
        propagationRules,
      },
    ],
  }
}

const HOD_CC_SECONDS = [6, 7, 8, 9, 10, 15, 20, 20] as const

function buildHod(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const ccSec = HOD_CC_SECONDS[difficulty]
  const ccNote = difficulty >= 5 ? `CC 需求 ${ccSec} 秒（INS 起受 CC 强化影响）` : `CC 需求 ${ccSec} 秒`
  const p2PillarMax = difficulty >= 5 ? 2 : 1

  return {
    bossId: 7,
    pathName: 'hod',
    bossName: 'Hod',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '道中',
        targets: [
          {
            id: 'hod_road_pillar',
            name: '侵蚀之柱（道中）',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'known', maxOnScreen: 2, evidence: 'Hod 道中两柱先后出现。' },
            eligibility: enemyStandardEligibility('Hod 道中侵蚀之柱。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 1, evidence: 'data/raids.json[7].EnemyList -> data/enemies.json (suffix 01: 侵蚀之柱)' },
            mechanicNote: ccNote,
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: 'Hod 本体',
        targets: [
          {
            id: 'hod_body',
            name: 'Hod',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'Hod 本体唯一。' },
            eligibility: enemyStandardEligibility('Hod 本体目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[7].DifficultyStats' },
            mechanicNote: ccNote,
          },
          {
            id: 'hod_pillar',
            name: '侵蚀之柱',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: p2PillarMax, evidence: `HODEx03：N–EX 一柱，INS/T/L 双柱（当前上限 ${p2PillarMax}）。` },
            eligibility: enemyStandardEligibility('Hod 本体战侵蚀之柱。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 1, evidence: 'data/raids.json[7].EnemyList -> data/enemies.json (suffix 01: 侵蚀之柱)' },
            mechanicNote: ccNote,
          },
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildGoz(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  return {
    bossId: 8,
    pathName: 'goz',
    bossName: '戈兹',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '前半',
        targets: [
          {
            id: 'goz_body_p1',
            name: '戈兹',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: '戈兹前半本体唯一。' },
            eligibility: enemyStandardEligibility('戈兹前半本体。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[8].DifficultyStats' },
          },
          {
            id: 'goz_bear',
            name: '失控熊机器人',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: {
              kind: 'unknown',
              witnessedLowerBound: 4,
              evidence: '开场熊兔各 4，每列车各补 2、双列车各补 4 且可跨波累积；场上累积上限待核。',
            },
            eligibility: enemyStandardEligibility('戈兹前半小怪。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 4, evidence: 'data/raids.json[8].EnemyList -> data/enemies.json (suffix 04: 失控熊机器人)' },
          },
          {
            id: 'goz_rabbit',
            name: '失控兔机器人',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: {
              kind: 'unknown',
              witnessedLowerBound: 4,
              evidence: '开场熊兔各 4，每列车各补 2、双列车各补 4 且可跨波累积；场上累积上限待核。',
            },
            eligibility: enemyStandardEligibility('戈兹前半小怪。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 5, evidence: 'data/raids.json[8].EnemyList -> data/enemies.json (suffix 05: 失控兔机器人)' },
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '后半',
        targets: [
          {
            id: 'goz_body_p2',
            name: '戈兹（本体）',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: '后半真身唯一。' },
            eligibility: enemyStandardEligibility('戈兹后半真身。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[8].DifficultyStats' },
          },
          {
            id: 'goz_clone',
            name: '戈兹（分身）',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: 2, evidence: '戈兹后半本体 1、分身 2，分身伤害不扣本体。' },
            eligibility: enemyStandardEligibility('戈兹后半分身。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 1, evidence: 'data/raids.json[8].EnemyList -> data/enemies.json (suffix 01)' },
            mechanicNote: '分身不向本体传伤。',
          },
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildGregorius(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const debuffTierNote =
    difficulty <= 4 ? '减益最佳档 4–5（非唱诗班人数）' : difficulty === 5 ? 'INS 减益最佳档 5–6（非唱诗班人数）' : 'T/L 减益最佳档 6–7（非唱诗班人数）'

  const makePhase = (phaseIndex: number, code: string, name: string, bodyId: string, choirId: string, organId: string, lowerBound: number): BossPhaseDefinition => ({
    phaseIndex,
    code,
    name,
    targets: [
      {
        id: bodyId,
        name: '额我略',
        faction: 'enemy',
        selectionMode: 'direct',
        isPrimary: true,
        cap: { kind: 'unique', maxOnScreen: 1, evidence: '额我略本体唯一。' },
        eligibility: enemyStandardEligibility('额我略本体目标。'),
        stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[9].DifficultyStats' },
        mechanicNote: debuffTierNote,
      },
      {
        id: choirId,
        name: '唱诗班',
        faction: 'enemy',
        selectionMode: 'direct',
        cap: {
          kind: 'unknown',
          witnessedLowerBound: lowerBound,
          evidence: phaseIndex === 0
            ? 'P1 存在中央与侧台同场，单次命中 10 与候选 13 尚需同难度同帧确认，按数量待核处理。'
            : 'P2 攻略给出 10+10，分难度同帧上限按数量待核处理。',
        },
        eligibility: enemyStandardEligibility('唱诗班成员目标。'),
        stats: { source: 'boss_unit', matchUnitIndex: 1, evidence: 'data/raids.json[9].EnemyList[1] -> data/enemies.json' },
      },
      {
        id: organId,
        name: '管风琴',
        faction: 'device',
        selectionMode: 'direct',
        cap: { kind: 'unique', maxOnScreen: 1, evidence: '管风琴唯一。' },
        eligibility: enemyStandardEligibility('管风琴交互装置；不适用本体-唱诗班减益复制与传伤。'),
        stats: { source: 'boss_unit', matchUnitIndex: 2, evidence: 'data/raids.json[9].EnemyList[2] -> data/enemies.json' },
        mechanicNote: '不参与 EN0005_Passive03 减益复制与伤害回传。',
      },
    ],
    propagationRules: [
      {
        id: `gregorius_${code}_debuff_copy`,
        category: 'stat_debuff_copy',
        sourceTargetId: bodyId,
        receiverTargetId: choirId,
        direction: 'one_way',
        status: 'confirmed',
        evidence: 'EN0005_Passive03：属性减益由额我略本体单向复制到唱诗班；不可外推至管风琴、反向传播或中毒。',
      },
      {
        id: `gregorius_${code}_damage_transfer`,
        category: 'damage_transfer',
        sourceTargetId: choirId,
        receiverTargetId: bodyId,
        direction: 'one_way',
        ratio: 1,
        status: 'confirmed',
        evidence: 'EN0005_Passive03：唱诗班所受伤害 100% 回传额我略本体。',
      },
    ],
  })

  return {
    bossId: 9,
    pathName: 'gregorius',
    bossName: '额我略',
    difficulty,
    phases: [
      makePhase(0, 'P1', '前半', 'gregorius_body', 'gregorius_choir', 'gregorius_organ', 10),
      makePhase(1, 'P2', '后半', 'gregorius_body_p2', 'gregorius_choir_p2', 'gregorius_organ_p2', 20),
    ],
  }
}

function buildHovercraft(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const turretNote = difficulty >= 5 ? 'INS 起每次开火自损 5000，治疗可解除停机' : '友方拦截塔，接受合法友方治疗技能'
  const missileEligibility = enemyNoAaNsEligibility(
    '灾厄之狐核查：三类导弹不接受普攻与 NS。',
    'forbidden',
    '排除普攻与 NS。',
  )

  return {
    bossId: 10,
    pathName: 'hovercraft',
    bossName: '灾厄之狐',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '若藻（泳装）',
        targets: [
          {
            id: 'hovercraft_wakamo',
            name: '若藻（泳装）',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 仅若藻（泳装）为敌方目标。' },
            eligibility: enemyStandardEligibility('气垫船 P1 敌方主体。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 0, evidence: 'public/data/bosses.min.json[10].DifficultyStats.phases[0]' },
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '若藻（气垫船）',
        targets: [
          {
            id: 'hovercraft_ship',
            name: '若藻（气垫船）',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 气垫船本体唯一。' },
            eligibility: enemyStandardEligibility('气垫船 P2 本体目标。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 1, evidence: 'public/data/bosses.min.json[10].DifficultyStats.phases[1]' },
          },
          {
            id: 'hovercraft_guidance',
            name: '引导装置',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 引导装置唯一。' },
            eligibility: enemyStandardEligibility('HoverCraftEx02：引导装置可被攻击，传伤但不共享减益。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 4, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (suffix 04)' },
          },
          {
            id: 'hovercraft_missile_1',
            name: '头盔团自制导弹',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', evidence: '三类导弹同屏上限缺同帧证据，按待核处理。' },
            eligibility: missileEligibility,
            stats: { source: 'boss_unit', matchUnitIdSuffix: 6, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (610220106)' },
          },
          {
            id: 'hovercraft_missile_2',
            name: '焦黑导弹',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', evidence: '三类导弹同屏上限缺同帧证据，按待核处理。' },
            eligibility: missileEligibility,
            stats: { source: 'boss_unit', matchUnitIdSuffix: 7, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (610220107)' },
          },
          {
            id: 'hovercraft_missile_3',
            name: '烈鲨导弹',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', evidence: '三类导弹同屏上限缺同帧证据，按待核处理。' },
            eligibility: missileEligibility,
            stats: { source: 'boss_unit', matchUnitIdSuffix: 8, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (610220108)' },
          },
          {
            id: 'hovercraft_turret_left',
            name: '左拦截塔',
            faction: 'ally',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 左侧拦截塔唯一。' },
            eligibility: allyHealDeviceEligibility('灾厄之狐核查：左拦截塔接受合法友方治疗/护盾/增益技能，不接受攻击。', {
              shield: 'allowed',
              buff: 'allowed',
              note: turretNote,
            }),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (suffix 03)' },
            mechanicNote: turretNote,
          },
          {
            id: 'hovercraft_turret_right',
            name: '右拦截塔',
            faction: 'ally',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 右侧拦截塔唯一。' },
            eligibility: allyHealDeviceEligibility('灾厄之狐核查：右拦截塔接受合法友方治疗/护盾/增益技能，不接受攻击。', {
              shield: 'allowed',
              buff: 'allowed',
              note: turretNote,
            }),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[10].EnemyList -> data/enemies.json (suffix 03)' },
            mechanicNote: turretNote,
          },
        ],
        propagationRules: [
          {
            id: 'hovercraft_guidance_damage_transfer',
            category: 'damage_transfer',
            sourceTargetId: 'hovercraft_guidance',
            receiverTargetId: 'hovercraft_ship',
            direction: 'one_way',
            ratio: 1,
            status: 'confirmed',
            evidence: 'HoverCraftEx02：引导装置伤害 100% 传至气垫船，减益不共享，命中计数相关减益也需重施。',
          },
        ],
      },
    ],
  }
}

function buildKurokage(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  return {
    bossId: 11,
    pathName: 'kurokage',
    bossName: '黑影',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '黑影',
        targets: [
          {
            id: 'kurokage_body',
            name: '黑影',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: '黑影本体唯一。' },
            eligibility: enemyStandardEligibility('黑影本体目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[11].DifficultyStats' },
          },
          {
            id: 'kurokage_scale',
            name: '黑影之片鳞',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: {
              kind: 'unknown',
              witnessedLowerBound: 6,
              evidence: '普通 6 个片鳞 + 本体，虚弱多 4 点判定；直接点选与合计判定点分开记录。',
            },
            eligibility: enemyStandardEligibility('黑影片鳞目标。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[11].EnemyList -> data/enemies.json (suffix 03: 黑影之片鳞)' },
          },
          {
            id: 'kurokage_avatar',
            name: '黑影之化身',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: {
              kind: 'unknown',
              witnessedLowerBound: 5,
              evidence: 'INS 化身 2->5，5 不能作为所有高难最大值，按待核处理。',
            },
            eligibility: enemyStandardEligibility('黑影化身目标。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 2, evidence: 'data/raids.json[11].EnemyList -> data/enemies.json (suffix 02: 黑影之化身，DEF=0)' },
          },
        ],
        propagationRules: [
          {
            id: 'kurokage_scale_damage_transfer',
            category: 'damage_transfer',
            sourceTargetId: 'kurokage_scale',
            receiverTargetId: 'kurokage_body',
            direction: 'one_way',
            ratio: 1,
            status: 'confirmed',
            evidence: 'EN0006ExtraPassive02：片鳞伤害 100% 回传黑影本体，另有虚弱计量条件。',
          },
          {
            id: 'kurokage_scale_debuff_unverified',
            category: 'stat_debuff_copy',
            sourceTargetId: 'kurokage_scale',
            receiverTargetId: 'kurokage_body',
            direction: 'bidirectional',
            status: 'unverified',
            evidence: '黑影片鳞与本体间状态传播尚需另核，不得默认共享。',
          },
        ],
      },
    ],
  }
}

function buildGeburah(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const heaterTarget = (id: string): TargetCatalogEntry => ({
    id,
    name: '供暖器',
    faction: 'ally',
    selectionMode: 'direct',
    cap: { kind: 'unique', maxOnScreen: 1, evidence: '供暖器唯一，分难度数值不同。' },
    eligibility: allyHealDeviceEligibility('Geburah 核查：供暖器仅 EX 可选且不可获盾。', {
      exOnly: true,
      shield: 'forbidden',
      note: '仅 EX 可选，禁止护盾。',
    }),
    stats: { source: 'boss_unit', matchUnitIdSuffix: 2, evidence: 'data/raids.json[12].EnemyList -> data/enemies.json (suffix 02)' },
  })

  return {
    bossId: 12,
    pathName: 'geburah',
    bossName: 'Geburah',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '前半',
        targets: [
          {
            id: 'geburah_body_p1',
            name: 'Geburah',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'Geburah 本体唯一。' },
            eligibility: enemyStandardEligibility('Geburah 本体目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[12].DifficultyStats' },
          },
          heaterTarget('geburah_heater_p1'),
          {
            id: 'geburah_icicle',
            name: '冰柱',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', evidence: 'Geburah 冰柱同屏上限缺同帧证据，按待核处理。' },
            eligibility: enemyNoAaNsEligibility('Geburah 核查：冰柱排除普攻和 NS。', 'unverified', '排除普攻与 NS；进入 P2 销毁。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[12].EnemyList -> data/enemies.json (suffix 03)' },
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '后半',
        targets: [
          {
            id: 'geburah_body_p2',
            name: 'Geburah',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'Geburah P2 本体唯一；EN0010Passive05 进入 P2 销毁冰柱，P2 不提供冰柱。' },
            eligibility: enemyStandardEligibility('Geburah P2 本体目标。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[12].DifficultyStats' },
          },
          heaterTarget('geburah_heater_p2'),
        ],
        propagationRules: [],
      },
    ],
  }
}

function buildYesod(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const lampNote = difficulty >= 5 ? '一次 3 盏，INS 起带征兆' : '一次 3 盏'
  const leftPillarNote = difficulty >= 5 ? 'P2 左侧 2 柱，CC 5 秒，普攻与 NS 不选' : 'P2 左侧 2 柱，CC 3 秒，普攻与 NS 不选'
  const rightPillarNote = difficulty >= 5 ? 'P2 右侧 2 柱，INS 起取消 EX 额外承伤加成' : 'P2 右侧 2 柱，N–EX 有 EX 额外 900% 承伤加成'

  return {
    bossId: 13,
    pathName: 'yesod',
    bossName: 'Yesod',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '前半（本体与红蓝灯）',
        targets: [
          {
            id: 'yesod_body',
            name: 'Yesod',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 Yesod 本体唯一。' },
            eligibility: enemyStandardEligibility('Yesod P1 本体目标。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 0, evidence: 'public/data/bosses.min.json[13].DifficultyStats.phases[0]' },
          },
          {
            id: 'yesod_blue_lamp',
            name: '蓝灯',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: 3, evidence: 'Yesod 核查：红蓝灯一次各 3。' },
            eligibility: enemyStandardEligibility('Yesod P1 蓝灯目标。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 2, evidence: 'data/raids.json[13].EnemyList -> data/enemies.json (suffix 02: 蓝灯)' },
            mechanicNote: lampNote,
          },
          {
            id: 'yesod_red_lamp',
            name: '红灯',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: 3, evidence: 'Yesod 核查：红蓝灯一次各 3。' },
            eligibility: enemyStandardEligibility('Yesod P1 红灯目标。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[13].EnemyList -> data/enemies.json (suffix 03: 红灯)' },
            mechanicNote: lampNote,
          },
        ],
        propagationRules: [],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '后半（右臂与双柱）',
        targets: [
          {
            id: 'yesod_right_hand_1',
            name: 'Yesod的右臂（第1次）',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'bosses.min.json phases[1]。' },
            eligibility: enemyStandardEligibility('Yesod P2 右臂主体。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 1, evidence: 'public/data/bosses.min.json[13].DifficultyStats.phases[1]' },
          },
          {
            id: 'yesod_right_hand_2',
            name: 'Yesod的右臂（第2次）',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'bosses.min.json phases[2]。' },
            eligibility: enemyStandardEligibility('Yesod P2 右臂（第2次）。'),
            stats: { source: 'boss_phase', bossPhaseIndex: 2, evidence: 'public/data/bosses.min.json[13].DifficultyStats.phases[2]' },
          },
          {
            id: 'yesod_left_pillar',
            name: '左柱',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: 2, evidence: 'Yesod 核查：P2 左右各 2 柱。' },
            eligibility: enemyNoAaNsEligibility('Yesod 核查：左柱普攻与 NS 不选，接受 EX/CC。', 'allowed', leftPillarNote),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 6, evidence: 'data/raids.json[13].EnemyList -> data/enemies.json (suffix 06)' },
            mechanicNote: leftPillarNote,
          },
          {
            id: 'yesod_right_pillar',
            name: '右柱',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'known', maxOnScreen: 2, evidence: 'Yesod 核查：P2 左右各 2 柱。' },
            eligibility: enemyStandardEligibility('Yesod P2 右柱目标。', rightPillarNote),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 7, evidence: 'data/raids.json[13].EnemyList -> data/enemies.json (suffix 07)' },
            mechanicNote: rightPillarNote,
          },
          {
            id: 'yesod_support_drone',
            name: '支援无人机',
            faction: 'ally',
            selectionMode: 'non_targetable',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'EN0013RightHandPassive03：支援无人机不可被技能直接指定。' },
            eligibility: nonTargetableEligibility(
              'EN0013RightHandPassive03：支援无人机禁止直接指定，召唤后同步对应学生所受 EX 和 NS 增益。',
            ),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 8, evidence: 'data/raids.json[13].EnemyList -> data/enemies.json (suffix 08)' },
          },
        ],
        propagationRules: [
          {
            id: 'yesod_drone_buff_sync',
            category: 'buff_sync',
            sourceTargetId: 'corresponding_student',
            receiverTargetId: 'yesod_support_drone',
            direction: 'one_way',
            status: 'confirmed',
            evidence: 'EN0013RightHandPassive03：支援无人机同步对应学生所受 EX 和 NS 增益，非全场减益共享。',
          },
        ],
      },
    ],
  }
}

function buildOilCrab(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const drumStacks = difficulty <= 4 ? 1 : difficulty === 5 ? 3 : 5
  return {
    bossId: 14,
    pathName: 'drumbarka',
    bossName: '油桶蟹',
    difficulty,
    battleNotes: [
      `EN0022Original02SteelDrumPassive06：当前难度油桶层数为 ${drumStacks}（N–EX=1、INS=3、T/L=5）；解除后攻击 +25%、攻速 +75% 持续 35 秒。`,
      '同阶段剥离开放窗口拦截，保留技能种类限制（双螯与钢螯仅 EX）。',
    ],
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: 'P1（腹、船体、双螯）',
        targets: [
          {
            id: 'oilcrab_belly_p1',
            name: '蟹腹',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 蟹腹唯一。' },
            eligibility: enemyStandardEligibility('油桶蟹 P1 蟹腹全动作可选。'),
            stats: { source: 'oil_crab_part', part: 'belly', phase: 1, evidence: 'src/domain/oilCrabData.ts (EN0022 P1 belly DEF=1200, Unarmed)' },
          },
          {
            id: 'oilcrab_ship',
            name: '船体',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 船体唯一。' },
            eligibility: enemyStandardEligibility('油桶蟹 P1 船体全动作可选。'),
            stats: { source: 'oil_crab_part', part: 'ship', phase: 1, evidence: 'src/domain/oilCrabData.ts (EN0022 P1 ship DEF=1200, LightArmor)' },
          },
          {
            id: 'oilcrab_left_claw',
            name: '左螯',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 左螯唯一。' },
            eligibility: enemyExOnlyEligibility('油桶蟹核查：左螯仅 EX 可选，同阶段剥离时窗拦截。'),
            stats: { source: 'oil_crab_part', part: 'left', phase: 1, evidence: 'src/domain/oilCrabData.ts (EN0022 P1 left DEF=1200, Unarmed)' },
          },
          {
            id: 'oilcrab_right_claw',
            name: '右螯',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 右螯唯一。' },
            eligibility: enemyExOnlyEligibility('油桶蟹核查：右螯仅 EX 可选，同阶段剥离时窗拦截。'),
            stats: { source: 'oil_crab_part', part: 'right', phase: 1, evidence: 'src/domain/oilCrabData.ts (EN0022 P1 right DEF=1200, Unarmed)' },
          },
        ],
        propagationRules: [
          {
            id: 'oilcrab_p1_debuff_copy',
            category: 'stat_debuff_copy',
            sourceTargetId: '*',
            receiverTargetId: '*',
            direction: 'bidirectional',
            clearCondition: '转阶段（P1 -> P2）清除全部属性减益',
            status: 'confirmed',
            evidence: 'EN0022MainHPPassive01：学生施加的属性减益复制至全部位，不外推为持续伤害重复施加。',
          },
          {
            id: 'oilcrab_phase_clear',
            category: 'phase_debuff_clear',
            sourceTargetId: '*',
            receiverTargetId: '*',
            direction: 'phase_boundary',
            clearCondition: '进入 P2 转场完成帧清除减益，已清除减益不可复活',
            status: 'confirmed',
            evidence: 'EN0022MainHPPassive01：换阶段清除减益。',
          },
        ],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: 'P2（腹、钢螯）',
        targets: [
          {
            id: 'oilcrab_belly_p2',
            name: '蟹腹',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 蟹腹唯一。' },
            eligibility: enemyStandardEligibility('油桶蟹 P2 蟹腹全动作可选。'),
            stats: { source: 'oil_crab_part', part: 'belly', phase: 2, evidence: 'src/domain/oilCrabData.ts (EN0022 P2 belly DEF=2000, Unarmed)' },
          },
          {
            id: 'oilcrab_steel_claw',
            name: '钢螯',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 钢螯唯一。' },
            eligibility: enemyExOnlyEligibility('油桶蟹核查：钢螯仅 EX 可选，同阶段剥离时窗拦截。'),
            stats: { source: 'oil_crab_part', part: 'steel', phase: 2, evidence: 'src/domain/oilCrabData.ts (EN0022 P2 steel DEF=2000, LightArmor)' },
          },
        ],
        propagationRules: [
          {
            id: 'oilcrab_p2_debuff_copy',
            category: 'stat_debuff_copy',
            sourceTargetId: '*',
            receiverTargetId: '*',
            direction: 'bidirectional',
            status: 'confirmed',
            evidence: 'EN0022MainHPPassive01：学生施加的属性减益复制至 P2 全部位，不外推为持续伤害重复施加。',
          },
        ],
      },
    ],
  }
}

function buildNightmareExpress(difficulty: RaidDifficulty): BossDifficultyTargetCatalog {
  const bentoHits = difficulty >= 5 ? 3 : 1
  const bombHitsNote =
    difficulty >= 6 ? 'T/L 20 段破坏' : difficulty === 5 ? 'INS 10 段破坏' : 'N–EX 常规破坏'

  return {
    bossId: 15,
    pathName: 'nightmare',
    bossName: '噩梦快车',
    difficulty,
    phases: [
      {
        phaseIndex: 0,
        code: 'P1',
        name: '前半（乘务员与便当无人机）',
        targets: [
          {
            id: 'nightmare_driver',
            name: '猴子乘务员-司机',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 两批各司机（05/06）与服务员（07/08），四个模板不同时存在。' },
            eligibility: enemyStandardEligibility('噩梦快车 P1 乘务员-司机。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 5, evidence: 'data/raids.json[15].EnemyList -> data/enemies.json (suffix 05/06: 猴子乘务员-司机)' },
          },
          {
            id: 'nightmare_attendant',
            name: '猴子乘务员-服务员',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P1 两批各司机（05/06）与服务员（07/08），四个模板不同时存在。' },
            eligibility: enemyStandardEligibility('噩梦快车 P1 乘务员-服务员。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 7, evidence: 'data/raids.json[15].EnemyList -> data/enemies.json (suffix 07/08: 猴子乘务员-服务员)' },
          },
          {
            id: 'nightmare_bento_drone',
            name: '站点便当无人机',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', evidence: '便当无人机同屏上限待核。' },
            eligibility: enemyExOnlyEligibility('噩梦快车核查：便当无人机仅 EX 可选。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 4, evidence: 'data/raids.json[15].EnemyList -> data/enemies.json (suffix 04: 站点便当无人机)' },
            mechanicNote: `仅 EX，${bentoHits} 段破坏`,
          },
        ],
        propagationRules: [
          {
            id: 'nightmare_attendant_debuff_copy',
            category: 'stat_debuff_copy',
            sourceTargetId: 'nightmare_driver',
            receiverTargetId: 'nightmare_attendant',
            direction: 'bidirectional',
            status: 'confirmed',
            evidence: 'EN0023MonkeyTotalHPPassive01：两空间乘务员间复制属性减益。',
          },
        ],
      },
      {
        phaseIndex: 1,
        code: 'P2',
        name: '后半（噩梦核心、制动杆与炸弹）',
        targets: [
          {
            id: 'nightmare_core',
            name: '噩梦核心',
            faction: 'enemy',
            selectionMode: 'direct',
            isPrimary: true,
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 噩梦核心唯一。' },
            eligibility: enemyStandardEligibility('噩梦快车 P2 核心主体。'),
            stats: { source: 'boss_primary', evidence: 'public/data/bosses.min.json[15].DifficultyStats' },
          },
          {
            id: 'nightmare_brake_lever',
            name: '制动杆',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unique', maxOnScreen: 1, evidence: 'P2 制动杆唯一。' },
            eligibility: enemyStandardEligibility('EN0023NormalBrakeLeverPublic03：制动杆只传伤，不沿用乘务员减益复制。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 2, evidence: 'data/raids.json[15].EnemyList -> data/enemies.json (suffix 02)' },
          },
          {
            id: 'nightmare_monkey_bomb',
            name: '猴子炸弹',
            faction: 'enemy',
            selectionMode: 'direct',
            cap: { kind: 'unknown', witnessedLowerBound: 5, evidence: '猴子炸弹单批 5 个；跨批累积上限待核，不得截断。' },
            eligibility: enemyExOnlyEligibility('噩梦快车核查：猴子炸弹仅 EX 可选。'),
            stats: { source: 'boss_unit', matchUnitIdSuffix: 3, evidence: 'data/raids.json[15].EnemyList -> data/enemies.json (suffix 03)' },
            mechanicNote: `单批 5 个，仅 EX，${bombHitsNote}`,
          },
        ],
        propagationRules: [
          {
            id: 'nightmare_brake_damage_transfer',
            category: 'damage_transfer',
            sourceTargetId: 'nightmare_brake_lever',
            receiverTargetId: 'nightmare_core',
            direction: 'one_way',
            ratio: 1,
            status: 'confirmed',
            evidence: 'EN0023NormalBrakeLeverPublic03：制动杆向噩梦核心传伤，不复制乘务员属性减益。',
          },
        ],
      },
    ],
  }
}

/* ============================================================================
 * Master 15-Boss / 118-Difficulty Registry
 * ============================================================================ */

const BOSS_BUILDERS: ReadonlyArray<{
  readonly bossId: number
  readonly difficulties: readonly RaidDifficulty[]
  readonly build: (difficulty: RaidDifficulty) => BossDifficultyTargetCatalog
}> = [
  { bossId: 1, difficulties: ALL_8_DIFFS, build: buildBinah },
  { bossId: 2, difficulties: FIRST_7_DIFFS, build: buildChesed },
  { bossId: 3, difficulties: FIRST_7_DIFFS, build: buildShiroKuro },
  { bossId: 4, difficulties: ALL_8_DIFFS, build: buildHieronymus },
  { bossId: 5, difficulties: ALL_8_DIFFS, build: buildKaiten },
  { bossId: 6, difficulties: ALL_8_DIFFS, build: buildPerorodzilla },
  { bossId: 7, difficulties: ALL_8_DIFFS, build: buildHod },
  { bossId: 8, difficulties: ALL_8_DIFFS, build: buildGoz },
  { bossId: 9, difficulties: ALL_8_DIFFS, build: buildGregorius },
  { bossId: 10, difficulties: ALL_8_DIFFS, build: buildHovercraft },
  { bossId: 11, difficulties: ALL_8_DIFFS, build: buildKurokage },
  { bossId: 12, difficulties: ALL_8_DIFFS, build: buildGeburah },
  { bossId: 13, difficulties: ALL_8_DIFFS, build: buildYesod },
  { bossId: 14, difficulties: ALL_8_DIFFS, build: buildOilCrab },
  { bossId: 15, difficulties: ALL_8_DIFFS, build: buildNightmareExpress },
]

const CATALOG_MAP: ReadonlyMap<string, BossDifficultyTargetCatalog> = (() => {
  const map = new Map<string, BossDifficultyTargetCatalog>()
  for (const spec of BOSS_BUILDERS) {
    for (const diff of spec.difficulties) {
      map.set(`${spec.bossId}:${diff}`, spec.build(diff))
    }
  }
  return map
})()

export const CATALOG_BOSS_COUNT = BOSS_BUILDERS.length
export const CATALOG_DIFFICULTY_COUNT = CATALOG_MAP.size

export function getAllDifficultyCatalogs(): readonly BossDifficultyTargetCatalog[] {
  return Array.from(CATALOG_MAP.values())
}

export function getBossDifficultyCatalog(
  bossId: number,
  difficulty: number,
): BossDifficultyTargetCatalog | null {
  return CATALOG_MAP.get(`${bossId}:${difficulty}`) ?? null
}

export function getBossPhaseCatalog(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
): BossPhaseDefinition | null {
  const catalog = getBossDifficultyCatalog(bossId, difficulty)
  if (!catalog) return null
  return catalog.phases.find((p) => p.phaseIndex === phaseIndex) ?? null
}

export function findTargetInPhase(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  targetId: string,
): TargetCatalogEntry | null {
  const phase = getBossPhaseCatalog(bossId, difficulty, phaseIndex)
  if (!phase) return null
  return phase.targets.find((t) => t.id === targetId) ?? null
}

export function getPropagationRules(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
): readonly PropagationRule[] {
  return getBossPhaseCatalog(bossId, difficulty, phaseIndex)?.propagationRules ?? []
}

/* ============================================================================
 * Eligibility & Stat Resolution (P1 · Sub-unit Stats & Device Eligibility)
 * ============================================================================ */

export function evaluateTargetEligibility(
  entry: TargetCatalogEntry,
  action: SkillActionKind,
  interaction: SkillInteractionKind,
  options: { requireDirectSelectable?: boolean } = {},
): EligibilityCheckResult {
  if (entry.selectionMode === 'non_targetable') {
    return {
      status: 'forbidden',
      manualSelectable: false,
      autoSelectable: false,
      reason: `${entry.name} 不可被技能直接指定。`,
    }
  }

  if (options.requireDirectSelectable && entry.selectionMode === 'aoe_only') {
    return {
      status: 'forbidden',
      manualSelectable: false,
      autoSelectable: false,
      reason: `${entry.name} 仅能被范围命中，不能直接点选。`,
    }
  }

  const actionStatus = entry.eligibility.actions[action]
  const interactionStatus = entry.eligibility.interactions[interaction]

  if (actionStatus === 'forbidden') {
    return {
      status: 'forbidden',
      manualSelectable: false,
      autoSelectable: false,
      reason: `${entry.name} 不允许 ${action} 指定。`,
    }
  }

  if (interactionStatus === 'forbidden') {
    return {
      status: 'forbidden',
      manualSelectable: false,
      autoSelectable: false,
      reason: `${entry.name} 不接受 ${interaction} 效果。`,
    }
  }

  if (actionStatus === 'unverified' || interactionStatus === 'unverified') {
    return {
      status: 'unverified',
      manualSelectable: true,
      autoSelectable: false,
      reason: `${entry.name} 对 ${action}/${interaction} 的资格待核，仅允许手动试选。`,
    }
  }

  return {
    status: 'allowed',
    manualSelectable: true,
    autoSelectable: true,
  }
}

export interface TargetListQuery {
  readonly action: SkillActionKind
  readonly interaction: SkillInteractionKind
  readonly factions?: readonly TargetFaction[]
  /** When true (default), includes 'unverified' targets for manual trial selection; when false, only 'allowed'. */
  readonly includeUnverifiedForManual?: boolean
  readonly requireDirectSelectable?: boolean
}

export function listSelectableTargets(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  query: TargetListQuery,
): readonly { readonly entry: TargetCatalogEntry; readonly eligibility: EligibilityCheckResult }[] {
  const phase = getBossPhaseCatalog(bossId, difficulty, phaseIndex)
  if (!phase) return []

  const includeUnverified = query.includeUnverifiedForManual ?? true
  const out: { entry: TargetCatalogEntry; eligibility: EligibilityCheckResult }[] = []

  for (const entry of phase.targets) {
    if (query.factions && !query.factions.includes(entry.faction)) continue
    const eligibility = evaluateTargetEligibility(entry, query.action, query.interaction, {
      requireDirectSelectable: query.requireDirectSelectable,
    })
    if (eligibility.status === 'forbidden') continue
    if (eligibility.status === 'unverified' && !includeUnverified) continue
    out.push({ entry, eligibility })
  }

  return out
}

/**
 * Resolves verified combat stats for a catalog entry using existing local data
 * (`BossData` from `bosses.min.json` or `oilCrabData.ts`).
 *
 * Strictly distinguishes:
 * - Confirmed `0` defense (`status: 'complete'` / `'partial'`, `defense: 0`)
 * - Missing defense (`status: 'missing'` / `'partial'`, `'defense'` in `missingFields`, `defense: undefined`)
 * Never fills missing values with 0 and never inherits boss body stats for sub-units.
 */
export function resolveTargetStats(
  entry: TargetCatalogEntry,
  bossData: BossData | null | undefined,
  difficulty: number,
): StatResolutionResult {
  const binding = entry.stats

  if (binding.source === 'missing') {
    return {
      status: 'missing',
      stats: binding.armorType ? { armorType: binding.armorType } : {},
      missingFields: [...binding.missingFields],
      source: 'missing',
      evidence: binding.evidence,
    }
  }

  if (binding.source === 'fixed_verified') {
    const missingFields: string[] = []
    if (binding.armorType === undefined) missingFields.push('armorType')
    if (binding.defense === undefined) missingFields.push('defense')
    if (binding.evasion === undefined) missingFields.push('evasion')
    if (binding.criticalResistance === undefined) missingFields.push('criticalResistance')
    if (binding.criticalDamageResistance === undefined) missingFields.push('criticalDamageResistance')

    return {
      status: missingFields.length === 0 ? 'complete' : missingFields.length === 5 ? 'missing' : 'partial',
      stats: {
        ...(binding.armorType !== undefined ? { armorType: binding.armorType } : {}),
        ...(binding.defense !== undefined ? { defense: binding.defense } : {}),
        ...(binding.evasion !== undefined ? { evasion: binding.evasion } : {}),
        ...(binding.criticalResistance !== undefined ? { criticalResistance: binding.criticalResistance } : {}),
        ...(binding.criticalDamageResistance !== undefined
          ? { criticalDamageResistance: binding.criticalDamageResistance }
          : {}),
      },
      missingFields,
      source: 'fixed_verified',
      evidence: binding.evidence,
    }
  }

  if (binding.source === 'oil_crab_part') {
    const clampedDiff = clampCrabDifficulty(difficulty)
    const diffStats = bossData?.DifficultyStats?.[clampedDiff] ?? null
    const armorType = OIL_CRAB_PART_ARMOR[binding.part]
    const defense = OIL_CRAB_BASE_DEFENSE[clampedDiff][binding.phase][binding.part]
    const missingFields: string[] = []
    if (!diffStats) {
      missingFields.push('evasion', 'criticalResistance', 'criticalDamageResistance')
    }
    return {
      status: missingFields.length === 0 ? 'complete' : 'partial',
      stats: {
        armorType,
        defense,
        ...(diffStats
          ? {
              evasion: diffStats.evasion,
              criticalResistance: diffStats.criticalResistance,
              criticalDamageResistance: diffStats.criticalDamageResistance,
              maxHp: diffStats.maxHp,
              level: diffStats.level,
            }
          : {}),
      },
      missingFields,
      source: 'oil_crab_part',
      evidence: binding.evidence,
    }
  }

  if (binding.source === 'boss_unit') {
    const diffStats = bossData?.DifficultyStats?.[difficulty] ?? null
    const units: readonly BossUnitTarget[] = diffStats?.units ?? []
    let matched: BossUnitTarget | undefined
    if (binding.matchUnitIndex !== undefined) {
      matched = units[binding.matchUnitIndex]
    } else if (binding.matchUnitIdTensGroup !== undefined) {
      matched = units.find((u) => Math.floor((u.id % 1000) / 10) === binding.matchUnitIdTensGroup)
    } else if (binding.matchUnitIdSuffix !== undefined) {
      matched = units.find((u) => u.id % 100 === binding.matchUnitIdSuffix)
    }

    if (!diffStats || !matched) {
      return {
        status: 'missing',
        stats: {},
        missingFields: [...ALL_MISSING_FIELDS],
        source: 'boss_unit',
        evidence: `${binding.evidence}（当前 bosses.min.json 尚未包含该子单位面板）`,
      }
    }

    const armorType = binding.armorTypeOverride ?? matched.armorType
    const missingFields: string[] = []
    if (armorType === undefined) missingFields.push('armorType')

    return {
      status: missingFields.length === 0 ? 'complete' : 'partial',
      stats: {
        ...(armorType !== undefined ? { armorType } : {}),
        defense: matched.defense,
        evasion: matched.evasion,
        criticalResistance: matched.criticalResistance,
        criticalDamageResistance: matched.criticalDamageResistance,
        maxHp: matched.maxHp,
        level: diffStats.level,
      },
      missingFields,
      source: 'boss_unit',
      evidence: binding.evidence,
    }
  }

  // boss_primary or boss_phase -> pull directly from bosses.min.json
  const diffStats = bossData?.DifficultyStats?.[difficulty] ?? null
  if (!diffStats) {
    return {
      status: 'missing',
      stats: {},
      missingFields: [...ALL_MISSING_FIELDS],
      source: binding.source,
      evidence: `${binding.evidence}（缺失难度 ${difficulty} 的 BossData）`,
    }
  }

  const targetStats =
    binding.source === 'boss_phase'
      ? (diffStats.phases?.[binding.bossPhaseIndex] ?? null)
      : diffStats

  if (!targetStats) {
    return {
      status: 'missing',
      stats: {},
      missingFields: [...ALL_MISSING_FIELDS],
      source: binding.source,
      evidence: `${binding.evidence}（未找到对应 phases 面板）`,
    }
  }

  return {
    status: 'complete',
    stats: {
      armorType: binding.armorTypeOverride ?? bossData?.ArmorType,
      defense: targetStats.defense,
      evasion: targetStats.evasion,
      criticalResistance: targetStats.criticalResistance,
      criticalDamageResistance: targetStats.criticalDamageResistance,
      maxHp: targetStats.maxHp,
      level: diffStats.level,
    },
    missingFields: [],
    source: binding.source,
    evidence: binding.evidence,
  }
}
