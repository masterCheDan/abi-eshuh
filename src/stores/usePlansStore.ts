import { create } from 'zustand'
import type { Student } from '../types/student'
import type { NsSuggestion } from '../types/timeline'
import {
  captureCurrentPlanRecord,
  createEmptyPlanRecord,
  isSamePlanRecord,
  tryCaptureCurrentPlanRecord,
  type PlanSnapshotRecord,
} from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'
import {
  onPlanCaptureError,
  onPlanCommitted,
  usePlanHistoryStore,
  withHistorySuspended,
} from './usePlanHistoryStore'

export const PLANS_STORAGE_KEY = 'abi-plans'
const MAX_NAME_LENGTH = 60

export interface SavedPlan {
  id: string
  name: string
  snapshot: PlanSnapshotRecord
  createdAt: number
  updatedAt: number
}

export type PlanStorageError =
  | { kind: 'corrupted' }
  | { kind: 'corrupted_plan'; detail?: string }
  | { kind: 'save_blocked'; detail?: string }
  | { kind: 'quota' }
  | { kind: 'write_failed' }
  | { kind: 'read_failed' }

interface StoredPlansEnvelope {
  version: 1
  activePlanId: string
  plans: SavedPlan[]
}

function newPlanId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `plan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; code?: number; message?: string }
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    (typeof e.message === 'string' && /quota/i.test(e.message))
  )
}

function isValidSuggestion(value: unknown): value is NsSuggestion {
  if (!value || typeof value !== 'object') return false
  const s = value as Partial<NsSuggestion>
  return (
    typeof s.id === 'string' &&
    s.id.length > 0 &&
    typeof s.slotIndex === 'number' &&
    Number.isInteger(s.slotIndex) &&
    s.slotIndex >= 0 &&
    Boolean(s.block) &&
    typeof s.block === 'object'
  )
}

function isValidSnapshotRecord(value: unknown): value is PlanSnapshotRecord {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<PlanSnapshotRecord>
  if (typeof candidate.code !== 'string' || candidate.code.length === 0) return false
  const fl = candidate.frameLimit
  if (fl !== null && (typeof fl !== 'number' || !Number.isInteger(fl) || fl < 0)) return false
  if (candidate.suggestions !== undefined) {
    if (!Array.isArray(candidate.suggestions) || !candidate.suggestions.every(isValidSuggestion)) {
      return false
    }
  }
  return true
}

function parseSavedPlan(value: unknown): SavedPlan | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<SavedPlan>
  if (typeof candidate.id !== 'string' || !candidate.id.trim()) return null
  if (typeof candidate.name !== 'string' || !candidate.name.trim()) return null
  if (!isValidSnapshotRecord(candidate.snapshot)) return null
  const now = Date.now()
  const suggestions =
    candidate.snapshot.suggestions && candidate.snapshot.suggestions.length > 0
      ? structuredClone(candidate.snapshot.suggestions)
      : undefined
  return {
    id: candidate.id,
    name: candidate.name.trim().slice(0, MAX_NAME_LENGTH),
    snapshot: {
      code: candidate.snapshot.code,
      frameLimit: candidate.snapshot.frameLimit,
      ...(suggestions ? { suggestions } : {}),
    },
    createdAt: typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt) ? candidate.createdAt : now,
    updatedAt: typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt) ? candidate.updatedAt : now,
  }
}

function persistPlans(plans: SavedPlan[], activePlanId: string): PlanStorageError | null {
  if (typeof localStorage === 'undefined') return { kind: 'write_failed' }
  const payload: StoredPlansEnvelope = {
    version: 1,
    activePlanId,
    plans,
  }
  try {
    localStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify(payload))
    return null
  } catch (err) {
    return isQuotaError(err) ? { kind: 'quota' } : { kind: 'write_failed' }
  }
}

function nextDefaultName(plans: readonly SavedPlan[], prefix = 'Plan'): string {
  const existing = new Set(plans.map((p) => p.name))
  let n = plans.length + 1
  while (existing.has(`${prefix} ${n}`)) n++
  return `${prefix} ${n}`
}

const DEFAULT_PLAN_PREFIX: Record<'zh' | 'en' | 'ja', string> = {
  zh: '方案',
  en: 'Plan',
  ja: '編成',
}

export function defaultPlanNameForLocale(locale: 'zh' | 'en' | 'ja', index = 1): string {
  return `${DEFAULT_PLAN_PREFIX[locale]} ${index}`
}

export function hasSavedPlansInStorage(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    const raw = localStorage.getItem(PLANS_STORAGE_KEY)
    return typeof raw === 'string' && raw.length > 0
  } catch {
    return false
  }
}

function clearTransientSaveError(current: PlanStorageError | null): PlanStorageError | null {
  if (
    current?.kind === 'quota' ||
    current?.kind === 'write_failed' ||
    current?.kind === 'save_blocked'
  ) {
    return null
  }
  return current
}

interface PlansStore {
  plans: SavedPlan[]
  activePlanId: string | null
  hydrated: boolean
  storageError: PlanStorageError | null
  hydrate: (students: ReadonlyMap<number, Student>, defaultPlanName?: string) => void
  createPlan: (students: ReadonlyMap<number, Student>, name?: string) => SavedPlan | null
  switchPlan: (id: string, students: ReadonlyMap<number, Student>) => boolean
  renamePlan: (id: string, name: string) => boolean
  deletePlan: (id: string, students: ReadonlyMap<number, Student>) => boolean
  syncActivePlan: (record?: PlanSnapshotRecord) => void
  reportSaveBlocked: (detail: string) => void
  clearStorageError: () => void
}

export const usePlansStore = create<PlansStore>((set, get) => ({
  plans: [],
  activePlanId: null,
  hydrated: false,
  storageError: null,

  hydrate: (students, defaultPlanName = '方案 1') => {
    let raw: string | null
    try {
      raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PLANS_STORAGE_KEY) : null
    } catch {
      const snapshot = tryCaptureCurrentPlanRecord() ?? createEmptyPlanRecord()
      const now = Date.now()
      const fallback: SavedPlan = {
        id: newPlanId(),
        name: defaultPlanName,
        snapshot,
        createdAt: now,
        updatedAt: now,
      }
      usePlanHistoryStore.getState().resetHistory(snapshot)
      set({
        plans: [fallback],
        activePlanId: fallback.id,
        hydrated: true,
        storageError: { kind: 'read_failed' },
      })
      return
    }

    if (!raw) {
      const captured = captureCurrentPlanRecord()
      const snapshot = captured.ok ? captured.record : createEmptyPlanRecord()
      const now = Date.now()
      const initial: SavedPlan = {
        id: newPlanId(),
        name: defaultPlanName,
        snapshot,
        createdAt: now,
        updatedAt: now,
      }
      const writeError = captured.ok
        ? persistPlans([initial], initial.id)
        : ({ kind: 'save_blocked', detail: captured.error } as const)
      usePlanHistoryStore.getState().resetHistory(snapshot)
      set({
        plans: [initial],
        activePlanId: initial.id,
        hydrated: true,
        storageError: writeError,
      })
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      const snapshot = tryCaptureCurrentPlanRecord() ?? createEmptyPlanRecord()
      const now = Date.now()
      const fallback: SavedPlan = {
        id: newPlanId(),
        name: defaultPlanName,
        snapshot,
        createdAt: now,
        updatedAt: now,
      }
      usePlanHistoryStore.getState().resetHistory(snapshot)
      set({
        plans: [fallback],
        activePlanId: fallback.id,
        hydrated: true,
        storageError: { kind: 'corrupted' },
      })
      return
    }

    const envelope = parsed && typeof parsed === 'object' ? (parsed as Partial<StoredPlansEnvelope>) : null
    const rawPlans = Array.isArray(envelope?.plans) ? envelope.plans : null
    const validPlans = rawPlans
      ? rawPlans.map(parseSavedPlan).filter((plan): plan is SavedPlan => plan !== null)
      : []

    if (!envelope || envelope.version !== 1 || !rawPlans || validPlans.length === 0) {
      const snapshot = tryCaptureCurrentPlanRecord() ?? createEmptyPlanRecord()
      const now = Date.now()
      const fallback: SavedPlan = {
        id: newPlanId(),
        name: defaultPlanName,
        snapshot,
        createdAt: now,
        updatedAt: now,
      }
      usePlanHistoryStore.getState().resetHistory(snapshot)
      set({
        plans: [fallback],
        activePlanId: fallback.id,
        hydrated: true,
        storageError: { kind: 'corrupted' },
      })
      return
    }

    const hadDroppedEntries = validPlans.length !== rawPlans.length
    const preferred = validPlans.find((p) => p.id === envelope.activePlanId) ?? validPlans[0]
    const candidates = [preferred, ...validPlans.filter((p) => p.id !== preferred.id)]

    let restoredPlan: SavedPlan | null = null
    let firstError: string | undefined

    for (const candidate of candidates) {
      const res = withHistorySuspended(() =>
        restorePlanCodeIntoStores(candidate.snapshot.code, students, {
          frameLimit: candidate.snapshot.frameLimit,
          suggestions: candidate.snapshot.suggestions,
        }),
      )
      if (!('error' in res)) {
        restoredPlan = candidate
        break
      }
      if (!firstError) firstError = res.error
    }

    if (!restoredPlan) {
      const snapshot = tryCaptureCurrentPlanRecord() ?? createEmptyPlanRecord()
      const now = Date.now()
      const fallback: SavedPlan = {
        id: newPlanId(),
        name: defaultPlanName,
        snapshot,
        createdAt: now,
        updatedAt: now,
      }
      usePlanHistoryStore.getState().resetHistory(snapshot)
      set({
        plans: [fallback],
        activePlanId: fallback.id,
        hydrated: true,
        storageError: { kind: 'corrupted_plan', detail: firstError },
      })
      return
    }

    usePlanHistoryStore.getState().resetHistory(restoredPlan.snapshot)
    const storageError: PlanStorageError | null = firstError
      ? { kind: 'corrupted_plan', detail: firstError }
      : hadDroppedEntries
        ? { kind: 'corrupted' }
        : null

    set({
      plans: validPlans,
      activePlanId: restoredPlan.id,
      hydrated: true,
      storageError,
    })
  },

  syncActivePlan: (record) => {
    const { plans, activePlanId, hydrated, storageError } = get()
    if (!hydrated || !activePlanId || plans.length === 0) return

    let next: PlanSnapshotRecord
    if (record) {
      next = record
    } else {
      const captured = captureCurrentPlanRecord()
      if (!captured.ok) {
        set({ storageError: { kind: 'save_blocked', detail: captured.error } })
        return
      }
      next = captured.record
    }

    const active = plans.find((p) => p.id === activePlanId)
    if (!active) return
    if (isSamePlanRecord(active.snapshot, next)) {
      if (storageError?.kind === 'save_blocked') {
        set({ storageError: null })
      }
      return
    }

    const now = Date.now()
    const nextPlans = plans.map((p) =>
      p.id === activePlanId ? { ...p, snapshot: next, updatedAt: now } : p,
    )
    const writeError = persistPlans(nextPlans, activePlanId)
    const nextError = writeError ?? clearTransientSaveError(storageError)

    set({ plans: nextPlans, storageError: nextError })
  },

  reportSaveBlocked: (detail) => {
    if (!get().hydrated) return
    set({ storageError: { kind: 'save_blocked', detail } })
  },

  createPlan: (students, name) => {
    const { plans, activePlanId, storageError } = get()
    const captured = captureCurrentPlanRecord()
    if (!captured.ok) {
      set({ storageError: { kind: 'save_blocked', detail: captured.error } })
      return null
    }

    const now = Date.now()
    const flushedPlans = activePlanId
      ? plans.map((p) =>
          p.id === activePlanId ? { ...p, snapshot: captured.record, updatedAt: now } : p,
        )
      : plans

    const emptySnapshot = createEmptyPlanRecord()
    const applied = withHistorySuspended(() =>
      restorePlanCodeIntoStores(emptySnapshot.code, students, {
        frameLimit: emptySnapshot.frameLimit,
        suggestions: emptySnapshot.suggestions,
      }),
    )
    if ('error' in applied) return null

    const trimmedName = name?.trim().slice(0, MAX_NAME_LENGTH)
    const created: SavedPlan = {
      id: newPlanId(),
      name: trimmedName || nextDefaultName(flushedPlans),
      snapshot: emptySnapshot,
      createdAt: now,
      updatedAt: now,
    }
    const nextPlans = [...flushedPlans, created]
    const writeError = persistPlans(nextPlans, created.id)
    const nextError = writeError ?? clearTransientSaveError(storageError)

    usePlanHistoryStore.getState().resetHistory(emptySnapshot)
    set({
      plans: nextPlans,
      activePlanId: created.id,
      hydrated: true,
      storageError: nextError,
    })
    return created
  },

  switchPlan: (id, students) => {
    const { plans, activePlanId, storageError } = get()
    if (id === activePlanId) return true
    const target = plans.find((p) => p.id === id)
    if (!target) return false

    const captured = captureCurrentPlanRecord()
    if (!captured.ok) {
      set({ storageError: { kind: 'save_blocked', detail: captured.error } })
      return false
    }

    const applied = withHistorySuspended(() =>
      restorePlanCodeIntoStores(target.snapshot.code, students, {
        frameLimit: target.snapshot.frameLimit,
        suggestions: target.snapshot.suggestions,
      }),
    )
    if ('error' in applied) {
      set({ storageError: { kind: 'corrupted_plan', detail: applied.error } })
      return false
    }

    const now = Date.now()
    const nextPlans = activePlanId
      ? plans.map((p) =>
          p.id === activePlanId ? { ...p, snapshot: captured.record, updatedAt: now } : p,
        )
      : plans
    const writeError = persistPlans(nextPlans, id)
    const nextError = writeError ?? clearTransientSaveError(storageError)

    usePlanHistoryStore.getState().resetHistory(target.snapshot)
    set({
      plans: nextPlans,
      activePlanId: id,
      storageError: nextError,
    })
    return true
  },

  renamePlan: (id, name) => {
    const trimmed = name.trim().slice(0, MAX_NAME_LENGTH)
    if (!trimmed) return false
    const { plans, activePlanId, storageError } = get()
    if (!plans.some((p) => p.id === id)) return false

    const now = Date.now()
    const nextPlans = plans.map((p) =>
      p.id === id ? { ...p, name: trimmed, updatedAt: now } : p,
    )
    const writeError = activePlanId ? persistPlans(nextPlans, activePlanId) : null
    const nextError = writeError ?? (storageError?.kind === 'quota' || storageError?.kind === 'write_failed' ? null : storageError)

    set({ plans: nextPlans, storageError: nextError })
    return true
  },

  deletePlan: (id, students) => {
    const { plans, activePlanId, storageError } = get()
    if (plans.length <= 1) return false
    const index = plans.findIndex((p) => p.id === id)
    if (index < 0) return false

    const remaining = plans.filter((p) => p.id !== id)
    if (id !== activePlanId) {
      const writeError = activePlanId ? persistPlans(remaining, activePlanId) : null
      const nextError = writeError ?? (storageError?.kind === 'quota' || storageError?.kind === 'write_failed' ? null : storageError)
      set({ plans: remaining, storageError: nextError })
      return true
    }

    const preferredIndex = Math.min(index, remaining.length - 1)
    const orderedCandidates = [
      remaining[preferredIndex],
      ...remaining.filter((_, i) => i !== preferredIndex),
    ]

    let nextActive: SavedPlan | null = null
    let firstError: string | undefined
    for (const candidate of orderedCandidates) {
      const res = withHistorySuspended(() =>
        restorePlanCodeIntoStores(candidate.snapshot.code, students, {
          frameLimit: candidate.snapshot.frameLimit,
          suggestions: candidate.snapshot.suggestions,
        }),
      )
      if (!('error' in res)) {
        nextActive = candidate
        break
      }
      if (!firstError) firstError = res.error
    }

    if (!nextActive) {
      set({ storageError: { kind: 'corrupted_plan', detail: firstError } })
      return false
    }

    const writeError = persistPlans(remaining, nextActive.id)
    const nextError = writeError ?? clearTransientSaveError(storageError)

    usePlanHistoryStore.getState().resetHistory(nextActive.snapshot)
    set({
      plans: remaining,
      activePlanId: nextActive.id,
      storageError: nextError,
    })
    return true
  },

  clearStorageError: () => set({ storageError: null }),
}))

onPlanCommitted((record) => {
  usePlansStore.getState().syncActivePlan(record)
})

onPlanCaptureError((detail) => {
  usePlansStore.getState().reportSaveBlocked(detail)
})
