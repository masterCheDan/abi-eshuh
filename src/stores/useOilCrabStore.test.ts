import { describe, expect, it } from 'vitest'
import {
  getBossCalibration,
  upsertPhaseTransitionCalibration,
  type StorageLike,
} from '../components/timeline/bossMechanicsModel'
import {
  extractPhaseFromBossCalibration,
  getOilCrabConsistencyWarnings,
  isOilCrabConfigEmpty,
  loadOilCrabStorage,
  OIL_CRAB_BOSS_ID,
  OIL_CRAB_LS_KEY,
  phaseToBossTransition,
  resolveOilCrabConfig,
  sanitizeCrabConfig,
  saveOilCrabStorage,
} from './useOilCrabStore'

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
  }
}

describe('useOilCrabStore helpers', () => {
  it('reuses Boss 14 calibration for P2 and transition timing without duplication', () => {
    const storage = createMemoryStorage()

    // 1) Transition with duration: start=2100, dur=180 => transitionStart=2100, p2Frame=2280
    const trans = phaseToBossTransition(2280, 2100)
    expect(trans).toEqual({ phaseIndex: 1, startFrame: 2100, durationFrames: 180 })
    upsertPhaseTransitionCalibration(OIL_CRAB_BOSS_ID, 5, trans!, storage)

    const resolved = resolveOilCrabConfig(5, {}, storage)
    expect(resolved.transitionStart).toBe(2100)
    expect(resolved.p2Frame).toBe(2280)

    // 2) Instant P2 (no transition duration): p2Frame=1800 => startFrame=1800, no durationFrames
    const instant = phaseToBossTransition(1800, undefined)
    expect(instant).toEqual({ phaseIndex: 1, startFrame: 1800 })
    upsertPhaseTransitionCalibration(OIL_CRAB_BOSS_ID, 6, instant!, storage)

    const torCal = getBossCalibration(OIL_CRAB_BOSS_ID, 6, storage)
    expect(extractPhaseFromBossCalibration(torCal)).toEqual({ p2Frame: 1800 })
  })

  it('persists oil crab calibration independently per difficulty and sanitizes invalid entries', () => {
    const storage = createMemoryStorage()

    saveOilCrabStorage(
      {
        5: {
          broken: { left: 900, ship: 1500 },
          windows: [
            { kind: 'groggy', start: 3000, end: 3450 },
            { kind: 'left', start: 600, end: 900 },
          ],
          targets: [
            { frame: 1200, part: 'ship', action: 'EX', studentId: 10000 },
            { frame: 600, part: 'left', action: 'all' },
          ],
          drums: [
            { frame: 1800, stacks: 2 },
            { frame: 900, stacks: 1 },
          ],
        },
        6: {
          broken: { right: 1100 },
        },
      },
      storage,
    )

    const loaded = loadOilCrabStorage(storage)
    expect(loaded[5]).toEqual({
      broken: { left: 900, ship: 1500 },
      windows: [
        { kind: 'left', start: 600, end: 900 },
        { kind: 'groggy', start: 3000, end: 3450 },
      ],
      targets: [
        { frame: 600, part: 'left', action: 'all' },
        { frame: 1200, part: 'ship', action: 'EX', studentId: 10000 },
      ],
      drums: [
        { frame: 900, stacks: 1 },
        { frame: 1800, stacks: 2 },
      ],
    })
    expect(loaded[6]).toEqual({ broken: { right: 1100 } })
    expect(loaded[4]).toBeUndefined()
  })

  it('handles corrupted storage and invalid fields safely', () => {
    const broken = createMemoryStorage({ [OIL_CRAB_LS_KEY]: '{invalid-json' })
    expect(loadOilCrabStorage(broken)).toEqual({})

    const sanitized = sanitizeCrabConfig({
      broken: { left: -10, right: 600 },
      windows: [
        { kind: 'left', start: 500, end: 500 },
        { kind: 'unknown', start: 100, end: 200 },
        { kind: 'steel', start: 2400, end: 2700 },
      ],
      targets: [
        { frame: -1, part: 'belly', action: 'all' },
        { frame: 300, part: 'right', action: 'NS' },
      ],
      drums: [{ frame: 500, stacks: -2 }, { frame: 700, stacks: 3 }],
    })
    expect(sanitized).toEqual({
      broken: { right: 600 },
      windows: [{ kind: 'steel', start: 2400, end: 2700 }],
      targets: [{ frame: 300, part: 'right', action: 'NS' }],
      drums: [{ frame: 700, stacks: 3 }],
    })
    expect(isOilCrabConfigEmpty({})).toBe(true)
    expect(isOilCrabConfigEmpty(sanitized)).toBe(false)
  })

  it('restricts manual drum removal stacks by difficulty (N-EX=1, INS=3, T/L=5) and deduplicates same-frame entries', () => {
    // Extreme (4): max 1
    expect(sanitizeCrabConfig({
      drums: [
        { frame: 300, stacks: 0 },
        { frame: 600, stacks: 2 },
        { frame: 900, stacks: 1 },
      ],
    }, 4).drums).toEqual([{ frame: 900, stacks: 1 }])

    // Insane (5): max 3
    expect(sanitizeCrabConfig({
      drums: [
        { frame: 300, stacks: 0 },
        { frame: 600, stacks: 4 },
        { frame: 900, stacks: 1 },
        { frame: 900, stacks: 2 },
        { frame: 1200, stacks: 3 },
      ],
    }, 5).drums).toEqual([
      { frame: 900, stacks: 2 },
      { frame: 1200, stacks: 3 },
    ])

    // Torment (6) & Lunatic (7): max 5
    expect(sanitizeCrabConfig({
      drums: [
        { frame: 600, stacks: 5 },
        { frame: 900, stacks: 6 },
      ],
    }, 6).drums).toEqual([{ frame: 600, stacks: 5 }])
  })

  it('reports consistency warnings when P1 breaks cross transition or P2 crane groggy mismatches P2', () => {
    // Clean config: P1 break before transition, groggy inside P2
    expect(
      getOilCrabConsistencyWarnings({
        transitionStart: 2100,
        p2Frame: 2280,
        broken: { left: 900, ship: 1800 },
        windows: [{ kind: 'groggy', start: 2400, end: 2700 }],
      }),
    ).toEqual([])

    // P1 break at/after transitionStart + groggy starting before p2Frame
    const warnings = getOilCrabConsistencyWarnings({
      transitionStart: 2100,
      p2Frame: 2280,
      broken: { left: 2100, right: 2300 },
      windows: [{ kind: 'groggy', start: 2200, end: 2500 }],
    })
    expect(warnings).toEqual([
      { code: 'break_after_transition', part: 'left', frame: 2100, p1End: 2100 },
      { code: 'break_after_transition', part: 'right', frame: 2300, p1End: 2100 },
      { code: 'groggy_before_p2', start: 2200, end: 2500, p2Frame: 2280 },
    ])

    // Crane groggy without P2 calibrated
    expect(
      getOilCrabConsistencyWarnings({
        windows: [{ kind: 'groggy', start: 2400, end: 2700 }],
      }),
    ).toEqual([{ code: 'groggy_without_p2', start: 2400, end: 2700 }])
  })
})
