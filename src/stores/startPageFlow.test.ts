import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baselineStudent } from '../engine/baseline/fixtures'
import type { Student } from '../types/student'
import { createEmptyPlanRecord } from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'
import { assignStudent, removeStudent } from './squadTimeline'
import {
  enterBlankWorkspace,
  enterGuidedSetup,
  hasResumableSavedPlan,
  requestNewPlanFromToolbar,
  resumeSavedWorkspace,
} from './startPageFlow'
import { useBossStore } from './useBossStore'
import { usePlanHistoryStore, withHistorySuspended } from './usePlanHistoryStore'
import { usePlansStore } from './usePlansStore'
import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'
import { useUiStore } from './useUiStore'

function createMockStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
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

describe('startPageFlow', () => {
  const s1 = baselineStudent(900001)
  const s2 = baselineStudent(900002)
  const students = new Map<number, Student>([
    [s1.Id, s1],
    [s2.Id, s2],
  ])

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMockStorage())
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
    useUiStore.setState({
      appStage: 'start',
      leftOpen: false,
      leftTab: 'skills',
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reuses initial blank plan on first visit and does not report resumable plan', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    expect(hasResumableSavedPlan(usePlansStore.getState().plans)).toBe(false)

    expect(enterBlankWorkspace(students, 'zh')).toBe(true)
    expect(usePlansStore.getState().plans).toHaveLength(1)
    expect(useUiStore.getState().appStage).toBe('workbench')
    expect(useUiStore.getState().leftOpen).toBe(true)
    expect(useUiStore.getState().leftTab).toBe('setup')
  })

  it('detects configured saved plan, supports resuming it, or creates a fresh blank plan while preserving saved work', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    const firstId = usePlansStore.getState().activePlanId!
    assignStudent(0, s1)
    useBossStore.getState().selectBoss(3)

    expect(hasResumableSavedPlan(usePlansStore.getState().plans)).toBe(true)

    // Resume keeps the existing plan active
    useUiStore.getState().setAppStage('start')
    resumeSavedWorkspace()
    expect(useUiStore.getState().appStage).toBe('workbench')
    expect(usePlansStore.getState().activePlanId).toBe(firstId)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)

    // Requesting new plan from toolbar navigates back to start page
    expect(requestNewPlanFromToolbar()).toBe(true)
    expect(useUiStore.getState().appStage).toBe('start')

    // Entering blank workspace creates Plan 2 clean while preserving Plan 1
    expect(enterBlankWorkspace(students, 'zh')).toBe(true)
    expect(useUiStore.getState().appStage).toBe('workbench')
    expect(usePlansStore.getState().plans).toHaveLength(2)
    expect(usePlansStore.getState().activePlanId).not.toBe(firstId)
    expect(useSquadStore.getState().config.slots[0].student).toBeNull()
    expect(useBossStore.getState().selectedBossId).toBe(0)

    // Switching back to Plan 1 confirms saved work is intact
    expect(usePlansStore.getState().switchPlan(firstId, students)).toBe(true)
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)
    expect(useBossStore.getState().selectedBossId).toBe(3)
  })

  it('supports entering guided setup stage and blocks toolbar jump if current plan has invalid references', () => {
    usePlansStore.getState().hydrate(students, '方案 1')
    enterGuidedSetup()
    expect(useUiStore.getState().appStage).toBe('wizard')

    // Move to workbench and create an unsaveable broken target reference
    useUiStore.getState().setAppStage('workbench')
    assignStudent(0, s1)
    assignStudent(1, s2)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'broken-ref',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 120,
      studentId: s1.Id,
      targetIds: [s2.Id],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    removeStudent(1)

    expect(requestNewPlanFromToolbar()).toBe(false)
    expect(useUiStore.getState().appStage).toBe('workbench')
    expect(usePlansStore.getState().storageError?.kind).toBe('save_blocked')
  })
})
