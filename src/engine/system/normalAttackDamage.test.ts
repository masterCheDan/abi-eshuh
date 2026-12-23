import { describe, expect, it } from 'vitest'
import studentsJson from '../../data/students.min.json'
import type { StudentDB } from '../../types/student'
import { defaultDamageConfig, defaultDamageStats } from '../../domain/damage'
import { baselineBattle, baselineEx, baselineLanes, baselineSlots, baselineStudent } from '../baseline/fixtures'
import { SimulationEngine } from '../core/simulationEngine'
import { runSimulation } from '../bridge'
import { filterDamageEntries, summarizeDamage } from './damageSummary'

const db = studentsJson as unknown as StudentDB

describe('NormalAttackDamageTracker & dual-dimension filtering', () => {
  it('fires normal attacks at exact windup frames, respects attack speed & EX interruptions, and keeps effectLedger untouched', () => {
    const base = baselineBattle(2)
    const shooter = baselineStudent(900101)
    Object.assign(shooter, {
      ATK: 1000,
      Crit: 0,
      CritDMG: 20000,
      Accuracy: 100,
      Stability: 1000,
      Street: 2,
      BulletType: 'Pierce',
      Ammo: 2,
      AmmoCost: 1,
    })
    shooter.Skills.N = {
      Effects: [{ Type: 'Damage', Scale: [10000], Hits: [10000], Block: 1 }],
      Frames: {
        AttackEnterDuration: 10,
        AttackStartDuration: 10,
        AttackIngDuration: 10,
        AttackEndDuration: 10,
        AttackBurstRoundOverDelay: 10,
        AttackReloadDuration: 20,
      },
    }
    base.students.set(shooter.Id, shooter)
    base.formation.slots[0] = shooter.Id

    const config = defaultDamageConfig()
    config.enabled = true
    config.enemy.criticalResistance = 0
    config.enemy.criticalDamageResistance = 0
    config.students[shooter.Id] = defaultDamageStats(shooter)

    // Uninterrupted cycle:
    // F0..10 enter -> F10..20 windup (shot #1 @ F20) -> F20..40 follow -> F40..50 delay
    // -> F50..60 windup (shot #2 @ F60) -> F60..80 follow -> F80..100 reload
    // -> F100..110 enter -> F110..120 windup (shot #3 @ F120)
    const noSkill = new SimulationEngine().simulateInput({
      ...base,
      env: { ...base.env, armorType: 'HeavyArmor', maxFrame: 130, damage: config },
      intents: [],
    })
    expect(noSkill.effectLedger).toEqual([])
    const shooterFrames = (res: typeof noSkill) => res.normalAttackLedger?.filter(e => e.issuerId === shooter.Id).map(e => e.frame)
    expect(shooterFrames(noSkill)).toEqual([20, 60, 120])
    expect(noSkill.normalAttackLedger?.every(e => e.sourceKind === 'normal_attack' && e.damage?.status === 'estimated')).toBe(true)

    // EX interrupt at F15 (during shot #1 windup) cancels shot #1, occupies F15..F75 (duration 60),
    // then re-prepares F75..F85 and fires shot #1 at F95!
    shooter.Skills.E.Cost = [0, 0, 0, 0, 0]
    shooter.Skills.E.Duration = 60
    const interrupted = new SimulationEngine().simulateInput({
      ...base,
      env: { ...base.env, armorType: 'HeavyArmor', maxFrame: 130, damage: config },
      intents: [{ ...baselineEx('ex-cut', 15, shooter.Id), targetIds: [shooter.Id] }],
    })
    expect(shooterFrames(interrupted)).toEqual([95])

    // AttackSpeed +100% halves scaled durations (start 10->5, ing 10->5, end 10->5, delay 10->5, reload 20->10)
    shooter.Skills.PS.Effects = [{ Type: 'Buff', Target: ['Self'], Stat: 'AttackSpeed_Coefficient', Value: [[10000]], Channel: 1 }]
    const fast = new SimulationEngine().simulateInput({
      ...base,
      env: { ...base.env, armorType: 'HeavyArmor', maxFrame: 130, damage: config },
      intents: [],
    })
    expect((shooterFrames(fast)?.length ?? 0)).toBeGreaterThan(shooterFrames(noSkill)!.length)

    // Disabled damage keeps normalAttackLedger undefined
    const disabled = new SimulationEngine().simulateInput({
      ...base,
      env: { ...base.env, armorType: 'HeavyArmor', maxFrame: 130, damage: { ...config, enabled: false } },
      intents: [],
    })
    expect(disabled.normalAttackLedger).toBeUndefined()
  })

  it('supports all 6 orthogonal combinations of scopeMode x weakTypeOnly (Groggy Gauge) on real students', () => {
    const mika = structuredClone(db['10059']) // 未花: Pierce (matches HeavyArmor Groggy Gauge)
    const aru = structuredClone(db['10000']) // 阿露: Explosion (does NOT fill HeavyArmor Groggy Gauge)
    const students = new Map([[mika.Id, mika], [aru.Id, aru]])
    const lanes = baselineLanes([mika, aru])
    const slots = baselineSlots(lanes)
    slots[0] = { ...slots[0], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 0 }
    slots[1] = { ...slots[1], starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 }

    // Mika EX (6 cost) at F1400, Aru manual NS at F1600, Aru EX (4 cost) at F2500
    lanes[0].skills.push({
      eventId: 'mika-ex',
      type: 'ex',
      name: 'EX',
      startFrame: 1400,
      studentId: mika.Id,
      targetIds: [-1],
      triggerSource: 'manual',
      skillRef: { kind: 'ex' },
    })
    lanes[1].skills.push({
      eventId: 'aru-ns',
      type: 'ns',
      name: 'NS',
      startFrame: 1600,
      studentId: aru.Id,
      targetIds: [-1],
      triggerSource: 'manual',
      skillRef: { kind: 'gear_public' },
      trigger: { source: 'manual', reasons: ['interval'] },
    })
    lanes[1].skills.push({
      eventId: 'aru-ex',
      type: 'ex',
      name: 'EX',
      startFrame: 2500,
      studentId: aru.Id,
      targetIds: [-1],
      triggerSource: 'manual',
      skillRef: { kind: 'ex' },
    })

    const damage = defaultDamageConfig()
    damage.enabled = true
    damage.syncBoss = true

    const result = runSimulation({
      lanes,
      students,
      slotLevels: slots,
      bossId: 1, // Binah
      difficulty: 6, // Torment: HeavyArmor, HP 23M, GroggyGauge 6.5M
      armorType: 'HeavyArmor',
      terrain: 0,
      maxFrame: 2800,
      damage,
    })
    expect(result.errors).toEqual([])
    expect((result.normalAttackLedger?.length ?? 0)).toBeGreaterThan(20)

    const exOnlyAll = filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode: 'ex_only',
      weakTypeOnly: false,
      armorType: 'HeavyArmor',
      students,
      maxFrame: 2800,
    })
    const skillsAll = filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode: 'skills',
      weakTypeOnly: false,
      armorType: 'HeavyArmor',
      students,
      maxFrame: 2800,
    })
    const withAaAll = filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode: 'all_with_aa',
      weakTypeOnly: false,
      armorType: 'HeavyArmor',
      students,
      maxFrame: 2800,
    })

    const sumEx = summarizeDamage(exOnlyAll.entries, 2800)
    const sumSkills = summarizeDamage(skillsAll.entries, 2800)
    const sumAa = summarizeDamage(withAaAll.entries, 2800)
    expect(sumSkills.expected).toBeGreaterThan(sumEx.expected)
    expect(sumAa.expected).toBeGreaterThan(sumSkills.expected)
    expect(sumAa.normalAttackExpected).toBeGreaterThan(0)
    expect(sumAa.skillExpected).toBeCloseTo(sumSkills.expected, 4)

    // Orthogonal Groggy Gauge mode (weakTypeOnly=true): only Pierce (Mika) counts against HeavyArmor!
    const groggyAa = filterDamageEntries({
      skillEntries: result.effectLedger,
      normalAttackEntries: result.normalAttackLedger,
      scopeMode: 'all_with_aa',
      weakTypeOnly: true,
      armorType: 'HeavyArmor',
      students,
      maxFrame: 2800,
    })
    expect(groggyAa.requiredBulletType).toBe('Pierce')
    expect(groggyAa.excludedByWeakType).toBeGreaterThan(0)
    expect(groggyAa.entries.every(e => e.issuerId === mika.Id)).toBe(true)

    const groggySummary = summarizeDamage(groggyAa.entries, 2800, {
      enemyMaxHp: 23_000_000,
      groggyGauge: 6_500_000,
      weakTypeOnly: true,
    })
    expect(groggySummary.groggyPercentDealt).toBeCloseTo((groggySummary.expected / 6_500_000) * 100, 5)
    expect(groggySummary.remainingGroggy).toBeCloseTo(Math.max(0, 6_500_000 - groggySummary.expected), 2)
  })
})
