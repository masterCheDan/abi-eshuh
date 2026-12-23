import { describe, expect, it } from 'vitest'
import {
  OIL_CRAB_DRUM_BUFF_DURATION_FRAMES,
  crabState,
} from './oilCrab'
import type { CrabConfig } from './oilCrab'

describe('oilCrab domain rules (EN0022)', () => {
  describe('default state & P1 belly', () => {
    it('defaults to P1 belly (Unarmed) with global 50% damage reduction below Torment', () => {
      const s = crabState({}, 5, 300, 'EX', 10001)
      expect(s).toEqual({
        part: 'belly',
        armor: 'Unarmed',
        phase: 1,
        defense: 1200,
        damageTaken: 0.5,
        exMultiplier: 1,
        weakMultiplier: 1,
        defenseMultiplier: 1,
        groggy: false,
        drumBuff: false,
      })
    })

    it('applies P1 belly -50% damage taken on Torment (6) and Lunatic (7)', () => {
      expect(crabState({}, 6, 300, 'NS', 10001).damageTaken).toBe(0.25)
      expect(crabState({}, 7, 300, 'AA', 10001).damageTaken).toBe(0.25)
    })
  })

  describe('P1 claws (left/right) and ship', () => {
    it('requires EX for left/right claws while stripping same-phase open-window blocking', () => {
      const config: CrabConfig = {
        windows: [{ kind: 'left', start: 600, end: 900 }],
        targets: [
          { frame: 0, part: 'left', action: 'all' },
          { frame: 1000, part: 'right', action: 'all' },
        ],
      }

      // Outside window with EX -> allowed (same-phase window_closed stripped in Step 2)
      const outside = crabState(config, 5, 500, 'EX', 10001)
      expect(outside.part).toBe('left')
      expect(outside.armor).toBe('Unarmed')
      expect(outside.blocked).toBeUndefined()

      // Inside window with NS -> blocked (EX only still enforced)
      const nonEx = crabState(config, 5, 700, 'NS', 10001)
      expect(nonEx.part).toBe('left')
      expect(nonEx.blocked).toBe('ex_only')

      // Inside and after window with EX -> allowed, shell intact -30% at INS -> 0.5 * 0.7 = 0.35
      expect(crabState(config, 5, 600, 'EX', 10001).blocked).toBeUndefined()
      expect(crabState(config, 5, 899, 'EX', 10001).blocked).toBeUndefined()
      expect(crabState(config, 5, 900, 'EX', 10001).blocked).toBeUndefined()

      const ok = crabState(config, 5, 700, 'EX', 10001)
      expect(ok.blocked).toBeUndefined()
      expect(ok.defense).toBe(1200)
      expect(ok.damageTaken).toBe(0.35)
      expect(ok.exMultiplier).toBe(1)
      expect(ok.weakMultiplier).toBe(1)

      // Below INS (Extreme = 4): shell intact -10% -> 0.5 * 0.9 = 0.45
      expect(crabState(config, 4, 700, 'EX', 10001).damageTaken).toBe(0.45)

      // Right claw with EX -> allowed without window_closed
      const rightEx = crabState(config, 5, 1100, 'EX', 10001)
      expect(rightEx.part).toBe('right')
      expect(rightEx.blocked).toBeUndefined()
    })

    it('applies LightArmor, shell penalty, EX reduction (INS -40%, T -80%), and weak x2 on ship', () => {
      const config: CrabConfig = {
        targets: [{ frame: 0, part: 'ship', action: 'all' }],
      }

      // Extreme (4): shell -10%, no EX reduction, weak x2
      const ext = crabState(config, 4, 100, 'EX', 10001)
      expect(ext.armor).toBe('LightArmor')
      expect(ext.blocked).toBeUndefined()
      expect(ext.damageTaken).toBe(0.45)
      expect(ext.exMultiplier).toBe(1)
      expect(ext.weakMultiplier).toBe(2)

      // Insane (5): shell -30%, EX -40% (0.6), weak x2
      const ins = crabState(config, 5, 100, 'EX', 10001)
      expect(ins.damageTaken).toBe(0.35)
      expect(ins.exMultiplier).toBe(0.6)
      expect(ins.weakMultiplier).toBe(2)

      // Torment (6): shell -30%, EX -80% (0.2), weak x2; NS has exMultiplier 1
      const torEx = crabState(config, 6, 100, 'EX', 10001)
      expect(torEx.damageTaken).toBe(0.35)
      expect(torEx.exMultiplier).toBe(0.2)
      expect(torEx.weakMultiplier).toBe(2)

      const torNs = crabState(config, 6, 100, 'NS', 10001)
      expect(torNs.exMultiplier).toBe(1)
      expect(torNs.weakMultiplier).toBe(2)
    })

    it('blocks already broken parts and grants all-broken DamagedRatio bonus until battle end', () => {
      const config: CrabConfig = {
        p2Frame: 3000,
        broken: { left: 600, right: 1200, ship: 1800 },
        targets: [{ frame: 1800, part: 'ship', action: 'all' }],
      }

      // Ship is broken at 1800 -> blocked
      const hitBroken = crabState(config, 5, 1800, 'EX', 10001)
      expect(hitBroken.part).toBe('ship')
      expect(hitBroken.blocked).toBe('part_broken')

      // All 3 broken persists into P2: INS +300% -> 0.5 * (1 + 3) = 2.0
      const p2Ins = crabState(config, 5, 3100, 'AA', 10001)
      expect(p2Ins.phase).toBe(2)
      expect(p2Ins.part).toBe('belly')
      expect(p2Ins.damageTaken).toBe(2)

      // Below INS (Extreme = 4): +50% -> 0.5 * (1 + 0.5) = 0.75
      const p2Ext = crabState(config, 4, 3100, 'AA', 10001)
      expect(p2Ext.damageTaken).toBe(0.75)
    })
  })

  describe('transition & phase target reset', () => {
    it('blocks all attacks during transition [transitionStart, p2Frame)', () => {
      const config: CrabConfig = {
        transitionStart: 2000,
        p2Frame: 2400,
      }

      expect(crabState(config, 5, 1999, 'EX', 10001).blocked).toBeUndefined()
      expect(crabState(config, 5, 2000, 'EX', 10001).blocked).toBe('transition')
      expect(crabState(config, 5, 2399, 'AA', 10001).blocked).toBe('transition')

      const p2 = crabState(config, 5, 2400, 'EX', 10001)
      expect(p2.phase).toBe(2)
      expect(p2.blocked).toBeUndefined()
    })

    it('resets target to belly on phase transition and rejects cross-phase illegal parts', () => {
      const config: CrabConfig = {
        p2Frame: 2400,
        targets: [
          { frame: 100, part: 'ship', action: 'all' },
          { frame: 500, part: 'steel', action: 'EX', studentId: 20001 },
          { frame: 2600, part: 'left', action: 'all' },
        ],
      }

      // Steel targeted in P1 -> blocked, part not silently changed
      const steelInP1 = crabState(config, 5, 600, 'EX', 20001)
      expect(steelInP1.phase).toBe(1)
      expect(steelInP1.part).toBe('steel')
      expect(steelInP1.blocked).toBe('steel_unavailable_in_p1')

      // At P2 start (2400), P1 ship target does NOT carry over -> resets to belly
      const p2Reset = crabState(config, 5, 2400, 'EX', 10001)
      expect(p2Reset.phase).toBe(2)
      expect(p2Reset.part).toBe('belly')
      expect(p2Reset.blocked).toBeUndefined()

      // Left claw targeted in P2 -> blocked
      const leftInP2 = crabState(config, 5, 2600, 'EX', 10001)
      expect(leftInP2.part).toBe('left')
      expect(leftInP2.blocked).toBe('part_unavailable_in_p2')
    })
  })

  describe('P2 belly, steel claw, groggy, and oil drums', () => {
    it('applies ship-like EX reduction on P2 belly with no extra weakness multiplier', () => {
      const config: CrabConfig = { p2Frame: 2000 }

      const ext = crabState(config, 4, 2100, 'EX', 10001)
      expect(ext.armor).toBe('Unarmed')
      expect(ext.defense).toBe(2000)
      expect(ext.exMultiplier).toBe(1)
      expect(ext.weakMultiplier).toBe(1)

      const ins = crabState(config, 5, 2100, 'EX', 10001)
      expect(ins.exMultiplier).toBe(0.6)
      expect(ins.weakMultiplier).toBe(1)

      const tor = crabState(config, 6, 2100, 'EX', 10001)
      expect(tor.exMultiplier).toBe(0.2)
      expect(tor.weakMultiplier).toBe(1)
      expect(tor.damageTaken).toBe(0.5)
    })

    it('restricts P2 steel claw to EX during steel window or groggy, with weak x2/x4 and T+ defense +400%', () => {
      const config: CrabConfig = {
        p2Frame: 2000,
        windows: [
          { kind: 'steel', start: 2200, end: 2500 },
          { kind: 'groggy', start: 2800, end: 3100 },
        ],
        targets: [{ frame: 2000, part: 'steel', action: 'all' }],
      }

      // Outside window and not groggy -> EX allowed (same-phase window_closed stripped)
      expect(crabState(config, 6, 2100, 'EX', 10001).blocked).toBeUndefined()

      // Inside steel window with AA -> blocked (EX only)
      expect(crabState(config, 6, 2300, 'AA', 10001).blocked).toBe('ex_only')

      // Inside steel window with EX on INS (5): LightArmor, weak x2, defenseMultiplier 1
      const ins = crabState(config, 5, 2300, 'EX', 10001)
      expect(ins.blocked).toBeUndefined()
      expect(ins.armor).toBe('LightArmor')
      expect(ins.exMultiplier).toBe(1)
      expect(ins.weakMultiplier).toBe(2)
      expect(ins.defenseMultiplier).toBe(1)
      expect(ins.groggy).toBe(false)

      // Inside groggy window [2800, 3100) with EX on Torment (6): allowed, weak x4, defense 2000 & defenseMultiplier 5 (+400%)
      const torGroggy = crabState(config, 6, 2900, 'EX', 10001)
      expect(torGroggy.blocked).toBeUndefined()
      expect(torGroggy.groggy).toBe(true)
      expect(torGroggy.defense).toBe(2000)
      expect(torGroggy.weakMultiplier).toBe(4)
      expect(torGroggy.defenseMultiplier).toBe(5)

      // Half-open [start, end): at end=3100 groggy is inactive, EX still allowed
      const afterGroggy = crabState(config, 6, 3100, 'EX', 10001)
      expect(afterGroggy.groggy).toBe(false)
      expect(afterGroggy.blocked).toBeUndefined()
    })

    it('accumulates P2 drum vulnerability (+5%/stack) and tracks non-stacking 35s drum buff', () => {
      const config: CrabConfig = {
        p2Frame: 2000,
        broken: { left: 500, right: 1000, ship: 1500 },
        drums: [
          { frame: 2100, stacks: 2 },
          { frame: 2600, stacks: 1 },
        ],
      }

      // Before first drum
      const before = crabState(config, 5, 2050, 'AA', 10001)
      expect(before.damageTaken).toBe(2)
      expect(before.drumBuff).toBe(false)

      // After first drum (2 stacks = +10%): 0.5 * (1 + 3 + 0.1) = 2.05
      const afterFirst = crabState(config, 5, 2100, 'AA', 10001)
      expect(afterFirst.damageTaken).toBe(2.05)
      expect(afterFirst.drumBuff).toBe(true)

      // After second drum (total 3 stacks = +15%): 0.5 * (1 + 3 + 0.15) = 2.075
      // Buff refreshed to 2600 + 1050 = 3650
      const afterSecond = crabState(config, 5, 3649, 'AA', 10001)
      expect(afterSecond.damageTaken).toBe(2.075)
      expect(afterSecond.drumBuff).toBe(true)

      // At 2600 + 1050 = 3650: buff expires, vulnerability persists
      const expired = crabState(config, 5, 2600 + OIL_CRAB_DRUM_BUFF_DURATION_FRAMES, 'AA', 10001)
      expect(expired.damageTaken).toBe(2.075)
      expect(expired.drumBuff).toBe(false)
    })
  })

  describe('target specificity & student/action filtering', () => {
    it('filters targets by action and studentId, preferring more specific rule on same frame', () => {
      const config: CrabConfig = {
        targets: [
          { frame: 100, part: 'ship', action: 'all' },
          { frame: 100, part: 'left', action: 'EX', studentId: 10002 },
        ],
      }

      expect(crabState(config, 5, 200, 'EX', 10001).part).toBe('ship')
      expect(crabState(config, 5, 200, 'NS', 10002).part).toBe('ship')
      expect(crabState(config, 5, 200, 'EX', 10002).part).toBe('left')
    })
  })

  describe('QA cross-phase isolation & drum validation', () => {
    it('does not activate groggy during P1 even if a groggy window covers P1 frames', () => {
      const config: CrabConfig = {
        p2Frame: 2000,
        windows: [{ kind: 'groggy', start: 500, end: 2500 }],
      }

      expect(crabState(config, 5, 600, 'EX', 10001).groggy).toBe(false)
      expect(crabState(config, 5, 1999, 'EX', 10001).groggy).toBe(false)
      expect(crabState(config, 5, 2000, 'EX', 10001).groggy).toBe(true)
    })

    it('does not trigger all-broken vulnerability if any P1 break occurs at/after transitionStart or in P2', () => {
      // Break during transition
      const duringTransition: CrabConfig = {
        transitionStart: 1800,
        p2Frame: 2400,
        broken: { left: 600, right: 1200, ship: 1800 },
      }
      expect(crabState(duringTransition, 5, 2500, 'AA', 10001).damageTaken).toBe(0.5)

      // Break in P2 (no transitionStart)
      const duringP2: CrabConfig = {
        p2Frame: 2400,
        broken: { left: 600, right: 1200, ship: 2400 },
      }
      expect(crabState(duringP2, 5, 2500, 'AA', 10001).damageTaken).toBe(0.5)

      // Break just before transitionStart -> valid all-broken
      const validBeforeTransition: CrabConfig = {
        transitionStart: 1800,
        p2Frame: 2400,
        broken: { left: 600, right: 1200, ship: 1799 },
      }
      expect(crabState(validBeforeTransition, 5, 2500, 'AA', 10001).damageTaken).toBe(2)
    })

    it('clamps drum removal by difficulty (N-EX=1, INS=3, T/L=5) and deduplicates same-frame drum entries', () => {
      const config: CrabConfig = {
        p2Frame: 2000,
        drums: [
          { frame: 2100, stacks: 0 },
          { frame: 2100, stacks: 2.8 },
          { frame: 2100, stacks: 7 }, // same frame -> deduplicated & clamped to difficulty max (1 / 3 / 5)
          { frame: 2200, stacks: 1.9 }, // truncated to 1
          { frame: 2300, stacks: -2 }, // ignored
        ],
      }

      // Extreme (4): max 1/event -> 1 + 1 = 2 (+10%) -> 0.5 * 1.1 = 0.55
      expect(crabState(config, 4, 2400, 'AA', 10001).damageTaken).toBe(0.55)

      // Insane (5): max 3/event -> 3 + 1 = 4 (+20%) -> 0.5 * 1.2 = 0.6
      const s = crabState(config, 5, 2400, 'AA', 10001)
      expect(s.damageTaken).toBe(0.6)
      expect(s.drumBuff).toBe(true)

      // Torment (6) & Lunatic (7): max 5/event -> 5 + 1 = 6 (+30%) -> 0.5 * 1.3 = 0.65
      expect(crabState(config, 6, 2400, 'AA', 10001).damageTaken).toBe(0.65)
      expect(crabState(config, 7, 2400, 'AA', 10001).damageTaken).toBe(0.65)

      // Invalid-only drum entry does not trigger buff
      const invalidOnly: CrabConfig = {
        p2Frame: 2000,
        drums: [{ frame: 2100, stacks: 0.5 }],
      }
      const s2 = crabState(invalidOnly, 5, 2100, 'AA', 10001)
      expect(s2.damageTaken).toBe(0.5)
      expect(s2.drumBuff).toBe(false)
    })
  })
})
