import type { NsScheduleTrigger } from '../../domain/rules/nsSchedulingRules'
import type { ActionEvent, ActionRecord } from '../model/types'

type CountTrigger = Extract<NsScheduleTrigger, { kind: 'ex_count' | 'attack_count' | 'ammo' }>

/** Counts execution evidence, never animation estimates or attempted user intents. */
export class ActionTriggerCounter {
  private readonly seen = new Set<string>()
  private pendingIds: string[] = []

  private readonly studentId: number
  private readonly trigger: CountTrigger

  constructor(studentId: number, trigger: CountTrigger) {
    this.studentId = studentId
    this.trigger = trigger
  }

  observe(event: ActionEvent, action: ActionRecord): string[] | undefined {
    if (event.actionId !== action.recordId || event.studentId !== action.studentId || event.slotIndex !== action.slotIndex) return
    const trigger = this.trigger
    if (trigger.kind === 'attack_count' || trigger.kind === 'ammo') {
      if (trigger.formOnly && event.studentId === this.studentId && action.actionType === 'EX'
        && event.type === 'started' && action.ownerId === action.studentId) this.pendingIds = []
      if (action.studentId !== this.studentId || action.actionType !== 'AA' || action.isManualOverride
        || event.type !== 'completed' || action.status !== 'completed' || action.wasInterrupted
        || event.frame !== action.endFrame || event.attackCountAfter !== event.attackCountBefore + 1) return
      if (trigger.formOnly && !action.inForm) {
        this.pendingIds = []
        return
      }
      if (trigger.kind === 'ammo' && (event.ammoAfter > trigger.threshold || event.ammoAfter >= event.ammoBefore)) return
    } else {
      if (action.actionType !== 'EX' || event.type !== trigger.phase
        || action.ownerId !== action.studentId
        || (trigger.scope === 'self' ? action.studentId !== this.studentId : action.studentId === this.studentId)
        || (trigger.regularOnly && action.skillRef?.kind !== 'ex')) return
      if (trigger.phase === 'started' && event.frame !== action.startFrame) return
      if (trigger.phase === 'completed' && (action.status !== 'completed' || action.wasInterrupted || event.frame !== action.endFrame)) return
    }
    if (this.seen.has(action.recordId)) return
    this.seen.add(action.recordId)
    this.pendingIds.push(action.recordId)
    if (trigger.kind !== 'ammo' && this.pendingIds.length < trigger.count) return
    const ids = this.pendingIds
    this.pendingIds = []
    return ids
  }
}
