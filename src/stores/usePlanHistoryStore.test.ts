import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baselineStudent } from '../engine/baseline/fixtures'
import { shareScenario } from '../engine/baseline/shareScenario'
import { exportPlanSnapshot } from '../utils/planTransfer'
import { decodeShareCode } from '../utils/shareCode'
import { defaultDamageConfig } from '../domain/damage'
import type { Student } from '../types/student'
import { captureCurrentPlanRecord, createEmptyPlanRecord } from './currentPlan'
import { importPlanIntoStores, restorePlanCodeIntoStores } from './planTransfer'
import { assignStudent, removeStudent, setMode } from './squadTimeline'
import { useBossStore } from './useBossStore'
import { useDamageStore } from './useDamageStore'
import { useNsSchedulingStore } from './useNsSchedulingStore'
import {
  isEditableEventTarget,
  resolveHistoryShortcut,
  usePlanHistoryStore,
  withHistorySuspended,
} from './usePlanHistoryStore'
import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'

function createMemoryStorage() {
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

describe('usePlanHistoryStore', () => {
  const s1 = baselineStudent(900001)
  const s2 = baselineStudent(900002)
  const students = new Map<number, Student>([
    [s1.Id, s1],
    [s2.Id, s2],
  ])

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, students, { frameLimit: null })
    })
    usePlanHistoryStore.getState().resetHistory()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('records atomic undo/redo across squad, timeline, boss, NS scheduling, and damage edits', () => {
    // 1. Atomic squad assign (mutates squad + timeline + nsScheduling in 1 step)
    assignStudent(0, s1)
    expect(usePlanHistoryStore.getState().past).toHaveLength(1)
    expect(usePlanHistoryStore.getState().canUndo).toBe(true)

    // 2. Skill rank & level edits
    useSquadStore.getState().setSkillLevel(0, 'ex', 3)
    useSquadStore.getState().setDeckOrder([0])
    expect(usePlanHistoryStore.getState().past).toHaveLength(3)

    // 3. Timeline skill add + move + duration
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'manual-ev-1',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 120,
      studentId: s1.Id,
      targetIds: [s1.Id],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    useTimelineStore.getState().moveSkillBlock(0, 0, 0, 240)
    useTimelineStore.getState().setTotalFrames(3600)
    expect(usePlanHistoryStore.getState().past).toHaveLength(6)

    // 4. Boss settings
    useBossStore.getState().selectBoss(3)
    useBossStore.getState().selectDifficulty(6)
    useBossStore.getState().selectTerrain('Indoor')
    useBossStore.getState().selectArmorType('ElasticArmor')
    expect(usePlanHistoryStore.getState().past).toHaveLength(10)

    // 5. NS scheduling & damage settings
    useNsSchedulingStore.getState().setMode(0, 'automatic')
    useNsSchedulingStore.getState().setEnabled(true)
    useDamageStore.getState().setEnabled(true)
    useDamageStore.getState().setEnemy({ defense: 3500 })
    expect(usePlanHistoryStore.getState().past).toHaveLength(14)

    // Undo damage defense edit and verify manual eventId is preserved
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useDamageStore.getState().config.enemy.defense).toBe(defaultDamageConfig().enemy.defense)
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('manual-ev-1')
    expect(usePlanHistoryStore.getState().canRedo).toBe(true)

    // Redo damage defense edit and verify manual eventId is preserved
    expect(usePlanHistoryStore.getState().redo(students)).toBe(true)
    expect(useDamageStore.getState().config.enemy.defense).toBe(3500)
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('manual-ev-1')

    // Undo all the way back to empty baseline
    while (usePlanHistoryStore.getState().canUndo) {
      expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    }
    expect(useSquadStore.getState().config.slots[0].student).toBeNull()
    expect(useTimelineStore.getState().lanes[0].skills).toEqual([])
    expect(useTimelineStore.getState().frameLimit).toBeNull()
    expect(useBossStore.getState().selectedBossId).toBe(0)
    expect(useNsSchedulingStore.getState().config.enabled).toBe(false)
    expect(useDamageStore.getState().config.enabled).toBe(false)
  })

  it('does not silently rewrite invalid targets to self, preserves raw facts, and allows undo recovery', () => {
    assignStudent(0, s1)
    assignStudent(1, s2)
    useTimelineStore.getState().addSkillBlock(0, {
      eventId: 'ev-target-s2',
      type: 'ex',
      name: s1.Skills.E.Name,
      startFrame: 100,
      studentId: s1.Id,
      targetIds: [s2.Id],
      skillRef: { kind: 'ex' },
      triggerSource: 'manual',
      trigger: { source: 'manual' },
    })
    const lastValidPresent = usePlanHistoryStore.getState().present

    // Removing targeted student makes serialization fail: must NOT rewrite targetIds to self
    removeStudent(1)
    const capture = captureCurrentPlanRecord()
    expect(capture.ok).toBe(false)
    expect(useTimelineStore.getState().lanes[0].skills[0].targetIds).toEqual([s2.Id])
    expect(usePlanHistoryStore.getState().hasUnserializableHead).toBe(true)
    expect(usePlanHistoryStore.getState().captureError).toBeTruthy()
    expect(usePlanHistoryStore.getState().present).toEqual(lastValidPresent)

    // Undo restores the removed student and original target fact cleanly
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(usePlanHistoryStore.getState().hasUnserializableHead).toBe(false)
    expect(usePlanHistoryStore.getState().captureError).toBeNull()
    expect(useSquadStore.getState().config.slots[1].student?.Id).toBe(s2.Id)
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('ev-target-s2')
    expect(useTimelineStore.getState().lanes[0].skills[0].targetIds).toEqual([s2.Id])
  })

  it('treats importPlanIntoStores and mode switch as single atomic steps', () => {
    const scenario = shareScenario()
    const allStudents = new Map<number, Student>([
      ...students,
      ...scenario.battle.students,
    ])

    assignStudent(0, s1)
    const depthBeforeMode = usePlanHistoryStore.getState().past.length
    setMode('total_assault')
    expect(usePlanHistoryStore.getState().past.length).toBe(depthBeforeMode + 1)
    expect(useSquadStore.getState().config.mode).toBe('total_assault')
    expect(usePlanHistoryStore.getState().undo(allStudents)).toBe(true)
    expect(useSquadStore.getState().config.mode).toBe('normal')

    // Import is 1 atomic step across all 5 stores
    const depthBeforeImport = usePlanHistoryStore.getState().past.length
    const decoded = decodeShareCode(exportPlanSnapshot(scenario).code)!
    const imported = importPlanIntoStores(decoded, allStudents)
    expect(imported).toHaveProperty('plan')
    expect(usePlanHistoryStore.getState().past.length).toBe(depthBeforeImport + 1)
    expect(useBossStore.getState().selectedBossId).toBe(scenario.env.bossId)
    expect(useTimelineStore.getState().frameLimit).toBe(scenario.env.maxFrame)

    // Single undo reverts the entire import
    expect(usePlanHistoryStore.getState().undo(allStudents)).toBe(true)
    expect(useBossStore.getState().selectedBossId).toBe(0)
    expect(useTimelineStore.getState().frameLimit).toBeNull()
    expect(useSquadStore.getState().config.slots[0].student?.Id).toBe(s1.Id)

    // Single redo reapplies the entire import
    expect(usePlanHistoryStore.getState().redo(allStudents)).toBe(true)
    expect(useBossStore.getState().selectedBossId).toBe(scenario.env.bossId)
    expect(useTimelineStore.getState().frameLimit).toBe(scenario.env.maxFrame)
  })

  it('ignores UI-only scrollMode, preserves pending suggestions & manual eventIds across undo/redo, and stores no derived data', () => {
    assignStudent(0, s1)
    useTimelineStore.getState().toggleScrollMode()
    expect(usePlanHistoryStore.getState().past).toHaveLength(1)

    const suggestion = {
      id: 'sugg-1',
      slotIndex: 0,
      block: {
        eventId: 'manual-sugg-ev-1',
        type: 'ns' as const,
        name: s1.Skills.P.Name,
        startFrame: 300,
        studentId: s1.Id,
        targetIds: [s1.Id],
        skillRef: { kind: 'public' as const },
        triggerSource: 'manual' as const,
        trigger: { source: 'manual' as const, reasons: ['action_event' as const] },
      },
    }
    useTimelineStore.getState().replaceSuggestions([suggestion])
    useTimelineStore.getState().confirmSuggestion('sugg-1', { startFrame: 305 })
    expect(useTimelineStore.getState().suggestions).toEqual([])
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('manual-sugg-ev-1')

    // Undo confirmSuggestion restores the pending suggestion without silent loss
    expect(usePlanHistoryStore.getState().undo(students)).toBe(true)
    expect(useTimelineStore.getState().lanes[0].skills).toEqual([])
    expect(useTimelineStore.getState().suggestions).toEqual([suggestion])

    // Redo restores the confirmed skill with its exact manual eventId
    expect(usePlanHistoryStore.getState().redo(students)).toBe(true)
    expect(useTimelineStore.getState().suggestions).toEqual([])
    expect(useTimelineStore.getState().lanes[0].skills[0].eventId).toBe('manual-sugg-ev-1')

    const present = usePlanHistoryStore.getState().present
    expect(present).not.toBeNull()
    expect(Object.keys(present!).sort()).toEqual(['code', 'frameLimit'])
  })

  it('resolves undo/redo shortcuts and ignores editable inputs', () => {
    const base = {
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      target: { tagName: 'DIV', isContentEditable: false } as unknown as EventTarget,
    }

    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, key: 'z' })).toBe('undo')
    expect(resolveHistoryShortcut({ ...base, metaKey: true, key: 'Z' })).toBe('undo')
    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, key: 'y' })).toBe('redo')
    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, shiftKey: true, key: 'z' })).toBe('redo')
    expect(resolveHistoryShortcut({ ...base, metaKey: true, shiftKey: true, key: 'Z' })).toBe('redo')
    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, altKey: true, key: 'z' })).toBeNull()
    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, isComposing: true, key: 'z' })).toBeNull()
    expect(resolveHistoryShortcut({ ...base, ctrlKey: true, defaultPrevented: true, key: 'z' })).toBeNull()

    const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget
    const textareaTarget = { tagName: 'TEXTAREA' } as unknown as EventTarget
    const selectTarget = { tagName: 'SELECT' } as unknown as EventTarget
    const editableDiv = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget
    const nestedInEditable = {
      tagName: 'SPAN',
      isContentEditable: false,
      closest: (selector: string) => (selector.includes('contenteditable') ? {} : null),
    } as unknown as EventTarget

    for (const target of [inputTarget, textareaTarget, selectTarget, editableDiv, nestedInEditable]) {
      expect(isEditableEventTarget(target)).toBe(true)
      expect(resolveHistoryShortcut({ ...base, ctrlKey: true, key: 'z', target })).toBeNull()
      expect(resolveHistoryShortcut({ ...base, ctrlKey: true, key: 'y', target })).toBeNull()
    }
  })
})
