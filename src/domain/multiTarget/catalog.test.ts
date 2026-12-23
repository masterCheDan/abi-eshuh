import { describe, expect, it } from 'vitest'
import bossesJson from '../../../public/data/bosses.min.json' with { type: 'json' }
import type { BossData } from '../../types/boss'
import {
  CATALOG_BOSS_COUNT,
  CATALOG_DIFFICULTY_COUNT,
  evaluateTargetEligibility,
  findTargetInPhase,
  getAllDifficultyCatalogs,
  getBossDifficultyCatalog,
  getBossPhaseCatalog,
  getPropagationRules,
  listSelectableTargets,
  resolveTargetStats,
} from './catalog'
import type { TargetCatalogEntry } from './types'

const bossesDb = bossesJson as unknown as Record<string, BossData>

describe('multi-target 15-boss / 118-difficulty catalog', () => {
  it('covers all 15 bosses and all 118 non-null difficulties in bosses.min.json', () => {
    const bossList = Object.values(bossesDb)
    expect(bossList).toHaveLength(15)
    expect(CATALOG_BOSS_COUNT).toBe(15)
    expect(CATALOG_DIFFICULTY_COUNT).toBe(118)
    expect(getAllDifficultyCatalogs()).toHaveLength(118)

    let verifiedCount = 0
    for (const boss of bossList) {
      const diffStats = boss.DifficultyStats ?? []
      for (let diff = 0; diff < diffStats.length; diff++) {
        const stat = diffStats[diff]
        const catalog = getBossDifficultyCatalog(boss.Id, diff)
        if (stat === null) {
          expect(catalog).toBeNull()
        } else {
          expect(catalog).not.toBeNull()
          expect(catalog?.bossId).toBe(boss.Id)
          expect(catalog?.pathName).toBe(boss.PathName)
          expect(catalog?.phases.length).toBeGreaterThanOrEqual(1)
          verifiedCount += 1
        }
      }
    }
    expect(verifiedCount).toBe(118)
  })

  it('enforces Hovercraft P1/P2 separation, missile AA/NS exclusion, turret heal eligibility, and guidance transfer without debuff sharing', () => {
    const p1 = getBossPhaseCatalog(10, 5, 0)
    const p2 = getBossPhaseCatalog(10, 5, 1)
    expect(p1?.targets.map((t) => t.id)).toEqual(['hovercraft_wakamo'])
    expect(p2?.targets.some((t) => t.id === 'hovercraft_wakamo')).toBe(false)
    expect(p2?.targets.some((t) => t.id === 'hovercraft_ship')).toBe(true)
    expect(p2?.targets.some((t) => t.id === 'hovercraft_guidance')).toBe(true)

    const missile1 = findTargetInPhase(10, 5, 1, 'hovercraft_missile_1')!
    const missile2 = findTargetInPhase(10, 5, 1, 'hovercraft_missile_2')!
    const missile3 = findTargetInPhase(10, 5, 1, 'hovercraft_missile_3')!
    expect([missile1.name, missile2.name, missile3.name]).toEqual([
      '头盔团自制导弹',
      '焦黑导弹',
      '烈鲨导弹',
    ])
    expect(evaluateTargetEligibility(missile1, 'EX', 'attack').status).toBe('allowed')
    expect(evaluateTargetEligibility(missile1, 'NS', 'attack').status).toBe('forbidden')
    expect(evaluateTargetEligibility(missile1, 'AA', 'attack').status).toBe('forbidden')

    const turret = findTargetInPhase(10, 5, 1, 'hovercraft_turret_left')!
    expect(evaluateTargetEligibility(turret, 'EX', 'heal').status).toBe('allowed')
    expect(evaluateTargetEligibility(turret, 'NS', 'heal').status).toBe('allowed')
    expect(evaluateTargetEligibility(turret, 'EX', 'buff').status).toBe('allowed')
    expect(evaluateTargetEligibility(turret, 'EX', 'attack').status).toBe('forbidden')

    const p2Rules = getPropagationRules(10, 5, 1)
    expect(p2Rules.some((r) => r.category === 'damage_transfer' && r.sourceTargetId === 'hovercraft_guidance' && r.receiverTargetId === 'hovercraft_ship')).toBe(true)
    expect(p2Rules.some((r) => r.category === 'stat_debuff_copy')).toBe(false)
  })

  it('distinguishes Hieronymus relics across N-EX, INS/T, and Lunatic (L red EX-only, purple no AA/NS)', () => {
    // N-EX (4): green + red, no purple
    const exPhase = getBossPhaseCatalog(4, 4, 0)!
    expect(exPhase.targets.map((t) => t.id)).toEqual([
      'hieronymus_body',
      'hieronymus_green_relic',
      'hieronymus_red_relic',
    ])

    // INS (5): green + purple, no red
    const insPhase = getBossPhaseCatalog(4, 5, 0)!
    expect(insPhase.targets.map((t) => t.id)).toEqual([
      'hieronymus_body',
      'hieronymus_green_relic',
      'hieronymus_purple_relic',
    ])
    const purple = findTargetInPhase(4, 5, 0, 'hieronymus_purple_relic')!
    expect(evaluateTargetEligibility(purple, 'EX', 'attack').status).toBe('allowed')
    expect(evaluateTargetEligibility(purple, 'NS', 'attack').status).toBe('forbidden')
    expect(evaluateTargetEligibility(purple, 'AA', 'attack').status).toBe('forbidden')
    expect(evaluateTargetEligibility(purple, 'EX', 'heal').status).toBe('forbidden')

    // Lunatic (7): green + red (EX only) + purple
    const lunaticRed = findTargetInPhase(4, 7, 0, 'hieronymus_red_relic')!
    expect(evaluateTargetEligibility(lunaticRed, 'EX', 'heal').status).toBe('allowed')
    expect(evaluateTargetEligibility(lunaticRed, 'NS', 'heal').status).toBe('forbidden')
  })

  it('models Geburah heater (EX-only, no shield), icicle (no AA/NS), and P2 icicle destruction', () => {
    const heaterP1 = findTargetInPhase(12, 5, 0, 'geburah_heater_p1')!
    expect(evaluateTargetEligibility(heaterP1, 'EX', 'heal').status).toBe('allowed')
    expect(evaluateTargetEligibility(heaterP1, 'EX', 'shield').status).toBe('forbidden')
    expect(evaluateTargetEligibility(heaterP1, 'NS', 'heal').status).toBe('forbidden')

    const icicleP1 = findTargetInPhase(12, 5, 0, 'geburah_icicle')!
    expect(evaluateTargetEligibility(icicleP1, 'EX', 'attack').status).toBe('allowed')
    expect(evaluateTargetEligibility(icicleP1, 'NS', 'attack').status).toBe('forbidden')
    expect(evaluateTargetEligibility(icicleP1, 'AA', 'attack').status).toBe('forbidden')

    // EN0010Passive05: P2 destroys icicles -> not present in P2
    expect(findTargetInPhase(12, 5, 1, 'geburah_icicle')).toBeNull()
  })

  it('models Yesod support drone as non-targetable with buff sync, and left pillar excluding AA/NS', () => {
    const drone = findTargetInPhase(13, 5, 1, 'yesod_support_drone')!
    expect(drone.selectionMode).toBe('non_targetable')
    expect(evaluateTargetEligibility(drone, 'EX', 'heal').manualSelectable).toBe(false)
    expect(evaluateTargetEligibility(drone, 'EX', 'shield').manualSelectable).toBe(false)

    const leftPillar = findTargetInPhase(13, 5, 1, 'yesod_left_pillar')!
    expect(evaluateTargetEligibility(leftPillar, 'EX', 'cc').status).toBe('allowed')
    expect(evaluateTargetEligibility(leftPillar, 'AA', 'attack').status).toBe('forbidden')
    expect(evaluateTargetEligibility(leftPillar, 'NS', 'attack').status).toBe('forbidden')

    // Support drone does not appear in selectable ally targets
    const selectableAllies = listSelectableTargets(13, 5, 1, {
      action: 'EX',
      interaction: 'heal',
      factions: ['ally'],
    })
    expect(selectableAllies).toHaveLength(0)
  })

  it('enforces Gregorius EN0005_Passive03 one-way debuff copy and choir->body transfer without organ/reverse/DoT extrapolation', () => {
    const rules = getPropagationRules(9, 5, 0)
    expect(rules).toHaveLength(2)
    expect(rules.find((r) => r.category === 'stat_debuff_copy')).toMatchObject({
      sourceTargetId: 'gregorius_body',
      receiverTargetId: 'gregorius_choir',
      direction: 'one_way',
      status: 'confirmed',
    })
    expect(rules.find((r) => r.category === 'damage_transfer')).toMatchObject({
      sourceTargetId: 'gregorius_choir',
      receiverTargetId: 'gregorius_body',
      ratio: 1,
      status: 'confirmed',
    })
    expect(rules.some((r) => r.sourceTargetId === 'gregorius_organ' || r.receiverTargetId === 'gregorius_organ')).toBe(false)
  })

  it('unifies Perorodzilla normal & shiny chicks into one selectable type (cap 4/5/6, L unknown) with small chick independent', () => {
    const insTargets = getBossPhaseCatalog(6, 5, 0)!.targets.map((t) => t.id)
    expect(insTargets).toEqual(['perorodzilla_body', 'perorodzilla_minion', 'perorodzilla_minion_small'])

    expect(findTargetInPhase(6, 4, 0, 'perorodzilla_minion')?.cap).toMatchObject({
      kind: 'known',
      maxOnScreen: 4,
    })
    expect(findTargetInPhase(6, 5, 0, 'perorodzilla_minion')?.cap).toMatchObject({
      kind: 'known',
      maxOnScreen: 5,
    })
    expect(findTargetInPhase(6, 6, 0, 'perorodzilla_minion')?.cap).toMatchObject({
      kind: 'known',
      maxOnScreen: 6,
    })
    expect(findTargetInPhase(6, 7, 0, 'perorodzilla_minion')?.cap).toMatchObject({
      kind: 'unknown',
      witnessedLowerBound: 6,
    })
    expect(findTargetInPhase(6, 5, 0, 'perorodzilla_minion_small')?.cap).toMatchObject({
      kind: 'known',
      maxOnScreen: 5,
    })
  })

  it('resolves real sub-unit stats from built BossDifficultyStats.units and distinguishes missing vs confirmed 0 defense', () => {
    const wakamo = findTargetInPhase(10, 5, 0, 'hovercraft_wakamo')!
    const wakamoStats = resolveTargetStats(wakamo, bossesDb['10'], 5)
    expect(wakamoStats.status).toBe('complete')
    expect(wakamoStats.stats.defense).toBe(420)
    expect(wakamoStats.stats.armorType).toBe('HeavyArmor')

    const steelClaw = findTargetInPhase(14, 6, 1, 'oilcrab_steel_claw')!
    const steelStats = resolveTargetStats(steelClaw, bossesDb['14'], 6)
    expect(steelStats.status).toBe('complete')
    expect(steelStats.stats.defense).toBe(2000)
    expect(steelStats.stats.armorType).toBe('LightArmor')

    // Regression: sub-unit real stats extracted via gameDataBuilder into BossDifficultyStats.units
    const guidance = findTargetInPhase(10, 5, 1, 'hovercraft_guidance')!
    const missile1 = findTargetInPhase(10, 5, 1, 'hovercraft_missile_1')!
    const hoverWithUnits: BossData = {
      ...bossesDb['10'],
      DifficultyStats: (bossesDb['10'].DifficultyStats ?? []).map((entry, idx) => {
        if (!entry || idx !== 5) return entry
        return {
          ...entry,
          units: [
            {
              id: 610220604,
              name: '引导装置',
              armorType: 'HeavyArmor',
              rank: 'Elite',
              maxHp: 1200000,
              attack: 0,
              defense: 420,
              evasion: 1,
              criticalResistance: 100,
              criticalDamageResistance: 1000,
            },
            {
              id: 610220106,
              name: '头盔团自制导弹',
              armorType: 'HeavyArmor',
              rank: 'Minion',
              maxHp: 25000,
              attack: 1000,
              defense: 100,
              evasion: 1,
              criticalResistance: 100,
              criticalDamageResistance: 5000,
            },
          ],
        }
      }),
    }
    const guidanceBuiltStats = resolveTargetStats(guidance, hoverWithUnits, 5)
    expect(guidanceBuiltStats.status).toBe('complete')
    expect(guidanceBuiltStats.stats.armorType).toBe('HeavyArmor')
    expect(guidanceBuiltStats.stats.defense).toBe(420)

    const missileBuiltStats = resolveTargetStats(missile1, hoverWithUnits, 5)
    expect(missileBuiltStats.status).toBe('complete')
    expect(missileBuiltStats.stats.armorType).toBe('HeavyArmor')
    expect(missileBuiltStats.stats.defense).toBe(100)

    // When units does not contain a sub-unit, stats are missing (never defaulted to 0 or inherited)
    const hoverWithoutUnits: BossData = {
      ...bossesDb['10'],
      DifficultyStats: (bossesDb['10'].DifficultyStats ?? []).map((entry) =>
        entry ? { ...entry, units: undefined } : null,
      ),
    }
    const guidanceMissing = resolveTargetStats(guidance, hoverWithoutUnits, 5)
    expect(guidanceMissing.status).toBe('missing')
    expect(guidanceMissing.stats.defense).toBeUndefined()
    expect(guidanceMissing.missingFields).toContain('defense')

    // Confirmed 0 defense is explicitly distinct from missing defense
    const zeroDefTarget: TargetCatalogEntry = {
      id: 'test_zero_def',
      name: '零防测试目标',
      faction: 'enemy',
      selectionMode: 'direct',
      cap: { kind: 'unique', maxOnScreen: 1, evidence: 'test' },
      eligibility: wakamo.eligibility,
      stats: {
        source: 'fixed_verified',
        armorType: 'LightArmor',
        defense: 0,
        evasion: 1,
        criticalResistance: 100,
        criticalDamageResistance: 5000,
        evidence: '已确认零防御测试样例',
      },
    }
    const zeroStats = resolveTargetStats(zeroDefTarget, null, 5)
    expect(zeroStats.status).toBe('complete')
    expect(zeroStats.stats.defense).toBe(0)
    expect(zeroStats.missingFields).toEqual([])
  })

  it('verifies exact unit ID/name/defense mappings against rebuilt bosses.min.json across Chesed, KAITEN, Kurokage, Yesod, Hieronymus, and Nightmare Express', () => {
    // 1. Chesed: 01=实验用自动机（AR）, 03=实验用无人机（Missile）, 05=实验用无人机（Vulcan）, no SG
    const chesedP1 = getBossPhaseCatalog(2, 0, 0)!
    expect(chesedP1.targets.map((t) => t.name)).toEqual([
      '实验用自动机（AR）',
      '实验用无人机（Missile）',
      '实验用无人机（Vulcan）',
      '防卫炮台',
      '歌利亚',
    ])
    expect(resolveTargetStats(findTargetInPhase(2, 0, 0, 'chesed_ar_automata')!, bossesDb['2'], 0).stats.defense).toBe(22)
    expect(resolveTargetStats(findTargetInPhase(2, 0, 0, 'chesed_drone_missile')!, bossesDb['2'], 0).stats.defense).toBe(29)
    expect(resolveTargetStats(findTargetInPhase(2, 0, 0, 'chesed_drone_vulcan')!, bossesDb['2'], 0).stats.defense).toBe(29)

    // 2. KAITEN P1: red(02)=DEF 1332, black(03)/green(04)/yellow(05)/pink(06)=DEF 333 (independent stats, not shared)
    const kaitenRed = resolveTargetStats(findTargetInPhase(5, 0, 0, 'kaiten_red')!, bossesDb['5'], 0)
    const kaitenBlack = resolveTargetStats(findTargetInPhase(5, 0, 0, 'kaiten_black')!, bossesDb['5'], 0)
    const kaitenGreen = resolveTargetStats(findTargetInPhase(5, 0, 0, 'kaiten_green')!, bossesDb['5'], 0)
    const kaitenYellow = resolveTargetStats(findTargetInPhase(5, 0, 0, 'kaiten_yellow')!, bossesDb['5'], 0)
    const kaitenPink = resolveTargetStats(findTargetInPhase(5, 0, 0, 'kaiten_pink')!, bossesDb['5'], 0)
    expect(kaitenRed.stats).toMatchObject({ defense: 1332, evasion: 300 })
    expect(kaitenBlack.stats).toMatchObject({ defense: 333, evasion: 300 })
    expect(kaitenGreen.stats).toMatchObject({ defense: 333, evasion: 100 })
    expect(kaitenYellow.stats).toMatchObject({ defense: 333, evasion: 100 })
    expect(kaitenPink.stats).toMatchObject({ defense: 333, evasion: 100 })

    // 3. Kurokage: 02=黑影之化身 (DEF 0), 03=黑影之片鳞 (DEF 6000 on INS)
    expect(resolveTargetStats(findTargetInPhase(11, 5, 0, 'kurokage_avatar')!, bossesDb['11'], 5).stats.defense).toBe(0)
    expect(resolveTargetStats(findTargetInPhase(11, 5, 0, 'kurokage_scale')!, bossesDb['11'], 5).stats.defense).toBe(6000)

    // 4. Yesod: 02=蓝灯, 03=红灯, right arm 1 & 2 (DEF 5000), left pillar (DEF 100), right pillar (DEF 5000)
    const yesodBlue = findTargetInPhase(13, 5, 0, 'yesod_blue_lamp')!
    const yesodRed = findTargetInPhase(13, 5, 0, 'yesod_red_lamp')!
    expect(yesodBlue.stats).toMatchObject({ source: 'boss_unit', matchUnitIdSuffix: 2 })
    expect(yesodRed.stats).toMatchObject({ source: 'boss_unit', matchUnitIdSuffix: 3 })
    expect(bossesDb['13'].DifficultyStats?.[5]?.units?.find((u) => u.id % 100 === 2)?.name).toBe('蓝灯')
    expect(bossesDb['13'].DifficultyStats?.[5]?.units?.find((u) => u.id % 100 === 3)?.name).toBe('红灯')
    expect(resolveTargetStats(yesodBlue, bossesDb['13'], 5).status).toBe('complete')
    expect(resolveTargetStats(yesodRed, bossesDb['13'], 5).status).toBe('complete')
    expect(resolveTargetStats(findTargetInPhase(13, 5, 1, 'yesod_right_hand_1')!, bossesDb['13'], 5).stats.defense).toBe(5000)
    expect(resolveTargetStats(findTargetInPhase(13, 5, 1, 'yesod_right_hand_2')!, bossesDb['13'], 5).stats.defense).toBe(5000)
    expect(resolveTargetStats(findTargetInPhase(13, 5, 1, 'yesod_left_pillar')!, bossesDb['13'], 5).stats.defense).toBe(100)
    expect(resolveTargetStats(findTargetInPhase(13, 5, 1, 'yesod_right_pillar')!, bossesDb['13'], 5).stats.defense).toBe(5000)

    // 5. Hieronymus: N-EX green/red (DEF 500), INS green (2500)/purple (2000), L green/red (9999)/purple (2000)
    expect(resolveTargetStats(findTargetInPhase(4, 0, 0, 'hieronymus_green_relic')!, bossesDb['4'], 0).stats.defense).toBe(500)
    expect(resolveTargetStats(findTargetInPhase(4, 0, 0, 'hieronymus_red_relic')!, bossesDb['4'], 0).stats.defense).toBe(500)
    expect(resolveTargetStats(findTargetInPhase(4, 5, 0, 'hieronymus_green_relic')!, bossesDb['4'], 5).stats.defense).toBe(2500)
    expect(resolveTargetStats(findTargetInPhase(4, 5, 0, 'hieronymus_purple_relic')!, bossesDb['4'], 5).stats.defense).toBe(2000)
    expect(resolveTargetStats(findTargetInPhase(4, 7, 0, 'hieronymus_red_relic')!, bossesDb['4'], 7).stats.defense).toBe(9999)

    // 6. Nightmare Express: 05/06=猴子乘务员-司机, 07/08=猴子乘务员-服务员 (both DEF 2500), bomb/bento DEF 0
    const nightmareDriver = findTargetInPhase(15, 5, 0, 'nightmare_driver')!
    const nightmareAttendant = findTargetInPhase(15, 5, 0, 'nightmare_attendant')!
    expect(nightmareDriver.stats).toMatchObject({ source: 'boss_unit', matchUnitIdSuffix: 5 })
    expect(nightmareAttendant.stats).toMatchObject({ source: 'boss_unit', matchUnitIdSuffix: 7 })
    expect(resolveTargetStats(nightmareDriver, bossesDb['15'], 5).stats.defense).toBe(2500)
    expect(resolveTargetStats(nightmareAttendant, bossesDb['15'], 5).stats.defense).toBe(2500)
    expect(resolveTargetStats(findTargetInPhase(15, 5, 1, 'nightmare_monkey_bomb')!, bossesDb['15'], 5).stats.defense).toBe(0)

    // 7. Exhaustive check across all 118 difficulties: every boss_unit entry resolves to a real unit (status !== 'missing')
    for (const catalog of getAllDifficultyCatalogs()) {
      const bossData = bossesDb[String(catalog.bossId)]
      for (const phase of catalog.phases) {
        for (const target of phase.targets) {
          if (target.stats.source === 'boss_unit') {
            const resolved = resolveTargetStats(target, bossData, catalog.difficulty)
            expect(resolved.status, `${catalog.pathName}[${catalog.difficulty}].${target.id}`).not.toBe('missing')
            expect(resolved.stats.defense, `${catalog.pathName}[${catalog.difficulty}].${target.id} defense`).toBeTypeOf('number')
          }
        }
      }
    }
  })
})
