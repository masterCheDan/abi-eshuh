/**
 * Boss 机制元数据与可靠时间表（只收录已核实的客观结构与确定性时点，严禁虚构时间）
 *
 * 原则：
 * 1. 阶段结构优先读取 Boss 数据库 `DifficultyStats[difficulty].phases`；
 *    若某 Boss 在数据库中仅有单一实体但实战存在多阶段（如 Binah/Goz/Kurokage 等血量阈值转阶段），
 *    仅声明阶段标签与触发类型，`fixedStartFrame` 保持未定义，由用户按实战轴手动标定并按 Boss+难度持久化。
 * 2. 特殊状态（失衡虚弱、核开、护盾、高压机制、特殊领域等）仅在时间点 100% 固定时才可填写 `fixedIntervals`；
 *    受玩家输出/CC/站位影响的时点一律留空，绝不伪造默认时刻。
 */

import type { SupportedLocale } from '../i18n'
import { OIL_CRAB_P1_BASE_DEFENSE, OIL_CRAB_P2_BASE_DEFENSE } from '../domain/oilCrab'

export type LocalizedText = Record<SupportedLocale, string>

export type SpecialStateKind =
  | 'groggy'
  | 'vulnerable'
  | 'shield'
  | 'hazard'
  | 'field'
  | 'custom'

export type PhaseTriggerType = 'battle_start' | 'hp_threshold' | 'wave_clear' | 'fixed_time'

export interface FixedFrameInterval {
  startFrame: number
  endFrame: number
  /** 生效的最小难度（0..7，含）；省略表示全难度 */
  minDifficulty?: number
  /** 生效的最大难度（0..7，含）；省略表示全难度 */
  maxDifficulty?: number
}

export interface BossPhaseMeta {
  /** 阶段序号（0-based：0 = P1，1 = P2，...） */
  index: number
  /** 阶段三语言名称（若数据库 DifficultyStats.phases 有对应项，默认优先保留数据库实体名作为补充或主标题） */
  label: LocalizedText
  /** 触发类型 */
  triggerType: PhaseTriggerType
  /**
   * 仅当该阶段在固定时刻强制触发时填写（帧，30fps）；
   * 血量阈值 / 击杀触发的阶段必须为 undefined（切勿虚构时间）。
   */
  fixedStartFrame?: number
  /** 可选：确定性转场演出时长（帧） */
  fixedTransitionDurationFrames?: number
  /** 可选：领域层已核实的阶段基础防御力（覆盖数据库单实体默认防御） */
  fixedDefense?: number
  /** 为 true 时不将数据库单实体 P1 的 HP/失衡阈值套用到该阶段（避免虚构后续阶段 HP） */
  omitDbStats?: boolean
}

export interface BossSpecialStateTemplate {
  id: string
  kind: SpecialStateKind
  label: LocalizedText
  /** 仅当该特殊状态在固定时刻触发时填写；受玩家行动影响时必须省略 */
  fixedIntervals?: FixedFrameInterval[]
  /** 最低生效难度（可选） */
  minDifficulty?: number
}

export interface PeriodicCycleStep {
  id: string
  kind: SpecialStateKind
  label: LocalizedText
}

export interface PhasePeriodicMechanicRule {
  id: string
  /** 来自 raids.json 的已核对技能/机制标识 */
  skillId: string
  /** 锚定的阶段序号（0 = P1，1 = P2，...） */
  anchorPhaseIndex: number
  /** 相对锚定阶段正文开始的首次触发偏移（帧，30fps） */
  startOffsetFrames: number
  /** 触发周期（帧，30fps） */
  intervalFrames: number
  /** 单次持续帧数；省略时持续至下一次触发或锚定阶段结束 */
  durationFrames?: number
  /** 最大触发次数；省略时持续循环至锚定阶段结束 */
  maxCount?: number
  /** 是否随锚定阶段结束裁剪（默认 true） */
  clipToPhaseEnd?: boolean
  /** 可能因击毁等实战条件变化时仅标预计 */
  estimated?: boolean
  /** 轮换步骤列表（长度为 1 时附序号；长度 > 1 时按顺序循环） */
  steps: PeriodicCycleStep[]
  /** 机制来源说明（三语言） */
  note: LocalizedText
  minDifficulty?: number
  maxDifficulty?: number
}

export interface BossMechanicsProfile {
  bossId: number
  pathName: string
  /**
   * 如何解释数据库 `DifficultyStats[difficulty].phases`：
   * - 'sequential'（默认）：按顺序视作战斗阶段（如 白→黑、回转者P1→KAITEN、若藻泳装→气垫船、Yesod）
   * - 'terrain_variants'：仅是地形变体列表，不是顺次阶段（如 佩洛洛斯拉 Insane 室内/室外）
   */
  dbPhasesMode?: 'sequential' | 'terrain_variants'
  /**
   * 当数据库未拆出多实体 phases 时的已知阶段结构声明（不含虚构时刻）
   */
  knownPhases?: BossPhaseMeta[]
  /**
   * 基于本地 data/raids.json 核对的阶段锚定周期机制（随锚定阶段起始与结束自动展开和裁剪）
   */
  periodicRules?: PhasePeriodicMechanicRule[]
  /**
   * Boss 常见特殊状态模板（便于用户快速标定，除 100% 确定性数据外不预设时刻）
   */
  specialStateTemplates: BossSpecialStateTemplate[]
}

const GROGGY_TEMPLATE: BossSpecialStateTemplate = {
  id: 'groggy',
  kind: 'groggy',
  label: {
    zh: '失衡虚弱 (Groggy)',
    en: 'Groggy / Down',
    ja: 'グロッキー',
  },
}

export const BOSS_MECHANICS_PROFILES: Readonly<Record<number, BossMechanicsProfile>> = {
  1: {
    bossId: 1,
    pathName: 'binah',
    knownPhases: [
      { index: 0, label: { zh: 'P1 荒漠外围', en: 'P1 Desert Outer', ja: 'P1 砂漠外縁' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 遗迹中段', en: 'P2 Ruins Mid', ja: 'P2 遺跡中盤' }, triggerType: 'hp_threshold' },
      { index: 2, label: { zh: 'P3 最终阶段', en: 'P3 Final Phase', ja: 'P3 最終フェーズ' }, triggerType: 'hp_threshold' },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'binah-sandstorm',
        kind: 'hazard',
        label: { zh: '沙尘暴 / 激光', en: 'Sandstorm / Laser', ja: '砂嵐 / レーザー' },
      },
    ],
  },
  2: {
    bossId: 2,
    pathName: 'chesed',
    knownPhases: [
      { index: 0, label: { zh: 'P1 道中清波', en: 'P1 Wave Clear', ja: 'P1 道中ウェーブ' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 本体战', en: 'P2 Boss Room', ja: 'P2 本体戦' }, triggerType: 'wave_clear' },
    ],
    specialStateTemplates: [
      {
        id: 'chesed-core-open',
        kind: 'vulnerable',
        label: { zh: '核心开启 (易伤)', en: 'Core Exposed', ja: 'コア露出' },
      },
      {
        id: 'chesed-shell-closed',
        kind: 'shield',
        label: { zh: '外壳闭合 (减伤)', en: 'Shell Closed', ja: '外殻展開' },
      },
    ],
  },
  3: {
    bossId: 3,
    pathName: 'shirokuro',
    dbPhasesMode: 'sequential',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'shirokuro-ball',
        kind: 'hazard',
        label: { zh: '滚球 / 过山车', en: 'Rolling Ball / Ride', ja: '玉転がし / アトラクション' },
      },
    ],
  },
  4: {
    bossId: 4,
    pathName: 'hieronymus',
    knownPhases: [
      { index: 0, label: { zh: 'P1 圣堂前段', en: 'P1 Sanctuary', ja: 'P1 聖堂前半' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 焦土阶段', en: 'P2 Scorched', ja: 'P2 後半フェーズ' }, triggerType: 'hp_threshold' },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'hieronymus-relic',
        kind: 'vulnerable',
        label: { zh: '绿灯易伤窗口', en: 'Green Relic Vulnerability', ja: '緑聖遺物 弱体' },
      },
      {
        id: 'hieronymus-curse',
        kind: 'hazard',
        label: { zh: '诅咒 / ATG 爆发', en: 'Curse / ATG Burst', ja: '呪い / ATG発動' },
      },
    ],
  },
  5: {
    bossId: 5,
    pathName: 'kaiten',
    dbPhasesMode: 'sequential',
    periodicRules: [
      {
        id: 'kaiten-p2-parts',
        skillId: 'KaitenFxMk0PassiveSkill01',
        anchorPhaseIndex: 1,
        startOffsetFrames: 20 * 30,
        intervalFrames: 20 * 30,
        clipToPhaseEnd: true,
        estimated: true,
        steps: [
          {
            id: 'right-arm',
            kind: 'hazard',
            label: { zh: '右臂启用', en: 'Right Arm', ja: '右腕起動' },
          },
          {
            id: 'chest',
            kind: 'hazard',
            label: { zh: '胸部启用', en: 'Chest', ja: '胸部起動' },
          },
          {
            id: 'left-arm',
            kind: 'field',
            label: { zh: '左臂启用', en: 'Left Arm', ja: '左腕起動' },
          },
        ],
        note: {
          zh: 'KaitenFxMk0PassiveSkill01：预计自 P2 开始 +20 秒起，每 20 秒按右臂→胸（攻击附晕）→左臂顺序启用（部位可能击毁，仅标预计）。',
          en: 'KaitenFxMk0PassiveSkill01: Estimated from P2 start +20s, activating Right Arm → Chest (attack/stun) → Left Arm every 20s (parts may be destroyed; estimated only).',
          ja: 'KaitenFxMk0PassiveSkill01：P2 開始 +20秒から 20秒ごとに右腕→胸部（攻撃＋気絶）→左腕の順で起動予定（部位破壊の可能性があるため予定表記）。',
        },
      },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'kaiten-shield',
        kind: 'shield',
        label: { zh: '护盾 (红灯)', en: 'Shield (Red Aura)', ja: 'シールド (赤)' },
      },
      {
        id: 'kaiten-aura',
        kind: 'field',
        label: { zh: '光环切换 (红/绿/粉)', en: 'Aura Rotation', ja: 'オーラ切替' },
      },
    ],
  },
  6: {
    bossId: 6,
    pathName: 'perorodzilla',
    dbPhasesMode: 'terrain_variants',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'peroro-minions',
        kind: 'vulnerable',
        label: { zh: '小佩洛洛召出', en: 'Mini-Peroro Summon', ja: 'ミニペロロ召喚' },
      },
      {
        id: 'peroro-laser',
        kind: 'hazard',
        label: { zh: '目光激光', en: 'Eye Laser', ja: '熱視線レーザー' },
      },
    ],
  },
  7: {
    bossId: 7,
    pathName: 'hod',
    knownPhases: [
      { index: 0, label: { zh: 'P1 侵蚀柱道中', en: 'P1 Pillars', ja: 'P1 侵食柱' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 Hod 本体', en: 'P2 Hod Core', ja: 'P2 ホド本体' }, triggerType: 'wave_clear' },
    ],
    specialStateTemplates: [
      {
        id: 'hod-cc-groggy',
        kind: 'groggy',
        label: { zh: 'CC 失衡虚弱', en: 'CC Groggy', ja: 'CCグロッキー' },
      },
      {
        id: 'hod-pillar',
        kind: 'hazard',
        label: { zh: '侵蚀柱召出', en: 'Pillar Summon', ja: '侵食柱出現' },
      },
    ],
  },
  8: {
    bossId: 8,
    pathName: 'goz',
    knownPhases: [
      { index: 0, label: { zh: 'P1 列车阶段', en: 'P1 Train Phase', ja: 'P1 列車フェーズ' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 魔术分身', en: 'P2 Hat Game', ja: 'P2 マジック分身' }, triggerType: 'hp_threshold' },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'goz-hat',
        kind: 'field',
        label: { zh: '三帽猜真身', en: 'Three-Hat Shuffle', ja: '帽子シャッフル' },
      },
      {
        id: 'goz-train',
        kind: 'hazard',
        label: { zh: '列车冲锋 / 炸弹', en: 'Train / Bombs', ja: '列車突進 / 爆弾' },
      },
    ],
  },
  9: {
    bossId: 9,
    pathName: 'gregorius',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'gregorius-organ',
        kind: 'field',
        label: { zh: '风琴转向 / 共鸣', en: 'Organ Turn / Resonance', ja: 'オルガン回転 / 共鳴' },
      },
      {
        id: 'gregorius-choir',
        kind: 'vulnerable',
        label: { zh: '圣歌队多目标窗口', en: 'Choir AoE Window', ja: '聖歌隊 範囲ウィンドウ' },
      },
    ],
  },
  10: {
    bossId: 10,
    pathName: 'hovercraft',
    dbPhasesMode: 'sequential',
    periodicRules: [
      {
        id: 'wakamo-ex05-buff',
        skillId: 'WakamoSwimsuit01Ex05',
        anchorPhaseIndex: 0,
        startOffsetFrames: 60 * 30,
        intervalFrames: 60 * 30,
        maxCount: 3,
        clipToPhaseEnd: true,
        estimated: false,
        steps: [
          {
            id: 'overwrite-buff',
            kind: 'hazard',
            label: { zh: '覆盖强化', en: 'Overwrite Buff', ja: '上書き強化' },
          },
        ],
        note: {
          zh: 'WakamoSwimsuit01Ex05：若藻（泳装）阶段每 60 秒覆盖强化，最多 3 次，随 P1 结束裁剪。',
          en: 'WakamoSwimsuit01Ex05: Wakamo (Swimsuit) P1 overwrite buff every 60s (max 3), clipped at P1 end.',
          ja: 'WakamoSwimsuit01Ex05：ワカモ（水着）P1 60秒ごとに上書き強化（最大3回、P1終了でクリップ）。',
        },
      },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'hovercraft-missile',
        kind: 'hazard',
        label: { zh: '导弹诱导 / 炮台', en: 'Missile Turret', ja: 'ミサイル誘導' },
      },
      {
        id: 'hovercraft-vulnerable',
        kind: 'vulnerable',
        label: { zh: '多段打击破防', en: 'Hit-Count Break', ja: '多段ヒット弱体' },
      },
    ],
  },
  11: {
    bossId: 11,
    pathName: 'kurokage',
    knownPhases: [
      { index: 0, label: { zh: 'P1 常规阶段', en: 'P1 Normal', ja: 'P1 通常' }, triggerType: 'battle_start', fixedStartFrame: 0 },
      { index: 1, label: { zh: 'P2 领域展开', en: 'P2 Domain', ja: 'P2 領域展開' }, triggerType: 'hp_threshold' },
      { index: 2, label: { zh: 'P3 狂暴终段', en: 'P3 Final', ja: 'P3 最終' }, triggerType: 'hp_threshold' },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'kurokage-eyes',
        kind: 'vulnerable',
        label: { zh: '鳞片/分身易伤', en: 'Eyes / Domain Burst', ja: '片鱗 弱体' },
      },
      {
        id: 'kurokage-dazzle',
        kind: 'field',
        label: { zh: '威压领域', en: 'Dazzled Domain', ja: '威圧領域' },
      },
    ],
  },
  12: {
    bossId: 12,
    pathName: 'geburah',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'geburah-radiator',
        kind: 'field',
        label: { zh: '暖炉过热 / 熄火', en: 'Radiator Overheat', ja: 'ラジエーター過熱' },
      },
      {
        id: 'geburah-ice',
        kind: 'hazard',
        label: { zh: '寒潮 / 冰柱', en: 'Blizzard / Ice Pillar', ja: '吹雪 / 氷柱' },
      },
    ],
  },
  13: {
    bossId: 13,
    pathName: 'yesod',
    dbPhasesMode: 'sequential',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'yesod-arm',
        kind: 'vulnerable',
        label: { zh: '右臂破坏窗口', en: 'Right Arm Break', ja: '右腕破壊ウィンドウ' },
      },
      {
        id: 'yesod-pillar',
        kind: 'field',
        label: { zh: '灯柱机制', en: 'Pillar Mechanic', ja: '灯柱ギミック' },
      },
    ],
  },
  14: {
    bossId: 14,
    pathName: 'drumbarka',
    knownPhases: [
      {
        index: 0,
        label: {
          zh: '常规交战（蟹腹 / 左右螯 / 损坏的船体）',
          en: 'Main Phase (Belly / Claws / Damaged Hull)',
          ja: '通常戦（蟹腹 / 左右ハサミ / 破損した船体）',
        },
        triggerType: 'battle_start',
        fixedStartFrame: 0,
        fixedDefense: OIL_CRAB_P1_BASE_DEFENSE,
      },
      {
        index: 1,
        label: {
          zh: '转场后阶段（蟹腹 / 钢铁蟹螯 / 起重机虚弱）',
          en: 'Post-Transition (Belly / Steel Claw / Crane Groggy)',
          ja: '移行後フェーズ（蟹腹 / 鋼鉄ハサミ / クレーン虚弱）',
        },
        triggerType: 'hp_threshold',
        fixedDefense: OIL_CRAB_P2_BASE_DEFENSE,
        omitDbStats: true,
      },
    ],
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'drumbarka-left-claw',
        kind: 'vulnerable',
        label: { zh: '左螯窗口 (特殊甲)', en: 'Left Claw Window (Special)', ja: '左ハサミ開放 (特殊装甲)' },
      },
      {
        id: 'drumbarka-right-claw',
        kind: 'vulnerable',
        label: { zh: '右螯窗口 (特殊甲)', en: 'Right Claw Window (Special)', ja: '右ハサミ開放 (特殊装甲)' },
      },
      {
        id: 'drumbarka-steel',
        kind: 'vulnerable',
        label: { zh: '钢铁蟹螯窗口 (轻甲)', en: 'Steel Claw Window (Light)', ja: '鋼鉄ハサミ開放 (軽装備)' },
      },
      {
        id: 'drumbarka-mechanic',
        kind: 'field',
        label: { zh: '油桶移除 / 易伤机制', en: 'Drum Removal / Vulnerability', ja: 'ドラム缶除去 / 脆弱' },
      },
    ],
  },
  15: {
    bossId: 15,
    pathName: 'nightmare',
    specialStateTemplates: [
      GROGGY_TEMPLATE,
      {
        id: 'nightmare-core',
        kind: 'vulnerable',
        label: { zh: '核心机制窗口', en: 'Core Window', ja: 'コアギミック' },
      },
    ],
  },
}

export function getBossMechanicsProfile(bossId: number): BossMechanicsProfile | null {
  return BOSS_MECHANICS_PROFILES[bossId] ?? null
}
