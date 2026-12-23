import { expect, it } from 'vitest'
import { ActionTriggerCounter } from './ActionTriggerCounter'
import type { ActionEvent, ActionRecord } from '../model/types'

function evidence(id: string, patch: Partial<ActionRecord> = {}, eventPatch: Partial<ActionEvent> = {}) {
  const action: ActionRecord = { recordId: id, studentId: 1, ownerId: 1, slotIndex: 0, actionType: 'EX',
    startFrame: 10, endFrame: 50, status: 'completed', wasInterrupted: false, isManualOverride: false,
    skillRef: { kind: 'ex' }, ...patch }
  const event: ActionEvent = { frame: 50, actionId: id, studentId: action.studentId, slotIndex: action.slotIndex,
    type: 'completed', ammoBefore: 1, ammoAfter: 0, attackCountBefore: 0, attackCountAfter: 1, ...eventPatch }
  return [event, action] as const
}

it('counts each completed self EX once, ignores copies/special EX/interruption and resets at N', () => {
  const counter = new ActionTriggerCounter(1, { kind: 'ex_count', count: 2, phase: 'completed', scope: 'self', regularOnly: true })
  for (const [patch, eventPatch] of [
    [{ ownerId: 2 }, {}], [{ studentId: 2, ownerId: 2 }, {}], [{ wasInterrupted: true }, {}],
    [{ status: 'running' }, {}], [{ skillRef: { kind: 'public' } }, {}], [{}, { frame: 49 }],
    [{}, { studentId: 2 }], [{}, { slotIndex: 3 }], [{}, { actionId: 'different' }],
  ] as Array<[Partial<ActionRecord>, Partial<ActionEvent>]>) {
    expect(counter.observe(...evidence('invalid', patch, eventPatch))).toBeUndefined()
  }
  const first = evidence('first')
  expect(counter.observe(...first)).toBeUndefined()
  expect(counter.observe(...first)).toBeUndefined()
  expect(counter.observe(...evidence('second'))).toEqual(['first', 'second'])
  expect(counter.observe(...evidence('third'))).toBeUndefined()
  expect(counter.observe(...evidence('fourth'))).toEqual(['third', 'fourth'])
})

it('distinguishes EX start from completion and supports a separate other-ally scope', () => {
  const counter = new ActionTriggerCounter(1, { kind: 'ex_count', count: 1, phase: 'started', scope: 'other_allies', regularOnly: true })
  expect(counter.observe(...evidence('self', {}, { type: 'started', frame: 10 }))).toBeUndefined()
  expect(counter.observe(...evidence('completed', { studentId: 2, ownerId: 2 }))).toBeUndefined()
  expect(counter.observe(...evidence('ally', { studentId: 2, ownerId: 2, status: 'running' }, { type: 'started', frame: 10 }))).toEqual(['ally'])
})

it('counts only verified completed normal attacks, never estimates or interrupted attacks', () => {
  const counter = new ActionTriggerCounter(1, { kind: 'attack_count', count: 2 })
  for (const [patch, eventPatch] of [
    [{ isManualOverride: true }, {}], [{ wasInterrupted: true }, {}], [{ studentId: 2 }, {}],
    [{}, { type: 'started' }], [{}, { attackCountAfter: 0 }], [{}, { frame: 49 }],
  ] as Array<[Partial<ActionRecord>, Partial<ActionEvent>]>) {
    expect(counter.observe(...evidence('invalid', { actionType: 'AA', ...patch }, eventPatch))).toBeUndefined()
  }
  const first = evidence('aa1', { actionType: 'AA' })
  expect(counter.observe(...first)).toBeUndefined()
  expect(counter.observe(...first)).toBeUndefined()
  expect(counter.observe(...evidence('aa2', { actionType: 'AA' }))).toEqual(['aa1', 'aa2'])
})
