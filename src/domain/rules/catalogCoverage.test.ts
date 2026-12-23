import { describe, expect, it } from 'vitest'
import data from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { checkCoverage } from '../../../scripts/lib/ruleCoverage.mjs'
import { runtimeRuleBindings } from '../../engine/system/ruleBindings'
import { rules } from './GameRules'
import { catalog } from './catalog'

const students = data as unknown as StudentDB

describe('rule catalog and action inspection', () => {
  it('validates all student data and binds every registered policy to a runtime handler', () => {
    const result = checkCoverage(data, catalog, runtimeRuleBindings())
    expect(result.errors).toEqual([])
    expect(result.actions.eligible).toBe(0)
    expect(result.actions.students).toHaveLength(Object.keys(data).length)
  })

  it('keeps normal-attack ammo cost separate from hit weights and never certifies unverified attack loops', () => {
    for (const [id, capacity, cost] of [[10000, students[10000].Ammo, 1], [10014, 15, 3], [10059, 25, 5]] as const) {
      const inspection = rules.action.inspect(students[id])
      expect(inspection.automaticEligible).toBe(false)
      expect(inspection.variants[0]).toEqual({ path: `${id}:N`, ammoCapacity: capacity, ammoCost: cost })
    }
    expect(rules.action.inspect(students[20000]).variants).toEqual([])
  })
})
