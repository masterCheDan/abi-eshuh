import { create } from 'zustand'
import type { Student } from '../types/student'
import { isInTransaction, onTransactionCommit } from './simulationTransaction'
import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'
import { useBossStore } from './useBossStore'
import { useNsSchedulingStore } from './useNsSchedulingStore'
import { useDamageStore } from './useDamageStore'
import { useMultiTargetStore } from './useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from './useOilCrabStore'
import {
  captureCurrentPlanRecord,
  isSamePlanRecord,
  tryCaptureCurrentPlanRecord,
  type PlanSnapshotRecord,
} from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'

const MAX_HISTORY = 100

let suspendDepth = 0
let dirtyInTransaction = false
const commitSubscribers = new Set<(record: PlanSnapshotRecord) => void>()
const captureErrorSubscribers = new Set<(error: string) => void>()

export function withHistorySuspended<T>(action: () => T): T {
  suspendDepth++
  try {
    return action()
  } finally {
    suspendDepth--
    if (suspendDepth === 0) {
      dirtyInTransaction = false
    }
  }
}

export function onPlanCommitted(listener: (record: PlanSnapshotRecord) => void): () => void {
  commitSubscribers.add(listener)
  return () => {
    commitSubscribers.delete(listener)
  }
}

export function onPlanCaptureError(listener: (error: string) => void): () => void {
  captureErrorSubscribers.add(listener)
  return () => {
    captureErrorSubscribers.delete(listener)
  }
}

function notifyCommitted(record: PlanSnapshotRecord): void {
  for (const listener of commitSubscribers) {
    listener(record)
  }
}

function notifyCaptureError(error: string): void {
  for (const listener of captureErrorSubscribers) {
    listener(error)
  }
}

export interface HistoryShortcutEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  target: EventTarget | null
}

interface EditableTargetLike {
  tagName?: string
  isContentEditable?: boolean
  getAttribute?: (name: string) => string | null
  closest?: (selector: string) => unknown
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as EditableTargetLike
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) {
    return true
  }
  if (el.isContentEditable === true) return true
  const contentEditable = el.getAttribute?.('contenteditable')
  if (contentEditable === '' || contentEditable === 'true' || contentEditable === 'plaintext-only') {
    return true
  }
  if (typeof el.closest === 'function' && el.closest(EDITABLE_SELECTOR) != null) {
    return true
  }
  return false
}

export function resolveHistoryShortcut(event: HistoryShortcutEvent): 'undo' | 'redo' | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null
  if (isEditableEventTarget(event.target)) return null
  const hasPrimaryModifier = (event.ctrlKey || event.metaKey) && !(event.ctrlKey && event.metaKey)
  if (!hasPrimaryModifier) return null

  const key = event.key.toLowerCase()
  if (key === 'z') {
    return event.shiftKey ? 'redo' : 'undo'
  }
  if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) {
    return 'redo'
  }
  return null
}

interface PlanHistoryStore {
  past: PlanSnapshotRecord[]
  present: PlanSnapshotRecord | null
  future: PlanSnapshotRecord[]
  /** True when the latest live state failed serialization; raw live facts remain untouched and undo reverts to `present`. */
  hasUnserializableHead: boolean
  captureError: string | null
  canUndo: boolean
  canRedo: boolean
  resetHistory: (snapshot?: PlanSnapshotRecord | null) => void
  undo: (students: ReadonlyMap<number, Student>) => boolean
  redo: (students: ReadonlyMap<number, Student>) => boolean
}

export const usePlanHistoryStore = create<PlanHistoryStore>((set, get) => ({
  past: [],
  present: tryCaptureCurrentPlanRecord(),
  future: [],
  hasUnserializableHead: false,
  captureError: null,
  canUndo: false,
  canRedo: false,

  resetHistory: (snapshot) => {
    const baseline = snapshot === undefined ? tryCaptureCurrentPlanRecord() : snapshot
    set({
      past: [],
      present: baseline,
      future: [],
      hasUnserializableHead: false,
      captureError: null,
      canUndo: false,
      canRedo: false,
    })
  },

  undo: (students) => {
    const { past, present, future, hasUnserializableHead } = get()

    // If the live state is currently unserializable, undo restores the last valid `present` without losing raw facts.
    if (hasUnserializableHead && present) {
      const applied = withHistorySuspended(() =>
        restorePlanCodeIntoStores(present.code, students, {
          frameLimit: present.frameLimit,
          suggestions: present.suggestions,
        }),
      )
      if ('error' in applied) return false
      set({
        hasUnserializableHead: false,
        captureError: null,
        canUndo: past.length > 0,
        canRedo: future.length > 0,
      })
      notifyCommitted(present)
      return true
    }

    if (past.length === 0) return false
    const target = past[past.length - 1]
    const applied = withHistorySuspended(() =>
      restorePlanCodeIntoStores(target.code, students, {
        frameLimit: target.frameLimit,
        suggestions: target.suggestions,
      }),
    )
    if ('error' in applied) return false

    const nextPast = past.slice(0, -1)
    const nextFuture = present ? [present, ...future] : future
    set({
      past: nextPast,
      present: target,
      future: nextFuture,
      hasUnserializableHead: false,
      captureError: null,
      canUndo: nextPast.length > 0,
      canRedo: nextFuture.length > 0,
    })
    notifyCommitted(target)
    return true
  },

  redo: (students) => {
    const { past, present, future } = get()
    if (future.length === 0) return false
    const target = future[0]
    const applied = withHistorySuspended(() =>
      restorePlanCodeIntoStores(target.code, students, {
        frameLimit: target.frameLimit,
        suggestions: target.suggestions,
      }),
    )
    if ('error' in applied) return false

    const nextFuture = future.slice(1)
    const nextPast = present ? [...past, present] : past
    set({
      past: nextPast,
      present: target,
      future: nextFuture,
      hasUnserializableHead: false,
      captureError: null,
      canUndo: nextPast.length > 0,
      canRedo: nextFuture.length > 0,
    })
    notifyCommitted(target)
    return true
  },
}))

function captureStoreChange(): void {
  const captured = captureCurrentPlanRecord()
  const state = usePlanHistoryStore.getState()

  if (!captured.ok) {
    usePlanHistoryStore.setState({
      hasUnserializableHead: true,
      captureError: captured.error,
      future: [],
      canUndo: state.present !== null || state.past.length > 0,
      canRedo: false,
    })
    notifyCaptureError(captured.error)
    return
  }

  const next = captured.record
  if (state.present === null) {
    usePlanHistoryStore.setState({
      present: next,
      hasUnserializableHead: false,
      captureError: null,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
    })
    notifyCommitted(next)
    return
  }

  if (isSamePlanRecord(state.present, next)) {
    if (state.hasUnserializableHead || state.captureError !== null) {
      usePlanHistoryStore.setState({
        hasUnserializableHead: false,
        captureError: null,
        canUndo: state.past.length > 0,
        canRedo: state.future.length > 0,
      })
      notifyCommitted(next)
    }
    return
  }

  const trimmedPast =
    state.past.length >= MAX_HISTORY
      ? state.past.slice(state.past.length - MAX_HISTORY + 1)
      : state.past
  const nextPast = [...trimmedPast, state.present]
  usePlanHistoryStore.setState({
    past: nextPast,
    present: next,
    future: [],
    hasUnserializableHead: false,
    captureError: null,
    canUndo: true,
    canRedo: false,
  })
  notifyCommitted(next)
}

function handleStoreMutation(): void {
  if (suspendDepth > 0) return
  if (isInTransaction()) {
    dirtyInTransaction = true
    return
  }
  captureStoreChange()
}

useSquadStore.subscribe(handleStoreMutation)
useTimelineStore.subscribe(handleStoreMutation)
useBossStore.subscribe(handleStoreMutation)
useNsSchedulingStore.subscribe(handleStoreMutation)
useDamageStore.subscribe(handleStoreMutation)
useMultiTargetStore.subscribe(handleStoreMutation)
useOilCrabStore.subscribe(() => {
  if (useBossStore.getState().selectedBossId === OIL_CRAB_BOSS_ID) {
    handleStoreMutation()
  }
})

onTransactionCommit(() => {
  if (suspendDepth > 0) {
    dirtyInTransaction = false
    return
  }
  if (!dirtyInTransaction) return
  dirtyInTransaction = false
  captureStoreChange()
})
