import { describe, expect, it } from 'vitest'
import type { BossData } from '../../types/boss'
import type { BossMechanicsProfile } from '../../data/bossMechanicsData'
import { getBossMechanicsI18n } from './bossMechanicsI18n'
import {
  bandPixelMetrics,
  clearBossCalibration,
  clearSpecialStateCalibrations,
  formatFramesToTime,
  getBossCalibration,
  getPhaseThemeStyle,
  getSpecialStateThemeStyle,
  getTransitionThemeStyle,
  loadBossMechanicsVisible,
  parseTimeInputToFrames,
  removePhaseTransitionCalibration,
  removeSpecialStateCalibration,
  resolveBossMechanicsLayer,
  saveBossMechanicsVisible,
  upsertPhaseTransitionCalibration,
  upsertSpecialStateCalibration,
  type StorageLike,
} from './bossMechanicsModel'

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

function makeShiroKuroBoss(): BossData {
  return {
    Id: 3,
    PathName: 'shirokuro',
    Name: '白＆黑',
    ArmorType: 'Unarmed',
    BulletType: 'Normal',
    BulletTypeInsane: 'Pierce',
    Terrain: ['Street', 'Indoor'],
    BattleDuration: [240, 240, 240, 240, 240, 240, 240],
    MaxDifficulty: [6, 6, 6],
    DifficultyStats: [
      null,
      null,
      null,
      null,
      null,
      {
        level: 80,
        id: 7302600,
        name: '白',
        maxHp: 10000000,
        attack: 5500,
        defense: 700,
        evasion: 100,
        criticalResistance: 100,
        criticalDamageResistance: 8000,
        groggyGauge: 18000000,
        phases: [
          {
            id: 7302600,
            name: '白',
            maxHp: 10000000,
            attack: 5500,
            defense: 700,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
            groggyGauge: 18000000,
          },
          {
            id: 7302601,
            name: '黑',
            maxHp: 10000000,
            attack: 13000,
            defense: 700,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
            groggyGauge: 17000000,
          },
        ],
      },
      {
        level: 90,
        id: 7302700,
        name: '白',
        maxHp: 35000000,
        attack: 6000,
        defense: 700,
        evasion: 100,
        criticalResistance: 100,
        criticalDamageResistance: 8000,
        groggyGauge: 22000000,
        phases: [
          {
            id: 7302700,
            name: '白',
            maxHp: 35000000,
            attack: 6000,
            defense: 700,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
            groggyGauge: 22000000,
          },
          {
            id: 7302701,
            name: '黑',
            maxHp: 45000000,
            attack: 18000,
            defense: 700,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
            groggyGauge: 22000000,
          },
        ],
      },
    ],
  }
}

function makePerorodzillaBoss(): BossData {
  return {
    Id: 6,
    PathName: 'perorodzilla',
    Name: '佩洛洛斯拉',
    ArmorType: 'Unarmed',
    BulletType: 'Normal',
    BulletTypeInsane: 'Mystic',
    Terrain: ['Indoor', 'Outdoor'],
    BattleDuration: [240, 240, 240, 240, 240, 240, 240],
    MaxDifficulty: [7, 7, 6],
    DifficultyStats: [
      null,
      null,
      null,
      null,
      null,
      {
        level: 80,
        id: 7305600,
        name: '佩洛洛斯拉（室内战）',
        maxHp: 22000000,
        attack: 10800,
        defense: 6000,
        evasion: 100,
        criticalResistance: 100,
        criticalDamageResistance: 8000,
        groggyGauge: 100000000,
        phases: [
          {
            id: 7305600,
            name: '佩洛洛斯拉（室内战）',
            maxHp: 22000000,
            attack: 10800,
            defense: 6000,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
          },
          {
            id: 7405600,
            name: '佩洛洛斯拉（室外战）',
            maxHp: 22000000,
            attack: 10800,
            defense: 6000,
            evasion: 100,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
          },
        ],
      },
    ],
  }
}

function makeKaitenBoss(): BossData {
  return {
    Id: 5,
    PathName: 'kaiten',
    Name: 'KAITEN FX 0型',
    ArmorType: 'LightArmor',
    BulletType: 'Normal',
    BulletTypeInsane: 'Pierce',
    Terrain: ['Outdoor', 'Street'],
    BattleDuration: [180, 180, 180, 180, 180, 180, 180, 180],
    MaxDifficulty: [7, 7, 6],
    DifficultyStats: [
      null,
      null,
      null,
      null,
      null,
      {
        level: 80,
        id: 7404600,
        name: 'KAITEN FX 0型',
        maxHp: 10000000,
        attack: 8750,
        defense: 420,
        evasion: 100,
        criticalResistance: 20,
        criticalDamageResistance: 8000,
        groggyGauge: 10000000,
        phases: [
          {
            id: 7404602,
            name: '回转者 (P1)',
            maxHp: 6000000,
            attack: 5642,
            defense: 1332,
            evasion: 300,
            criticalResistance: 100,
            criticalDamageResistance: 8000,
          },
          {
            id: 7404600,
            name: 'KAITEN FX 0型',
            maxHp: 10000000,
            attack: 8750,
            defense: 420,
            evasion: 100,
            criticalResistance: 20,
            criticalDamageResistance: 8000,
            groggyGauge: 10000000,
          },
        ],
      },
    ],
  }
}

function makeHovercraftBoss(): BossData {
  return {
    Id: 10,
    PathName: 'hovercraft',
    Name: '灾厄之狐',
    ArmorType: 'HeavyArmor',
    BulletType: 'Normal',
    BulletTypeInsane: 'Pierce',
    Terrain: ['Outdoor'],
    BattleDuration: [240, 240, 240, 240, 240, 240, 240, 240],
    MaxDifficulty: [7, 7, 6],
    DifficultyStats: [
      null,
      null,
      null,
      null,
      null,
      {
        level: 80,
        id: 610220601,
        name: '若藻（泳装）',
        maxHp: 12500000,
        attack: 10000,
        defense: 420,
        evasion: 1,
        criticalResistance: 100,
        criticalDamageResistance: 1000,
        phases: [
          {
            id: 610220601,
            name: '若藻（泳装）',
            maxHp: 12500000,
            attack: 10000,
            defense: 420,
            evasion: 1,
            criticalResistance: 100,
            criticalDamageResistance: 1000,
          },
          {
            id: 610220602,
            name: '若藻（气垫船）',
            maxHp: 18000000,
            attack: 5500,
            defense: 420,
            evasion: 1,
            criticalResistance: 100,
            criticalDamageResistance: 1000,
          },
        ],
      },
    ],
  }
}

describe('bossMechanicsModel', () => {
  it('reads DifficultyStats.phases without fabricating missing transition timestamps', () => {
    const boss = makeShiroKuroBoss()
    const model = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'zh',
    })

    expect(model).not.toBeNull()
    expect(model!.phaseSlots).toHaveLength(2)
    expect(model!.phaseSlots[0]).toMatchObject({
      phaseIndex: 0,
      name: '白',
      fromDb: true,
      startFrame: 0,
      source: 'data',
      maxHp: 10000000,
    })
    expect(model!.phaseSlots[1]).toMatchObject({
      phaseIndex: 1,
      name: '黑',
      fromDb: true,
      startFrame: null,
      source: 'missing',
      maxHp: 10000000,
    })
    expect(model!.uncalibratedPhaseCount).toBe(1)
    // Only P1 is rendered until P2 is calibrated; no fabricated P2 band or transition
    expect(model!.phases).toHaveLength(1)
    expect(model!.phases[0]).toMatchObject({
      phaseIndex: 0,
      startFrame: 0,
      endFrame: 7200,
    })
    expect(model!.transitions).toHaveLength(0)
    expect(model!.specialStates).toHaveLength(0)
  })

  it('does not treat terrain-variant DifficultyStats.phases as sequential phases (Perorodzilla)', () => {
    const boss = makePerorodzillaBoss()
    const model = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'zh',
    })

    expect(model).not.toBeNull()
    expect(model!.phaseSlots).toHaveLength(1)
    expect(model!.uncalibratedPhaseCount).toBe(0)
    expect(model!.phases).toHaveLength(1)
  })

  it('renders verified fixed-time phases, transitions, and difficulty-scoped special states automatically', () => {
    const boss = makeShiroKuroBoss()
    const verifiedProfile: BossMechanicsProfile = {
      bossId: 3,
      pathName: 'shirokuro',
      dbPhasesMode: 'sequential',
      knownPhases: [
        { index: 0, label: { zh: '白', en: 'Shiro', ja: 'シロ' }, triggerType: 'battle_start', fixedStartFrame: 0 },
        {
          index: 1,
          label: { zh: '黑', en: 'Kuro', ja: 'クロ' },
          triggerType: 'fixed_time',
          fixedStartFrame: 2700,
          fixedTransitionDurationFrames: 180,
        },
      ],
      specialStateTemplates: [
        {
          id: 'verified-window',
          kind: 'vulnerable',
          label: { zh: '核心易伤', en: 'Core Vulnerable', ja: 'コア弱体' },
          fixedIntervals: [
            { startFrame: 900, endFrame: 1200, minDifficulty: 5, maxDifficulty: 6 },
            { startFrame: 4000, endFrame: 4300, minDifficulty: 7 },
          ],
        },
      ],
    }

    const model = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'en',
      profileOverride: verifiedProfile,
    })!

    expect(model.uncalibratedPhaseCount).toBe(0)
    expect(model.phases).toHaveLength(2)
    expect(model.phases[0]).toMatchObject({ phaseIndex: 0, startFrame: 0, endFrame: 2700, source: 'data' })
    expect(model.phases[1]).toMatchObject({ phaseIndex: 1, startFrame: 2880, endFrame: 7200, source: 'data' })
    expect(model.transitions).toHaveLength(1)
    expect(model.transitions[0]).toMatchObject({
      fromPhaseIndex: 0,
      toPhaseIndex: 1,
      startFrame: 2700,
      endFrame: 2880,
      source: 'data',
    })
    expect(model.specialStates).toHaveLength(1)
    expect(model.specialStates[0]).toMatchObject({
      kind: 'vulnerable',
      label: 'Core Vulnerable',
      startFrame: 900,
      endFrame: 1200,
      source: 'data',
    })
  })

  it('persists manual calibrations independently per Boss and difficulty', () => {
    const storage = createMemoryStorage()

    upsertPhaseTransitionCalibration(3, 5, { phaseIndex: 1, startFrame: 2250, durationFrames: 150 }, storage)
    upsertSpecialStateCalibration(
      3,
      5,
      { id: 'st-1', templateId: 'groggy', kind: 'groggy', label: 'P1 Groggy', startFrame: 1200, endFrame: 1500 },
      storage,
    )
    upsertPhaseTransitionCalibration(3, 6, { phaseIndex: 1, startFrame: 3000 }, storage)
    upsertPhaseTransitionCalibration(5, 5, { phaseIndex: 1, startFrame: 1800 }, storage)

    const insShiro = getBossCalibration(3, 5, storage)
    const torShiro = getBossCalibration(3, 6, storage)
    const insKaiten = getBossCalibration(5, 5, storage)

    expect(insShiro?.transitions).toEqual([{ phaseIndex: 1, startFrame: 2250, durationFrames: 150 }])
    expect(insShiro?.specialStates).toHaveLength(1)
    expect(torShiro?.transitions).toEqual([{ phaseIndex: 1, startFrame: 3000 }])
    expect(torShiro?.specialStates).toEqual([])
    expect(insKaiten?.transitions).toEqual([{ phaseIndex: 1, startFrame: 1800 }])

    // Removing single items & clearing only affects target Boss+difficulty
    removeSpecialStateCalibration(3, 5, 'st-1', storage)
    expect(getBossCalibration(3, 5, storage)?.specialStates).toEqual([])
    expect(getBossCalibration(3, 5, storage)?.transitions).toHaveLength(1)

    removePhaseTransitionCalibration(3, 5, 1, storage)
    expect(getBossCalibration(3, 5, storage)).toBeNull()
    expect(getBossCalibration(3, 6, storage)?.transitions).toEqual([{ phaseIndex: 1, startFrame: 3000 }])

    clearBossCalibration(3, 6, storage)
    expect(getBossCalibration(3, 6, storage)).toBeNull()
    expect(getBossCalibration(5, 5, storage)?.transitions).toEqual([{ phaseIndex: 1, startFrame: 1800 }])
  })

  it('handles corrupted localStorage safely and persists layer visibility', () => {
    const brokenStorage = createMemoryStorage({
      'abi-boss-mechanics-calibration-v1': '{not-valid-json',
    })
    expect(getBossCalibration(3, 5, brokenStorage)).toBeNull()

    const storage = createMemoryStorage()
    expect(loadBossMechanicsVisible(storage)).toBe(true)
    saveBossMechanicsVisible(false, storage)
    expect(loadBossMechanicsVisible(storage)).toBe(false)
    saveBossMechanicsVisible(true, storage)
    expect(loadBossMechanicsVisible(storage)).toBe(true)
  })

  it('clips phases, transitions, and special states cleanly to totalFrames / clipWindow', () => {
    const boss = makeShiroKuroBoss()
    const storage = createMemoryStorage()
    const cal = upsertPhaseTransitionCalibration(
      3,
      5,
      { phaseIndex: 1, startFrame: 3000, durationFrames: 300 },
      storage,
    )
    const calWithStates = upsertSpecialStateCalibration(
      3,
      5,
      { id: 's-overlap', kind: 'groggy', label: 'Groggy', startFrame: 2900, endFrame: 3500 },
      storage,
    )
    expect(cal.bossId).toBe(3)

    // Clip to frameLimit = 3200 (cuts inside transition 3000..3300 and special state 2900..3500)
    const clippedModel = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 3200,
      locale: 'zh',
      calibration: calWithStates,
    })!

    expect(clippedModel.phases).toHaveLength(1)
    expect(clippedModel.phases[0]).toMatchObject({ phaseIndex: 0, startFrame: 0, endFrame: 3000 })
    expect(clippedModel.transitions).toHaveLength(1)
    expect(clippedModel.transitions[0]).toMatchObject({
      startFrame: 3000,
      endFrame: 3200,
      clippedLeft: false,
      clippedRight: true,
    })
    expect(clippedModel.specialStates).toHaveLength(1)
    expect(clippedModel.specialStates[0]).toMatchObject({
      startFrame: 2900,
      endFrame: 3200,
      originalStartFrame: 2900,
      originalEndFrame: 3500,
      clippedLeft: false,
      clippedRight: true,
    })

    // Custom sub-window clipping [1000, 3100]
    const subWindowModel = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 7200,
      clipWindow: { startFrame: 1000, endFrame: 3100 },
      locale: 'zh',
      calibration: calWithStates,
    })!
    expect(subWindowModel.phases[0]).toMatchObject({
      startFrame: 1000,
      endFrame: 3000,
      clippedLeft: true,
      clippedRight: false,
    })
  })

  it('computes zoom pixel metrics and adaptive label modes', () => {
    // 10 frames @ 1px/frame -> 10px (< 36px => none)
    expect(bandPixelMetrics(100, 110, 1)).toEqual({ leftPx: 100, widthPx: 10, labelMode: 'none' })
    // 30 frames @ 2px/frame -> 60px (36..103 => compact)
    expect(bandPixelMetrics(100, 130, 2)).toEqual({ leftPx: 200, widthPx: 60, labelMode: 'compact' })
    // 30 frames @ 8px/frame -> 240px (>= 104 => full)
    expect(bandPixelMetrics(100, 130, 8)).toEqual({ leftPx: 800, widthPx: 240, labelMode: 'full' })
    // Zero-width instant transition enforces minimum width
    expect(bandPixelMetrics(500, 500, 2, 2)).toEqual({ leftPx: 1000, widthPx: 2, labelMode: 'none' })
  })

  it('parses and formats m:ss, seconds, and frame inputs accurately', () => {
    expect(parseTimeInputToFrames('1:15')).toBe(2250)
    expect(parseTimeInputToFrames('1:15.5')).toBe(2265)
    expect(parseTimeInputToFrames('75')).toBe(2250)
    expect(parseTimeInputToFrames('2250f')).toBe(2250)
    expect(parseTimeInputToFrames('2250F')).toBe(2250)
    expect(parseTimeInputToFrames('0:00')).toBe(0)
    expect(parseTimeInputToFrames('1:65')).toBeNull()
    expect(parseTimeInputToFrames('-5')).toBeNull()
    expect(parseTimeInputToFrames('abc')).toBeNull()

    expect(formatFramesToTime(0)).toBe('0:00')
    expect(formatFramesToTime(900)).toBe('0:30')
    expect(formatFramesToTime(2250)).toBe('1:15')
    expect(formatFramesToTime(2265)).toBe('1:15.5')

    // 30fps non-integer second round-trip (899 / 901 and all sub-second remainders 0..29)
    expect(formatFramesToTime(899)).toBe('0:29.97')
    expect(parseTimeInputToFrames(formatFramesToTime(899))).toBe(899)
    expect(formatFramesToTime(901)).toBe('0:30.03')
    expect(parseTimeInputToFrames(formatFramesToTime(901))).toBe(901)
    for (let f = 870; f <= 930; f++) {
      expect(parseTimeInputToFrames(formatFramesToTime(f))).toBe(f)
    }
  })

  it('provides distinct light/dark theme palettes and complete zh/en/ja copy', () => {
    expect(getPhaseThemeStyle(0, 'dark').overlayBg).not.toBe(getPhaseThemeStyle(0, 'light').overlayBg)
    expect(getTransitionThemeStyle('dark').badgeBg).not.toBe(getTransitionThemeStyle('light').badgeBg)
    expect(getSpecialStateThemeStyle('groggy', 'dark').chipText).not.toBe(
      getSpecialStateThemeStyle('groggy', 'light').chipText,
    )

    for (const locale of ['zh', 'en', 'ja'] as const) {
      const pack = getBossMechanicsI18n(locale)
      expect(pack.layerToggle.length).toBeGreaterThan(0)
      expect(pack.calibrateBtn.length).toBeGreaterThan(0)
      expect(pack.popoverTitle.length).toBeGreaterThan(0)
      expect(pack.stateKind.groggy.length).toBeGreaterThan(0)
      expect(pack.estimatedTag.length).toBeGreaterThan(0)
    }
  })

  it('auto-overlays Boss 10 WakamoSwimsuit01Ex05 every 60s (max 3) and clips to P1 end', () => {
    const boss = makeHovercraftBoss()

    // 1) Without P2 calibration (full 240s = 7200F, or even 300s = 9000F): at most 3 overwrite buffs
    const fullModel = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 9000,
      locale: 'zh',
    })!
    expect(fullModel.specialStates).toHaveLength(3)
    expect(fullModel.specialStates.map((s) => [s.startFrame, s.endFrame, s.label, s.skillId, s.estimated])).toEqual([
      [1800, 3600, '覆盖强化 #1', 'WakamoSwimsuit01Ex05', false],
      [3600, 5400, '覆盖强化 #2', 'WakamoSwimsuit01Ex05', false],
      [5400, 9000, '覆盖强化 #3', 'WakamoSwimsuit01Ex05', false],
    ])

    // 2) Calibrate P2 at 2:15 (4050F) -> P1 ends at 4050F: #2 clipped at 4050F, #3 dropped
    const storage = createMemoryStorage()
    const cal = upsertPhaseTransitionCalibration(10, 5, { phaseIndex: 1, startFrame: 4050 }, storage)
    const p1Clipped = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'en',
      calibration: cal,
    })!
    expect(p1Clipped.specialStates).toHaveLength(2)
    expect(p1Clipped.specialStates[0]).toMatchObject({
      startFrame: 1800,
      endFrame: 3600,
      label: 'Overwrite Buff #1',
      source: 'data',
      estimated: false,
    })
    expect(p1Clipped.specialStates[1]).toMatchObject({
      startFrame: 3600,
      endFrame: 4050,
      label: 'Overwrite Buff #2',
      source: 'data',
      estimated: false,
    })

    // 3) Frame limit clipping to 1:40 (3000F) cuts #1 (1800..3600) at 3000F
    const frameClipped = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 3000,
      locale: 'zh',
    })!
    expect(frameClipped.specialStates).toHaveLength(1)
    expect(frameClipped.specialStates[0]).toMatchObject({
      startFrame: 1800,
      endFrame: 3000,
      originalEndFrame: 3600,
      clippedRight: true,
    })
  })

  it('auto-overlays Boss 5 P2 KaitenFxMk0PassiveSkill01 every 20s (Right Arm -> Chest -> Left Arm) as estimated only after P2 calibration', () => {
    const boss = makeKaitenBoss()

    // 1) Before P2 calibration: never fabricates P2 times; exposes pendingPeriodicRules
    const uncal = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 5400,
      locale: 'zh',
    })!
    expect(uncal.specialStates).toHaveLength(0)
    expect(uncal.pendingPeriodicRules).toHaveLength(1)
    expect(uncal.pendingPeriodicRules[0]).toMatchObject({
      skillId: 'KaitenFxMk0PassiveSkill01',
      anchorPhaseIndex: 1,
      estimated: true,
    })

    // 2) Calibrate P2 transition at 1:00 (1800F) with 4s (120F) transition -> P2 body starts at 1920F
    const storage = createMemoryStorage()
    const cal = upsertPhaseTransitionCalibration(
      5,
      5,
      { phaseIndex: 1, startFrame: 1800, durationFrames: 120 },
      storage,
    )
    const model = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 5400,
      locale: 'zh',
      calibration: cal,
    })!
    expect(model.pendingPeriodicRules).toHaveLength(0)
    expect(model.specialStates.map((s) => [s.startFrame, s.endFrame, s.kind, s.label, s.estimated, s.skillId])).toEqual([
      [2520, 3120, 'hazard', '右臂启用', true, 'KaitenFxMk0PassiveSkill01'],
      [3120, 3720, 'hazard', '胸部启用', true, 'KaitenFxMk0PassiveSkill01'],
      [3720, 4320, 'field', '左臂启用', true, 'KaitenFxMk0PassiveSkill01'],
      [4320, 4920, 'hazard', '右臂启用', true, 'KaitenFxMk0PassiveSkill01'],
      [4920, 5400, 'hazard', '胸部启用', true, 'KaitenFxMk0PassiveSkill01'],
    ])

    // 3) Trilingual check (ja)
    const jaModel = resolveBossMechanicsLayer({
      boss,
      difficulty: 5,
      totalFrames: 5400,
      locale: 'ja',
      calibration: cal,
    })!
    expect(jaModel.specialStates.slice(0, 3).map((s) => s.label)).toEqual(['右腕起動', '胸部起動', '左腕起動'])
  })

  it('uses unified planPhaseState & multiTarget catalog phases (ignores stale calibration transitions and raw panel counts)', () => {
    const hovercraft = makeHovercraftBoss()
    const storage = createMemoryStorage()
    // Stale transition in legacy calibration storage at 3000F must be ignored when planPhaseState is provided
    const staleCal = upsertPhaseTransitionCalibration(10, 5, { phaseIndex: 1, startFrame: 3000 }, storage)

    const unified = resolveBossMechanicsLayer({
      boss: hovercraft,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'zh',
      calibration: staleCal,
      planPhaseState: {
        startingPhaseIndex: 0,
        transitions: [{ toPhaseIndex: 1, completeFrame: 900 }],
      },
    })!

    expect(unified.uncalibratedPhaseCount).toBe(0)
    expect(unified.phases).toHaveLength(2)
    expect(unified.phases[0]).toMatchObject({ phaseIndex: 0, startFrame: 0, endFrame: 900 })
    expect(unified.phases[1]).toMatchObject({ phaseIndex: 1, startFrame: 900, endFrame: 7200, source: 'manual' })
    expect(unified.transitions).toHaveLength(1)
    expect(unified.transitions[0]).toMatchObject({ fromPhaseIndex: 0, toPhaseIndex: 1, startFrame: 900, endFrame: 900 })

    // Yesod (Boss 13) has 3 DifficultyStats.phases but only 2 real phases in multiTarget catalog
    const yesod: BossData = {
      Id: 13,
      PathName: 'yesod',
      Name: 'Yesod',
      ArmorType: 'Unarmed',
      BulletType: 'Normal',
      BulletTypeInsane: 'Mystic',
      Terrain: ['Indoor'],
      BattleDuration: [240, 240, 240, 240, 240, 240, 240, 240],
      MaxDifficulty: [7, 7, 7],
      DifficultyStats: [
        null,
        null,
        null,
        null,
        null,
        {
          level: 80,
          id: 1,
          name: 'Yesod',
          maxHp: 10000000,
          attack: 5000,
          defense: 500,
          evasion: 100,
          criticalResistance: 100,
          criticalDamageResistance: 8000,
          phases: [
            { id: 1, name: 'Yesod', maxHp: 10000000, attack: 5000, defense: 500, evasion: 100, criticalResistance: 100, criticalDamageResistance: 8000 },
            { id: 2, name: '右臂 1', maxHp: 5000000, attack: 5000, defense: 500, evasion: 100, criticalResistance: 100, criticalDamageResistance: 8000 },
            { id: 3, name: '右臂 2', maxHp: 5000000, attack: 5000, defense: 500, evasion: 100, criticalResistance: 100, criticalDamageResistance: 8000 },
          ],
        },
      ],
    }
    const yesodModel = resolveBossMechanicsLayer({
      boss: yesod,
      difficulty: 5,
      totalFrames: 7200,
      locale: 'zh',
      planPhaseState: { startingPhaseIndex: 0, transitions: [] },
    })!
    expect(yesodModel.phaseSlots).toHaveLength(2)
    expect(yesodModel.uncalibratedPhaseCount).toBe(1)

    // Single-phase boss (Binah 1) has only 1 real phase in multiTarget catalog
    const binah: BossData = {
      ...yesod,
      Id: 1,
      PathName: 'binah',
      Name: 'Binah',
    }
    const binahModel = resolveBossMechanicsLayer({
      boss: binah,
      difficulty: 5,
      totalFrames: 5400,
      locale: 'zh',
      planPhaseState: { startingPhaseIndex: 0, transitions: [] },
    })!
    expect(binahModel.phaseSlots).toHaveLength(1)
    expect(binahModel.uncalibratedPhaseCount).toBe(0)
  })

  it('clearSpecialStateCalibrations preserves stored transitions and provides complete trilingual transitionDialog copy', () => {
    const storage = createMemoryStorage()
    upsertPhaseTransitionCalibration(14, 5, { phaseIndex: 1, startFrame: 2100 }, storage)
    upsertSpecialStateCalibration(
      14,
      5,
      { id: 'st-1', kind: 'groggy', label: 'Groggy', startFrame: 2400, endFrame: 2700 },
      storage,
    )

    clearSpecialStateCalibrations(14, 5, storage)
    const after = getBossCalibration(14, 5, storage)
    expect(after?.transitions).toEqual([{ phaseIndex: 1, startFrame: 2100 }])
    expect(after?.specialStates).toEqual([])

    for (const locale of ['zh', 'en', 'ja'] as const) {
      const pack = getBossMechanicsI18n(locale)
      expect(pack.adjustTransitionsBtn.length).toBeGreaterThan(0)
      expect(pack.transitionDialog.title.length).toBeGreaterThan(0)
      expect(pack.transitionDialog.completionNote.length).toBeGreaterThan(0)
    }
  })
})
