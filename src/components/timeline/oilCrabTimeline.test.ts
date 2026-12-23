import { describe, expect, it } from 'vitest'
import {
  OIL_CRAB_P1_BASE_DEFENSE,
  OIL_CRAB_P2_BASE_DEFENSE,
  OIL_CRAB_PART_ARMOR,
  type CrabConfig,
} from '../../domain/oilCrab'
import { getBossMechanicsProfile } from '../../data/bossMechanicsData'
import type { BossData } from '../../types/boss'
import type { EffectLedgerEntry } from '../../engine/model/types'
import { getCrabPartArmor, getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { resolveBossMechanicsLayer } from './bossMechanicsModel'
import {
  buildOilCrabTimelineVisuals,
  ledgerEntryToCrabAction,
  summarizeOilCrabDamage,
  type OilCrabStateEvaluator,
} from './oilCrabTimeline'

function makeLedgerEntry(overrides: Partial<EffectLedgerEntry>): EffectLedgerEntry {
  return {
    frame: 600,
    issuerId: 10001,
    targetId: -1,
    skillRef: { kind: 'ex' },
    effectType: 'Damage',
    value: 1000,
    hits: 1,
    damage: {
      status: 'estimated',
      normal: 100_000,
      critical: 200_000,
      expected: 150_000,
      minimum: 90_000,
      maximum: 210_000,
      factors: {
        attack: 5000,
        scale: 1,
        hitWeight: 1,
        defense: 100,
        defenseMultiplier: 0.9,
        armorMultiplier: 2,
        terrainMultiplier: 1.2,
        levelMultiplier: 1,
        criticalChance: 0.5,
        criticalMultiplier: 2,
        hitChance: 1,
        stabilityMin: 0.8,
        hpMultiplier: 1,
        damageMultiplier: 1,
      },
      warnings: [],
    },
    ...overrides,
  }
}

describe('oilCrabTimeline & boss 14 profile', () => {
  it('declares P1/P2 known phases with real DEF 1200/2000, no P2 HP fabrication, and domain-aligned armor & labels', () => {
    const profile = getBossMechanicsProfile(14)
    expect(profile).not.toBeNull()
    expect(profile!.knownPhases).toHaveLength(2)
    expect(profile!.knownPhases![0].fixedStartFrame).toBe(0)
    expect(profile!.knownPhases![0].fixedDefense).toBe(OIL_CRAB_P1_BASE_DEFENSE)
    expect(profile!.knownPhases![1].fixedStartFrame).toBeUndefined()
    expect(profile!.knownPhases![1].fixedDefense).toBe(OIL_CRAB_P2_BASE_DEFENSE)
    expect(profile!.knownPhases![1].omitDbStats).toBe(true)
    expect(profile!.specialStateTemplates.length).toBeGreaterThanOrEqual(4)

    // Verify P2 does not inherit P1 HP or DEF 1200, and phase labels do not duplicate "P1 "/"P2 "
    const boss14: BossData = {
      Id: 14,
      PathName: 'drumbarka',
      Name: '油桶蟹',
      ArmorType: 'Unarmed',
      BulletType: 'Normal',
      BulletTypeInsane: 'Mystic',
      Terrain: ['Outdoor'],
      BattleDuration: [240, 240, 240, 240, 240, 240, 240, 240],
      MaxDifficulty: [7, 7, 7],
      DifficultyStats: [
        null, null, null, null, null,
        {
          level: 80,
          id: 2201,
          name: '油桶蟹',
          maxHp: 50_000_000,
          attack: 10000,
          defense: 1200,
          evasion: 100,
          criticalResistance: 100,
          criticalDamageResistance: 5000,
        },
      ],
    }
    const layer = resolveBossMechanicsLayer({
      boss: boss14,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'zh',
      calibration: {
        bossId: 14,
        difficulty: 5,
        transitions: [{ phaseIndex: 1, startFrame: 3600 }],
        specialStates: [],
        updatedAt: 0,
      },
    })!
    expect(layer.phases[0]).toMatchObject({ phaseIndex: 0, maxHp: 50_000_000, defense: 1200 })
    expect(layer.phases[1]).toMatchObject({ phaseIndex: 1, defense: 2000 })
    expect(layer.phases[1].maxHp).toBeUndefined()
    expect(layer.phases[0].name.startsWith('P1 ')).toBe(false)
    expect(layer.phases[1].name.startsWith('P2 ')).toBe(false)

    // Armor mapping matches domain OIL_CRAB_PART_ARMOR
    for (const part of ['belly', 'left', 'right', 'ship', 'steel'] as const) {
      expect(getCrabPartArmor(part)).toBe(OIL_CRAB_PART_ARMOR[part])
    }
    expect(OIL_CRAB_PART_ARMOR).toEqual({
      belly: 'Unarmed',
      left: 'Unarmed',
      right: 'Unarmed',
      ship: 'LightArmor',
      steel: 'LightArmor',
    })

    for (const locale of ['zh', 'en', 'ja'] as const) {
      const copy = getOilCrabI18n(locale)
      expect(copy.panelTitle.length).toBeGreaterThan(0)
      expect(copy.controlPanelNote.body.length).toBeGreaterThan(0)
      expect(copy.shareCodeNotice.length).toBeGreaterThan(0)
      expect(copy.parts.belly.length).toBeGreaterThan(0)
      expect(copy.parts.ship.length).toBeGreaterThan(0)
      expect(copy.parts.steel.length).toBeGreaterThan(0)
    }
  })

  it('builds clipped timeline windows and break/target/drum markers', () => {
    const config: CrabConfig = {
      broken: { left: 900, ship: 5000 },
      windows: [
        { kind: 'left', start: 600, end: 900 },
        { kind: 'groggy', start: 3500, end: 4200 },
      ],
      targets: [
        { frame: 600, part: 'left', action: 'EX', studentId: 10001 },
      ],
      drums: [
        { frame: 1200, stacks: 2 },
      ],
    }

    const visuals = buildOilCrabTimelineVisuals(config, 4000, 'zh', new Map([[10001, '未花']]))
    expect(visuals.windowStates).toHaveLength(2)
    expect(visuals.windowStates[0]).toMatchObject({
      kind: 'vulnerable',
      startFrame: 600,
      endFrame: 900,
      clippedRight: false,
    })
    expect(visuals.windowStates[1]).toMatchObject({
      kind: 'groggy',
      startFrame: 3500,
      endFrame: 4000,
      clippedRight: true,
    })

    // ship break at 5000 is beyond totalFrames=4000 and excluded
    expect(visuals.markers.map((m) => [m.kind, m.frame])).toEqual([
      ['target', 600],
      ['break', 900],
      ['drum', 1200],
    ])
    expect(visuals.markers[0].tooltip).toContain('未花')
  })

  it('aggregates per-part damage and collects blocked invalid-target feedback', () => {
    const e1 = makeLedgerEntry({ frame: 300, skillRef: { kind: 'ex' } })
    const e2 = makeLedgerEntry({ frame: 700, skillRef: { kind: 'public' } })
    const e3 = makeLedgerEntry({
      frame: 1000,
      sourceKind: 'normal_attack',
      damage: { status: 'unsupported', reasons: ['target_blocked'] },
    })

    expect(ledgerEntryToCrabAction(e1)).toBe('EX')
    expect(ledgerEntryToCrabAction(e2)).toBe('NS')
    expect(ledgerEntryToCrabAction(e3)).toBe('AA')

    const stubState: OilCrabStateEvaluator = (_cfg, _diff, frame) => {
      if (frame === 300) {
        return {
          part: 'belly',
          armor: 'Unarmed',
          phase: 1,
          defense: 100,
          damageTaken: 0.5,
          exMultiplier: 1,
          weakMultiplier: 1,
          defenseMultiplier: 1,
          groggy: false,
          drumBuff: false,
        }
      }
      if (frame === 700) {
        return {
          part: 'left',
          armor: 'Unarmed',
          phase: 1,
          defense: 1200,
          damageTaken: 0.5,
          exMultiplier: 1,
          weakMultiplier: 1,
          defenseMultiplier: 1,
          groggy: false,
          drumBuff: true,
        }
      }
      return {
        part: 'steel',
        armor: 'LightArmor',
        phase: 1,
        blocked: 'steel_unavailable_in_p1',
        defense: 2000,
        damageTaken: 0,
        exMultiplier: 1,
        weakMultiplier: 1,
        defenseMultiplier: 1,
        groggy: false,
        drumBuff: false,
      }
    }

    const res = summarizeOilCrabDamage([e1, e2, e3], {}, 5, stubState)
    expect(res.totalExpected).toBe(300_000)
    expect(res.byPart).toHaveLength(2)
    expect(res.byPart[0]).toMatchObject({ part: 'belly', armor: 'Unarmed', expected: 150_000, count: 1, share: 50 })
    expect(res.byPart[1]).toMatchObject({ part: 'left', armor: 'Unarmed', expected: 150_000, count: 1, share: 50 })
    expect(res.blockedEntries).toHaveLength(1)
    expect(res.blockedEntries[0]).toMatchObject({
      action: 'AA',
      part: 'steel',
      phase: 1,
      reason: 'steel_unavailable_in_p1',
    })

    // Prefers ledger.crabPart when provided by engine
    const withLedgerPart = Object.assign(makeLedgerEntry({ frame: 300, skillRef: { kind: 'ex' } }), {
      crabPart: 'ship' as const,
    })
    const resLedgerPart = summarizeOilCrabDamage([withLedgerPart], {}, 5, stubState)
    expect(resLedgerPart.byPart).toHaveLength(1)
    expect(resLedgerPart.byPart[0]).toMatchObject({
      part: 'ship',
      armor: 'LightArmor',
      expected: 150_000,
    })
  })

  it('re-evaluates blocked status using ledger.crabPart instead of global target rules (both valid override and invalid override)', () => {
    // 正例：全局目标切到左螯（窗口未开会被判 window_closed），但单次事件显式指定船体（P1 可打）不应被拦截
    const globalLeftClosedConfig: CrabConfig = {
      targets: [{ frame: 0, part: 'left', action: 'all' }],
      windows: [],
    }
    const explicitShip = Object.assign(makeLedgerEntry({ frame: 300, skillRef: { kind: 'ex' } }), {
      crabPart: 'ship' as const,
    })
    const autoLeft = makeLedgerEntry({ frame: 300, skillRef: { kind: 'ex' } })

    const shipRes = summarizeOilCrabDamage([explicitShip, autoLeft], globalLeftClosedConfig, 5)
    expect(shipRes.byPart).toHaveLength(1)
    expect(shipRes.byPart[0]).toMatchObject({
      part: 'ship',
      armor: 'LightArmor',
      expected: 150_000,
      count: 1,
    })
    expect(shipRes.blockedEntries).toHaveLength(1)
    expect(shipRes.blockedEntries[0]).toMatchObject({
      entry: autoLeft,
      part: 'left',
      phase: 1,
      reason: 'window_closed',
    })
    expect(shipRes.entryStates.get(explicitShip)?.part).toBe('ship')
    expect(shipRes.entryStates.get(explicitShip)?.blocked).toBeUndefined()

    // 反例：全局目标为合法的蟹腹，但单次事件显式指定 P1 不可打的钢铁蟹螯或无窗口的左螯，必须判 blocked 且不计入伤害
    const globalBellyConfig: CrabConfig = {
      targets: [{ frame: 0, part: 'belly', action: 'all' }],
      windows: [],
    }
    const explicitSteelInP1 = Object.assign(makeLedgerEntry({ frame: 300, skillRef: { kind: 'ex' } }), {
      crabPart: 'steel' as const,
    })
    const explicitLeftClosed = Object.assign(makeLedgerEntry({ frame: 360, skillRef: { kind: 'ex' } }), {
      crabPart: 'left' as const,
    })

    const blockedRes = summarizeOilCrabDamage([explicitSteelInP1, explicitLeftClosed], globalBellyConfig, 5)
    expect(blockedRes.byPart).toHaveLength(0)
    expect(blockedRes.totalExpected).toBe(0)
    expect(blockedRes.blockedEntries).toHaveLength(2)
    expect(blockedRes.blockedEntries[0]).toMatchObject({
      entry: explicitSteelInP1,
      part: 'steel',
      phase: 1,
      reason: 'steel_unavailable_in_p1',
    })
    expect(blockedRes.blockedEntries[1]).toMatchObject({
      entry: explicitLeftClosed,
      part: 'left',
      phase: 1,
      reason: 'window_closed',
    })
  })
})
