import { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import type { DragEvent } from 'react'
import type { StudentLane, SkillBlock } from '../../types/timeline'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useThemeStore } from '../../stores/useThemeStore'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { inferSkillInteractions, resolvePhaseAtFrame, resolveSkillMaxTotalHits, validateTargetGroups, type SkillActionKind } from '../../domain/multiTarget'
import { resolveSkill } from '../../engine/system/SkillResolver'
import { formatTargetGroupsSummary } from '../boss-panel/multiTargetGroupUtils'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import {
  evaluateOilCrabTargetState,
  formatOilCrabTargetLabel,
  getSkillCrabTarget,
  skillTargetsEnemy,
  skillTypeToCrabAction,
} from '../boss-panel/oilCrabTargetModel'
import { DRAG_SKILL_KEY } from '../skill-panel/SkillAddForm'
import { SkillIcon } from '../skill-panel/SkillIcon'
import { StudentAvatar } from '../student-panel/StudentAvatar'
import { studentSkillStyles, getStudentHue } from '../../utils/studentColors'
import { nsSkillFor } from '../../domain/student'
import {
  computeCostSimulation,
  canAffordSkillAtFrame,
  costAtFrame,
  costFramesFromResult,
  effectiveSkillCostAtFrame,
  skillBaseCost,
  COST_SCALE,
} from '../../utils/costCalc'
import type { CostFrame } from '../../utils/costCalc'
import { CalibrationMenu } from './CalibrationMenu'
import { useI18n } from '../../i18n'
import { SkillEventEditor } from './SkillEventEditor'
import { buildAutoNsLaneBlocks } from './triggerTrackModel'

/** 用于内部拖拽移动的 dataTransfer 键名 */
const DRAG_MOVE_KEY = 'tl-skill-move'

interface TimelineLaneProps {
  lane: StudentLane
  pxPerFrame: number
  isCollapsed?: boolean
  onToggleCollapse?: () => void
  highlightedFrame?: number | null
}

const LANE_HEIGHT = 48

/** 技能类型 → 透明度倍率（NS/SS 比 EX 更淡） */
const TYPE_OPACITY: Record<SkillBlock['type'], number> = {
  ex: 1,
  ns: 0.52,
  ss: 0.45,
}

/** 技能类型 → 视觉高度（NS/SS 比 EX 更窄） */
const TYPE_HEIGHT: Record<SkillBlock['type'], number> = {
  ex: 22,
  ns: 14,
  ss: 13,
}

/** 从 SkillBlock + Student 提取 Effects 数组 */
function getEffects(skill: SkillBlock, student: NonNullable<StudentLane['student']>, gearLevel = 1) {
  if (skill.type === 'ex') return student.Skills.E.Effects
  if (skill.type === 'ns') return nsSkillFor(student, gearLevel)?.Effects ?? []
  return student.Skills.EP.Effects
}

/** 判断技能是否含伤害效果 */
function isDamageSkill(skill: SkillBlock, student: NonNullable<StudentLane['student']>, gearLevel = 1): boolean {
  return getEffects(skill, student, gearLevel).some((ef) => ef.Type === 'Damage')
}

const AFTER_EFFECT_MAX_FRAMES = 600 // 后效最长显示 20 秒

/** 技能时间区间 */
interface SkillRange { start: number; end: number }

/** 找到第一个不重叠的帧 —— 反复推进直到没有冲突 */
function snapToNonOverlap(
  ranges: SkillRange[],
  proposedFrame: number,
  footprint: number,
): number {
  let frame = proposedFrame
  let changed = true
  while (changed) {
    changed = false
    for (const r of ranges) {
      // 区间重叠判定：[frame, frame+footprint) 与 [r.start, r.end) 有交集
      if (frame < r.end && frame + footprint > r.start) {
        frame = r.end
        changed = true
      }
    }
  }
  return frame
}

/** 智能磁吸：若目标帧在 Cost 整数节点 ±30 帧范围内，吸附到该节点 */
function snapToCostNode(
  frame: number,
  costTimeline: CostFrame[],
  maxCost: number,
): number {
  const snapRange = 30 // 吸附半径 (1秒)
  let bestFrame = frame
  let bestDist = snapRange + 1

  for (let c = 1; c <= maxCost; c++) {
    // 找到 Cost 从 <c 跨越到 ≥c 的关键帧
    const threshold = c * COST_SCALE
    let lo = 0
    let hi = costTimeline.length - 1
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (costTimeline[mid].cost < threshold) lo = mid
      else hi = mid - 1
    }
    const keyFrame = Math.min(lo + 1, costTimeline.length - 1)
    const nodeFrame = costTimeline[keyFrame]?.frame ?? 0

    const dist = Math.abs(nodeFrame - frame)
    if (dist < bestDist) {
      bestDist = dist
      bestFrame = nodeFrame
    }
  }

  return bestDist <= snapRange ? bestFrame : frame
}

/** 技能块三段数据 */
interface SkillSegments {
  /** 前摇帧数（动画开始 → 首个效果生效） */
  preCast: number
  /** 生效帧数（首个效果生效 → 动画结束） */
  active: number
  /** 后效帧数（从效果生效起算的总持续时间，0 表示无后效） */
  afterEffect: number
}

/**
 * 将毫秒转换为帧（30fps）
 */
function msToFrames(ms: number): number {
  if (ms <= 0) return 0
  return Math.round(ms * 30 / 1000)
}

/** 从 SkillBlock + Student 推导三段式展示参数 */
function getSkillSegments(skill: SkillBlock, student: NonNullable<StudentLane['student']>, gearLevel = 1): SkillSegments {
  let animDuration = 60

  if (skill.type === 'ex') {
    animDuration = skill.skillDuration ?? student.Skills.E.Duration
  } else if (skill.type === 'ns') {
    animDuration = nsSkillFor(student, gearLevel)?.Duration || 60
  }

  const effects = getEffects(skill, student, gearLevel)

  // ── 前摇：取最早生效帧 ──
  const applyFrames = effects
    .map((ef) => ef.ApplyFrame)
    .filter((f): f is number => f != null)
  const preCast = applyFrames.length > 0
    ? Math.min(...applyFrames)
    : Math.floor(animDuration / 2)

  // ── 生效 = 动画剩余帧 ──
  const active = Math.max(0, animDuration - preCast)

  // ── 后效：从 ApplyFrame 起算，取所有持续效果的最大帧数 ──
  let maxPersistFrames = 0
  for (const ef of effects) {
    let persistMs = 0

    if (ef.Duration != null && ef.Duration > 0) {
      // Regen / Shield / Summon / DamageDebuff / Buff
      persistMs = ef.Duration
    } else if (ef.Type === 'CrowdControl' && ef.Scale && ef.Scale.length > 0) {
      // CrowdControl 持续时间在 Scale 末位
      persistMs = ef.Scale[ef.Scale.length - 1]
    } else if (ef.Type === 'Special' && ef.Channel != null && ef.Channel > 0) {
      persistMs = ef.Channel
    }

    if (persistMs > 0) {
      const persistFrames = msToFrames(persistMs)
      if (persistFrames > maxPersistFrames) {
        maxPersistFrames = persistFrames
      }
    }
  }

  // 后效从 ApplyFrame 开始，持续 maxPersistFrames 帧
  const afterEffect = Math.min(maxPersistFrames, AFTER_EFFECT_MAX_FRAMES)

  return { preCast, active, afterEffect }
}

/** 计算技能块的行号（总宽度 = preCast + max(active, afterEffect)） */
function computeSkillRows(
  skills: SkillBlock[],
  getSegs: (skill: SkillBlock) => SkillSegments
): number[] {
  const rows: number[] = []
  const rowEndFrames: number[] = []

  for (const skill of skills) {
    const start = skill.startFrame
    const segs = getSegs(skill)
    const end = start + segs.preCast + Math.max(segs.active, segs.afterEffect)

    let row = 0
    while (row < rowEndFrames.length && rowEndFrames[row] > start) {
      row++
    }
    rows.push(row)
    rowEndFrames[row] = end
  }

  return rows
}

export function TimelineLane({ lane, pxPerFrame, isCollapsed, onToggleCollapse, highlightedFrame }: TimelineLaneProps) {
  const { locale, t } = useI18n()
  const oilCrabCopy = useMemo(() => getOilCrabI18n(locale), [locale])
  const selectedBossId = useBossStore((s) => s.selectedBossId)
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
  const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID
  const mtConfig = useMultiTargetStore((s) => s.config)
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)
  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return isOilCrab ? getOilCrabConfig(selectedDifficulty) : null
  }, [isOilCrab, selectedDifficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])
  // 订阅主题以触发 studentSkillStyles 重算
  const resolved = useThemeStore((s) => s.resolved)
  const { student, studentId, skills, slotIndex } = lane
  const gearLevel = useSquadStore((s) => s.config.slots[slotIndex]?.gearLevel ?? 1)
  const addSkillBlock = useTimelineStore((s) => s.addSkillBlock)
  const moveSkillBlock = useTimelineStore((s) => s.moveSkillBlock)
  const removeSkillBlock = useTimelineStore((s) => s.removeSkillBlock)
  const updateSkillBlock = useTimelineStore((s) => s.updateSkillBlock)
  const allLanes = useTimelineStore((s) => s.lanes)
  const squadMode = useSquadStore((s) => s.config.mode)
  const squadSlots = useSquadStore((s) => s.config.slots)
  const deckOrder = useSquadStore((s) => s.deckOrder)
  const simulation = useSimulationStore((s) => s.result)
  const simComputing = useSimulationStore((s) => s.computing)
  const costTimeline = useMemo(() => costFramesFromResult(simulation), [simulation])
  const autoNsBlocks = useMemo(() => {
    if (!student || simComputing) return []
    return buildAutoNsLaneBlocks({
      student,
      slotIndex,
      gearLevel,
      skills,
      simulation,
    })
  }, [student, slotIndex, gearLevel, skills, simulation, simComputing])
  const [dragOverFrame, setDragOverFrame] = useState<number | null>(null)
  const [dropNotice, setDropNotice] = useState<string | null>(null)
  const dropNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showDropNotice = useCallback((msg: string) => {
    setDropNotice(msg)
    if (dropNoticeTimerRef.current) clearTimeout(dropNoticeTimerRef.current)
    dropNoticeTimerRef.current = setTimeout(() => setDropNotice(null), 4500)
  }, [])
  useEffect(() => () => {
    if (dropNoticeTimerRef.current) clearTimeout(dropNoticeTimerRef.current)
  }, [])
  const [calibrationTarget, setCalibrationTarget] = useState<{ skillIndex: number; x: number; y: number } | null>(null)
  const [editingSkillIndex, setEditingSkillIndex] = useState<number | null>(null)
  const calibRef = useRef<{ skillIndex: number; startMouseX: number; startOffset: number } | null>(null)

  const frameFromEvent = useCallback((e: DragEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const offsetX = e.clientX - rect.left + e.currentTarget.scrollLeft
    return Math.max(0, Math.round(offsetX / pxPerFrame))
  }, [pxPerFrame])

  // 计算技能行（重叠时自动错开，含后效段）
  const skillRows = useMemo(() => {
    if (!student) return []
    return computeSkillRows(skills, (skill) => getSkillSegments(skill, student, gearLevel))
  }, [skills, student, gearLevel])

  // 计算需要的总行数（决定垂直分散范围）
  const totalRows = useMemo(() => {
    if (skillRows.length === 0) return 1
    return Math.max(...skillRows) + 1
  }, [skillRows])

  // 规则2：全局其他轨道 EX 起始帧集合
  const globalExFrames = useMemo(() => {
    const set = new Set<number>()
    for (const l of allLanes) {
      if (l.slotIndex === slotIndex) continue
      for (const s of l.skills) {
        if (s.type === 'ex') set.add(s.startFrame)
      }
    }
    return set
  }, [allLanes, slotIndex])

  // ── 从技能面板拖入 / 内部移动 ──
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOverFrame(null)

    // 计算技能足迹（仅动画帧，不含后效）
    const getFootprint = (s: SkillBlock) => {
      const segs = getSkillSegments(s, student!, gearLevel)
      return segs.preCast + segs.active
    }

    // 构建当前轨道已有技能区间
    const buildRanges = (excludeIndex?: number): SkillRange[] =>
      skills
        .map((s, i) => {
          if (i === excludeIndex) return null
          return { start: s.startFrame, end: s.startFrame + getFootprint(s) }
        })
        .filter((r): r is SkillRange => r !== null)

    // ── 内部拖拽移动 ──
    const moveData = e.dataTransfer.getData(DRAG_MOVE_KEY)
    if (moveData) {
      const { skillIndex, fromSlotIndex } = JSON.parse(moveData)
      const moved = skills[skillIndex]
      const ranges = buildRanges(skillIndex)
      const footprint = getFootprint(moved)
      let frame = snapToNonOverlap(ranges, frameFromEvent(e), footprint)
      let costTimelineRef: CostFrame[] = costTimeline
      let maxCostRef = (simulation?.maxCost ?? (squadMode === 'normal' ? 10 : 20) * COST_SCALE) / COST_SCALE

      if (moved.type === 'ex') {
        // 排除自身后重新计算 Cost（避免被拖卡自己的扣减拦住前移）
        const lanesWithoutSelf = allLanes.map(l => {
          if (l.slotIndex !== slotIndex) return l
          return { ...l, skills: l.skills.filter((_, i) => i !== skillIndex) }
        })
        const costSimulationRef = computeCostSimulation(lanesWithoutSelf, squadMode, squadSlots, deckOrder)
        costTimelineRef = costFramesFromResult(costSimulationRef)
        maxCostRef = costSimulationRef.maxCost / COST_SCALE
        const exLevel = useSquadStore.getState().config.slots[slotIndex]?.exLevel ?? 5
        const baseCost = moved.skillCost ?? skillBaseCost(student!, moved.skillRef ?? { kind: 'ex' }, exLevel)
        while (frame <= 5400) {
          while (globalExFrames.has(frame)) frame++
          const requiredCost = effectiveSkillCostAtFrame(
            costSimulationRef,
            moved.studentId,
            frame,
            baseCost,
          ) * COST_SCALE
          if (frame > 5400 || canAffordSkillAtFrame(costSimulationRef, moved.studentId, frame, requiredCost)) break
          frame++
        }
        if (frame > 5400) return
      }

      // 智能磁吸 → Cost 整数节点
      frame = snapToCostNode(frame, costTimelineRef, maxCostRef)

      moveSkillBlock(fromSlotIndex, skillIndex, slotIndex, frame)
      const destIndex = fromSlotIndex === slotIndex ? skillIndex : skills.length
      if (selectedBossId > 0 && !isOilCrab && moved.targetGroups && moved.targetGroups.length > 0) {
        const destPhase = resolvePhaseAtFrame(
          mtConfig.startingPhaseIndex,
          mtConfig.phaseTransitions,
          frame,
        )
        const actionKind: SkillActionKind = moved.type === 'ex' ? 'EX' : moved.type === 'ns' ? 'NS' : 'SS'
        const movedRef = moved.skillRef ?? { kind: moved.type === 'ex' ? 'ex' as const : moved.type === 'ns' ? 'public' as const : 'extra_passive' as const }
        const movedMaxHits = resolveSkillMaxTotalHits(student, movedRef)
        const movedEffects = student ? resolveSkill(student, movedRef)?.effects : undefined
        const check = validateTargetGroups(
          selectedBossId,
          selectedDifficulty,
          destPhase,
          moved.targetGroups,
          {
            action: actionKind,
            interaction: moved.targetInteraction ?? 'attack',
            ...(movedEffects ? { interactions: inferSkillInteractions(movedEffects) } : {}),
            maxTotalHits: movedMaxHits,
          },
        )
        if (!check.valid) {
          updateSkillBlock(slotIndex, destIndex, {
            targetGroups: undefined,
            shotSplashIndices: undefined,
            targetSelectionStatus: 'pending_selection',
            targetSelectionReason: '已跨转场，原目标在当前阶段失效，请点击重选目标',
          })
          showDropNotice(`已移动至第 ${frame} 帧（P${destPhase + 1}），原目标跨阶段失效，请点击技能块重选目标`)
        }
      } else if (isOilCrab && oilCrabConfig && moved.crabTarget) {
        const crabCheck = evaluateOilCrabTargetState({
          config: oilCrabConfig,
          difficulty: selectedDifficulty,
          frame,
          action: skillTypeToCrabAction(moved.type, moved.skillRef?.kind),
          studentId: moved.studentId,
          crabTarget: moved.crabTarget,
        })
        if (crabCheck.blocked) {
          updateSkillBlock(slotIndex, destIndex, {
            crabTarget: undefined,
            targetSelectionStatus: 'pending_selection',
            targetSelectionReason: `原部位在目标帧不可用（${crabCheck.blocked}），请点击重选`,
          })
          showDropNotice(`已移动至第 ${frame} 帧，原部位不可用（${crabCheck.blocked}），请点击技能块重选部位`)
        }
      }
      return
    }

    // ── 从技能面板拖入新技能 ──
    const raw = e.dataTransfer.getData(DRAG_SKILL_KEY)
    if (!raw) return

    const dragged: SkillBlock = JSON.parse(raw)
    if (dragged.studentId !== studentId) return

    const proposedFrame = frameFromEvent(e)
    const footprint = getFootprint(dragged)

    if (dragged.type === 'ex') {
      // ═══ EX 技能：优先级最高 ═══

      // 规则1a：与同学生已有 EX 冲突 → 自身后移
      const exRanges = skills
        .filter((s) => s.type === 'ex')
        .map((s) => ({ start: s.startFrame, end: s.startFrame + getFootprint(s) }))
      let finalFrame = snapToNonOverlap(exRanges, proposedFrame, footprint)

      // 规则2+3：跨轨道 EX 唯一 + COST 充足，合并循环到全部满足
      let candidateCostTimeline = costTimeline
      {
        const exLevel = useSquadStore.getState().config.slots[slotIndex]?.exLevel ?? 5
        const baseCost = dragged.skillCost ?? skillBaseCost(student!, dragged.skillRef ?? { kind: 'ex' }, exLevel)
        const costSimulationRef = simulation ?? computeCostSimulation(allLanes, squadMode, squadSlots, deckOrder)
        if (candidateCostTimeline.length === 0) candidateCostTimeline = costFramesFromResult(costSimulationRef)
        while (finalFrame <= 5400) {
          while (globalExFrames.has(finalFrame)) finalFrame++
          const requiredCost = effectiveSkillCostAtFrame(
            costSimulationRef,
            dragged.studentId,
            finalFrame,
            baseCost,
          ) * COST_SCALE
          if (finalFrame > 5400 || canAffordSkillAtFrame(costSimulationRef, dragged.studentId, finalFrame, requiredCost)) break
          finalFrame++
        }
        if (finalFrame > 5400) return
      }

      // 智能磁吸 → Cost 整数节点
      const maxCost = (simulation?.maxCost ?? (squadMode === 'normal' ? 10 : 20) * COST_SCALE) / COST_SCALE
      finalFrame = snapToCostNode(finalFrame, candidateCostTimeline, maxCost)

      if (selectedBossId > 0 && !isOilCrab && dragged.targetGroups && dragged.targetGroups.length > 0) {
        const dropPhase = resolvePhaseAtFrame(
          mtConfig.startingPhaseIndex,
          mtConfig.phaseTransitions,
          finalFrame,
        )
        const dropRef = dragged.skillRef ?? { kind: 'ex' as const }
        const dropMaxHits = resolveSkillMaxTotalHits(student, dropRef)
        const dropEffects = student ? resolveSkill(student, dropRef)?.effects : undefined
        const check = validateTargetGroups(
          selectedBossId,
          selectedDifficulty,
          dropPhase,
          dragged.targetGroups,
          {
            action: 'EX',
            interaction: dragged.targetInteraction ?? 'attack',
            ...(dropEffects ? { interactions: inferSkillInteractions(dropEffects) } : {}),
            maxTotalHits: dropMaxHits,
          },
        )
        if (!check.valid) {
          const firstErr = check.issues.find((i) => i.severity === 'error')?.message
          showDropNotice(`无法放入第 ${finalFrame} 帧（P${dropPhase + 1}）：${firstErr ?? '目标不合法或跨阶段'}`)
          return
        }
      } else if (isOilCrab && oilCrabConfig && dragged.crabTarget) {
        const crabCheck = evaluateOilCrabTargetState({
          config: oilCrabConfig,
          difficulty: selectedDifficulty,
          frame: finalFrame,
          action: skillTypeToCrabAction(dragged.type, dragged.skillRef?.kind),
          studentId: dragged.studentId,
          crabTarget: dragged.crabTarget,
        })
        if (crabCheck.blocked) {
          showDropNotice(`无法放入第 ${finalFrame} 帧：所选部位在目标帧不可用（${crabCheck.blocked}）`)
          return
        }
      }

      // 规则1b：NS/SS 被 EX 挤出 → 推到 EX 之后（同学生）
      const pushedNS = skills
        .map((s, i) => ({ skill: s, index: i }))
        .filter(({ skill }) => skill.type !== 'ex')
        .filter(({ skill }) => {
          const end = skill.startFrame + getFootprint(skill)
          return skill.startFrame < finalFrame + footprint && end > finalFrame
        })
        .sort((a, b) => b.index - a.index)

      let cursor = finalFrame + footprint
      for (const { index } of pushedNS) {
        moveSkillBlock(slotIndex, index, slotIndex, cursor)
        cursor += getFootprint(skills[index])
      }

      addSkillBlock(lane.slotIndex, { ...dragged, startFrame: finalFrame })
    } else {
      // ═══ NS/SS 技能：避让同学生所有已有技能（EX 不受影响） ═══
      const ranges = buildRanges()
      let frame = snapToNonOverlap(ranges, proposedFrame, footprint)

      // 确保不打扰同学生已有的 EX
      const exRangesAll = skills
        .filter((s) => s.type === 'ex')
        .map((s) => ({ start: s.startFrame, end: s.startFrame + getFootprint(s) }))
      frame = snapToNonOverlap(exRangesAll, frame, footprint)

      if (selectedBossId > 0 && !isOilCrab && dragged.targetGroups && dragged.targetGroups.length > 0) {
        const dropPhase = resolvePhaseAtFrame(
          mtConfig.startingPhaseIndex,
          mtConfig.phaseTransitions,
          frame,
        )
        const actionKind: SkillActionKind = dragged.type === 'ns' ? 'NS' : 'SS'
        const dropRef = dragged.skillRef ?? { kind: dragged.type === 'ns' ? 'public' as const : 'extra_passive' as const }
        const dropMaxHits = resolveSkillMaxTotalHits(student, dropRef)
        const dropEffects = student ? resolveSkill(student, dropRef)?.effects : undefined
        const check = validateTargetGroups(
          selectedBossId,
          selectedDifficulty,
          dropPhase,
          dragged.targetGroups,
          {
            action: actionKind,
            interaction: dragged.targetInteraction ?? 'attack',
            ...(dropEffects ? { interactions: inferSkillInteractions(dropEffects) } : {}),
            maxTotalHits: dropMaxHits,
          },
        )
        if (!check.valid) {
          const firstErr = check.issues.find((i) => i.severity === 'error')?.message
          showDropNotice(`无法放入第 ${frame} 帧（P${dropPhase + 1}）：${firstErr ?? '目标不合法或跨阶段'}`)
          return
        }
      } else if (isOilCrab && oilCrabConfig && dragged.crabTarget) {
        const crabCheck = evaluateOilCrabTargetState({
          config: oilCrabConfig,
          difficulty: selectedDifficulty,
          frame,
          action: skillTypeToCrabAction(dragged.type, dragged.skillRef?.kind),
          studentId: dragged.studentId,
          crabTarget: dragged.crabTarget,
        })
        if (crabCheck.blocked) {
          showDropNotice(`无法放入第 ${frame} 帧：所选部位在目标帧不可用（${crabCheck.blocked}）`)
          return
        }
      }

      addSkillBlock(lane.slotIndex, { ...dragged, startFrame: frame })
    }
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragOverFrame(frameFromEvent(e))
  }

  const handleDragLeave = () => setDragOverFrame(null)

  // ── 技能块拖拽开始 ──
  const handleSkillDragStart = (e: DragEvent<HTMLDivElement>, skillIndex: number) => {
    const skill = skills[skillIndex]
    // Alt+drag: cancel HTML5 drag, use mouse events for calibration
    if (e.altKey && (skill.type === 'ns' || skill.type === 'ss')) {
      e.preventDefault()
      calibRef.current = {
        skillIndex,
        startMouseX: e.clientX,
        startOffset: skill.overrideOffset ?? 0,
      }
      return
    }
    calibRef.current = null
    e.dataTransfer.setData(DRAG_MOVE_KEY, JSON.stringify({ skillIndex, fromSlotIndex: slotIndex }))
    e.dataTransfer.effectAllowed = 'move'
  }

  // ── 鼠标移动：Alt 校准持续追踪 ──
  useEffect(() => {
    if (!calibRef.current) return
    const handler = (e: MouseEvent) => {
      if (!calibRef.current) return
      const dx = e.clientX - calibRef.current.startMouseX
      const frameDelta = Math.round(dx / pxPerFrame)
      const newOffset = calibRef.current.startOffset + frameDelta
      updateSkillBlock(slotIndex, calibRef.current.skillIndex, { overrideOffset: newOffset })
    }
    const up = () => { calibRef.current = null }
    window.addEventListener('mousemove', handler)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', handler)
      window.removeEventListener('mouseup', up)
    }
  }, [pxPerFrame, slotIndex, updateSkillBlock])

  // ── 右键校准菜单 ──
  const handleContextMenu = (e: React.MouseEvent, skillIndex: number) => {
    e.preventDefault()
    setCalibrationTarget({ skillIndex, x: e.clientX, y: e.clientY })
  }

  return (
    <div
      className="flex border-b last:border-b-0"
      style={{ height: LANE_HEIGHT, borderColor: 'var(--border-light)' }}
    >
      {/* 左侧固定标签：仅头像 */}
      <div title={student?.Name} className="sticky left-0 z-10 flex items-center justify-center gap-1 px-2 border-r shrink-0 w-20" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', boxShadow: student ? `inset 3px 0 hsl(${getStudentHue(slotIndex)} 65% var(--legend-lightness))` : undefined }}>
        {student ? (
          <StudentAvatar student={student} size={36} />
        ) : (
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] shrink-0"
            style={{ background: 'var(--bg-control)', color: 'var(--text-muted)' }}
          >
            ?
          </div>
        )}
        {onToggleCollapse && (
          <button
            onClick={onToggleCollapse}
            className="w-4 h-4 flex items-center justify-center rounded hover:bg-white/10 text-[10px] shrink-0"
            style={{ color: 'var(--text-muted)' }}
            title={isCollapsed ? '展开子轨道' : '折叠子轨道'}
          >
            <svg
              className={`w-3 h-3 transition-transform ${isCollapsed ? 'rotate-180' : ''}`}
              fill="none" stroke="currentColor" viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        )}
      </div>

      {/* 右侧时间轴区域 */}
      <div
        className="relative flex-1 timeline-lane-grid"
        style={{ minHeight: LANE_HEIGHT, backgroundSize: `${30 * pxPerFrame}px 100%, ${150 * pxPerFrame}px 100%` }}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >

        {/* 自动 NS 只读轻量标记（已与手动 NS 去重，比 EX 更窄淡） */}
        {student && autoNsBlocks.map((block) => {
          const width = Math.max(4, (block.endFrame - block.startFrame) * pxPerFrame)
          const hue = getStudentHue(slotIndex)
          const tint = `hsl(${hue} 58% var(--legend-lightness))`
          const delayedText = block.readyFrame !== block.startFrame ? `（就绪 F${block.readyFrame}）` : ''
          const statusText = block.interrupted ? ' · 已中断' : ''
          const title = `自动 NS · ${block.skillName} · F${block.startFrame}—F${block.endFrame}${delayedText}${statusText}`
          return (
            <div
              key={`auto-ns-${block.id}`}
              tabIndex={0}
              className="absolute flex items-center rounded-[3px] overflow-hidden z-[12] select-none"
              style={{
                left: block.startFrame * pxPerFrame,
                bottom: 3,
                width,
                height: 11,
                background: `color-mix(in srgb, ${tint} 16%, transparent)`,
                border: `1px dashed color-mix(in srgb, ${tint} 52%, transparent)`,
                borderRightStyle: block.interrupted ? 'dotted' : 'dashed',
                color: 'var(--text-secondary)',
                opacity: 0.78,
              }}
              title={title}
              aria-label={title}
            >
              {width >= 20 && (
                <span className="px-1 text-[8px] font-medium leading-none truncate">
                  NS
                </span>
              )}
            </div>
          )
        })}

        {student && skills.map((skill, i) => {
          const x = skill.startFrame * pxPerFrame

          const segs = getSkillSegments(skill, student, gearLevel)
          const preW = segs.preCast * pxPerFrame
          const activeW = segs.active * pxPerFrame
          const op = TYPE_OPACITY[skill.type]
          const damage = isDamageSkill(skill, student, gearLevel)
          const st = studentSkillStyles(slotIndex, op, damage, resolved === 'dark')
          const row = skillRows[i] ?? 0
          const isEx = skill.type === 'ex'

          // 高亮：错误面板点击时对应帧的 EX 块闪烁
          const skillCrabTarget = getSkillCrabTarget(skill)
          const isCrabPending = isOilCrab && skill.targetSelectionStatus === 'pending_selection' && skillCrabTarget === undefined
          const showCrabTarget = isOilCrab && oilCrabConfig != null && !isCrabPending && (skillTargetsEnemy(skill) || skillCrabTarget !== undefined)
          const crabEval = showCrabTarget
            ? evaluateOilCrabTargetState({
                config: oilCrabConfig,
                difficulty: selectedDifficulty,
                frame: skill.startFrame,
                action: skillTypeToCrabAction(skill.type, skill.skillRef?.kind),
                studentId: student.Id,
                crabTarget: skillCrabTarget,
              })
            : null
          const crabCompactLabel = crabEval
            ? formatOilCrabTargetLabel({ crabTarget: skillCrabTarget, state: crabEval, locale, compact: true })
            : null
          const crabFullLabel = crabEval
            ? formatOilCrabTargetLabel({ crabTarget: skillCrabTarget, state: crabEval, locale, compact: false })
            : null
          const mtPhaseAtCast = resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, skill.startFrame)
          const mtGroupSummary = selectedBossId > 0 && skill.targetGroups && skill.targetGroups.length > 0
            ? formatTargetGroupsSummary(selectedBossId, selectedDifficulty, mtPhaseAtCast, skill.targetGroups)
            : skill.targetSelectionStatus === 'pending_selection'
              ? '待指定目标'
              : ''

          const isHighlighted = highlightedFrame != null && skill.startFrame === highlightedFrame && isEx

          // 越界爆红检测直接消费引擎验证结果，避免重复实现减费规则。
          const isWarning = Boolean(crabCompactLabel?.blocked) || isCrabPending || (isEx && (() => {
            if (globalExFrames.has(skill.startFrame)) return true
            return simulation?.errors.some(error =>
              error.frame === skill.startFrame
              && error.issuerId === student.Id
              && ['COST_EXCEEDED', 'OUT_OF_WINDOW', 'COOLDOWN', 'INVALID_CONDITION', 'INVALID_TARGET'].includes(error.type)
            ) ?? false
          })())

          const topOffset = totalRows <= 1
            ? '50%'
            : `${((row + 0.5) / totalRows) * 100}%`

          const fmt = (f: number) => {
            const totalSeconds = Math.floor(f / 30)
            const ms = Math.round((f / 30 - totalSeconds) * 1000)
            const m = Math.floor(totalSeconds / 60)
            const s = totalSeconds % 60
            return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
          }

          return (
            <div key={i}>
              <div
                draggable
                onDragStart={(e) => handleSkillDragStart(e, i)}
                onDragOver={(e) => { e.stopPropagation(); e.preventDefault() }}
                onContextMenu={(e) => (skill.type === 'ns' || skill.type === 'ss') && handleContextMenu(e, i)}
                onClick={() => setEditingSkillIndex(i)}
                title={crabFullLabel
                  ? `${skill.name} · ${crabFullLabel.text}${crabFullLabel.blockedText ? ` (${crabFullLabel.blockedText})` : ''} · ${oilCrabCopy.selector.clickToEdit}`
                  : mtGroupSummary
                    ? `${skill.name} · ${mtGroupSummary} · ${oilCrabCopy.selector.clickToEdit}`
                    : `${skill.name} · ${oilCrabCopy.selector.clickToEdit}`}
                className="absolute flex items-center cursor-grab active:cursor-grabbing z-20 group"
                style={{
                  left: x,
                  top: topOffset,
                  transform: 'translateY(-50%)',
                  height: TYPE_HEIGHT[skill.type],
                }}
              >
                {/* NS/SS 人工校准偏移：虚线延伸指示器 */}
                {(skill.type === 'ns' || skill.type === 'ss') && (skill.overrideOffset ?? 0) !== 0 && (
                  <div
                    className="absolute top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{
                      ...(skill.overrideOffset! > 0
                        ? { left: '100%', width: skill.overrideOffset! * pxPerFrame, borderTop: '1px dashed rgba(168,85,247,0.6)' }
                        : { right: '100%', width: -skill.overrideOffset! * pxPerFrame, borderTop: '1px dashed rgba(168,85,247,0.6)' }
                      ),
                    }}
                  />
                )}
                {/* 前摇段 */}
                <div
                  style={{ ...st.preStyle, borderRadius: '4px 0 0 4px', width: preW, height: '100%', flexShrink: 0, position: 'relative' }}
                >
                  {/* Keyframe: 生效帧竖线 */}
                  <div
                    className="absolute top-0 bottom-0 w-px z-10"
                    style={{ right: 0, background: 'var(--text-primary)', opacity: 0.65 }}
                  />
                </div>
                {/* 生效段 */}
                <div
                  style={{ ...st.activeStyle, borderRadius: '0 4px 4px 0', width: activeW, height: '100%', flexShrink: 0, position: 'relative' }}
                >
                  {/* 右端截断效果 (Visual Cut) */}
                  <div
                    className="absolute top-0 bottom-0 w-1 z-10 opacity-60"
                    style={{
                      right: -0.5,
                      background: 'repeating-linear-gradient(to bottom, transparent 0px, transparent 2px, color-mix(in srgb, var(--text-primary) 45%, transparent) 2px, color-mix(in srgb, var(--text-primary) 45%, transparent) 3px)',
                    }}
                  />
                </div>
                {/* 类型标记 */}
                <span
                  className={`absolute pointer-events-none truncate ${isEx ? 'text-[10px] font-semibold' : 'text-[8.5px] font-medium'}`}
                  style={{
                    left: isEx ? 5 : 4,
                    top: isEx ? 3 : 0.5,
                    maxWidth: Math.max(0, preW + activeW - 8),
                    color: 'var(--text-primary)',
                    opacity: isEx ? 1 : 0.85,
                  }}
                >
                  <span className="inline-flex items-center gap-1">
                    <span>{skill.type.toUpperCase()}</span>
                    {isCrabPending && (
                      <span
                        className="inline-flex items-center gap-0.5 px-1 rounded text-[8.5px] leading-tight shrink-0"
                        style={{
                          background: 'var(--danger-soft)',
                          color: 'var(--danger)',
                          border: '1px solid var(--danger)',
                        }}
                      >
                        {oilCrabCopy.selector.pendingReselectBadge}
                      </span>
                    )}
                    {crabCompactLabel && (
                      <span
                        className="inline-flex items-center gap-0.5 px-1 rounded text-[8.5px] leading-tight shrink-0"
                        style={{
                          background: crabCompactLabel.blocked
                            ? 'var(--danger-soft)'
                            : `color-mix(in srgb, ${crabCompactLabel.armorColor} 20%, var(--bg-surface))`,
                          color: crabCompactLabel.blocked ? 'var(--danger)' : crabCompactLabel.armorColor,
                          border: `1px solid ${crabCompactLabel.blocked ? 'var(--danger)' : `color-mix(in srgb, ${crabCompactLabel.armorColor} 45%, transparent)`}`,
                        }}
                      >
                        {crabCompactLabel.text}
                        {crabCompactLabel.blocked ? '!' : ''}
                      </span>
                    )}
                    {isEx && preW + activeW > (crabCompactLabel ? 130 : 90) ? ` · ${skill.name}` : ''}
                  </span>
                </span>

                {/* 人工校准锁图标 */}
                {(skill.type === 'ns' || skill.type === 'ss') && (skill.overrideOffset ?? 0) !== 0 && (
                  <span
                    className="absolute text-[7px] pointer-events-none"
                    style={{ left: preW + (skill.type === 'ns' ? 16 : 14), top: 1, color: '#c084fc' }}
                    title={`偏移校准: ${skill.overrideOffset}F`}
                  >
                    ⚙
                  </span>
                )}

                {/* 越界爆红纹理 */}
                {isWarning && (
                  <div
                    className="absolute inset-0 rounded-sm pointer-events-none z-10"
                    style={{
                      background: `repeating-linear-gradient(135deg, rgba(239,68,68,0.25) 0px, rgba(239,68,68,0.25) 3px, transparent 3px, transparent 6px)`,
                      border: '1px solid rgba(239,68,68,0.5)',
                    }}
                  />
                )}

                {/* 高亮光圈 */}
                {isHighlighted && (
                  <div
                    className="absolute -inset-[2px] rounded-[4px] pointer-events-none z-10"
                    style={{
                      border: '2px solid var(--cost)',
                      background: 'var(--cost-soft)',
                      boxShadow: '0 0 12px 2px var(--cost-soft)',
                      animation: 'highlightPulse 1.5s ease-out',
                    }}
                  />
                )}

                {/* 明显编辑入口按钮 */}
                <button
                  type="button"
                  draggable={false}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(event) => { event.stopPropagation(); setEditingSkillIndex(i) }}
                  className="absolute right-3.5 -top-1.5 h-4 px-1 flex items-center justify-center rounded-full text-white text-[9px] leading-none opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity z-30 shadow"
                  style={{ background: 'var(--accent)' }}
                  title={oilCrabCopy.selector.clickToEdit}
                  aria-label={oilCrabCopy.selector.editBtn}
                >
                  ✎
                </button>

                {/* 删除按钮 */}
                <button
                  draggable={false}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(event) => { event.stopPropagation(); removeSkillBlock(slotIndex, i) }}
                  className="absolute -right-1 -top-1 w-4 h-4 flex items-center justify-center rounded-full bg-red-600/80 text-white text-[10px] leading-none opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500 z-30"
                  title="移除技能事件"
                >
                  ×
                </button>

                {/* ── 悬浮详情卡 ── */}
                <div className="absolute left-0 top-full mt-1.5 z-50 hidden group-hover:block pointer-events-none">
                  <div
                    className="rounded-lg border shadow-xl p-3 whitespace-nowrap min-w-[230px]"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                  >
                    {/* 1. 释放者 */}
                    <div className="flex items-center gap-2 mb-2">
                      <img
                        src={`${import.meta.env.BASE_URL}icons/${student.Icon}.webp`}
                        alt=""
                        className="w-7 h-7 rounded-lg shrink-0"
                        style={{ background: 'var(--bg-control)' }}
                      />
                      <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{student.Name}</span>
                    </div>
                    {/* 2. 技能 */}
                    <div className="flex items-center gap-2 mb-2">
                      <SkillIcon icon={isEx ? student.Skills.E.Icon : ''} bulletType={student.BulletType} size={22} />
                      <span className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>{skill.name}</span>
                    </div>
                    <div className="h-px my-2" style={{ background: 'var(--border-light)' }} />
                    {/* 3. 时间 */}
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>施放时刻</span>
                        <span className="font-mono" style={{ color: 'var(--text-primary)' }}>{fmt(skill.startFrame)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>生效时刻</span>
                        <span className="font-mono" style={{ color: 'var(--ok)' }}>{fmt(skill.startFrame + segs.preCast)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>动作结束</span>
                        <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>{fmt(skill.startFrame + segs.preCast + segs.active)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>前摇时长</span>
                        <span className="font-mono" style={{ color: 'var(--text-muted)' }}>{segs.preCast}帧</span>
                      </div>
                      {crabFullLabel && (
                        <div className="pt-1 mt-1 border-t space-y-1" style={{ borderColor: 'var(--border-light)' }}>
                          <div className="flex items-center justify-between gap-2">
                            <span style={{ color: 'var(--text-muted)' }}>{oilCrabCopy.selector.fieldLabel}</span>
                            <span
                              className="px-1.5 py-0.5 rounded font-medium text-[10px]"
                              style={{
                                background: crabFullLabel.blocked
                                  ? 'var(--danger-soft)'
                                  : `color-mix(in srgb, ${crabFullLabel.armorColor} 14%, transparent)`,
                                color: crabFullLabel.blocked ? 'var(--danger)' : crabFullLabel.armorColor,
                              }}
                            >
                              {crabFullLabel.text} · {oilCrabCopy.selector.armorShort[crabFullLabel.armor]} · {oilCrabCopy.damage.phaseLabel(crabFullLabel.phase)}
                            </span>
                          </div>
                          {crabFullLabel.blockedText && (
                            <div className="text-[10px] whitespace-normal max-w-[220px]" style={{ color: 'var(--danger)' }}>
                              [{oilCrabCopy.selector.invalidBadge}] {crabFullLabel.blockedText}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="pt-1 text-[10px]" style={{ color: 'var(--accent)' }}>
                        ✎ {oilCrabCopy.selector.clickToEdit}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )
        })}

        {/* 拖拽预览线 */}
        {dragOverFrame !== null && (
          <>
            <div
              className="absolute top-0 w-px bg-blue-400/60 z-10 pointer-events-none"
              style={{ left: dragOverFrame * pxPerFrame, height: '100%' }}
            />
            {/* 拖拽 Cost 提示 */}
            <div
              className="absolute z-20 pointer-events-none px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap shadow-sm"
              style={{
                left: dragOverFrame * pxPerFrame + 4,
                top: 2,
                background: 'var(--bg-surface)',
                borderColor: 'var(--border)',
                color: 'var(--cost)',
              }}
            >
              <span className="font-game">{(costAtFrame(costTimeline, dragOverFrame) / COST_SCALE).toFixed(1)} COST</span>
            </div>
          </>
        )}

        {(!student || (skills.length === 0 && autoNsBlocks.length === 0)) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {student ? t.timeline.empty_hint : ''}
            </span>
          </div>
        )}
      </div>

      {/* ── 校准菜单 ── */}
      {calibrationTarget && (
        <CalibrationMenu
          x={calibrationTarget.x}
          y={calibrationTarget.y}
          currentOffset={skills[calibrationTarget.skillIndex]?.overrideOffset ?? 0}
          onApply={(offset) => {
            const idx = calibrationTarget.skillIndex
            updateSkillBlock(slotIndex, idx, { overrideOffset: offset })
          }}
          onClose={() => setCalibrationTarget(null)}
        />
      )}
      {dropNotice && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 max-w-md px-3 py-2 rounded border text-xs shadow-lg"
          style={{
            background: 'var(--bg-surface)',
            borderColor: 'var(--type-red)',
            color: 'var(--type-red)',
          }}
        >
          {dropNotice}
        </div>
      )}
      {editingSkillIndex != null && skills[editingSkillIndex] && (
        <SkillEventEditor
          lanes={allLanes}
          skill={skills[editingSkillIndex]}
          onClose={() => setEditingSkillIndex(null)}
          onSave={(patch) => updateSkillBlock(slotIndex, editingSkillIndex, patch)}
        />
      )}
    </div>
  )
}
