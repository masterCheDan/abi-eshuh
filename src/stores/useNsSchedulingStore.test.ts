import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { alignNsScheduling, defaultNsScheduling, useNsSchedulingStore } from './useNsSchedulingStore'
import { useSquadStore } from './useSquadStore'
import data from '../data/students.min.json'
import type { StudentDB } from '../types/student'
import { baselineLanes, baselineSlots } from '../engine/baseline/fixtures'

beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined }))
afterAll(() => vi.unstubAllGlobals())

it('keeps modes slot-aligned and never retains automatic scheduling for an empty slot', () => {
  const config = { enabled: true, ruleVersion: 1, nsModes: ['automatic', 'automatic', 'manual'] as Array<'manual' | 'automatic'> }
  expect(alignNsScheduling(config, [10012, null, 10028, null])).toEqual({ enabled: true, ruleVersion: 1, nsModes: ['automatic', 'manual', 'manual', 'manual'] })
  expect(defaultNsScheduling(3)).toEqual({ enabled: false, ruleVersion: 2, nsModes: ['manual', 'manual', 'manual'] })
})

it('preserves v1 until explicit opt-in, leaves paused students manual, and disables when all are manual', () => {
  const previous = useNsSchedulingStore.getState().config
  const squad = useSquadStore.getState().config
  try {
    const students = [10012, 10043, 20054].map(id => (data as unknown as StudentDB)[id])
    const slots = baselineSlots(baselineLanes(students))
    useSquadStore.setState({ config: { ...squad, slots } })
    const { replaceConfig, setStudentMode } = useNsSchedulingStore.getState()

    replaceConfig({ enabled: true, ruleVersion: 1, nsModes: ['automatic', 'automatic', 'manual'] }, students.map(s => s.Id))
    setStudentMode(2, 'manual')
    expect(useNsSchedulingStore.getState().config.ruleVersion).toBe(1)
    setStudentMode(2, 'automatic')
    expect(useNsSchedulingStore.getState().config).toEqual({ enabled: true, ruleVersion: 2, nsModes: ['automatic', 'manual', 'automatic'] })

    useNsSchedulingStore.setState({ config: { enabled: false, ruleVersion: 1, nsModes: ['automatic', 'manual', 'manual'] } })
    setStudentMode(2, 'automatic')
    expect(useNsSchedulingStore.getState().config).toEqual({ enabled: true, ruleVersion: 2, nsModes: ['manual', 'manual', 'automatic'] })
    setStudentMode(2, 'manual')
    expect(useNsSchedulingStore.getState().config.enabled).toBe(false)
  } finally {
    useNsSchedulingStore.setState({ config: previous })
    useSquadStore.setState({ config: squad })
  }
})
