import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baselineStudent } from '../engine/baseline/fixtures'
import type { Student } from '../types/student'
import { createEmptyPlanRecord } from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'
import { assignStudent, removeStudent } from './squadTimeline'
import { useBossStore } from './useBossStore'
import { useDamageStore } from './useDamageStore'
import { usePlanHistoryStore, withHistorySuspended } from './usePlanHistoryStore'
import { PLANS_STORAGE_KEY, usePlansStore } from './usePlansStore'
import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'

interface MockStorageOptions {
  throwOnSet?: Error | null
  throwOnGet?: Error | null
}

function createMockStorage(options: MockStorageOptions = {}) {
  const data = new Map<string, string>()
  return {
    data,
    options,
    getItem: (key: string) => {
      if (options.throwOnGet) throw options.throwOnGet
      return data.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (options.throwOnSet) throw options.throwOnSet
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => {
      data.clear()
    },
  }
}

describe('usePlansStore', () => {
  const s1 = baselineStudent(900001)
  const s2 = baselineStudent(900002)
  const students = new Map<number, Student>([
    [s1.Id, s1],
    [s2.Id, s2],
  ])

  let storage: ReturnType<typeof createMockStorage>

  beforeEach(() => {
    storage = createMockStorage()
    vi.stubGlobal('localStorage', storage)
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, students, { frameLimit: null })
    })
    usePlansStore.setState({
      plans: [],
      activePlanId: null,
      hydrated: false,
      storageError: null,
    })
    usePlanHistoryStore.getState().resetHistory()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('supports create, switch, rename, delete, and preserves edits, manual eventIds, and pending suggestions across switch and reload', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const firstId = usePlansStore.getState().activePlanId!
    expect(usePlansStore.getState().plans).toHaveLength(1)
    expect(usePlansStore.getState().plans[0].name).toBe('方案 1')

    const pendingSuggestion = {
      id: 'pending-ns-1',
      slotIndex: 0,
      block: {
        eventId: 'sugg-ev-1',
        type: 'ns' as const,
        name: s1.Skills.P.Name,
        startFrame: 420,
        studentId: s1.Id,
        targetIds: [s1.Id],
        skillRef: { kind: 'public' as const },
        triggerSource: 'manual' as const,
        trigger: { source: 'manual' as const, reasons: ['action_event' as const] },
      },
    }

    // Edit Plan 1 (with explicit manual eventId and a pending suggestion)
    assignStudent(0, s1)
    useBossStore.getState().selectBoss(2)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'p1-manual-ex',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 180,
      studentId: s1.Id,
      targetIds: [s1.Id],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    useTimelineStore.getState().replaceSuggestions([pendingSuggestion])
    useDamageStore.getState().setEnabled(true)
    useDamageStore.getState().setEnemy({ defense: 2500 })

    // Create Plan 2 -> starts clean, Plan 1 edits are preserved
    const second = usePlansStore.getState().createPlan(students, '方案 2')
    expect(second).not.toBeNull()
    expect(usePlansStore.getState().plans).toHaveLength(2)
    expect(usePlansStore.getState().activePlanId).toBe(second!.id)
    expect(useSquadStore.getState().config.slots[0].student).toBeNull()
    expect(useTimelineStore.getState().suggestions).toEqual([])
    expect(useBossStore.getState().selectedBossId).toBe(0)
    expect(usePlanHistoryStore.getState().canUndo).toBe(false)

    // Edit Plan 2
    assignStudent(1, s2)
    useBossStore.getState().selectBoss(5)
    expect(usePlansStore.getState().renamePlan(second!.id, '总力战 P2')).toBe(true)
    expect(usePlansStore.getState().plans.find((p) => p.id === second!.id)?.name).toBe('总力战 P2')
    expect(usePlansStore.getState().renamePlan(second!.id, '   ')).toBe(false)

    // Switch back to Plan 1 -> Plan 1's squad, manual eventId, pending suggestions, boss, and damage are restored
    expect(usePlansStore.getState().switchPlan(firstId, students)).toBe(true)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)
    expect(useTimelineStore.getState().lanes[0].skills).toHaveLength(1)
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('p1-manual-ex')
    expect(useTimelineStore.getState().lanes[0].skills[0].startFrame).toBe(180)
    expect(useTimelineStore.getState().suggestions).toEqual([pendingSuggestion])
    expect(useBossStore.getState().selectedBossId).toBe(2)
    expect(useDamageStore.getState().config.enemy.defense).toBe(2500)

    // Simulate reload: wipe in-memory stores, then re-hydrate from localStorage
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, students, { frameLimit: null })
    })
    usePlansStore.setState({ plans: [], activePlanId: null, hydrated: false, storageError: null })

    usePlansStore.getState().hydrate(students, '方案 1')
    expect(usePlansStore.getState().activePlanId).toBe(firstId)
    expect(usePlansStore.getState().plans).toHaveLength(2)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('p1-manual-ex')
    expect(useTimelineStore.getState().lanes[0].skills[0].startFrame).toBe(180)
    expect(useTimelineStore.getState().suggestions).toEqual([pendingSuggestion])
    expect(useBossStore.getState().selectedBossId).toBe(2)

    // Delete active Plan 1 -> switches to Plan 2 and restores Plan 2's state
    expect(usePlansStore.getState().deletePlan(firstId, students)).toBe(true)
    expect(usePlansStore.getState().plans).toHaveLength(1)
    expect(usePlansStore.getState().activePlanId).toBe(second!.id)
    expect(useSquadStore.getState().config.slots[1].student?.Id).toBe(s2.Id)
    expect(useBossStore.getState().selectedBossId).toBe(5)

    // Cannot delete the last remaining plan
    expect(usePlansStore.getState().deletePlan(second!.id, students)).toBe(false)
    expect(usePlansStore.getState().plans).toHaveLength(1)
  })

  it('blocks destructive persistence and plan switches when invalid target references exist, preserving raw facts', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const firstId = usePlansStore.getState().activePlanId!
    const second = usePlansStore.getState().createPlan(students, '方案 2')!
    expect(usePlansStore.getState().switchPlan(firstId, students)).toBe(true)

    assignStudent(0, s1)
    assignStudent(1, s2)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'ev-keep-raw-target',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 150,
      studentId: s1.Id,
      targetIds: [s2.Id],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    const persistedBefore = storage.getItem(PLANS_STORAGE_KEY)

    // Removing s2 leaves an invalid target reference -> must report save_blocked, keep raw targetIds, and not overwrite persisted plan
    removeStudent(1)
    expect(usePlansStore.getState().storageError?.kind).toBe('save_blocked')
    expect(useTimelineStore.getState().lanes[0].skills[0].targetIds).toEqual([s2.Id])
    expect(storage.getItem(PLANS_STORAGE_KEY)).toBe(persistedBefore)

    // Switching or creating while unsaveable is blocked to prevent losing raw facts
    expect(usePlansStore.getState().switchPlan(second.id, students)).toBe(false)
    expect(usePlansStore.getState().createPlan(students, '方案 3')).toBeNull()
    expect(usePlansStore.getState().activePlanId).toBe(firstId)

    // Undoing restores valid state and clears save_blocked
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(usePlansStore.getState().storageError).toBeNull()
    expect(usePlansStore.getState().switchPlan(second.id, students)).toBe(true)
  })

  it('protects against corrupted storage JSON and corrupted plan codes without losing current timeline', () => {
    // Prepare a live timeline before hydrating corrupted storage
    assignStudent(0, s1)
    storage.setItem(PLANS_STORAGE_KEY, '{corrupted-json')

    usePlansStore.getState().hydrate(students, '方案 1')
    expect(usePlansStore.getState().storageError).toEqual({ kind: 'corrupted' })
    expect(usePlansStore.getState().plans).toHaveLength(1)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)

    // Corrupted plan entry during switch leaves current plan and stores untouched
    const currentId = usePlansStore.getState().activePlanId!
    usePlansStore.setState((state) => ({
      plans: [
        ...state.plans,
        {
          id: 'bad-plan',
          name: 'Bad Plan',
          snapshot: { code: 'not-valid-base64!!!', frameLimit: null },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }))
    expect(usePlansStore.getState().switchPlan('bad-plan', students)).toBe(false)
    expect(usePlansStore.getState().activePlanId).toBe(currentId)
    expect(usePlansStore.getState().storageError?.kind).toBe('corrupted_plan')
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)
  })

  it('handles QuotaExceededError gracefully, keeps in-memory edits, and recovers when space is freed', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const quotaErr = new Error('Quota exceeded')
    quotaErr.name = 'QuotaExceededError'
    storage.options.throwOnSet = quotaErr

    // Editing while storage is full does not throw and preserves in-memory state
    assignStudent(0, s1)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)
    expect(usePlansStore.getState().storageError).toEqual({ kind: 'quota' })

    // Creating a plan while storage is full still works in memory and reports quota
    const created = usePlansStore.getState().createPlan(students, '内存方案')
    expect(created).not.toBeNull()
    expect(usePlansStore.getState().plans).toHaveLength(2)
    expect(usePlansStore.getState().storageError).toEqual({ kind: 'quota' })

    // Once storage write succeeds again, quota error clears
    storage.options.throwOnSet = null
    expect(usePlansStore.getState().renamePlan(created!.id, '已恢复保存')).toBe(true)
    expect(usePlansStore.getState().storageError).toBeNull()
    expect(storage.getItem(PLANS_STORAGE_KEY)).toContain('已恢复保存')
  })
})
