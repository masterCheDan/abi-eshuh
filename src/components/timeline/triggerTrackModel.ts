import type { Student } from '../../types/student'
import type { SkillBlock } from '../../types/timeline'
import type { EffectAuditRecord, SimulationResult } from '../../engine/model/types'
import { rules } from '../../domain/rules/GameRules'
import { nsSkillFor } from '../../domain/student'

export type SsMode = 'none' | 'permanent' | 'opening_timed' | 'conditional'

export interface PermanentSsSummary {
  startFrame: number
  skillName: string
  effectCount: number
  stats: string[]
}

export interface TriggerMarker {
  id: string
  frame: number
  skillType: 'NS' | 'SS'
  /** 'actual' = 实际触发/生效；'condition' = 条件就绪但未施放（等待/未通过） */
  state: 'actual' | 'condition'
  /** 触发来源：自动调度 / 手动事件 / 开场一次（非常驻） */
  source: 'auto' | 'manual' | 'opening'
  /** 自动与手动在同一节点去重合并 */
  dedupedManual?: boolean
  /** NS 就绪帧（若与施放帧不同） */
  readyFrame?: number
  /** 动作执行中是否被打断 */
  interrupted?: boolean
  /** 同帧合并的同类效果条数 */
  count: number
  label: string
  detail: string
}

export interface TriggerTrackModel {
  ssMode: SsMode
  permanentSs: PermanentSsSummary | null
  hasConditionalSs: boolean
  ssSkillName: string
  actualSsCount: number
  actualNsCount: number
  conditionNsCount: number
  markers: TriggerMarker[]
}

export interface AutoNsLaneBlock {
  id: string
  startFrame: number
  endFrame: number
  readyFrame: number
  effectFrame?: number
  interrupted: boolean
  status: 'running' | 'completed' | 'interrupted'
  skillName: string
}

export interface TriggerTrackInput {
  student: Student | null
  slotIndex: number
  gearLevel?: number
  skills: readonly SkillBlock[]
  simulation: Pick<SimulationResult, 'effectAudit' | 'nsScheduling' | 'actionLogs' | 'maxFrame'> | null
  totalFrames?: number
}

const REMOVAL_ACTIONS = new Set(['expired', 'consumed', 'replaced', 'dispelled'])

function isOpeningRecord(record: EffectAuditRecord, hasOpeningEpSpec: boolean): boolean {
  if (record.frame !== 0) return false
  if (record.sourceEventId?.startsWith('entry-')) return true
  if (record.sourceEventId?.startsWith('auto-ss-')) return false
  return hasOpeningEpSpec
}

function collectRemovals(records: readonly EffectAuditRecord[]): Map<number, number> {
  const removals = new Map<number, number>()
  for (const record of records) {
    if (record.effectId == null || !REMOVAL_ACTIONS.has(record.action)) continue
    const current = removals.get(record.effectId)
    if (current == null || record.frame < current) removals.set(record.effectId, record.frame)
  }
  return removals
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

function formatFrameTag(frame: number): string {
  const totalSeconds = Math.floor(frame / 30)
  const tenths = Math.floor(((frame % 30) / 30) * 10)
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `F${frame} (${m}:${String(s).padStart(2, '0')}.${tenths})`
}

/**
 * 构建触发器轨道的纯视图模型：
 * 1. 不再根据 EP 含 Buff/Special 伪造帧 0 触发；
 * 2. 真实常驻 SS 与条件 SS、实际触发明确分层；
 * 3. 自动 NS 与手动 NS 按帧去重，并区分条件就绪与实际施放。
 */
export function buildTriggerTrackModel(input: TriggerTrackInput): TriggerTrackModel {
  const { student, slotIndex, skills, simulation } = input
  const gearLevel = input.gearLevel ?? 1

  if (!student) {
    return {
      ssMode: 'none',
      permanentSs: null,
      hasConditionalSs: false,
      ssSkillName: '',
      actualSsCount: 0,
      actualNsCount: 0,
      conditionNsCount: 0,
      markers: [],
    }
  }

  const limit = Math.min(
    input.totalFrames ?? Number.POSITIVE_INFINITY,
    simulation?.maxFrame ?? Number.POSITIVE_INFINITY,
  )

  const ep = student.Skills.EP
  const epEffects = ep?.Effects ?? []
  const ssSkillName = ep?.Name || 'SS'
  const nsSkillName = nsSkillFor(student, gearLevel)?.Name || 'NS'

  const openingEpSpecs = rules.trigger
    .automatic(student, gearLevel)
    .filter((spec) => spec.skillRef.kind === 'extra_passive')
  const hasOpeningEpSpec = openingEpSpecs.length > 0

  const markers: TriggerMarker[] = []
  let permanentSs: PermanentSsSummary | null = null

  // ── 1. SS：常驻 / 开场限时 / 条件实际触发 ──
  const manualSsBlocks = skills.filter((s) => s.type === 'ss' && s.startFrame <= limit)
  const manualSsEventIds = new Set(manualSsBlocks.map((s) => s.eventId).filter((id): id is string => !!id))
  const manualSsFrames = new Set(manualSsBlocks.map((s) => s.startFrame))
  const coveredManualSsFrames = new Set<number>()
  const coveredManualSsEventIds = new Set<string>()

  if (simulation) {
    const removals = collectRemovals(simulation.effectAudit)
    const epApplied = simulation.effectAudit.filter(
      (r) =>
        r.issuerId === student.Id
        && r.skillRef.kind === 'extra_passive'
        && r.action === 'applied'
        && r.frame <= limit,
    )

    const permanentRecords: EffectAuditRecord[] = []
    const timedOrTriggeredGroups = new Map<string, { frame: number; source: 'auto' | 'manual' | 'opening'; records: EffectAuditRecord[] }>()

    for (const record of epApplied) {
      const opening = isOpeningRecord(record, hasOpeningEpSpec)
      const persistent =
        opening
        && record.effectId != null
        && record.expiresAt == null
        && !removals.has(record.effectId)

      if (persistent) {
        permanentRecords.push(record)
        continue
      }

      const isManualById = record.sourceEventId != null && manualSsEventIds.has(record.sourceEventId)
      const isManualByFrame =
        !opening
        && !record.sourceEventId?.startsWith('auto-ss-')
        && manualSsFrames.has(record.frame)
      const source: 'auto' | 'manual' | 'opening' = opening
        ? 'opening'
        : isManualById || isManualByFrame
          ? 'manual'
          : 'auto'

      if (isManualById && record.sourceEventId) coveredManualSsEventIds.add(record.sourceEventId)
      if (isManualByFrame) coveredManualSsFrames.add(record.frame)

      const key = `${record.frame}:${source}`
      const existing = timedOrTriggeredGroups.get(key)
      if (existing) {
        existing.records.push(record)
      } else {
        timedOrTriggeredGroups.set(key, { frame: record.frame, source, records: [record] })
      }
    }

    if (permanentRecords.length > 0) {
      permanentSs = {
        startFrame: 0,
        skillName: ssSkillName,
        effectCount: permanentRecords.length,
        stats: uniqueStrings(permanentRecords.map((r) => r.stat ?? r.effectType)),
      }
    }

    for (const [key, group] of timedOrTriggeredGroups.entries()) {
      const sourceLabel = group.source === 'opening' ? '开场' : group.source === 'manual' ? '手动' : '自动联动'
      const stats = uniqueStrings(group.records.map((r) => r.stat ?? r.effectType))
      markers.push({
        id: `ss-${key}`,
        frame: group.frame,
        skillType: 'SS',
        state: 'actual',
        source: group.source,
        count: group.records.length,
        label: 'SS',
        detail: `${ssSkillName} · ${sourceLabel}实际触发 ${formatFrameTag(group.frame)}${stats.length ? ` · ${stats.join(', ')}` : ''}`,
      })
    }
  } else if (hasOpeningEpSpec) {
    // 尚未完成推演时，仅依据已登记的开场规则识别真实常驻/开场 SS，绝不猜测条件 SS
    const openingEffects = openingEpSpecs.flatMap((spec) => {
      const picked = spec.effectIndices == null
        ? epEffects
        : spec.effectIndices.flatMap((idx) => (epEffects[idx] ? [epEffects[idx]] : []))
      return [...picked, ...(spec.syntheticEffects ?? [])]
    })
    const persistentEffects = openingEffects.filter(
      (ef) => (ef.Duration == null || ef.Duration < 0) && ef.Uses == null,
    )
    if (persistentEffects.length > 0) {
      permanentSs = {
        startFrame: 0,
        skillName: ssSkillName,
        effectCount: persistentEffects.length,
        stats: uniqueStrings(persistentEffects.map((ef) => ef.Stat ?? ef.Type)),
      }
    } else if (openingEffects.length > 0 || openingEpSpecs.some((s) => (s.initialCostByLevel?.length ?? 0) > 0)) {
      markers.push({
        id: 'ss-0:opening',
        frame: 0,
        skillType: 'SS',
        state: 'actual',
        source: 'opening',
        count: Math.max(1, openingEffects.length),
        label: 'SS',
        detail: `${ssSkillName} · 开场实际触发 ${formatFrameTag(0)}`,
      })
    }
  }

  // 补充未被审计记录覆盖的手动 SS（按帧去重）
  const addedManualSsFrames = new Set<number>()
  for (const skill of manualSsBlocks) {
    if (skill.eventId && coveredManualSsEventIds.has(skill.eventId)) continue
    if (coveredManualSsFrames.has(skill.startFrame)) continue
    if (addedManualSsFrames.has(skill.startFrame)) continue
    addedManualSsFrames.add(skill.startFrame)
    markers.push({
      id: `ss-manual-${skill.startFrame}`,
      frame: skill.startFrame,
      skillType: 'SS',
      state: 'actual',
      source: 'manual',
      count: 1,
      label: 'SS',
      detail: `${skill.name || ssSkillName} · 手动 SS ${formatFrameTag(skill.startFrame)}`,
    })
  }

  const coveredOpeningIndices = new Set<number>()
  let coversAllEpEffects = false
  for (const spec of openingEpSpecs) {
    if (spec.effectIndices == null) {
      coversAllEpEffects = true
    } else {
      for (const idx of spec.effectIndices) coveredOpeningIndices.add(idx)
    }
  }
  const hasUnopenedEpEffects = epEffects.length > 0 && (!hasOpeningEpSpec || (!coversAllEpEffects && coveredOpeningIndices.size < epEffects.length))

  let ssMode: SsMode = 'none'
  if (permanentSs) {
    ssMode = 'permanent'
  } else if (hasOpeningEpSpec) {
    ssMode = 'opening_timed'
  } else if (epEffects.length > 0) {
    ssMode = 'conditional'
  }
  const hasConditionalSs = ssMode === 'conditional' || hasUnopenedEpEffects

  // ── 2. NS：自动 NS 与手动 NS 去重，区分条件就绪与实际施放 ──
  const nsMarkers: TriggerMarker[] = []

  if (simulation) {
    const autoRecords = simulation.nsScheduling.records.filter(
      (r) => r.slotIndex === slotIndex && r.studentId === student.Id,
    )
    for (const record of autoRecords) {
      if ((record.status === 'executed' || record.status === 'interrupted') && record.castFrame != null) {
        if (record.castFrame > limit) continue
        const delayed = record.triggerFrame !== record.castFrame
        const interrupted = record.status === 'interrupted'
        nsMarkers.push({
          id: `ns-auto-${record.id}`,
          frame: record.castFrame,
          skillType: 'NS',
          state: 'actual',
          source: 'auto',
          readyFrame: record.triggerFrame,
          interrupted,
          count: 1,
          label: 'NS',
          detail: `${nsSkillName} · 自动 NS 实际施放 ${formatFrameTag(record.castFrame)}${delayed ? `（就绪 F${record.triggerFrame}）` : ''}${interrupted ? ' · 已中断' : ''}`,
        })
      } else if (record.triggerFrame <= limit) {
        const reasonText = record.status === 'waiting' ? '条件就绪·等待未施放' : '条件就绪·未通过'
        nsMarkers.push({
          id: `ns-cond-${record.id}`,
          frame: record.triggerFrame,
          skillType: 'NS',
          state: 'condition',
          source: 'auto',
          readyFrame: record.triggerFrame,
          count: 1,
          label: 'NS',
          detail: `${nsSkillName} · ${reasonText} ${formatFrameTag(record.triggerFrame)}${record.message ? `（${record.message}）` : ''}`,
        })
      }
    }
  }

  // 手动 NS 与自动 NS 按帧去重
  const manualNsBlocks = skills.filter((s) => s.type === 'ns' && s.startFrame <= limit)
  for (const skill of manualNsBlocks) {
    const match = nsMarkers.find(
      (m) => m.frame === skill.startFrame || m.readyFrame === skill.startFrame,
    )
    if (match) {
      if (match.state === 'condition') {
        match.state = 'actual'
        match.source = 'manual'
        match.frame = skill.startFrame
        match.dedupedManual = true
        match.detail = `${skill.name || nsSkillName} · 手动确认 NS ${formatFrameTag(skill.startFrame)}（覆盖未施放条件节点）`
      } else {
        match.dedupedManual = true
        if (!match.detail.includes('已去重')) {
          match.detail = `${match.detail} · 已与手动事件去重`
        }
      }
      continue
    }

    nsMarkers.push({
      id: `ns-manual-${skill.startFrame}`,
      frame: skill.startFrame,
      skillType: 'NS',
      state: 'actual',
      source: 'manual',
      count: 1,
      label: 'NS',
      detail: `${skill.name || nsSkillName} · 手动 NS ${formatFrameTag(skill.startFrame)}`,
    })
  }

  markers.push(...nsMarkers)
  markers.sort((a, b) => {
    if (a.frame !== b.frame) return a.frame - b.frame
    if (a.skillType !== b.skillType) return a.skillType === 'SS' ? -1 : 1
    if (a.state !== b.state) return a.state === 'actual' ? -1 : 1
    return a.id.localeCompare(b.id)
  })

  return {
    ssMode,
    permanentSs,
    hasConditionalSs,
    ssSkillName,
    actualSsCount: markers.filter((m) => m.skillType === 'SS' && m.state === 'actual').length,
    actualNsCount: markers.filter((m) => m.skillType === 'NS' && m.state === 'actual').length,
    conditionNsCount: markers.filter((m) => m.skillType === 'NS' && m.state === 'condition').length,
    markers,
  }
}

/**
 * 为主轨道（TimelineLane）生成自动 NS 的只读展示块，并与手动 NS 去重。
 */
export function buildAutoNsLaneBlocks(
  input: Pick<TriggerTrackInput, 'student' | 'slotIndex' | 'gearLevel' | 'skills' | 'simulation'>,
): AutoNsLaneBlock[] {
  const { student, slotIndex, skills, simulation } = input
  if (!student || !simulation) return []

  const gearLevel = input.gearLevel ?? 1
  const nsSkill = nsSkillFor(student, gearLevel)
  const nsSkillName = nsSkill?.Name || 'NS'
  const fallbackDuration = nsSkill?.Duration || 60

  const manualNsFrames = new Set(
    skills.filter((s) => s.type === 'ns').map((s) => s.startFrame),
  )

  const actionByScheduleId = new Map<string, (typeof simulation.actionLogs)[number]>()
  const actionById = new Map<string, (typeof simulation.actionLogs)[number]>()
  for (const log of simulation.actionLogs) {
    if (log.slotIndex !== slotIndex || log.studentId !== student.Id || log.actionType !== 'NS') continue
    if (log.nsScheduleId) actionByScheduleId.set(log.nsScheduleId, log)
    actionById.set(log.recordId, log)
  }

  const blocks: AutoNsLaneBlock[] = []
  const seenFrames = new Set<number>()

  for (const record of simulation.nsScheduling.records) {
    if (record.slotIndex !== slotIndex || record.studentId !== student.Id) continue
    if ((record.status !== 'executed' && record.status !== 'interrupted') || record.castFrame == null) continue

    // 与手动 NS 去重（命中施放帧或触发就绪帧均不重复绘制）
    if (manualNsFrames.has(record.castFrame) || manualNsFrames.has(record.triggerFrame)) continue
    if (seenFrames.has(record.castFrame)) continue
    seenFrames.add(record.castFrame)

    const action = (record.actionId ? actionById.get(record.actionId) : undefined)
      ?? actionByScheduleId.get(record.id)
    const startFrame = action?.startFrame ?? record.castFrame
    const endFrame = Math.min(
      simulation.maxFrame,
      action?.endFrame ?? (startFrame + fallbackDuration),
    )

    blocks.push({
      id: record.id,
      startFrame,
      endFrame: Math.max(startFrame + 1, endFrame),
      readyFrame: record.triggerFrame,
      effectFrame: action?.effectFrame,
      interrupted: record.status === 'interrupted' || !!action?.wasInterrupted,
      status: action?.status ?? (record.status === 'interrupted' ? 'interrupted' : 'completed'),
      skillName: nsSkillName,
    })
  }

  return blocks.sort((a, b) => a.startFrame - b.startFrame)
}
