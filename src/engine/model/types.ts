/**
 * Engine 层核心类型定义
 *
 * 遵循 SDD v4.0 契约，所有类型不含 UI 属性。
 * 引擎是纯 TS 沙盒，零 React / Zustand 依赖。
 */

import type { SkillRef, SummonKind, EffectAuditAction, TriggerSource, TriggerEvidence } from '../../domain/types'
import type { NsSchedulingConfig, NsSchedulingEligibility } from '../../domain/rules/nsSchedulingRules'
import type { DamageConfig, DamageEstimate } from '../../domain/damage'
import type { CrabConfig, CrabPart } from '../../domain/oilCrab'
import type {
  AutoTargetSwitchPoint,
  PerCastTargetOverride,
  PhaseTransitionEvent,
  SkillInteractionKind,
  StudentPhaseDefaultFocusMap,
  TargetGroupEntry,
} from '../../domain/multiTarget'
export type { NsSchedulingConfig } from '../../domain/rules/nsSchedulingRules'

// 领域层下沉类型的 re-export，保持引擎侧既有 import 不破。
export type {
  SkillRef,
  SummonKind,
  TriggerSource,
  TriggerEvidence,
  ManualTriggerReason,
} from '../../domain/types'

// ═══════════════════════════════════════════════════
// 1. 意图 (Intent) — 唯一事实来源
// ═══════════════════════════════════════════════════

export interface Intent {
  /** 唯一标识，支持增删改查 */
  id: string
  /** 触发帧 */
  frame: number
  /** 意图类型 */
  type: 'EX_CAST' | 'NS_TRIGGER' | 'SS_TRIGGER' | 'CC_APPLY'
  /** 释放学生 ID */
  issuerId: number
  /** 目标学生 ID 列表；-1 = Boss */
  targetIds: number[]
  /** 油桶蟹（bossId=14）单次技能显式指定的受击部位；省略时沿用自动切换规则。 */
  crabTarget?: CrabPart
  /** 通用有序未合并目标分组（v8+）。 */
  targetGroups?: TargetGroupEntry[]
  /** 目标交互类别。 */
  targetInteraction?: SkillInteractionKind
  /** 未能唯一解析目标时的待指定状态。 */
  targetSelectionStatus?: 'resolved' | 'pending_selection'
  /** 晴奈（正月）EX 逐发爆炸波及的展开目标序号（5 发）。 */
  shotSplashIndices?: number[][]
  /** 已在场召唤物的稳定实例 ID。 */
  targetSummonIds?: string[]
  /** 可跨分享码复现的召唤物逻辑引用。 */
  targetSummonRefs?: Array<{ summonId: number; sourceEventId: string; spawnIndex: number }>
  /** 优先级 (CC > User_EX > System_NS) */
  priority: number
  /** 具体技能；旧轴码省略时按 type 推导。 */
  skillRef?: SkillRef
  /** automatic 仅用于具有结构化 TriggerSpec 的确定性技能。 */
  triggerSource?: TriggerSource
  /** v3+ 的完整触发事实；缺失时由 triggerSource 迁移。 */
  trigger?: TriggerEvidence
}

// ═══════════════════════════════════════════════════
// 2. 战斗环境
// ═══════════════════════════════════════════════════

export interface BattleEnv {
  damage?: DamageConfig
  oilCrab?: CrabConfig
  multiTarget?: {
    startingPhaseIndex: number
    phaseTransitions: readonly PhaseTransitionEvent[]
    phaseDefaultFocus: Readonly<Record<number, string>>
    studentPhaseDefaultFocus?: StudentPhaseDefaultFocusMap
    autoTargetSwitches?: readonly AutoTargetSwitchPoint[]
    perCastOverrides: readonly PerCastTargetOverride[]
  }
  /** Boss ID (0=无Boss, 仅模拟我方) */
  bossId: number
  /** 难度等级 (1-5 对应 Normal→Torment) */
  difficulty: number
  /** Boss 护甲类型 */
  armorType: string
  /** 地形 (0=Street, 1=Outdoor, 2=Indoor) */
  terrain: number
  /** 最大帧数 (默认 5400 = 3分钟) */
  maxFrame: number
}

export interface Formation {
  /** 模式：normal(4+2) / total_assault(6+4) */
  mode: 'normal' | 'total_assault'
  /** 学生 ID 数组（null = 空位），按 slotIndex 排列 */
  slots: (number | null)[]
  /** 全队列发牌顺序 (学生 slotIndex 数组) */
  deckOrder?: number[]
  /** 各槽位 EX 技能等级 (1-5)，按 slotIndex 排列 */
  skillLevels?: number[]
  /** 公共技能等级 (1-10)，按 slotIndex 排列。 */
  publicSkillLevels?: number[]
  /** 被动/额外被动等级 (1-10)，按 slotIndex 排列。 */
  passiveSkillLevels?: number[]
  /** 学生当前星级，按 slotIndex 排列。 */
  starLevels?: number[]
  /** 专武等级；0=未解锁，1-4=专武星级，按 slotIndex 排列。 */
  uniqueWeaponLevels?: number[]
  /** 爱用品状态；0=未装备，1=T1，2=T2，按 slotIndex 排列，缺失默认 1。 */
  gearLevels?: number[]
}

// ═══════════════════════════════════════════════════
// 3. 动作记录 (纯逻辑，无 UI 属性)
// ═══════════════════════════════════════════════════

export type ActionType = 'AA' | 'NS' | 'SS' | 'EX' | 'RELOAD' | 'MOVE' | 'CC' | 'PHASE'

export interface ActionRecord {
  recordId: string
  studentId: number
  slotIndex: number
  actionType: ActionType
  inForm?: boolean
  startFrame: number
  /** 首个效果生效帧 */
  effectFrame?: number
  endFrame: number
  /** 是否被 EX/CC 中途打断 */
  wasInterrupted: boolean
  /** 是否来自人工校准 */
  isManualOverride: boolean
  /** 打断该动作的帧（被中断时填写） */
  interruptedAt?: number
  sourceEventId?: string
  /** Snapshot of the accepted cast's explicit targets, for linked triggers. */
  targetIds?: number[]
  /** Snapshot of the accepted cast's explicit Oil Crab target part, for linked triggers. */
  crabTarget?: CrabPart
  ownerId?: number
  skillRef?: SkillRef
  plannedEndFrame?: number
  status?: 'running' | 'completed' | 'interrupted'
  nsScheduleId?: string
  triggerFrame?: number
}

export interface ActionEvent {
  frame: number
  actionId: string
  studentId: number
  slotIndex: number
  type: 'started' | 'effect_applied' | 'completed' | 'interrupted' | 'control_updated'
  reason?: string
  effectIndex?: number
  targetIds?: Array<number | string>
  ammoBefore: number
  ammoAfter: number
  attackCountBefore: number
  attackCountAfter: number
}

export interface SchedulingDiagnostic {
  studentId: number
  code: string
  path: string
  message: string
  frame?: number
  actionId?: string
}

export interface NsScheduleRecord {
  id: string
  studentId: number
  slotIndex: number
  skillRef: SkillRef
  triggerFrame: number
  triggerActionIds?: string[]
  targetIds?: number[]
  castFrame?: number
  actionId?: string
  status: 'waiting' | 'executed' | 'rejected' | 'interrupted'
  waits: Array<{ startFrame: number; endFrame?: number; reason: 'action' | 'control' }>
  message?: string
}

export interface NsSchedulingResult {
  config?: NsSchedulingConfig
  slots: Array<NsSchedulingEligibility & { studentId: number; slotIndex: number; mode: 'manual' | 'automatic'; requestedMode: 'manual' | 'automatic' }>
  records: NsScheduleRecord[]
}

// ═══════════════════════════════════════════════════
// 4. 引擎推演结果
// ═══════════════════════════════════════════════════

export interface SimulationError {
  frame: number
  issuerId: number
  message: string
  type: 'COST_EXCEEDED' | 'OUT_OF_WINDOW' | 'COOLDOWN' | 'INVALID_TARGET' | 'INVALID_CONDITION' | 'INVALID_TRIGGER'
}

export interface EffectAuditRecord {
  /** Groups the scheduled effects emitted by one automatic passive activation. */
  sourceEventId?: string
  /** 引擎分配的施放实例，不使用可能重复的外部事件 ID 作取消键。 */
  actionId?: string
  frame: number
  issuerId: number
  targetIds: Array<number | string>
  skillRef: SkillRef
  effectIndex: number
  effectType: string
  action: EffectAuditAction
  detail?: string
  /** Stable runtime effect instance, used to reconstruct its visible lifetime. */
  effectId?: number
  stat?: string
  value?: number
  /** CostChange interpretation. BaseAmount is additive; Coefficient uses 1/10000 units. */
  valueType?: 'BaseAmount' | 'Coefficient'
  /** Remaining/initial uses for an auditable CostChange instance. */
  uses?: number
  /** Natural end frame; omitted means active until removed or battle end. */
  expiresAt?: number
  /** 召唤物的稳定身份；用于在任意帧还原可选目标。 */
  summon?: Pick<SummonInstance, 'instanceId' | 'summonId' | 'kind' | 'ownerId' | 'spawnFrame' | 'spawnIndex' | 'expiresAt'>
}

export interface EffectLedgerEntry {
  actionId?: string
  /** 稳定施放 ID（AA 为 aa_{studentId}_f{frame}，技能为对应 intent.id），用于逐次目标覆盖绑定。 */
  castId?: string
  effectIndex?: number
  damage?: DamageEstimate
  /** 多部位 Boss（如油桶蟹）受击部位。 */
  crabPart?: CrabPart
  /** 通用多目标目录对象 ID（释放时锁定）。 */
  targetCatalogId?: string
  /** 通用多目标目录显示名称。 */
  targetCatalogName?: string
  /** 共享血池 ID（如 KAITEN P1 五色回转者共享血池）。 */
  sharedHpPoolId?: string
  /** 伤害归属类别：本体直伤 / 共享血池 / 非本体（分身、小怪、柱、装置等）。 */
  targetContributionRole?: 'boss_body' | 'shared_hp_pool' | 'non_body'
  /** 释放时锁定的阶段索引（0-based）。 */
  lockedPhaseIndex?: number
  /** 整次施放中的命中序号（0-based）。 */
  hitOrder?: number
  /** 已确认伤害传递的接收目标 ID（如引导装置 → 气垫船）。 */
  transferredToTargetId?: string
  /** 已确认传递至接收目标的期望伤害（与直伤分列）。 */
  transferredExpected?: number
  /** 面板缺失或待指定导致无法计入确定总伤的原因。 */
  damageIncompleteReason?: string
  /** 区分技能账本项与前锋普攻账本项；未填默认 'skill'。 */
  sourceKind?: 'skill' | 'normal_attack'
  /** 区分直击与独立爆炸溅射（如晴奈正月 EX）。 */
  damageSubKind?: 'direct' | 'splash'
  frame: number
  issuerId: number
  targetId: number | string
  skillRef: SkillRef
  effectType: 'Damage' | 'Heal' | 'Regen' | 'DamageDebuff'
  /** 原始倍率/数值；不会在没有敌方数值模型时伪造最终 HP。 */
  value: number
  hits: number
  detail?: string
}

/** 独立的召唤物实例；同一实例可拥有多条 HP/ATK/HEAL 属性记录。 */
export interface SummonInstance {
  instanceId: string
  summonId: number
  kind: SummonKind
  ownerId: number
  sourceEventId: string
  sourceSkillRef: SkillRef
  spawnFrame: number
  /** 同一源事件生成的实例序号，从 0 开始。 */
  spawnIndex: number
  expiresAt?: number
  /** 来自所有同组 Summon Effect 的属性快照。 */
  stats: Record<string, number>
  active: boolean
}

export interface CardStateSnapshot {
  /** Card owner in formation slot space; copied cards keep their owner. */
  slotIndex: number
  studentId: number
  /** Current card face (base, transformed, fixed sequence, or copied source state). */
  skillRef: SkillRef
  copiedFromSlot?: number
  pinned: boolean
  /** Auditable compact state labels such as water/energy/rapid-fire count. */
  labels: string[]
}

export interface CardOrderSnapshot {
  /** Successful EX cards consumed; retained for v1 UI compatibility. */
  left: number
  size: number
  /** Normalized complete initial deck (slotIndex[]). */
  deck: number[]
  /** Actual cards currently available. */
  hand: CardStateSnapshot[]
  /** Top-to-bottom draw queue. */
  drawPile: CardStateSnapshot[]
}

export interface SimulationResult {
  /** 最大帧数 */
  maxFrame: number
  /** 当前编队的 Cost 上限（已乘 COST_SCALE）。 */
  maxCost: number
  /** 每帧 Cost 快照 (index = frame) */
  costHistory: number[]
  /** 纯逻辑动作记录 */
  actionLogs: ActionRecord[]
  actionEvents: ActionEvent[]
  schedulingDiagnostics: SchedulingDiagnostic[]
  nsScheduling: NsSchedulingResult
  /** 错误/警告列表 */
  errors: SimulationError[]
  /** 学生技能效果的可审计执行记录。 */
  effectAudit: EffectAuditRecord[]
  /** 伤害、治疗、持续效果的逐次账本。 */
  effectLedger: EffectLedgerEntry[]
  /** 开启伤害估算时的在编前锋逐发普攻实时伤害账本（独立于 effectLedger，不污染动作门禁）。 */
  normalAttackLedger?: EffectLedgerEntry[]
  /** Deterministic hand and draw-pile state. */
  window?: CardOrderSnapshot
  /** slotIndex → 可恢复的运行时状态 (用于增量推演) */
  finalRuntimes: Map<number, StudentRuntimeState>
  /** 推演结束时仍在场的召唤物实例。 */
  finalSummons: SummonInstance[]
}

// ═══════════════════════════════════════════════════
// 5. 运行时状态 (Engine 内部)
// ═══════════════════════════════════════════════════

export const StudentState = {
  IDLE: 'IDLE',
  AA: 'AA',
  NS: 'NS',
  SS_CAST: 'SS_CAST',
  EX: 'EX',
  RELOAD: 'RELOAD',
  CC: 'CC',
  PHASE_TRANSITION: 'PHASE_TRANSITION',
} as const
export type StudentState = (typeof StudentState)[keyof typeof StudentState]

export interface StudentRuntimeState {
  slotIndex: number
  studentId: number
  currentState: StudentState
  previousState: StudentState
  attackCount: number
  ammoRemaining: number
  currentActionStartFrame: number
  currentActionEndFrame: number
  currentShotIndex: number
  queuedEx: { startFrame: number; duration: number }[]
  controlledUntil: number
  phaseTransitionUntil: number
  nsTriggered: boolean
  /** Special / Accumulation 等状态标签 → 层数。 */
  specialStacks: Record<string, number>
  /** 当前护盾值（仅学生技能层面，不引入 Boss 数值）。 */
  shield: number
  /** 当前召唤物数量（按 SummonId 计数）。 */
  summons: Record<string, number>
}

// ═══════════════════════════════════════════════════
// 6. 人工校准表
// ═══════════════════════════════════════════════════

export interface CalibrationEntry {
  /** 学生 slotIndex */
  charIdx: number
  /** 技能类型 */
  skill: 'NS' | 'SS'
  /** 第几次触发 (1-based) */
  occurrence: number
  /** 偏移帧数 (+N=延迟N帧, -N=提前N帧) */
  offset: number
}

// ═══════════════════════════════════════════════════
// 7. UI ViewModel (Store 衍生数据)
// ═══════════════════════════════════════════════════

export interface TimelineBlock extends ActionRecord {
  /** 映射为 UI 渲染颜色 */
  uiColor: string
  /** 轨道序号 */
  uiTrackIndex: number
  /** 视觉打断截断效果 */
  isVisuallyCut: boolean
}

// ═══════════════════════════════════════════════════
// 8. 分享码结构
// ═══════════════════════════════════════════════════

export interface ShareCodePayload {
  ver: string
  env: [number, number, number, number]     // [bossId, difficulty, armorIdx, terrain]
  form: (number | null)[]                    // slot → studentId
  init?: number[]                            // 全队列发牌顺序 (slotIndex[])
  tl: string[]                               // 轴本体: "900 0 [0]" = "帧 casterIdx [targetIds]"
  cfg?: {
    override: CalibrationEntry[]
  }
}

/** v2 轴码事件，所有字段均为用户录入的事实。 */
export interface ShareCodeEventV2 {
  frame: number
  casterSlot: number
  targetSlots: number[]
  /** 油桶蟹（bossId=14）单次事件显式指定的受击部位；省略时沿用自动切换规则。 */
  crabTarget?: CrabPart
  skillRef: SkillRef
  triggerSource: TriggerSource
}

export interface ShareCodePayloadV2 {
  ver: '2.0.0'
  env: [number, number, number, number]
  form: (number | null)[]
  init?: number[]
  events: ShareCodeEventV2[]
  cfg?: { override: CalibrationEntry[] }
}

export interface ShareCodeEventV3 extends ShareCodeEventV2 {
  trigger: TriggerEvidence
}

export interface ShareCodePayloadV3 {
  ver: '3.0.0'
  env: [number, number, number, number]
  form: (number | null)[]
  init?: number[]
  events: ShareCodeEventV3[]
  /** [星级, 专武等级]，按 slotIndex 对齐；旧 v3 分享码可省略。 */
  ranks?: Array<[number, number] | null>
  cfg?: { override: CalibrationEntry[] }
}
