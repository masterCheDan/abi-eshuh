import type { SupportedLocale } from '../i18n'
import type { BossArmorType, BossData, BossTerrain } from '../types/boss'
import type { SquadMode } from '../types/squad'
import type { Student, SquadType } from '../types/student'
import { OIL_CRAB_BOSS_ID } from '../domain/oilCrab'
import { captureCurrentPlanRecord, isSamePlanRecord, createEmptyPlanRecord } from './currentPlan'
import { assignStudent, setMode } from './squadTimeline'
import { simulationTransaction } from './simulationTransaction'
import { useBossStore } from './useBossStore'
import { usePlansStore } from './usePlansStore'
import { useSquadStore } from './useSquadStore'
import { useTimelineStore } from './useTimelineStore'
import { useUiStore } from './useUiStore'
import { isPlanBlank, nextLocalizedPlanName } from './startPageFlow'

export type GuidedRankTierId = 'star1' | 'star2' | 'star3' | 'uw2' | 'uw3' | 'uw4'

export interface GuidedRankTierSpec {
  id: GuidedRankTierId
  starLevel: number
  uniqueWeaponLevel: number
  /** 非专武档位用于校验不得低于初始星级；专武档位始终满足前置 5★。 */
  baseMinStar?: number
}

export const GUIDED_RANK_TIERS: readonly GuidedRankTierSpec[] = [
  { id: 'star1', starLevel: 1, uniqueWeaponLevel: 0, baseMinStar: 1 },
  { id: 'star2', starLevel: 2, uniqueWeaponLevel: 0, baseMinStar: 2 },
  { id: 'star3', starLevel: 3, uniqueWeaponLevel: 0, baseMinStar: 3 },
  { id: 'uw2', starLevel: 5, uniqueWeaponLevel: 2 },
  { id: 'uw3', starLevel: 5, uniqueWeaponLevel: 3 },
  { id: 'uw4', starLevel: 5, uniqueWeaponLevel: 4 },
] as const

export const ALL_GUIDED_ARMOR_TYPES: readonly BossArmorType[] = [
  'LightArmor',
  'HeavyArmor',
  'Unarmed',
  'ElasticArmor',
  'CompositeArmor',
] as const

export interface GuidedDraftSlot {
  index: number
  slotType: SquadType
  label: string
  student: Student | null
  rankTier: GuidedRankTierId
  gearLevel: 0 | 1 | 2
}

export interface GuidedSetupDraft {
  mode: SquadMode
  bossId: number
  terrain: BossTerrain
  armorType: BossArmorType
  slots: GuidedDraftSlot[]
}

const EMPTY_PLAN_RECORD = createEmptyPlanRecord()

export function isRankTierAllowed(baseStarGrade: number, tierId: GuidedRankTierId): boolean {
  const spec = GUIDED_RANK_TIERS.find((item) => item.id === tierId)
  if (!spec) return false
  if (spec.baseMinStar == null) return true
  const minBase = Math.max(1, Math.min(5, Math.round(baseStarGrade || 1)))
  return spec.baseMinStar >= minBase
}

export function defaultGuidedRankTier(baseStarGrade: number): GuidedRankTierId {
  const base = Math.max(1, Math.min(5, Math.round(baseStarGrade || 1)))
  if (base <= 1) return 'star1'
  if (base === 2) return 'star2'
  if (base === 3) return 'star3'
  return 'uw2'
}

export function rankTierToStudentRank(tierId: GuidedRankTierId): { starLevel: number; uniqueWeaponLevel: number } {
  const spec = GUIDED_RANK_TIERS.find((item) => item.id === tierId) ?? GUIDED_RANK_TIERS[2]
  return { starLevel: spec.starLevel, uniqueWeaponLevel: spec.uniqueWeaponLevel }
}

export function createInitialGuidedDraft(): GuidedSetupDraft {
  const slots: GuidedDraftSlot[] = [
    ...Array.from({ length: 4 }, (_, i): GuidedDraftSlot => ({
      index: i,
      slotType: 'Main',
      label: `STRIKER ${i + 1}`,
      student: null,
      rankTier: 'star3',
      gearLevel: 0,
    })),
    ...Array.from({ length: 2 }, (_, i): GuidedDraftSlot => ({
      index: 4 + i,
      slotType: 'Support',
      label: `SPECIAL ${i + 1}`,
      student: null,
      rankTier: 'star3',
      gearLevel: 0,
    })),
  ]
  return {
    mode: 'normal',
    bossId: 0,
    terrain: 'Street',
    armorType: 'HeavyArmor',
    slots,
  }
}

export function findBossById(
  bosses: Record<string, BossData> | null | undefined,
  bossId: number,
): BossData | null {
  if (!bosses || bossId <= 0) return null
  return Object.values(bosses).find((b) => b.Id === bossId) ?? null
}

export function isGuidedStep1Valid(draft: GuidedSetupDraft): boolean {
  return draft.mode === 'normal'
}

export function isGuidedStep2Valid(
  draft: GuidedSetupDraft,
  bosses: Record<string, BossData> | null | undefined,
): boolean {
  const boss = findBossById(bosses, draft.bossId)
  if (!boss) return false
  if (!boss.Terrain.includes(draft.terrain)) return false
  if (boss.Id === OIL_CRAB_BOSS_ID) return true
  return ALL_GUIDED_ARMOR_TYPES.includes(draft.armorType)
}

export function isGuidedStep3Valid(draft: GuidedSetupDraft): boolean {
  if (draft.slots.length !== 6) return false
  const seenIds = new Set<number>()
  for (const slot of draft.slots) {
    if (!slot.student) return false
    if (slot.student.SquadType !== slot.slotType) return false
    if (seenIds.has(slot.student.Id)) return false
    seenIds.add(slot.student.Id)
    if (!isRankTierAllowed(slot.student.StarGrade, slot.rankTier)) return false
    if (slot.gearLevel !== 0 && slot.gearLevel !== 1 && slot.gearLevel !== 2) return false
  }
  return true
}

export function countAssignedGuidedSlots(draft: GuidedSetupDraft): {
  main: number
  support: number
  total: number
  remaining: number
} {
  const main = draft.slots.filter((s) => s.slotType === 'Main' && s.student).length
  const support = draft.slots.filter((s) => s.slotType === 'Support' && s.student).length
  const total = main + support
  return { main, support, total, remaining: Math.max(0, draft.slots.length - total) }
}

/**
 * 将引导向导草稿原子提交为排轴方案并进入工作台：
 * - 若当前激活方案已非空白，则新建一份方案以保留历史方案；
 * - 油桶蟹（Boss 14）采用部位双装甲，提交时不覆写全局护甲；
 * - 无爱用品角色强制收敛为 gearLevel = 0。
 */
export function commitGuidedSetup(
  draft: GuidedSetupDraft,
  students: ReadonlyMap<number, Student>,
  bosses: Record<string, BossData> | null | undefined,
  locale: SupportedLocale,
): boolean {
  if (!isGuidedStep1Valid(draft) || !isGuidedStep2Valid(draft, bosses) || !isGuidedStep3Valid(draft)) {
    return false
  }
  const boss = findBossById(bosses, draft.bossId)
  if (!boss) return false

  const plansStore = usePlansStore.getState()
  const activePlan = plansStore.plans.find((p) => p.id === plansStore.activePlanId) ?? null
  const captured = captureCurrentPlanRecord()
  const liveIsBlank = captured.ok && isSamePlanRecord(captured.record, EMPTY_PLAN_RECORD)

  if (!activePlan || !isPlanBlank(activePlan) || !liveIsBlank) {
    const created = plansStore.createPlan(
      students,
      nextLocalizedPlanName(plansStore.plans, locale),
    )
    if (!created) return false
  }

  const maxDiff = boss.MaxDifficulty.slice(0, 3).reduce((a, b) => Math.max(a, b), 6)
  const targetDifficulty = Math.min(4, maxDiff)

  simulationTransaction(() => {
    setMode('normal')
    const bossStore = useBossStore.getState()
    bossStore.selectBoss(boss.Id)
    bossStore.selectDifficulty(targetDifficulty)
    bossStore.selectTerrain(draft.terrain)
    if (boss.Id !== OIL_CRAB_BOSS_ID) {
      bossStore.selectArmorType(draft.armorType)
    }

    const squad = useSquadStore.getState()
    squad.setDeckOrder(null)
    useTimelineStore.getState().setTotalFrames(null)

    for (const slot of draft.slots) {
      const student = slot.student!
      const rank = rankTierToStudentRank(slot.rankTier)
      assignStudent(slot.index, student)
      squad.setStarLevel(slot.index, rank.starLevel)
      squad.setUniqueWeaponLevel(slot.index, rank.uniqueWeaponLevel)
      squad.setGearLevel(slot.index, student.HasGear ? slot.gearLevel : 0)
    }
  })

  const ui = useUiStore.getState()
  ui.setLeftOpen(true)
  ui.setLeftTab('setup')
  ui.setAppStage('workbench')
  return true
}
