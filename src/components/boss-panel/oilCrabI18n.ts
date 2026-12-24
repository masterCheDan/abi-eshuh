/**
 * Boss 14（油桶蟹 / Drumbarka）三语言文案（独立于公共 src/i18n）
 */

import type { SupportedLocale } from '../../i18n'
import { OIL_CRAB_P1_BASE_DEFENSE, OIL_CRAB_P2_BASE_DEFENSE, OIL_CRAB_PART_ARMOR, type CrabArmor, type CrabPart } from '../../domain/oilCrab'
import type { OilCrabActionScope, OilCrabBreakPart, OilCrabWindowKind } from '../../stores/useOilCrabStore'

export interface OilCrabI18nPack {
  panelTitle: string
  dualArmorLabel: string
  dualArmorShort: string
  armorUnarmedParts: string
  armorLightParts: string
  defenseSummary: string
  globalArmorIgnored: string
  localOnlyNotice: string
  shareCodeNotice: string
  resetBtn: string
  resetConfirm: string
  tabs: {
    phase: string
    windows: string
    targets: string
    drums: string
  }
  parts: Record<CrabPart, string>
  partsShort: Record<CrabPart, string>
  breakParts: Record<OilCrabBreakPart, string>
  windowKinds: Record<OilCrabWindowKind, string>
  windowKindsShort: Record<OilCrabWindowKind, string>
  actions: Record<OilCrabActionScope, string>
  phaseSection: {
    title: string
    reusedHint: string
    transitionStart: string
    p2Start: string
    apply: string
    clear: string
    invalidOrder: string
    invalidTime: string
  }
  breakSection: {
    title: string
    placeholder: string
    brokenAt: (time: string, frame: number) => string
    notBroken: string
  }
  controlPanelNote: {
    title: string
    body: string
  }
  windowsSection: {
    hint: string
    kind: string
    start: string
    end: string
    add: string
    empty: string
    invalidRange: string
  }
  targetsSection: {
    hint: string
    frame: string
    part: string
    action: string
    student: string
    allStudents: string
    add: string
    update: string
    cancel: string
    edit: string
    empty: string
  }
  drumsSection: {
    hint: string
    frame: string
    stacks: string
    add: string
    update: string
    cancel: string
    edit: string
    empty: string
    invalidStacks: string
    duplicateFrame: string
    stackBadge: (n: number) => string
  }
  warnings: {
    title: string
    breakAfterTransition: (partName: string, frame: number, p1End: number) => string
    groggyWithoutP2: (start: number, end: number) => string
    groggyBeforeP2: (start: number, end: number, p2Frame: number) => string
  }
  timeline: {
    breakPrefix: string
    targetPrefix: string
    drumPrefix: string
  }
  damage: {
    byPartTitle: string
    dualArmorHint: string
    blockedTitle: (count: number) => string
    blockedBadge: (count: number) => string
    blockedEmpty: string
    hitsCount: (n: number) => string
    groggyTag: string
    drumTag: string
    partCol: string
    phaseLabel: (p: 1 | 2) => string
  }
  selector: {
    fieldLabel: string
    autoLabel: string
    autoTooltip: string
    autoResolved: (partName: string) => string
    armorShort: Record<CrabArmor, string>
    partPhase: Record<CrabPart, string>
    invalidBadge: string
    pendingReselectBadge: string
    clickToEdit: string
    editBtn: string
    blockedReasons: {
      transition: string
      steel_unavailable_in_p1: string
      part_unavailable_in_p2: string
      part_broken: string
      ex_only: string
      window_closed: string
      unknown: string
    }
  }
}

const ZH: OilCrabI18nPack = {
  panelTitle: '油桶蟹机制校准',
  dualArmorLabel: '双装甲目标',
  dualArmorShort: '特殊/轻甲',
  armorUnarmedParts: '特殊甲：蟹腹 / 左螯 / 右螯',
  armorLightParts: '轻甲：损坏的船体 / 钢铁蟹螯',
  defenseSummary: `基础防御：P1 全部位 ${OIL_CRAB_P1_BASE_DEFENSE} · P2 ${OIL_CRAB_P2_BASE_DEFENSE}（30fps）`,
  globalArmorIgnored: '14 号 Boss 采用按部位双装甲结算，全局护甲选择不覆盖部位装甲。',
  localOnlyNotice: '油桶蟹方案配置（P2、破坏、窗口、目标与油桶层数）随 v8 分享码保存，修改后立即重算；手动特殊状态条纹仅本机保存。',
  shareCodeNotice: '提示：v8 分享码会保存油桶蟹（Boss 14）方案配置；时间轴手动特殊状态条纹仅保存在本机。',
  resetBtn: '重置本难度',
  resetConfirm: '确定清空当前难度的油桶蟹机制与 P2 校准吗？',
  tabs: {
    phase: '阶段/破坏',
    windows: '窗口',
    targets: '目标切换',
    drums: '油桶层数',
  },
  parts: {
    belly: '蟹腹',
    left: '左螯',
    right: '右螯',
    ship: '损坏的船体',
    steel: '钢铁蟹螯',
  },
  partsShort: {
    belly: '腹',
    left: '左螯',
    right: '右螯',
    ship: '船体',
    steel: '钢螯',
  },
  breakParts: {
    left: '左螯破坏',
    right: '右螯破坏',
    ship: '损坏的船体破坏',
  },
  windowKinds: {
    left: '左螯窗口',
    right: '右螯窗口',
    steel: '钢铁蟹螯窗口',
    groggy: '起重机虚弱',
  },
  windowKindsShort: {
    left: '左螯',
    right: '右螯',
    steel: '钢螯',
    groggy: '虚弱',
  },
  actions: {
    all: '全部',
    EX: 'EX',
    NS: 'NS',
    AA: '普攻',
  },
  phaseSection: {
    title: 'P2 与转场（与时间轴同步）',
    reusedHint: '与时间轴「调整转场」同步，留空表示全程 P1。格式为 分:秒.毫秒 / 秒内帧 00~29（30fps）。',
    transitionStart: '转场开始',
    p2Start: 'P2 开始',
    apply: '应用',
    clear: '清除',
    invalidOrder: 'P2 开始时刻必须大于转场开始时刻',
    invalidTime: '请输入有效时间（分:秒.毫秒 / 秒内帧 00~29）',
  },
  breakSection: {
    title: '部位破坏时刻',
    placeholder: 'm:ss / 帧',
    brokenAt: (time, frame) => `${time} (${frame}F)`,
    notBroken: '未破坏',
  },
  controlPanelNote: {
    title: '控制面板（人工机制说明）',
    body: '刺击期间的人工机制参考提示；仅作排轴记录提醒，不直接改变伤害公式倍率。',
  },
  windowsSection: {
    hint: '窗口区间为左闭右开 [开始, 结束)，单位 30fps。',
    kind: '窗口类型',
    start: '开始',
    end: '结束',
    add: '添加窗口',
    empty: '尚未添加左螯 / 右螯 / 钢铁蟹螯 / 起重机虚弱窗口',
    invalidRange: '请输入有效的起止时间（左闭右开，结束需大于开始）',
  },
  targetsSection: {
    hint: '从指定帧起切换目标，持续至下次切换或进入 P2（默认蟹腹）；非法目标将给出阻塞提示，不静默改写。',
    frame: '生效时刻',
    part: '目标部位',
    action: '动作类型',
    student: '限定学生',
    allStudents: '全部学生',
    add: '添加切换',
    update: '保存修改',
    cancel: '取消',
    edit: '编辑',
    empty: '默认全程瞄准蟹腹，可按帧添加目标切换',
  },
  drumsSection: {
    hint: '油桶移除为手动录入的实战事实（层数 1–3，同帧不可重复）。',
    frame: '生效时刻',
    stacks: '移除层数 (1–3)',
    add: '添加记录',
    update: '保存修改',
    cancel: '取消',
    edit: '编辑',
    empty: '暂无手动油桶移除记录（默认 0 层）',
    invalidStacks: '移除层数须为 1–3 的整数',
    duplicateFrame: '同帧已有油桶记录，请编辑现有条目或更换帧数',
    stackBadge: (n) => `油桶 ×${n}`,
  },
  warnings: {
    title: '校准时段提示',
    breakAfterTransition: (partName, frame, p1End) =>
      `P1 部位「${partName}」破坏时刻 (${frame}F) 跨过转场/P2 (${p1End}F)，请核对。`,
    groggyWithoutP2: (start, end) =>
      `P2 起重机虚弱 [${start}F, ${end}F) 尚未校准 P2 开始时刻，请先标定 P2。`,
    groggyBeforeP2: (start, end, p2Frame) =>
      `P2 起重机虚弱 [${start}F, ${end}F) 早于 P2 开始 (${p2Frame}F)，时段不符。`,
  },
  timeline: {
    breakPrefix: '破',
    targetPrefix: '→',
    drumPrefix: '桶',
  },
  damage: {
    byPartTitle: '按部位伤害构成（油桶蟹双甲）',
    dualArmorHint: '油桶蟹按部位分别结算：蟹腹/左螯/右螯为特殊装甲，损坏的船体/钢铁蟹螯为轻型装甲（不受全局单护甲覆写）。',
    blockedTitle: (count) => `无效目标 / 阻塞命中（${count} 项）`,
    blockedBadge: (count) => `无效目标 ${count} 项`,
    blockedEmpty: '无无效目标命中',
    hitsCount: (n) => `${n} 次命中`,
    groggyTag: '虚弱',
    drumTag: '油桶',
    partCol: '部位',
    phaseLabel: (p) => `P${p}`,
  },
  selector: {
    fieldLabel: '油桶蟹部位',
    autoLabel: '自动',
    autoTooltip: '沿用默认蟹腹与目标切换规则',
    autoResolved: (partName) => `自动 · ${partName}`,
    armorShort: {
      Unarmed: '特殊甲',
      LightArmor: '轻甲',
    },
    partPhase: {
      belly: 'P1/P2',
      left: 'P1',
      right: 'P1',
      ship: 'P1',
      steel: 'P2',
    },
    invalidBadge: '无效',
    pendingReselectBadge: '待重选!',
    clickToEdit: '点击编辑目标与事件',
    editBtn: '编辑',
    blockedReasons: {
      transition: '转场期间不可攻击，此目标当前无效（不会自动回退）',
      steel_unavailable_in_p1: '钢铁蟹螯仅在 P2 可选（当前为 P1），无效且不回退',
      part_unavailable_in_p2: '该部位仅在 P1 可选（当前为 P2），无效且不回退',
      part_broken: '该部位在此刻已被破坏，当前目标无效（不回退）',
      ex_only: '该部位仅可由 EX 技能瞄准，非 EX 技能无效',
      window_closed: '当前不在该部位开放窗口内，目标无效（不会自动回退）',
      unknown: '当前时段该目标无效（不会自动回退）',
    },
  },
}

const EN: OilCrabI18nPack = {
  panelTitle: 'Oil Crab Mechanics',
  dualArmorLabel: 'Dual Armor Boss',
  dualArmorShort: 'Special / Light',
  armorUnarmedParts: 'Special: Belly / Left Claw / Right Claw',
  armorLightParts: 'Light: Damaged Hull / Steel Claw',
  defenseSummary: `Base DEF: P1 ${OIL_CRAB_P1_BASE_DEFENSE} · P2 ${OIL_CRAB_P2_BASE_DEFENSE} (30fps)`,
  globalArmorIgnored: 'Boss 14 uses per-part dual armor; global armor selection does not override part armor.',
  localOnlyNotice: 'Oil Crab plan settings (P2, breaks, windows, targets, drums) are saved in v8 share codes and re-simulate immediately; manual special state stripes are local-only.',
  shareCodeNotice: 'Note: v8 share codes include Oil Crab (Boss 14) plan settings; manual special state stripes are stored locally only.',
  resetBtn: 'Reset Diff',
  resetConfirm: 'Clear all Oil Crab mechanics & P2 calibration for this difficulty?',
  tabs: {
    phase: 'Phase / Break',
    windows: 'Windows',
    targets: 'Targets',
    drums: 'Drums',
  },
  parts: {
    belly: 'Belly',
    left: 'Left Claw',
    right: 'Right Claw',
    ship: 'Damaged Hull',
    steel: 'Steel Claw',
  },
  partsShort: {
    belly: 'Belly',
    left: 'L-Claw',
    right: 'R-Claw',
    ship: 'Hull',
    steel: 'Steel',
  },
  breakParts: {
    left: 'Left Claw Break',
    right: 'Right Claw Break',
    ship: 'Damaged Hull Break',
  },
  windowKinds: {
    left: 'Left Claw Window',
    right: 'Right Claw Window',
    steel: 'Steel Claw Window',
    groggy: 'Crane Groggy',
  },
  windowKindsShort: {
    left: 'L-Claw',
    right: 'R-Claw',
    steel: 'Steel',
    groggy: 'Groggy',
  },
  actions: {
    all: 'All',
    EX: 'EX',
    NS: 'NS',
    AA: 'AA',
  },
  phaseSection: {
    title: 'P2 & Transition (Synced)',
    reusedHint: 'Synced with Timeline "Phase Transitions"; empty = P1 only. Uses MM:SS.mmm / sub-sec frame 00–29 (30fps).',
    transitionStart: 'Trans Start',
    p2Start: 'P2 Start',
    apply: 'Apply',
    clear: 'Clear',
    invalidOrder: 'P2 start must be after transition start',
    invalidTime: 'Enter a valid time (MM:SS.mmm / sub-sec frame 00–29)',
  },
  breakSection: {
    title: 'Part Break Frames',
    placeholder: 'm:ss / Nf',
    brokenAt: (time, frame) => `${time} (${frame}F)`,
    notBroken: 'Intact',
  },
  controlPanelNote: {
    title: 'Control Panel (Manual Cue)',
    body: 'Manual mechanic note during the Pierce/Stab phase only; informational cue, does not modify damage multipliers.',
  },
  windowsSection: {
    hint: 'Windows are half-open [start, end) at 30fps.',
    kind: 'Window',
    start: 'Start',
    end: 'End',
    add: 'Add Window',
    empty: 'No left/right claw, steel claw, or crane groggy windows configured',
    invalidRange: 'Enter valid half-open [start, end) times (end > start)',
  },
  targetsSection: {
    hint: 'Switches target from frame until next rule or phase change (default: Belly). Invalid targets report blocked instead of silently changing.',
    frame: 'Time (MM:SS / 00–29f)',
    part: 'Part',
    action: 'Action',
    student: 'Student',
    allStudents: 'All Students',
    add: 'Add Switch',
    update: 'Save Edit',
    cancel: 'Cancel',
    edit: 'Edit',
    empty: 'Defaults to Belly. Add frame-based target switches above.',
  },
  drumsSection: {
    hint: 'Drum removal is a manual run fact (stacks 1–3; no duplicate frames).',
    frame: 'Time (MM:SS / 00–29f)',
    stacks: 'Stacks (1–3)',
    add: 'Add Entry',
    update: 'Save Edit',
    cancel: 'Cancel',
    edit: 'Edit',
    empty: 'No manual drum removal entries (default 0)',
    invalidStacks: 'Drum removal stacks must be an integer from 1 to 3',
    duplicateFrame: 'An entry already exists at this frame; edit it or pick another frame',
    stackBadge: (n) => `Drum ×${n}`,
  },
  warnings: {
    title: 'Timing Warnings',
    breakAfterTransition: (partName, frame, p1End) =>
      `P1 break "${partName}" (${frame}F) is at or after transition/P2 (${p1End}F).`,
    groggyWithoutP2: (start, end) =>
      `P2 Crane Groggy [${start}F, ${end}F) has no calibrated P2 start frame.`,
    groggyBeforeP2: (start, end, p2Frame) =>
      `P2 Crane Groggy [${start}F, ${end}F) starts before P2 (${p2Frame}F).`,
  },
  timeline: {
    breakPrefix: 'BRK',
    targetPrefix: '→',
    drumPrefix: 'D',
  },
  damage: {
    byPartTitle: 'Damage by Part (Oil Crab Dual Armor)',
    dualArmorHint: 'Oil Crab resolves armor per part: Belly/Left Claw/Right Claw = Special Armor, Damaged Hull/Steel Claw = Light Armor (global armor is not applied).',
    blockedTitle: (count) => `Invalid Target / Blocked Hits (${count})`,
    blockedBadge: (count) => `${count} Blocked`,
    blockedEmpty: 'No blocked targets',
    hitsCount: (n) => `${n} hits`,
    groggyTag: 'Groggy',
    drumTag: 'Drum',
    partCol: 'Part',
    phaseLabel: (p) => `P${p}`,
  },
  selector: {
    fieldLabel: 'Oil Crab Part',
    autoLabel: 'Auto',
    autoTooltip: 'Follow default Belly & target-switch rules',
    autoResolved: (partName) => `Auto · ${partName}`,
    armorShort: {
      Unarmed: 'Special',
      LightArmor: 'Light',
    },
    partPhase: {
      belly: 'P1/P2',
      left: 'P1',
      right: 'P1',
      ship: 'P1',
      steel: 'P2',
    },
    invalidBadge: 'Invalid',
    pendingReselectBadge: 'Reselect!',
    clickToEdit: 'Click to edit target & event',
    editBtn: 'Edit',
    blockedReasons: {
      transition: 'Target unavailable during phase transition (no auto-fallback)',
      steel_unavailable_in_p1: 'Steel Claw is P2-only (currently P1); invalid with no fallback',
      part_unavailable_in_p2: 'This part is P1-only (currently P2); invalid with no fallback',
      part_broken: 'This part is already broken at this frame (no auto-fallback)',
      ex_only: 'This part can only be targeted by EX skills',
      window_closed: 'Part window is closed at this frame (invalid, no auto-fallback)',
      unknown: 'Target is invalid at this frame (no auto-fallback)',
    },
  },
}

const JA: OilCrabI18nPack = {
  panelTitle: 'オイルクラブ ギミック較正',
  dualArmorLabel: '複合防御タイプ',
  dualArmorShort: '特殊/軽装備',
  armorUnarmedParts: '特殊装甲：蟹腹 / 左ハサミ / 右ハサミ',
  armorLightParts: '軽装備：破損した船体 / 鋼鉄ハサミ',
  defenseSummary: `基礎防御：P1 全部位 ${OIL_CRAB_P1_BASE_DEFENSE} ・ P2 ${OIL_CRAB_P2_BASE_DEFENSE}（30fps）`,
  globalArmorIgnored: 'Boss 14 は部位別の二重装甲で計算されます。全体の装甲選択は部位装甲を上書きしません。',
  localOnlyNotice: 'オイルクラブの編成設定（P2・破壊・ウィンドウ・対象・ドラム缶）は v8 共有コードに保存され即座に再計算されます。手動の特殊状態ストライプのみ端末ローカル保存です。',
  shareCodeNotice: '注意：v8 共有コードにはオイルクラブ（Boss 14）の編成設定が保存されます。タイムラインの手動特殊状態ストライプのみローカル保存です。',
  resetBtn: 'この難易度をリセット',
  resetConfirm: '現在の難易度のオイルクラブ較正と P2 移行をリセットしますか？',
  tabs: {
    phase: 'フェーズ/破壊',
    windows: 'ウィンドウ',
    targets: '対象切替',
    drums: 'ドラム缶',
  },
  parts: {
    belly: '蟹腹',
    left: '左ハサミ',
    right: '右ハサミ',
    ship: '破損した船体',
    steel: '鋼鉄ハサミ',
  },
  partsShort: {
    belly: '腹',
    left: '左爪',
    right: '右爪',
    ship: '船体',
    steel: '鋼爪',
  },
  breakParts: {
    left: '左ハサミ破壊',
    right: '右ハサミ破壊',
    ship: '破損した船体破壊',
  },
  windowKinds: {
    left: '左ハサミ開放',
    right: '右ハサミ開放',
    steel: '鋼鉄ハサミ開放',
    groggy: 'クレーン虚弱',
  },
  windowKindsShort: {
    left: '左爪',
    right: '右爪',
    steel: '鋼爪',
    groggy: '虚弱',
  },
  actions: {
    all: '全て',
    EX: 'EX',
    NS: 'NS',
    AA: '通常攻撃',
  },
  phaseSection: {
    title: 'P2・移行（タイムラインと同期）',
    reusedHint: 'タイムラインの「移行調整」と同期。空欄は P1 のみ。分:秒.ミリ秒 / 秒内フレーム 00〜29（30fps）で入力。',
    transitionStart: '移行開始',
    p2Start: 'P2 開始',
    apply: '適用',
    clear: 'クリア',
    invalidOrder: 'P2 開始は移行開始より後にしてください',
    invalidTime: '有効な時刻を入力してください（分:秒.ミリ秒 / 秒内フレーム 00〜29）',
  },
  breakSection: {
    title: '部位破壊フレーム',
    placeholder: 'm:ss / Nf',
    brokenAt: (time, frame) => `${time} (${frame}F)`,
    notBroken: '未破壊',
  },
  controlPanelNote: {
    title: 'コントロールパネル（手動注記）',
    body: '突き刺し中の手動ギミック参考注記です。ダメージ倍率には影響しません。',
  },
  windowsSection: {
    hint: 'ウィンドウ区間は左閉右開 [開始, 終了)、30fps 基準です。',
    kind: '種別',
    start: '開始',
    end: '終了',
    add: '追加',
    empty: '左右ハサミ・鋼鉄ハサミ・クレーン虚弱ウィンドウ未設定',
    invalidRange: '有効な左閉右開 [開始, 終了) を入力してください（終了 > 開始）',
  },
  targetsSection: {
    hint: '指定フレームから次の切替または P2 移行まで対象を変更（初期値：蟹腹）。不正な対象は自動変更せずブロック表示します。',
    frame: '適用時刻',
    part: '対象部位',
    action: '行動種別',
    student: '対象生徒',
    allStudents: '全生徒',
    add: '切替追加',
    update: '変更保存',
    cancel: 'キャンセル',
    edit: '編集',
    empty: '初期値は蟹腹です。フレーム別に対象切替を追加できます。',
  },
  drumsSection: {
    hint: 'ドラム缶除去は手動入力の実戦事実です（1〜3層、同一フレーム重複不可）。',
    frame: '適用時刻',
    stacks: '除去数 (1–3)',
    add: '記録追加',
    update: '変更保存',
    cancel: 'キャンセル',
    edit: '編集',
    empty: '手動ドラム缶除去記録なし（初期値 0）',
    invalidStacks: '除去数は 1〜3 の整数で入力してください',
    duplicateFrame: '同一フレームに既存記録があります。編集するか別フレームを指定してください',
    stackBadge: (n) => `缶 ×${n}`,
  },
  warnings: {
    title: '較正タイミング警告',
    breakAfterTransition: (partName, frame, p1End) =>
      `P1 部位「${partName}」の破壊 (${frame}F) が移行/P2 (${p1End}F) 以降に設定されています。`,
    groggyWithoutP2: (start, end) =>
      `P2 クレーン虚弱 [${start}F, ${end}F) に必要な P2 開始時刻が未較正です。`,
    groggyBeforeP2: (start, end, p2Frame) =>
      `P2 クレーン虚弱 [${start}F, ${end}F) が P2 開始 (${p2Frame}F) より前に設定されています。`,
  },
  timeline: {
    breakPrefix: '破',
    targetPrefix: '→',
    drumPrefix: '缶',
  },
  damage: {
    byPartTitle: '部位別ダメージ内訳（二重装甲）',
    dualArmorHint: 'オイルクラブは部位ごとに装甲が異なります：蟹腹/左ハサミ/右ハサミ＝特殊装甲、破損した船体/鋼鉄ハサミ＝軽装備（全体装甲は非適用）。',
    blockedTitle: (count) => `無効対象 / ブロック命中（${count}件）`,
    blockedBadge: (count) => `無効対象 ${count}件`,
    blockedEmpty: '無効対象の命中なし',
    hitsCount: (n) => `${n}回命中`,
    groggyTag: '虚弱',
    drumTag: 'ドラム缶',
    partCol: '部位',
    phaseLabel: (p) => `P${p}`,
  },
  selector: {
    fieldLabel: 'オイルクラブ部位',
    autoLabel: '自動',
    autoTooltip: '初期の蟹腹および対象切替ルールに従います',
    autoResolved: (partName) => `自動 · ${partName}`,
    armorShort: {
      Unarmed: '特殊',
      LightArmor: '軽装備',
    },
    partPhase: {
      belly: 'P1/P2',
      left: 'P1',
      right: 'P1',
      ship: 'P1',
      steel: 'P2',
    },
    invalidBadge: '無効',
    pendingReselectBadge: '再選択!',
    clickToEdit: 'クリックして対象・イベントを編集',
    editBtn: '編集',
    blockedReasons: {
      transition: 'フェーズ移行中は攻撃不可（無効・自動フォールバックなし）',
      steel_unavailable_in_p1: '鋼鉄ハサミは P2 専用（現在 P1）・無効（フォールバックなし）',
      part_unavailable_in_p2: 'この部位は P1 専用（現在 P2）・無効（フォールバックなし）',
      part_broken: 'この部位はこの時点で破壊済みのため無効（フォールバックなし）',
      ex_only: 'この部位は EX スキルのみ対象にできます（無効）',
      window_closed: '開放ウィンドウ外のため無効（自動フォールバックなし）',
      unknown: 'この時刻では対象が無効です（自動フォールバックなし）',
    },
  },
}

const PACKS: Record<SupportedLocale, OilCrabI18nPack> = {
  zh: ZH,
  en: EN,
  ja: JA,
}

export function getOilCrabI18n(locale: SupportedLocale): OilCrabI18nPack {
  return PACKS[locale] ?? ZH
}

export function getCrabPartArmor(part: CrabPart): CrabArmor {
  return OIL_CRAB_PART_ARMOR[part]
}
