import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { baselineStudent } from '../engine/baseline/fixtures'
import type { BossData } from '../types/boss'
import type { Student } from '../types/student'
import { OIL_CRAB_BOSS_ID } from '../domain/oilCrab'
import {
  commitGuidedSetup,
  createInitialGuidedDraft,
  defaultGuidedRankTier,
  isGuidedStep1Valid,
  isGuidedStep2Valid,
  isGuidedStep3Valid,
  isRankTierAllowed,
  rankTierToStudentRank,
} from './guidedSetupFlow'
import { createEmptyPlanRecord } from './currentPlan'
import { restorePlanCodeIntoStores } from './planTransfer'
import { assignStudent } from './squadTimeline'
import { useBossStore } from './useBossStore'
import { usePlanHistoryStore, withHistorySuspended } from './usePlanHistoryStore'
import { usePlansStore } from './usePlansStore'
import { useSquadStore } from './useSquadStore'
import { useUiStore } from './useUiStore'

function createMockStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => {
      data.clear()
    },
  }
}

function makeStudent(id: number, squadType: 'Main' | 'Support', starGrade: number, hasGear: boolean): Student {
  const base = baselineStudent(id)
  return {
    ...base,
    Id: id,
    Name: `S${id}`,
    SquadType: squadType,
    StarGrade: starGrade,
    HasGear: hasGear,
  }
}

const BINAH: BossData = {
  Id: 1,
  PathName: 'binah',
  Name: 'Binah',
  ArmorType: 'HeavyArmor',
  BulletType: 'Pierce',
  BulletTypeInsane: 'Pierce',
  Terrain: ['Outdoor', 'Street'],
  BattleDuration: [180, 180, 180, 180, 180, 180, 180, 180],
  MaxDifficulty: [6, 6, 6],
}

const OIL_CRAB: BossData = {
  Id: OIL_CRAB_BOSS_ID,
  PathName: 'drumbarka',
  Name: '油桶蟹',
  ArmorType: 'Unarmed',
  BulletType: 'Normal',
  BulletTypeInsane: 'Explosion',
  Terrain: ['Outdoor', 'Indoor'],
  BattleDuration: [240, 240, 240, 240, 240, 240, 240, 240],
  MaxDifficulty: [6, 6, 6],
}

const BOSSES: Record<string, BossData> = {
  '1': BINAH,
  [String(OIL_CRAB_BOSS_ID)]: OIL_CRAB,
}

describe('guidedSetupFlow', () => {
  const m1 = makeStudent(910001, 'Main', 1, true)
  const m2 = makeStudent(910002, 'Main', 2, false)
  const m3 = makeStudent(910003, 'Main', 3, true)
  const m4 = makeStudent(910004, 'Main', 3, false)
  const sp1 = makeStudent(920001, 'Support', 2, true)
  const sp2 = makeStudent(920002, 'Support', 3, false)
  const allStudents = new Map<number, Student>([
    [m1.Id, m1],
    [m2.Id, m2],
    [m3.Id, m3],
    [m4.Id, m4],
    [sp1.Id, sp1],
    [sp2.Id, sp2],
  ])

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMockStorage())
    const empty = createEmptyPlanRecord()
    withHistorySuspended(() => {
      restorePlanCodeIntoStores(empty.code, allStudents, { frameLimit: null })
    })
    useBossStore.setState({
      bosses: BOSSES,
      selectedBossId: 0,
      selectedDifficulty: 4,
      selectedTerrain: 'Street',
      selectedArmorType: 'HeavyArmor',
      loading: false,
    })
    usePlansStore.setState({
      plans: [],
      activePlanId: null,
      hydrated: false,
      storageError: null,
    })
    usePlanHistoryStore.getState().resetHistory()
    useUiStore.setState({ appStage: 'wizard', leftOpen: false, leftTab: 'skills' })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('enforces base star restrictions and maps all 6 rank tiers accurately', () => {
    // 1★ student allows all 6 tiers
    expect(isRankTierAllowed(1, 'star1')).toBe(true)
    expect(isRankTierAllowed(1, 'star2')).toBe(true)
    expect(isRankTierAllowed(1, 'star3')).toBe(true)
    expect(isRankTierAllowed(1, 'uw2')).toBe(true)
    expect(isRankTierAllowed(1, 'uw3')).toBe(true)
    expect(isRankTierAllowed(1, 'uw4')).toBe(true)

    // 2★ student disallows 1★
    expect(isRankTierAllowed(2, 'star1')).toBe(false)
    expect(isRankTierAllowed(2, 'star2')).toBe(true)
    expect(isRankTierAllowed(2, 'uw2')).toBe(true)

    // 3★ student disallows 1★ and 2★
    expect(isRankTierAllowed(3, 'star1')).toBe(false)
    expect(isRankTierAllowed(3, 'star2')).toBe(false)
    expect(isRankTierAllowed(3, 'star3')).toBe(true)
    expect(isRankTierAllowed(3, 'uw4')).toBe(true)

    expect(defaultGuidedRankTier(1)).toBe('star1')
    expect(defaultGuidedRankTier(2)).toBe('star2')
    expect(defaultGuidedRankTier(3)).toBe('star3')

    expect(rankTierToStudentRank('star1')).toEqual({ starLevel: 1, uniqueWeaponLevel: 0 })
    expect(rankTierToStudentRank('star2')).toEqual({ starLevel: 2, uniqueWeaponLevel: 0 })
    expect(rankTierToStudentRank('star3')).toEqual({ starLevel: 3, uniqueWeaponLevel: 0 })
    expect(rankTierToStudentRank('uw2')).toEqual({ starLevel: 5, uniqueWeaponLevel: 2 })
    expect(rankTierToStudentRank('uw3')).toEqual({ starLevel: 5, uniqueWeaponLevel: 3 })
    expect(rankTierToStudentRank('uw4')).toEqual({ starLevel: 5, uniqueWeaponLevel: 4 })
  })

  it('commits a valid normal 4+2 draft atomically and preserves previously saved plans', () => {
    usePlansStore.getState().hydrate(allStudents, '方案 1')
    const firstId = usePlansStore.getState().activePlanId!
    // Make Plan 1 non-blank so guided commit must create Plan 2 without losing Plan 1
    assignStudent(0, m1)
    useBossStore.getState().selectBoss(1)

    const draft = createInitialGuidedDraft()
    expect(isGuidedStep1Valid(draft)).toBe(true)
    expect(isGuidedStep2Valid(draft, BOSSES)).toBe(false)

    draft.bossId = BINAH.Id
    draft.terrain = 'Street'
    draft.armorType = 'ElasticArmor'
    expect(isGuidedStep2Valid(draft, BOSSES)).toBe(true)

    const assigned = [m1, m2, m3, m4, sp1, sp2]
    draft.slots.forEach((slot, idx) => {
      slot.student = assigned[idx]
      slot.rankTier = idx === 0 ? 'star1' : idx === 1 ? 'uw2' : idx === 2 ? 'uw3' : idx === 3 ? 'uw4' : idx === 4 ? 'star2' : 'star3'
      slot.gearLevel = 2 // m2/m4/sp2 have HasGear=false so commit must clamp to 0
    })
    expect(isGuidedStep3Valid(draft)).toBe(true)

    expect(commitGuidedSetup(draft, allStudents, BOSSES, 'zh')).toBe(true)

    expect(usePlansStore.getState().plans).toHaveLength(2)
    expect(usePlansStore.getState().activePlanId).not.toBe(firstId)
    expect(useUiStore.getState().appStage).toBe('workbench')
    expect(useUiStore.getState().leftOpen).toBe(true)
    expect(useUiStore.getState().leftTab).toBe('setup')

    expect(useBossStore.getState().selectedBossId).toBe(BINAH.Id)
    expect(useBossStore.getState().selectedTerrain).toBe('Street')
    expect(useBossStore.getState().selectedArmorType).toBe('ElasticArmor')

    const slots = useSquadStore.getState().config.slots
    expect(slots).toHaveLength(6)
    expect(slots[0]).toMatchObject({ starLevel: 1, uniqueWeaponLevel: 0, gearLevel: 2 })
    expect(slots[1]).toMatchObject({ starLevel: 5, uniqueWeaponLevel: 2, gearLevel: 0 })
    expect(slots[2]).toMatchObject({ starLevel: 5, uniqueWeaponLevel: 3, gearLevel: 2 })
    expect(slots[3]).toMatchObject({ starLevel: 5, uniqueWeaponLevel: 4, gearLevel: 0 })
    expect(slots[4]).toMatchObject({ starLevel: 2, uniqueWeaponLevel: 0, gearLevel: 2 })
    expect(slots[5]).toMatchObject({ starLevel: 3, uniqueWeaponLevel: 0, gearLevel: 0 })
  })

  it('does not override armor type when Oil Crab (Boss 14) is selected', () => {
    usePlansStore.getState().hydrate(allStudents, '方案 1')
    const draft = createInitialGuidedDraft()
    draft.bossId = OIL_CRAB_BOSS_ID
    draft.terrain = 'Indoor'
    draft.armorType = 'ElasticArmor' // must be ignored on commit for Boss 14
    expect(isGuidedStep2Valid(draft, BOSSES)).toBe(true)

    const assigned = [m1, m2, m3, m4, sp1, sp2]
    draft.slots.forEach((slot, idx) => {
      slot.student = assigned[idx]
      slot.rankTier = defaultGuidedRankTier(assigned[idx].StarGrade)
      slot.gearLevel = 0
    })

    expect(commitGuidedSetup(draft, allStudents, BOSSES, 'zh')).toBe(true)
    expect(useBossStore.getState().selectedBossId).toBe(OIL_CRAB_BOSS_ID)
    expect(useBossStore.getState().selectedTerrain).toBe('Indoor')
    expect(useBossStore.getState().selectedArmorType).toBe(OIL_CRAB.ArmorType)
  })
})
