import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { useDamageStore } from './useDamageStore'
import { defaultDamageConfig } from '../domain/damage'
import { shareScenario } from '../engine/baseline/shareScenario'
import { exportPlanSnapshot } from '../utils/planTransfer'
import { decodeShareCode } from '../utils/shareCode'

beforeAll(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined }))
afterAll(() => vi.unstubAllGlobals())

it('rejects invalid edits and clears previous damage assumptions when importing a legacy plan', async () => {
  const previous = useDamageStore.getState().config
  try {
    const config = defaultDamageConfig()
    config.enabled = true
    config.enemy.defense = 4000
    useDamageStore.getState().replace(config)
    useDamageStore.getState().setEnemy({ defense: -1 })
    expect(useDamageStore.getState().config.enemy.defense).toBe(4000)
    config.enemy.defense = 8000
    expect(useDamageStore.getState().config.enemy.defense).toBe(4000)
    const { importPlanIntoStores } = await import('./planTransfer')
    const scenario = shareScenario()
    const old = decodeShareCode(exportPlanSnapshot(scenario).code)!
    expect(importPlanIntoStores(old, scenario.battle.students)).toHaveProperty('plan')
    expect(useDamageStore.getState().config).toEqual(defaultDamageConfig())
    const snapshot = { ...scenario, env: { ...scenario.env, damage: config } }
    const restored = importPlanIntoStores(decodeShareCode(exportPlanSnapshot(snapshot).code)!, scenario.battle.students)
    expect(restored).toHaveProperty('plan')
    expect(useDamageStore.getState().config).toEqual(config)
  } finally { useDamageStore.getState().replace(previous) }
})
