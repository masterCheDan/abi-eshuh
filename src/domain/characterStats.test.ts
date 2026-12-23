import { describe, expect, it } from 'vitest'
import studentsJson from '../data/students.min.json'
import type { StudentDB } from '../types/student'
import { defaultDamageConfig, defaultStudentGrowth } from './damage'
import {
  computeBondBonuses,
  computePotentialBonus,
  computeSquadPreBattleStats,
  computeWeaponBonuses,
  evalStatTuple,
  interpolateBaseStat,
  synthesizeSinglePreBattleStats,
} from './characterStats'

const students = studentsJson as unknown as StudentDB

describe('SchaleDB CharacterStats & SupportStats parity', () => {
  it('reproduces exact level + star transcendence interpolation and bond bracket sums', () => {
    const aru = students['10000'] // 阿露: 3★ base, ATK1=369, ATK100=3690, Favor=[ATK:[4,6,7,9,2,4,6], HP:[0,0,48,58,10,15,25]]
    expect(interpolateBaseStat(aru.ATK1!, aru.ATK, 1, 1)).toBe(369)
    expect(interpolateBaseStat(aru.ATK1!, aru.ATK, 100, 1)).toBe(3690)
    // 5★ transcendence ATK = 1 + (0+1000+1200+1400+1700)/10000 = 1.53
    const lv90Atk1Star = interpolateBaseStat(aru.ATK1!, aru.ATK, 90, 1)
    const lv90Atk5Star = interpolateBaseStat(aru.ATK1!, aru.ATK, 90, 1.53)
    expect(lv90Atk1Star).toBe(3355)
    expect(lv90Atk5Star).toBe(Math.ceil(Number((3355 * 1.53).toFixed(4))))

    // Bond 20: 4*4 + 5*6 + 5*7 + 5*9 = 16 + 30 + 35 + 45 = 126 ATK; 5*48 + 5*58 = 530 HP
    expect(computeBondBonuses(aru.Favor, 20)).toEqual({ AttackPower: 126, MaxHP: 530 })
    // Bond 50: + (10*2 + 10*4 + 10*6 = 120 ATK), + (10*10 + 10*15 + 10*25 = 500 HP)
    expect(computeBondBonuses(aru.Favor, 50)).toEqual({ AttackPower: 246, MaxHP: 1030 })
  })

  it('synthesizes equipment, bond gear, unique weapon, UW3 terrain upgrade, alt bonds and potential into StatTuples', () => {
    const aru = students['10000'] // Equipment: Hat, Hairpin, Watch; Gear: AccuracyPoint_Base +150; Weapon: Street +1
    const config = defaultDamageConfig()
    config.enabled = true
    config.growth = {
      '10000': {
        mode: 'auto',
        level: 90,
        equipment: [10, 10, 10],
        bondLevel: 50,
        includeAltBonds: true,
        potential: { hp: 25, atk: 25, heal: 0 },
      },
    }

    const uw2 = synthesizeSinglePreBattleStats(
      aru,
      { studentId: 10000, slotType: 'Main', starLevel: 5, uniqueWeaponLevel: 2, gearLevel: 2 },
      config,
      students,
    )
    // Hat T10 gives +50% ATK (coeff = 1.5) and +2000 CritDMG_Base; Watch T10 gives +480 Crit_Base and +2600 CritDMG_Base; Hairpin T10 gives +150 Crit_Base
    expect(uw2.tuples.AttackPower[2]).toBeCloseTo(1.5, 5)
    expect(uw2.weaponLevel).toBe(40)
    expect(uw2.terrain.Street).toBe(aru.Street) // UW2 does NOT upgrade terrain
    expect(uw2.totals.accuracy).toBe(aru.Accuracy + 150) // Bond Gear T1/T2 +150 Accuracy
    expect(uw2.totals.critical).toBe(aru.Crit + 480 + 150)
    expect(uw2.totals.criticalDamage).toBe(aru.CritDMG + 2000 + 2600)

    const uw3 = synthesizeSinglePreBattleStats(
      aru,
      { studentId: 10000, slotType: 'Main', starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 },
      config,
      students,
    )
    expect(uw3.weaponLevel).toBe(50)
    expect(uw3.terrain.Street).toBe(Math.min(5, aru.Street + 1)) // S(4) -> SS(5)
    expect(uw3.totals.attack).toBeGreaterThan(uw2.totals.attack)

    // Potential bonus is 0 below Lv.90 and round(baseAt90 * 25 * 0.002) at Lv.90
    expect(computePotentialBonus(aru.ATK1!, aru.ATK, 89, 25)).toBe(0)
    expect(computePotentialBonus(aru.ATK1!, aru.ATK, 90, 25)).toBe(Math.round(3355 * 0.05))
    expect(computeWeaponBonuses(aru.Weapon, 50).AttackPower).toBeGreaterThan(computeWeaponBonuses(aru.Weapon, 40).AttackPower)
  })

  it('transfers floored SPECIAL pre-battle stats to STRIKERs at 10%/5% in 4+2 and 5% in 6+4', () => {
    const config = defaultDamageConfig()
    config.enabled = true
    config.includeSupportTransfer = true
    config.growth = {
      '10000': defaultStudentGrowth(5, 'standard_max'), // 阿露 (STRIKER)
      '20018': defaultStudentGrowth(5, 'standard_max'), // 亚子 (SPECIAL)
      '20024': defaultStudentGrowth(5, 'standard_max'), // 日鞠 (SPECIAL)
    }
    const slots = [
      { studentId: 10000, slotType: 'Main' as const, starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 },
      { studentId: 20018, slotType: 'Support' as const, starLevel: 5, uniqueWeaponLevel: 2, gearLevel: 0 },
      { studentId: 20024, slotType: 'Support' as const, starLevel: 5, uniqueWeaponLevel: 2, gearLevel: 0 },
    ]

    const normalSquad = computeSquadPreBattleStats({ mode: 'normal', slots, students, config })
    const ako = normalSquad.byStudent.get(20018)!
    const himari = normalSquad.byStudent.get(20024)!
    const expectedAtk10 = Math.floor(ako.totals.attack * 0.1) + Math.floor(himari.totals.attack * 0.1)
    const expectedHp10 = Math.floor(ako.totals.maxHp * 0.1) + Math.floor(himari.totals.maxHp * 0.1)
    expect(normalSquad.supportTotalBonus.attack).toBe(expectedAtk10)
    expect(normalSquad.supportTotalBonus.maxHp).toBe(expectedHp10)

    const aruWithSupport = normalSquad.byStudent.get(10000)!
    expect(aruWithSupport.supportBonus.attack).toBe(expectedAtk10)
    // Verify support flat bonus sits inside flatBonus (multiplied by Hat T10 1.5x coeff, matching SchaleDB!)
    expect(aruWithSupport.totals.attack).toBe(evalStatTuple(aruWithSupport.tuples.AttackPower))

    const assaultSquad = computeSquadPreBattleStats({ mode: 'total_assault', slots, students, config })
    const expectedAtk5 = Math.floor(ako.totals.attack * 0.05) + Math.floor(himari.totals.attack * 0.05)
    expect(assaultSquad.supportTotalBonus.attack).toBe(expectedAtk5)
  })
})
