import type { SkillEffect, Student } from '../../types/student'
import type { EffectAuditRecord } from '../model/types'
import type { NsScheduleTrigger } from '../../domain/rules/nsSchedulingRules'
import { allyExThreshold } from '../../domain/rules/ssSchedulingRules'
import type { ActionEvent, ActionRecord, Formation, Intent, NsScheduleRecord, NsSchedulingConfig, NsSchedulingResult, SchedulingDiagnostic, StudentRuntimeState } from '../model/types'
import { StudentState } from '../model/types'
import { rules } from '../../domain/rules/GameRules'
import { ActionTriggerCounter } from './ActionTriggerCounter'

interface Channel {
  slotIndex: number
  studentId: number
  skillRef: Intent['skillRef']
  targetIds: number[]
  customTargets: boolean
  periodFrames?: number
  cooldownFrames?: number
  cooldownUntil: number
  counter?: ActionTriggerCounter
  trigger?: NsScheduleTrigger
  evidence: string[]
  sources: Map<number, string>
  lastFormEffectId?: number
  dueEvents: Array<{ frame: number; actionId?: string }>
  summonId?: string
  friendAction?: string
  maxCasts?: number
  castCount: number
  inheritExTarget: boolean
  nextDue: number
  sequence: number
  pending?: NsScheduleRecord
  stopped: boolean
}

/** Derived events only. A waiting activation occupies one slot and never accumulates. */
export class NsScheduler {
  readonly result: NsSchedulingResult
  readonly diagnostics: SchedulingDiagnostic[] = []
  private readonly channels = new Map<number, Channel>()
  private readonly byActionId = new Map<string, NsScheduleRecord>()
  private eventCursor = 0
  private auditCursor = 0
  private readonly students: Map<number, Student>
  private recordCursor = 0
  private readonly actionRecords = new Map<string, ActionRecord>()
  private readonly mainStudentIds: Set<number>

  static ruleBindings() { return { 'scheduler.interval': this.prototype.ready, 'scheduler.action': this.prototype.observeActions } }

  constructor(formation: Formation, students: Map<number, Student>, intents: readonly Intent[], config?: NsSchedulingConfig) {
    rules.nsScheduling.validateConfig(config, formation.slots)
    this.students = students
    this.mainStudentIds = new Set(formation.slots.filter((id): id is number => id != null && students.get(id)?.SquadType === 'Main'))
    this.result = { ...(config ? { config: structuredClone(config) } : {}), slots: [], records: [] }
    for (const [slotIndex, studentId] of formation.slots.entries()) {
      if (studentId == null) continue
      const student = students.get(studentId)
      if (!student) continue
      const eligibility = rules.nsScheduling.eligibility(student, formation.gearLevels?.[slotIndex] ?? 1, config?.ruleVersion)
      const requestedMode = config?.nsModes[slotIndex] ?? 'manual'
      const hasFacts = intents.some(intent => intent.issuerId === studentId
        && (intent.type === 'NS_TRIGGER' || intent.skillRef?.kind === 'public' || intent.skillRef?.kind === 'gear_public'))
      const conflicts = config?.enabled && requestedMode === 'automatic' && hasFacts
      if (conflicts) eligibility.reasons.push('时间轴已存在手动 NS 事件；清除后方可启用自动调度')
      eligibility.eligible = eligibility.eligible && !conflicts
      const mode = config?.enabled && requestedMode === 'automatic' && eligibility.eligible ? 'automatic' : 'manual'
      if (mode === 'automatic') {
        const skill = eligibility.skillRef.kind === 'gear_public' ? student.Skills.G! : student.Skills.P
        const policy = rules.targeting.policy(skill.Effects)
        const needsManualTarget = !eligibility.inheritExTarget && !eligibility.allMain && !eligibility.friendMarker && !eligibility.selfOnly
          && (policy === 'formation' || policy === 'select-ally' || policy === 'select-any')
        const configuredTargets = config?.nsTargets?.[slotIndex]?.filter(id => id === -1 || formation.slots.includes(id)) ?? []
        const invalidSingle = [10123, 10016, 20024, 20052, 20045].includes(studentId)
          && (configuredTargets.length !== 1 || !this.mainStudentIds.has(configuredTargets[0])
            || ([10123, 10016].includes(studentId) && configuredTargets[0] === studentId))
        if (needsManualTarget && (configuredTargets.length === 0 || invalidSingle)) {
          eligibility.eligible = false
          eligibility.reasons.push('自动 NS 需先在技能面板中指定作用目标')
          this.result.slots.push({ ...eligibility, studentId, slotIndex, requestedMode, mode: 'manual' })
          this.diagnostics.push({ studentId, code: 'NS_AUTOMATION_BLOCKED', path: `${studentId}:${eligibility.skillRef.kind}`, message: '自动 NS 需先在技能面板中指定作用目标' })
          continue
        }
        const targetIds = eligibility.allMain ? [...this.mainStudentIds]
          : eligibility.selfOnly ? [studentId]
          : needsManualTarget ? configuredTargets
          : policy === 'boss' ? [-1]
            : policy === 'mixed' ? [studentId, -1]
              : [studentId]
        if (eligibility.trigger?.kind === 'ex_count' && [10073, 10117].includes(studentId)) {
          eligibility.trigger = { ...eligibility.trigger, count: 3 * allyExThreshold(studentId, formation.passiveSkillLevels?.[slotIndex] ?? 10) }
        }
        const trigger = eligibility.trigger
        this.channels.set(slotIndex, { slotIndex, studentId, skillRef: eligibility.skillRef, trigger, evidence: [], sources: new Map(),
          dueEvents: [],
          targetIds, customTargets: needsManualTarget || !!eligibility.friendMarker,
          periodFrames: eligibility.periodFrames, cooldownFrames: eligibility.cooldownFrames, cooldownUntil: -Infinity,
          nextDue: eligibility.friendMarker ? Infinity : eligibility.firstFrame ?? eligibility.periodFrames ?? Infinity, sequence: 0, stopped: false,
          counter: trigger?.kind === 'attack_count' || trigger?.kind === 'ammo' || trigger?.kind === 'ex_count'
            ? new ActionTriggerCounter(studentId, trigger) : undefined,
          maxCasts: eligibility.maxCasts, castCount: 0, inheritExTarget: eligibility.inheritExTarget ?? false })
      } else if (config?.enabled && requestedMode === 'automatic') {
        for (const message of eligibility.reasons) this.diagnostics.push({ studentId, code: 'NS_AUTOMATION_BLOCKED', path: `${studentId}:${eligibility.skillRef.kind}`, message })
      }
      this.result.slots.push({ ...eligibility, studentId, slotIndex, requestedMode, mode })
    }
  }

  usesCustomTargets(slotIndex: number): boolean {
    return this.channels.get(slotIndex)?.customTargets ?? false
  }

  wantsAttack(slot: number): boolean {
    const channel = this.channels.get(slot)
    return !channel?.stopped && (channel?.trigger?.kind === 'ammo' || channel?.trigger?.kind === 'attack_count')
  }

  ammoChange(slot: number): 'refill' | 'empty' | number | undefined {
    const id = this.channels.get(slot)?.studentId
    if (id === 16008) return 3
    if (id === 10136) return 'empty'
    if (id && [10004, 10134, 10154, 10070, 10063].includes(id)) return 'refill'
  }

  /** Select only branches justified by evidence at cast time. */
  onCast(slot: number, runtimes: Map<number, StudentRuntimeState>, effects: SkillEffect[], debuffs = 0, markerActive = false): SkillEffect[] {
    const channel = this.channels.get(slot)
    if (!channel || this.result.config?.ruleVersion === 1) return effects
    const { studentId: id, targetIds, castCount, skillRef } = channel
    const gear = skillRef?.kind === 'gear_public'
    const first = () => effects.slice(0, 1)
    if (id === 10059 && (castCount + 1) % 3 !== 0) return first()
    if (id === 10043 && gear && castCount < 2) return effects.slice(0, 2)
    // Team layer scaling is already applied by EffectExecutor to the base damage.
    if ([10040, 10072, 10090, 10092, 20056].includes(id) || (id === 10000 && !gear) || (id === 10063 && gear)) return first()
    if (id === 10070) return effects.filter((_, i) => !i || debuffs >= 3 && i === Math.min(3, debuffs - 2))
    if (id === 20001 && gear) return effects.slice(0, 2) // third effect belongs to battle start
    if (id === 20060) {
      const doubled = targetIds.length === 2 && this.students.get(targetIds[0])?.TacticRole === this.students.get(targetIds[1])?.TacticRole
      return effects.filter((_, i) => i !== (doubled ? 2 : 3)).map(e => ({
        ...e, Duration: markerActive ? 25000 : 20000, Value: e.Value ? [e.Value[Number(doubled)] ?? e.Value[0]] : undefined,
      }))
    }
    if (id === 10130) {
      const applyFrame = effects[1]?.ApplyFrame ?? 98
      return [{ Type: 'Special', Target: ['Self'], Key: 'CH0309_Public', Value: [[1]], ApplyFrame: applyFrame, StackSame: 3 }]
    }
    if (id === 10016 && gear) {
      return this.mainStudentIds.has(13011) || this.mainStudentIds.has(10094)
        ? effects.map(e => ({ ...e, Condition: undefined })) : first()
    }
    const stacks = runtimes.get(slot)?.specialStacks ?? {}
    return effects.filter(effect => {
      if (effect.Chance != null && effect.Chance < 10000) return false
      const condition = effect.Condition as { Type: string; Parameter: string; Value: unknown; Operand?: string } | undefined
      if (!condition || effects.length === 1) return true
      const { Type, Parameter, Value, Operand } = condition
      if (Type === 'Special') return ((stacks[Parameter] ?? 0) > 0) === (Value !== false)
      if (Type === 'BuffCount' && Array.isArray(Value)) {
        const count = stacks[Parameter] ?? 0
        return count >= Value[0] && count <= Value[1]
      }
      if (Type === 'TargetProp' && Parameter === 'School') {
        return (this.students.get(targetIds[0])?.School === Value) === (Operand !== 'NotEqual')
      }
      return true
    })
  }

  /** Call in slot order after user intents; every readiness check sees current runtime state. */
  ready(slotIndex: number, frame: number, runtime: StudentRuntimeState, hammockId?: string): Intent | undefined {
    const channel = this.channels.get(slotIndex)
    if (channel?.trigger?.kind === 'summon_age' && channel.summonId !== hammockId) {
      channel.summonId = hammockId
      channel.nextDue = hammockId ? frame + channel.trigger.frames : Infinity
    }
    let dueActionId: string | undefined
    if (channel && !channel.stopped && channel.dueEvents.length) {
      if (channel.pending) {
        while (channel.dueEvents.length && channel.dueEvents[0].frame <= frame) channel.dueEvents.shift()
      } else if (channel.dueEvents[0].frame <= frame) {
        const due = channel.dueEvents.shift()!
        channel.nextDue = due.frame
        dueActionId = due.actionId
      }
    }
    if (!channel || channel.stopped || !channel.pending && frame < channel.nextDue) return
    if (!channel.pending) {
      const triggerActionIds = channel.friendAction ? [channel.friendAction] : dueActionId ? [dueActionId] : undefined
      channel.pending = { id: `auto-ns-v${this.result.config?.ruleVersion ?? rules.nsScheduling.version}-${slotIndex}-${channel.sequence++}`,
        slotIndex, studentId: channel.studentId, skillRef: channel.skillRef!, triggerFrame: channel.nextDue,
        triggerActionIds,
        targetIds: [...channel.targetIds], status: 'waiting', waits: [] }
      this.result.records.push(channel.pending)
    }
    const pending = channel.pending
    if (frame < channel.cooldownUntil) return
    const reason = runtime.controlledUntil > frame ? 'control' : runtime.currentState !== StudentState.IDLE ? 'action' : undefined
    const last = pending.waits.at(-1)
    if (reason) {
      if (last?.endFrame == null && last?.reason === reason) return
      if (last && last.endFrame == null) last.endFrame = frame
      pending.waits.push({ startFrame: frame, reason })
      return
    }
    if (last && last.endFrame == null) last.endFrame = frame
    return { id: pending.id, frame, issuerId: channel.studentId, targetIds: [...channel.targetIds],
      type: 'NS_TRIGGER', skillRef: channel.skillRef, priority: 2,
      triggerSource: 'automatic', trigger: { source: 'automatic' } }
  }

  settle(slotIndex: number, frame: number, action: ActionRecord | undefined, error?: string): void {
    const channel = this.channels.get(slotIndex)
    const pending = channel?.pending
    if (!channel || !pending) return
    if (action) {
      pending.status = 'executed'
      pending.castFrame = frame
      pending.actionId = action.recordId
      action.nsScheduleId = pending.id
      action.triggerFrame = pending.triggerFrame
      this.byActionId.set(action.recordId, pending)
      channel.castCount++
      if (channel.cooldownFrames != null) channel.cooldownUntil = frame + channel.cooldownFrames
      if (channel.maxCasts != null && channel.castCount >= channel.maxCasts) channel.stopped = true
    } else {
      pending.status = 'rejected'
      pending.message = error ?? '自动 NS 未通过施放条件校验'
      this.diagnostics.push({ studentId: channel.studentId, frame, code: 'AUTO_NS_REJECTED', path: `${channel.studentId}:${channel.skillRef?.kind}`, message: pending.message })
    }
    // One rejected activation also consumes that scheduler attempt, never a frame-by-frame retry.
    channel.nextDue = channel.periodFrames == null ? Infinity : frame + channel.periodFrames
    channel.pending = undefined
  }

  observeActions(events: readonly ActionEvent[], actions: readonly ActionRecord[], audit: readonly EffectAuditRecord[] = []): void {
    for (; this.recordCursor < actions.length; this.recordCursor++) {
      const action = actions[this.recordCursor]
      this.actionRecords.set(action.recordId, action)
    }
    for (; this.eventCursor < events.length; this.eventCursor++) {
      const event = events[this.eventCursor]
      const action = this.actionRecords.get(event.actionId)
      if (action) for (const channel of this.channels.values()) {
        if (channel.stopped) continue
        if (channel.studentId === 20060 && action.studentId === 20060 && action.ownerId === 20060
          && action.skillRef?.kind === 'ex' && event.type === 'started' && !channel.friendAction) {
          channel.targetIds = (action.targetIds ?? []).filter(id => this.mainStudentIds.has(id))
          if (channel.targetIds.length) {
            channel.friendAction = action.recordId
            channel.nextDue = event.frame + channel.periodFrames!
          }
        }
        if (!channel.counter) continue
        const ids = channel.counter.observe(event, action)
        if (!ids || channel.pending) continue // Same coalescing policy as interval triggers.
        if (event.frame < channel.cooldownUntil && channel.studentId !== 10117) continue
        const targets = channel.inheritExTarget ? action.targetIds ?? [] : channel.targetIds
        if (channel.inheritExTarget && (targets.length !== 1 || !this.mainStudentIds.has(targets[0]))) {
          this.diagnostics.push({ studentId: channel.studentId, frame: event.frame, actionId: action.recordId,
            code: 'NS_TRIGGER_TARGET_UNRESOLVED', path: `${channel.studentId}:${channel.skillRef?.kind}`,
            message: '关联 EX 未指定唯一出战前锋目标，自动 NS 已跳过' })
          continue
        }
        channel.targetIds = [...targets]
        channel.pending = { id: `auto-ns-v${this.result.config?.ruleVersion ?? rules.nsScheduling.version}-${channel.slotIndex}-${channel.sequence++}`,
          slotIndex: channel.slotIndex, studentId: channel.studentId, skillRef: channel.skillRef!, triggerFrame: event.frame,
          triggerActionIds: ids, targetIds: [...targets], status: 'waiting', waits: [] }
        this.result.records.push(channel.pending)
      }
      if (event.type !== 'interrupted') continue
      const record = this.byActionId.get(event.actionId)
      const channel = record && this.channels.get(record.slotIndex)
      if (!record || !channel) continue
      record.status = 'interrupted'
      record.message = '自动 NS 施放被中断，后续自动调度已暂停（已生效效果保留）'
      channel.stopped = true
      this.diagnostics.push({ studentId: record.studentId, frame: event.frame, actionId: event.actionId,
        code: 'AUTO_NS_INTERRUPTED', path: `${record.studentId}:${record.skillRef.kind}`, message: record.message })
    }
    for (; this.auditCursor < audit.length; this.auditCursor++) {
      const row = audit[this.auditCursor]
      if (row.skillRef.kind !== 'ex' && row.skillRef.kind !== 'extra_passive') continue
      for (const channel of this.channels.values()) {
        if (channel.stopped || channel.studentId !== row.issuerId || channel.trigger?.kind !== 'effect_event') continue
        this.observeEffect(channel, row, channel.trigger.effect)
      }
    }
  }

  private observeEffect(channel: Channel, row: EffectAuditRecord, kind: string): void {
    const { effectId, actionId, action, frame, targetIds } = row
    if (kind === 'regen_end') {
      if (row.skillRef.kind !== 'extra_passive' || row.effectType !== 'Regen' || !targetIds.includes(channel.studentId)) return
      if (action === 'applied' && effectId == null && row.expiresAt != null) {
        channel.dueEvents.push({ frame: row.expiresAt, actionId })
        channel.dueEvents.sort((left, right) => left.frame - right.frame)
      } else if (effectId != null && action === 'applied') {
        channel.sources.set(effectId, actionId ?? '')
      } else if (effectId != null && channel.sources.has(effectId)) {
        const parent = channel.sources.get(effectId)
        channel.sources.delete(effectId)
        if (action === 'expired' || action === 'dispelled') {
          channel.dueEvents.push({ frame, actionId: parent || undefined })
          channel.dueEvents.sort((left, right) => left.frame - right.frame)
        }
      }
      return
    }
    if (row.skillRef.kind !== 'ex') return
    const source = actionId ? this.actionRecords.get(actionId) : undefined
    const ownCast = source?.actionType === 'EX' && source.ownerId === channel.studentId && source.studentId === channel.studentId
    if (kind === 'form_end') {
      if (!targetIds.includes(channel.studentId) || row.effectType !== 'Special') return
      const key = row.detail?.split(/[= ]/, 1)[0]
      if (key === 'Dummy_CH0309_FragmentAmmo') {
        if (action === 'applied' && ownCast && channel.lastFormEffectId != null) {
          channel.sources.delete(channel.lastFormEffectId)
          channel.lastFormEffectId = undefined
        }
        return
      }
      if (key !== 'Buff_FormConversion' || effectId == null) return
      if (action === 'applied' && ownCast) {
        channel.sources.set(effectId, source.recordId)
        channel.lastFormEffectId = effectId
        return
      }
      const parent = channel.sources.get(effectId)
      channel.sources.delete(effectId)
      if (channel.lastFormEffectId === effectId) channel.lastFormEffectId = undefined
      if (!parent || (action !== 'expired' && action !== 'dispelled')) return
      channel.evidence.push(parent)
    } else if (kind === 'shield_end' || kind === 'amplifier_end') {
      if (effectId == null || !targetIds.includes(channel.studentId)) return
      if (kind === 'shield_end' ? row.effectType !== 'TacticalShield' : row.stat !== 'AttackPower_Coefficient') return
      if (action === 'applied' && ownCast) channel.sources.set(effectId, source.recordId)
      const parent = channel.sources.get(effectId)
      if (!parent || action === 'applied') return
      channel.sources.delete(effectId)
      if (action !== 'expired' && !(kind === 'shield_end' && action === 'dispelled')) return
      channel.evidence.push(parent)
    } else {
      if (!ownCast || action !== 'applied' || channel.pending) return
      const slow = kind === 'slow_applied'
      if (slow ? row.stat !== 'MoveSpeed_Coefficient' || !targetIds.includes(-1) : row.effectType !== 'Dispel') return
      const threshold = slow ? 4 : 3
      const gained = slow ? 1 : row.value ?? 0
      for (let i = 0; i < gained && channel.evidence.length < threshold; i++) channel.evidence.push(source.recordId)
      if (channel.evidence.length < threshold) return
    }
    const ids = [...new Set(channel.evidence)]
    channel.evidence = []
    if (channel.pending) return
    channel.pending = { id: `auto-ns-v${this.result.config?.ruleVersion}-${channel.slotIndex}-${channel.sequence++}`,
      slotIndex: channel.slotIndex, studentId: channel.studentId, skillRef: channel.skillRef!, triggerFrame: frame,
      triggerActionIds: ids, targetIds: [...channel.targetIds], status: 'waiting', waits: [] }
    this.result.records.push(channel.pending)
  }

  finish(maxFrame: number): void {
    for (const record of this.result.records) {
      const last = record.waits.at(-1)
      if (last && last.endFrame == null) last.endFrame = maxFrame
    }
  }
}
