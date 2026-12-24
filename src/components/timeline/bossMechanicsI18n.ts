/**
 * Boss 机制背景层独立三语言文案（不修改公共 src/i18n）
 */

import type { SupportedLocale } from '../../i18n'
import type { PhaseTriggerType, SpecialStateKind } from '../../data/bossMechanicsData'

export interface BossMechanicsI18nPack {
  layerToggle: string
  layerToggleTitle: string
  adjustTransitionsBtn: string
  adjustTransitionsBtnTitle: string
  adjustTransitionsStartBadge: (phaseIndex: number) => string
  calibrateBtn: string
  calibrateBtnTitle: string
  popoverTitle: string
  popoverSubtitle: string
  popoverPhaseHint: string
  popoverOpenTransitionsBtn: string
  close: string
  resetAll: string
  resetConfirm: string
  noBossHint: string
  uncalibratedCount: (n: number) => string
  calibratedCount: (n: number) => string
  transitionDialog: {
    title: string
    subtitle: string
    completionNote: string
    startingPhase: string
    timeLabel: string
    frameLabel: string
    timePlaceholder: string
    framePlaceholder: string
    add: string
    save: string
    remove: string
    unsetTag: string
    setTag: string
    currentSummary: (time: string, frame: number) => string
    rangeHint: (maxTime: string, totalFrames: number) => string
    invalidTime: string
    invalidFrame: string
    outOfRange: (maxTime: string, totalFrames: number) => string
    invalidOrder: string
    transitionStartOutOfRange: (minTime: string, minFrame: number, durationFrames: number) => string
  }
  sections: {
    phases: string
    specialStates: string
    addCustomState: string
  }
  phaseBadge: (index: number) => string
  phaseStartLabel: string
  phaseDurationLabel: string
  transitionLabel: (fromIndex: number, toIndex: number) => string
  uncalibratedTag: string
  autoDataTag: string
  estimatedTag: string
  manualTag: string
  fromDbTag: string
  missingTimeNote: string
  pendingRuleHint: (skillId: string, note: string) => string
  triggerType: Record<PhaseTriggerType, string>
  stateKind: Record<SpecialStateKind, string>
  fields: {
    timePlaceholder: string
    start: string
    end: string
    transitionSec: string
    label: string
    kind: string
    template: string
    customTemplate: string
    apply: string
    clear: string
    add: string
    remove: string
  }
  validation: {
    invalidTime: string
    endBeforeStart: string
    outOfRange: (maxTime: string) => string
  }
  tooltip: {
    phaseRange: (start: string, end: string) => string
    hp: string
    def: string
    clippedLeft: string
    clippedRight: string
    transitionAt: (time: string) => string
    transitionSpan: (start: string, end: string) => string
    sourceData: string
    sourceManual: string
  }
}

const ZH: BossMechanicsI18nPack = {
  layerToggle: 'Boss 机制',
  layerToggleTitle: '开关 Boss 阶段底色、转场与特殊状态背景层',
  adjustTransitionsBtn: '调整转场',
  adjustTransitionsBtnTitle: '添加、修改或删除进入下一阶段的转场完成时间（与左栏、技能选敌与模拟同步）',
  adjustTransitionsStartBadge: (phaseIndex) => `P${phaseIndex + 1} 起`,
  calibrateBtn: '标定',
  calibrateBtnTitle: '手动标定 Boss 特殊状态条纹（如失衡、护盾、高压机制）',
  popoverTitle: 'Boss 特殊状态标定',
  popoverSubtitle: '按当前 Boss 与难度独立保存特殊状态条纹；阶段转场请使用「调整转场」',
  popoverPhaseHint: '阶段转场已统一至当前方案，点击右侧按钮直接编辑',
  popoverOpenTransitionsBtn: '调整转场',
  close: '关闭',
  resetAll: '清空特殊状态',
  resetConfirm: '确定清空当前 Boss 与难度的全部手动特殊状态标定吗？',
  noBossHint: '请先在左侧面板选择 Boss',
  uncalibratedCount: (n) => `${n} 项待标定`,
  calibratedCount: (n) => `已标定 ${n} 项`,
  transitionDialog: {
    title: '调整转场时机',
    subtitle: '设置进入下一阶段的完成时间（30fps），与左栏、时间轴、选敌与模拟保持同一方案数据',
    completionNote: '提示：填写的是进入下一阶段的转场完成时间；转场完成同帧（帧 ≥ 完成帧）即进入新阶段。',
    startingPhase: '起始阶段',
    timeLabel: '分:秒.毫秒 / 秒内帧 00~29',
    frameLabel: '秒内帧 (00~29)',
    timePlaceholder: '00:30.000 / 00f',
    framePlaceholder: '00~29',
    add: '添加',
    save: '保存',
    remove: '删除',
    unsetTag: '未设',
    setTag: '已设',
    currentSummary: (time, frame) => `${time} (${frame}F)`,
    rangeHint: (maxTime, totalFrames) => `范围 0:00 — ${maxTime}（0 — ${totalFrames}F）`,
    invalidTime: '请输入有效时间（分:秒.毫秒 / 秒内帧 00~29）',
    invalidFrame: '精确帧必须为非负整数',
    outOfRange: (maxTime, totalFrames) => `转场完成时间需在 0:00 — ${maxTime}（0 — ${totalFrames}F）范围内`,
    invalidOrder: '多段转场必须按阶段与时间严格递增',
    transitionStartOutOfRange: (minTime, minFrame, durationFrames) =>
      durationFrames > 0
        ? `已保留原转场时长 ${durationFrames}F，完成时间不能早于 ${minTime}（${minFrame}F），否则转场开始将早于 0:00`
        : `转场完成时间必须晚于已设转场开始时间（≥ ${minTime} / ${minFrame}F）`,
  },
  sections: {
    phases: '阶段与转场',
    specialStates: '特殊状态条纹',
    addCustomState: '新增特殊状态窗口',
  },
  phaseBadge: (index) => `P${index + 1}`,
  phaseStartLabel: '开始时刻',
  phaseDurationLabel: '转场时长(秒)',
  transitionLabel: (fromIndex, toIndex) => `P${fromIndex + 1} → P${toIndex + 1} 转场`,
  uncalibratedTag: '待标定',
  autoDataTag: '可靠数据',
  estimatedTag: '预计',
  manualTag: '手动标定',
  fromDbTag: '数据库阶段',
  missingTimeNote: '该阶段由实战血量/清波触发，无固定时刻；请填入你的实战转场时刻（如 1:15 或 75）。',
  pendingRuleHint: (skillId, note) => `标定本阶段后将自动展开 ${skillId}：${note}`,
  triggerType: {
    battle_start: '开战自动',
    hp_threshold: '血量阈值',
    wave_clear: '清波触发',
    fixed_time: '固定时刻',
  },
  stateKind: {
    groggy: '失衡虚弱',
    vulnerable: '易伤窗口',
    shield: '护盾减伤',
    hazard: '高压机制',
    field: '特殊领域',
    custom: '自定义状态',
  },
  fields: {
    timePlaceholder: 'm:ss 或秒',
    start: '开始',
    end: '结束',
    transitionSec: '转场(秒)',
    label: '名称',
    kind: '条纹类型',
    template: '机制模板',
    customTemplate: '自定义',
    apply: '保存',
    clear: '清除',
    add: '添加条纹',
    remove: '删除',
  },
  validation: {
    invalidTime: '请输入有效时间（分:秒.毫秒 / 秒内帧 00~29）',
    endBeforeStart: '结束时刻必须大于开始时刻',
    outOfRange: (maxTime) => `时刻需在 0:00 — ${maxTime} 范围内`,
  },
  tooltip: {
    phaseRange: (start, end) => `${start} — ${end}`,
    hp: 'HP',
    def: '防御',
    clippedLeft: '左侧已裁剪',
    clippedRight: '右侧已裁剪',
    transitionAt: (time) => `转场 @ ${time}`,
    transitionSpan: (start, end) => `转场 ${start} — ${end}`,
    sourceData: '来源：Boss 数据库 / 确定性数据',
    sourceManual: '来源：手动标定',
  },
}

const EN: BossMechanicsI18nPack = {
  layerToggle: 'Boss Layer',
  layerToggleTitle: 'Toggle Boss phase tint, transition, and special state background layer',
  adjustTransitionsBtn: 'Phase Transitions',
  adjustTransitionsBtnTitle: 'Add, edit, or delete phase transition completion times (synced across sidebar, targeting, and simulation)',
  adjustTransitionsStartBadge: (phaseIndex) => `From P${phaseIndex + 1}`,
  calibrateBtn: 'Calibrate',
  calibrateBtnTitle: 'Manually calibrate Boss special state stripes (Groggy, Shield, Hazard, etc.)',
  popoverTitle: 'Boss Special State Calibration',
  popoverSubtitle: 'Saved per Boss & difficulty for special state stripes; edit phase transitions via Phase Transitions',
  popoverPhaseHint: 'Phase transitions are unified in the active plan',
  popoverOpenTransitionsBtn: 'Phase Transitions',
  close: 'Close',
  resetAll: 'Clear Special States',
  resetConfirm: 'Clear all manual special state calibrations for this Boss and difficulty?',
  noBossHint: 'Select a Boss in the left panel first',
  uncalibratedCount: (n) => `${n} uncalibrated`,
  calibratedCount: (n) => `${n} calibrated`,
  transitionDialog: {
    title: 'Adjust Phase Transitions',
    subtitle: 'Set completion time for entering the next phase (30fps), unified across sidebar, timeline, targeting, and simulation',
    completionNote: 'Note: Enter the completion time of entering the next phase. Casts at frame ≥ completion frame enter the new phase.',
    startingPhase: 'Starting Phase',
    timeLabel: 'MM:SS.mmm / sub-sec frame 00–29',
    frameLabel: 'Sub-sec Frame (00–29)',
    timePlaceholder: '00:30.000 / 00f',
    framePlaceholder: '00–29',
    add: 'Add',
    save: 'Save',
    remove: 'Delete',
    unsetTag: 'Unset',
    setTag: 'Set',
    currentSummary: (time, frame) => `${time} (${frame}F)`,
    rangeHint: (maxTime, totalFrames) => `Range 0:00 — ${maxTime} (0 — ${totalFrames}F)`,
    invalidTime: 'Enter a valid time (MM:SS.mmm / sub-sec frame 00–29)',
    invalidFrame: 'Exact frame must be a non-negative integer',
    outOfRange: (maxTime, totalFrames) => `Must be within 0:00 — ${maxTime} (0 — ${totalFrames}F)`,
    invalidOrder: 'Transitions must be strictly increasing in phase and time',
    transitionStartOutOfRange: (minTime, minFrame, durationFrames) =>
      durationFrames > 0
        ? `Preserving existing ${durationFrames}F transition duration requires completion time ≥ ${minTime} (${minFrame}F) so start stays ≥ 0:00`
        : `Completion time must be after existing transition start (≥ ${minTime} / ${minFrame}F)`,
  },
  sections: {
    phases: 'Phases & Transitions',
    specialStates: 'Special State Stripes',
    addCustomState: 'Add Special State Window',
  },
  phaseBadge: (index) => `P${index + 1}`,
  phaseStartLabel: 'Start Time',
  phaseDurationLabel: 'Transition (s)',
  transitionLabel: (fromIndex, toIndex) => `P${fromIndex + 1} → P${toIndex + 1} Transition`,
  uncalibratedTag: 'Uncalibrated',
  autoDataTag: 'Verified Data',
  estimatedTag: 'Est.',
  manualTag: 'Manual',
  fromDbTag: 'DB Phase',
  missingTimeNote: 'Triggered by HP threshold or wave clear (no fixed time). Enter your run timestamp (e.g. 1:15 or 75).',
  pendingRuleHint: (skillId, note) => `Calibrating this phase auto-expands ${skillId}: ${note}`,
  triggerType: {
    battle_start: 'Battle Start',
    hp_threshold: 'HP Threshold',
    wave_clear: 'Wave Clear',
    fixed_time: 'Fixed Time',
  },
  stateKind: {
    groggy: 'Groggy / Down',
    vulnerable: 'Vulnerable',
    shield: 'Shield / DR',
    hazard: 'Hazard',
    field: 'Field / Aura',
    custom: 'Custom',
  },
  fields: {
    timePlaceholder: 'm:ss or sec',
    start: 'Start',
    end: 'End',
    transitionSec: 'Trans (s)',
    label: 'Label',
    kind: 'Stripe Type',
    template: 'Template',
    customTemplate: 'Custom',
    apply: 'Save',
    clear: 'Clear',
    add: 'Add Stripe',
    remove: 'Remove',
  },
  validation: {
    invalidTime: 'Enter a valid time (MM:SS.mmm / sub-sec frame 00–29)',
    endBeforeStart: 'End time must be after start time',
    outOfRange: (maxTime) => `Time must be within 0:00 — ${maxTime}`,
  },
  tooltip: {
    phaseRange: (start, end) => `${start} — ${end}`,
    hp: 'HP',
    def: 'DEF',
    clippedLeft: 'Clipped left',
    clippedRight: 'Clipped right',
    transitionAt: (time) => `Transition @ ${time}`,
    transitionSpan: (start, end) => `Transition ${start} — ${end}`,
    sourceData: 'Source: Boss DB / verified data',
    sourceManual: 'Source: Manual calibration',
  },
}

const JA: BossMechanicsI18nPack = {
  layerToggle: 'ボス背景',
  layerToggleTitle: 'ボスのフェーズ背景色・移行・特殊状態ストライプを表示/非表示',
  adjustTransitionsBtn: '移行調整',
  adjustTransitionsBtnTitle: '次フェーズ移行完了時刻を追加・変更・削除（左パネル・ターゲット選択・計算と同期）',
  adjustTransitionsStartBadge: (phaseIndex) => `P${phaseIndex + 1}〜`,
  calibrateBtn: '較正',
  calibrateBtnTitle: 'ボスの特殊状態ストライプ（グロッキー・シールド等）を手動較正',
  popoverTitle: 'ボス特殊状態の較正',
  popoverSubtitle: '特殊状態ストライプをボス＋難易度ごとに保存。フェーズ移行は「移行調整」で編集します',
  popoverPhaseHint: 'フェーズ移行は編成データに統一されています',
  popoverOpenTransitionsBtn: '移行調整',
  close: '閉じる',
  resetAll: '特殊状態をリセット',
  resetConfirm: '現在のボスと難易度の特殊状態較正をすべて削除しますか？',
  noBossHint: '先に左パネルでボスを選択してください',
  uncalibratedCount: (n) => `未較正 ${n}件`,
  calibratedCount: (n) => `較正済 ${n}件`,
  transitionDialog: {
    title: 'フェーズ移行時刻の調整',
    subtitle: '次フェーズへ移行完了する時刻（30fps）を設定。左パネル・タイムライン・選択・計算と同期します',
    completionNote: '注意：次フェーズへの移行完了時刻を入力します。完了フレーム以降（フレーム ≥ 完了フレーム）が新フェーズです。',
    startingPhase: '開始フェーズ',
    timeLabel: '分:秒.ミリ秒 / 秒内フレーム 00〜29',
    frameLabel: '秒内フレーム (00〜29)',
    timePlaceholder: '00:30.000 / 00f',
    framePlaceholder: '00〜29',
    add: '追加',
    save: '保存',
    remove: '削除',
    unsetTag: '未設定',
    setTag: '設定済',
    currentSummary: (time, frame) => `${time} (${frame}F)`,
    rangeHint: (maxTime, totalFrames) => `範囲 0:00 — ${maxTime}（0 — ${totalFrames}F）`,
    invalidTime: '有効な時刻を入力してください（分:秒.ミリ秒 / 秒内フレーム 00〜29）',
    invalidFrame: 'フレームは0以上の整数で入力してください',
    outOfRange: (maxTime, totalFrames) => `0:00 — ${maxTime}（0 — ${totalFrames}F）の範囲で入力してください`,
    invalidOrder: '移行時刻はフェーズ順に厳密に増加させてください',
    transitionStartOutOfRange: (minTime, minFrame, durationFrames) =>
      durationFrames > 0
        ? `既存の移行時間 ${durationFrames}F を維持するため、完了時刻は ${minTime}（${minFrame}F）以上にしてください`
        : `完了時刻は既存の移行開始時刻より後（${minTime} / ${minFrame}F 以上）にしてください`,
  },
  sections: {
    phases: 'フェーズと移行',
    specialStates: '特殊状態ストライプ',
    addCustomState: '特殊状態ウィンドウを追加',
  },
  phaseBadge: (index) => `P${index + 1}`,
  phaseStartLabel: '開始時刻',
  phaseDurationLabel: '移行時間(秒)',
  transitionLabel: (fromIndex, toIndex) => `P${fromIndex + 1} → P${toIndex + 1} 移行`,
  uncalibratedTag: '未較正',
  autoDataTag: '確定データ',
  estimatedTag: '予定',
  manualTag: '手動較正',
  fromDbTag: 'DBフェーズ',
  missingTimeNote: 'HP割合やウェーブ撃破で移行するため固定時刻はありません。実戦の移行時刻（例: 1:15 や 75）を入力してください。',
  pendingRuleHint: (skillId, note) => `このフェーズを較正すると ${skillId} を自動展開します：${note}`,
  triggerType: {
    battle_start: '開幕自動',
    hp_threshold: 'HP閾値',
    wave_clear: 'ウェーブ撃破',
    fixed_time: '固定時刻',
  },
  stateKind: {
    groggy: 'グロッキー',
    vulnerable: '弱体・露出',
    shield: 'シールド・軽減',
    hazard: '危険ギミック',
    field: '特殊領域',
    custom: 'カスタム',
  },
  fields: {
    timePlaceholder: 'm:ss または秒',
    start: '開始',
    end: '終了',
    transitionSec: '移行(秒)',
    label: '名称',
    kind: 'ストライプ種別',
    template: 'テンプレート',
    customTemplate: 'カスタム',
    apply: '保存',
    clear: 'クリア',
    add: '追加',
    remove: '削除',
  },
  validation: {
    invalidTime: '有効な時刻を入力してください（分:秒.ミリ秒 / 秒内フレーム 00〜29）',
    endBeforeStart: '終了時刻は開始時刻より後にしてください',
    outOfRange: (maxTime) => `0:00 — ${maxTime} の範囲で入力してください`,
  },
  tooltip: {
    phaseRange: (start, end) => `${start} — ${end}`,
    hp: 'HP',
    def: '防御',
    clippedLeft: '左側クリップ済',
    clippedRight: '右側クリップ済',
    transitionAt: (time) => `移行 @ ${time}`,
    transitionSpan: (start, end) => `移行 ${start} — ${end}`,
    sourceData: '出典: ボスDB / 確定データ',
    sourceManual: '出典: 手動較正',
  },
}

const PACKS: Record<SupportedLocale, BossMechanicsI18nPack> = {
  zh: ZH,
  en: EN,
  ja: JA,
}

export function getBossMechanicsI18n(locale: SupportedLocale): BossMechanicsI18nPack {
  return PACKS[locale] ?? ZH
}
