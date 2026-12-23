import { describe, expect, it } from 'vitest'
import rawStudentJson from '../../data/students.json?raw'
import testStudents from './students.min.json' with { type: 'json' }
import runtimeStudents from '../../public/data/students.min.json' with { type: 'json' }
import testBosses from './bosses.min.json' with { type: 'json' }
import runtimeBosses from '../../public/data/bosses.min.json' with { type: 'json' }
import testEquipment from './equipment.min.json' with { type: 'json' }
import runtimeEquipment from '../../public/data/equipment.min.json' with { type: 'json' }

describe('data pipeline', () => {
  it('produces identical runtime/test data and preserves every raw normal attack branch', () => {
    expect(runtimeStudents).toEqual(testStudents)
    expect(runtimeBosses).toEqual(testBosses)
    expect(runtimeEquipment).toEqual(testEquipment)
    expect(Object.keys(testEquipment)).toHaveLength(9)
    const binah = (testBosses as Record<string, { DifficultyStats?: Array<{ maxHp: number; defense: number } | null> }>)['1']
    expect(binah.DifficultyStats?.[6]?.maxHp).toBe(23000000)
    expect(binah.DifficultyStats?.[6]?.defense).toBe(6800)

    const raw = JSON.parse(rawStudentJson) as Record<string, { Skills: { Normal?: unknown } }>
    const generated = testStudents as Record<string, { Skills: { N: unknown } }>
    expect(Object.keys(generated)).toEqual(Object.keys(raw))
    for (const [id, student] of Object.entries(raw))
      expect(generated[id].Skills.N, id + ':N').toEqual(student.Skills.Normal ?? null)
  })

  it('preserves stability and damage modifiers in retained skill branches, including unsupported metadata', () => {
    type Skill = { Effects?: Array<Record<string, unknown>>; ExtraSkills?: Skill[] }
    const raw = JSON.parse(rawStudentJson) as Record<string, { StabilityPoint?: number; Skills: Record<string, Skill> }>
    const generated = testStudents as unknown as Record<string, { Stability: number; Skills: Record<string, Skill> }>
    const compare = (source: Skill | undefined, output: Skill | undefined, path: string) => {
      expect(output?.Effects?.filter(e => ['Damage', 'DamageDebuff'].includes(String(e.Type))) ?? [], path)
        .toEqual(source?.Effects?.filter(e => ['Damage', 'DamageDebuff'].includes(String(e.Type))) ?? [])
      // The existing input model exposes extra EX, but not transformed public/passive branches.
      if (path.endsWith(':E')) source?.ExtraSkills?.forEach((extra, i) => compare(extra, output?.ExtraSkills?.[i], `${path}.ExtraSkills[${i}]`))
    }
    for (const [id, student] of Object.entries(raw)) {
      expect(generated[id].Stability).toBe(student.StabilityPoint ?? 0)
      for (const [source, target] of Object.entries({ Ex: 'E', Public: 'P', GearPublic: 'G', Passive: 'PS', WeaponPassive: 'WP', ExtraPassive: 'EP' }))
        compare(student.Skills[source], generated[id].Skills[target], `${id}:${target}`)
    }
  })
})
