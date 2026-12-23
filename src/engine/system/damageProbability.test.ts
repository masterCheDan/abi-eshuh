import { describe, expect, it } from 'vitest'
import type { DamageFactors } from '../../domain/damage'
import type { EffectLedgerEntry } from '../model/types'
import { calculateDamage } from './damageEstimation'
import { buildDamageDistribution, evaluateTargetIntervalProbability } from './damageProbability'

function makeEntry(overrides: Partial<DamageFactors>, frame = 100): EffectLedgerEntry {
  const hitWeights = overrides.hitWeights ?? [1]
  const factors: DamageFactors = {
    attack: 1000,
    scale: 1,
    hitWeight: hitWeights.reduce((a, b) => a + b, 0),
    hitWeights,
    bulletType: 'Explosion',
    defense: 0,
    defenseMultiplier: 1,
    armorMultiplier: 1,
    terrainMultiplier: 1,
    levelMultiplier: 1,
    criticalChance: 0,
    criticalMultiplier: 2,
    hitChance: 1,
    stabilityMin: 1,
    hpMultiplier: 1,
    damageMultiplier: 1,
    ...overrides,
  }
  const calc = calculateDamage(factors)
  return {
    frame,
    issuerId: 10000,
    targetId: -1,
    skillRef: { kind: 'ex' },
    effectType: 'Damage',
    value: 10000,
    hits: hitWeights.length,
    damage: { status: 'estimated', ...calc, factors, warnings: [] },
  }
}

describe('damageProbability exact sub-hit convolution', () => {
  it('resolves exact discrete multimodal crit peaks and zero-probability gaps without Monte Carlo noise', () => {
    // 2 independent hits, no stability variance (stabilityMin = 1), critChance = 0.5, normal = 1000, crit = 2000.
    // Total damage takes exact values: 2000 (0.25), 3000 (0.50), 4000 (0.25).
    const entries = [
      makeEntry({ attack: 1000, criticalChance: 0.5, criticalMultiplier: 2, stabilityMin: 1 }),
      makeEntry({ attack: 1000, criticalChance: 0.5, criticalMultiplier: 2, stabilityMin: 1 }),
    ]
    const dist = buildDamageDistribution(entries)
    expect(dist.subHitCount).toBe(2)
    expect(dist.mean).toBeCloseTo(3000, 6)
    expect(dist.minDamage).toBeCloseTo(2000, 6)
    expect(dist.maxDamage).toBeCloseTo(4000, 6)

    // Lower bound only: P(D >= 3000) = 0.75, P(D >= 3500) = 0.25
    expect(evaluateTargetIntervalProbability(dist, 3000, null).probability).toBeCloseTo(0.75, 4)
    expect(evaluateTargetIntervalProbability(dist, 3500, null).probability).toBeCloseTo(0.25, 4)
    // Upper bound only: P(D <= 2500) = 0.25, P(D <= 3000) = 0.75
    expect(evaluateTargetIntervalProbability(dist, null, 2500).probability).toBeCloseTo(0.25, 4)
    expect(evaluateTargetIntervalProbability(dist, null, 3000).probability).toBeCloseTo(0.75, 4)
    // Dead zone between 2000 and 3000 has exact probability 0 (unlike naive Gaussian approximation!)
    expect(evaluateTargetIntervalProbability(dist, 2200, 2800).probability).toBeCloseTo(0, 6)
    // Exact middle peak: P(3000 <= D <= 3000) = 0.50
    expect(evaluateTargetIntervalProbability(dist, 3000, 3000).probability).toBeCloseTo(0.5, 4)
    // Unbounded [null, null] => 1.0; invalid L > U => 0 with invalidRange=true
    expect(evaluateTargetIntervalProbability(dist, null, null).probability).toBe(1)
    expect(evaluateTargetIntervalProbability(dist, 3500, 2500)).toMatchObject({ probability: 0, invalidRange: true })
  })

  it('matches continuous Uniform stability intervals analytically', () => {
    // Single hit Uniform[700, 1000]
    const dist = buildDamageDistribution([
      makeEntry({ attack: 1000, criticalChance: 0, stabilityMin: 0.7 }),
    ])
    expect(dist.mean).toBeCloseTo(850, 5)
    expect(evaluateTargetIntervalProbability(dist, 850, null).probability).toBeCloseTo(0.5, 2)
    expect(evaluateTargetIntervalProbability(dist, 775, 925).probability).toBeCloseTo(0.5, 2)
    expect(evaluateTargetIntervalProbability(dist, null, 700).probability).toBeCloseTo(0, 2)
    expect(evaluateTargetIntervalProbability(dist, 1001, null).probability).toBe(0)
  })

  it('preserves exact total probability and mean when mixing million-damage EX nukes with hundreds of tiny AA pellets', () => {
    const entries: EffectLedgerEntry[] = [
      makeEntry({ attack: 100_000, scale: 15, hitWeights: [0.25, 0.25, 0.25, 0.25], criticalChance: 0.65, criticalMultiplier: 2.6, stabilityMin: 0.85 }),
    ]
    for (let i = 0; i < 200; i++) {
      entries.push(makeEntry({ attack: 500, scale: 1, hitWeights: [0.3334, 0.3333, 0.3333], criticalChance: 0.4, criticalMultiplier: 2.1, stabilityMin: 0.8 }, 30 + i * 15))
    }
    const dist = buildDamageDistribution(entries)
    expect(dist.subHitCount).toBe(604)

    let pmfSum = 0
    let pmfMean = 0
    for (let i = 0; i < dist.pmf.length; i++) {
      pmfSum += dist.pmf[i]
      pmfMean += dist.pmf[i] * i * dist.delta
    }
    expect(pmfSum).toBeCloseTo(1, 6)
    // Hat-basis convolution keeps mean drift < 0.01% even across 200 tiny sub-bin normal attacks!
    expect(Math.abs(pmfMean - dist.mean) / dist.mean).toBeLessThan(0.0001)
    expect(dist.p10).toBeLessThan(dist.p50)
    expect(dist.p50).toBeLessThan(dist.p90)
    expect(dist.curve.length).toBeGreaterThan(10)
  })
})
