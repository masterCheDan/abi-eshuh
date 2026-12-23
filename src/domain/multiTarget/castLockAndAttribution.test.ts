import { describe, expect, it } from 'vitest'
import bossesJson from '../../../public/data/bosses.min.json' with { type: 'json' }
import type { BossData } from '../../types/boss'
import {
  attributeDamageHits,
  buildPhaseEntityKey,
  createCastTargetLock,
  createDotInstance,
  resolveActiveDebuffsAtHitFrame,
  resolveDotTickMultiplier,
} from './castLockAndAttribution'
import type { ActiveDebuffRecord } from './types'

const bossesDb = bossesJson as unknown as Record<string, BossData>

describe('cast-time target locking, phase debuff isolation, DoT lock, and damage attribution', () => {
  it('locks Hovercraft P1 Wakamo at frame 890, reads frame-895 buff/debuff at hit frame 920 after frame-900 transition, and never transfers to P2 ship', () => {
    const transitions = [{ toPhaseIndex: 1, completeFrame: 900 }] as const

    // Cast at 890 -> locked to P1 Wakamo
    const lock890 = createCastTargetLock({
      eventId: 'ev_890',
      bossId: 10,
      difficulty: 5,
      bossData: bossesDb['10'],
      startingPhaseIndex: 0,
      phaseTransitions: transitions,
      studentId: 10000,
      action: 'EX',
      interaction: 'attack',
      castFrame: 890,
      groups: [{ targetId: 'hovercraft_wakamo' }],
    })

    expect(lock890.lockedPhaseIndex).toBe(0)
    expect(lock890.targets[0].targetId).toBe('hovercraft_wakamo')
    expect(lock890.targets[0].transfers).toEqual([])

    // Dynamic state applied at 895 on P1 Wakamo is active at hit frame 920 (Hovercraft has no phase clear)
    const wakamoKey = buildPhaseEntityKey(10, 0, 'hovercraft_wakamo')
    const shipKey = buildPhaseEntityKey(10, 1, 'hovercraft_ship')
    const debuffs: ActiveDebuffRecord[] = [
      { debuffId: 'def_down_895', targetEntityKey: wakamoKey, appliedFrame: 895, expiresFrame: 1500 },
      { debuffId: 'p2_ship_debuff', targetEntityKey: shipKey, appliedFrame: 905, expiresFrame: 1500 },
    ]
    const activeAt920 = resolveActiveDebuffsAtHitFrame({
      bossId: 10,
      difficulty: 5,
      lockedPhaseIndex: 0,
      targetEntityKey: wakamoKey,
      hitFrame: 920,
      phaseTransitions: transitions,
      debuffs,
    })
    expect(activeAt920.map((d) => d.debuffId)).toEqual(['def_down_895'])

    // Damage attribution hits Wakamo directly, NOT Hovercraft ship
    const attr = attributeDamageHits(lock890, [{ hitOrder: 0, directDamage: 500_000 }])
    expect(attr.confirmedDirectTotal).toBe(500_000)
    expect(attr.confirmedTransferredTotal).toBe(0)
    expect(attr.hpDeductionByTarget).toEqual({ hovercraft_wakamo: 500_000 })

    // New cast at frame 900 (same frame as transition) is already in P2
    const lock900 = createCastTargetLock({
      eventId: 'ev_900',
      bossId: 10,
      difficulty: 5,
      bossData: bossesDb['10'],
      startingPhaseIndex: 0,
      phaseTransitions: transitions,
      studentId: 10001,
      action: 'EX',
      interaction: 'attack',
      castFrame: 900,
      groups: [{ targetId: 'hovercraft_ship' }],
    })
    expect(lock900.lockedPhaseIndex).toBe(1)
  })

  it('prevents cleared Oil Crab P1 debuffs from reviving after P1->P2 phase transition', () => {
    const transitions = [{ toPhaseIndex: 1, completeFrame: 900 }] as const
    const p1BellyKey = buildPhaseEntityKey(14, 0, 'oilcrab_belly_p1')
    const p2BellyKey = buildPhaseEntityKey(14, 1, 'oilcrab_belly_p2')

    const debuffs: ActiveDebuffRecord[] = [
      { debuffId: 'p1_def_down', targetEntityKey: p1BellyKey, appliedFrame: 800, expiresFrame: 1600 },
      { debuffId: 'p2_def_down', targetEntityKey: p2BellyKey, appliedFrame: 910, expiresFrame: 1600 },
    ]

    // Before transition (890): P1 debuff active
    expect(
      resolveActiveDebuffsAtHitFrame({
        bossId: 14,
        difficulty: 5,
        lockedPhaseIndex: 0,
        targetEntityKey: p1BellyKey,
        hitFrame: 890,
        phaseTransitions: transitions,
        debuffs,
      }).map((d) => d.debuffId),
    ).toEqual(['p1_def_down'])

    // After transition (920): EN0022MainHPPassive01 cleared P1 debuff -> cannot revive
    expect(
      resolveActiveDebuffsAtHitFrame({
        bossId: 14,
        difficulty: 5,
        lockedPhaseIndex: 0,
        targetEntityKey: p1BellyKey,
        hitFrame: 920,
        phaseTransitions: transitions,
        debuffs,
      }),
    ).toEqual([])

    // P2 debuff applied after transition is active on P2 entity
    expect(
      resolveActiveDebuffsAtHitFrame({
        bossId: 14,
        difficulty: 5,
        lockedPhaseIndex: 1,
        targetEntityKey: p2BellyKey,
        hitFrame: 920,
        phaseTransitions: transitions,
        debuffs,
      }).map((d) => d.debuffId),
    ).toEqual(['p2_def_down'])
  })

  it('deduplicates KAITEN P1 5-ranger shared HP accounting (settles each ranger, sums ONCE to shared pool)', () => {
    const lock = createCastTargetLock({
      eventId: 'ev_kaiten_aoe',
      bossId: 5,
      difficulty: 5,
      bossData: bossesDb['5'],
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10000,
      action: 'EX',
      interaction: 'attack',
      castFrame: 300,
      groups: [
        { targetId: 'kaiten_red' },
        { targetId: 'kaiten_black' },
        { targetId: 'kaiten_yellow' },
        { targetId: 'kaiten_green' },
        { targetId: 'kaiten_pink' },
      ],
    })

    const summary = attributeDamageHits(lock, [
      { hitOrder: 0, directDamage: 100_000 },
      { hitOrder: 1, directDamage: 110_000 },
      { hitOrder: 2, directDamage: 120_000 },
      { hitOrder: 3, directDamage: 130_000 },
      { hitOrder: 4, directDamage: 140_000 },
    ])

    expect(summary.totalIncomplete).toBe(false)
    expect(summary.confirmedDirectTotal).toBe(600_000)
    expect(summary.confirmedTransferredTotal).toBe(0)
    expect(summary.hpDeductionByTarget).toEqual({ kaiten_p1_shared_hp: 600_000 })
  })

  it('locks DoT hit count at application (5 Peroro chickens stay 5 ticks even after 1-target AA)', () => {
    const poisonCast = createCastTargetLock({
      eventId: 'ev_poison',
      bossId: 6,
      difficulty: 5,
      bossData: bossesDb['6'],
      startingPhaseIndex: 0,
      phaseTransitions: [],
      studentId: 10020,
      action: 'EX',
      interaction: 'attack',
      castFrame: 300,
      groups: [{ targetId: 'perorodzilla_minion', count: 5 }],
    })

    const dot = createDotInstance({
      dotId: 'poison_1',
      castLock: poisonCast,
      targetId: 'perorodzilla_minion',
      appliedFrame: 330,
      tickFrames: [450, 570, 690, 810],
    })

    expect(dot).not.toBeNull()
    expect(dot?.hitCountAtApplication).toBe(5)
    expect(resolveDotTickMultiplier(dot!, 450)).toBe(5)
    expect(resolveDotTickMultiplier(dot!, 500)).toBe(0)
    expect(resolveDotTickMultiplier(dot!, 810)).toBe(5)
  })

  it('separates unverified direct and transferred damage when sub-unit stats are missing without fabricating 0 defense', () => {
    // Use Hovercraft data without sub-unit stats to test missing-stat unverified attribution
    const hoverWithoutUnits: BossData = {
      ...bossesDb['10'],
      DifficultyStats: (bossesDb['10'].DifficultyStats ?? []).map((entry) =>
        entry ? { ...entry, units: undefined } : null,
      ),
    }
    const lock = createCastTargetLock({
      eventId: 'ev_guidance',
      bossId: 10,
      difficulty: 5,
      bossData: hoverWithoutUnits,
      startingPhaseIndex: 1,
      phaseTransitions: [],
      studentId: 10000,
      action: 'EX',
      interaction: 'attack',
      castFrame: 1000,
      groups: [{ targetId: 'hovercraft_ship' }, { targetId: 'hovercraft_guidance' }],
    })

    const summary = attributeDamageHits(lock, [
      { hitOrder: 0, directDamage: 250_000 },
      { hitOrder: 1, directDamage: null },
    ])

    expect(summary.confirmedDirectTotal).toBe(250_000)
    expect(summary.unverifiedDirectCount).toBe(1)
    expect(summary.unverifiedTransferredCount).toBe(1)
    expect(summary.totalIncomplete).toBe(true)
    expect(summary.hpDeductionByTarget).toEqual({ hovercraft_ship: 250_000 })
    expect(summary.hits[1].confirmed).toBe(false)
    expect(summary.hits[1].finalHpTargetId).toBe('hovercraft_ship')
  })
})
