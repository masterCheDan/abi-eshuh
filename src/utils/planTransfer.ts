import type { Student } from '../types/student'
import type { BossData } from '../types/boss'
import type { StudentLane } from '../types/timeline'
import type { SquadMode, SquadSlot } from '../types/squad'
import type { BattleEnv, SkillRef } from '../engine/model/types'
import { resolveSkill } from '../engine/system/SkillResolver'
import { decode as decodeV4, isCrabPart } from './shareCode/v4'
import { encodeShareCode } from './shareCode'
import { rules } from '../domain/rules/GameRules'
import type { NsSchedulingConfig } from '../engine/model/types'
import { isDamageConfig, type DamageConfig } from '../domain/damage'
import {
  getBossDifficultyCatalog,
  inferSkillInteractions,
  isHarunaNewYearEx,
  migrateLegacySnapshotToV8,
  resolvePhaseAtFrame,
  resolveSkillMaxTotalHits,
  validateHarunaNySplashIndices,
  validateSnapshotV8,
  validateTargetGroups,
  type MultiTargetTimelineSnapshotV8,
  type RaidDifficulty,
  type SkillActionKind,
  type SkillInteractionKind,
  type TargetGroupEntry,
} from '../domain/multiTarget'
import {
  defaultMultiTargetPlanConfig,
  type MultiTargetPlanConfig,
} from '../stores/useMultiTargetStore'
import type { CrabConfig } from '../domain/oilCrab'

const SUPPORTED_VERSIONS = new Set(['0.0.1', '1.0.0', '2.0.0', '3.0.0', '4.0.0', '5.0.0', '6.0.0', '7.0.0', '8.0.0'])

function parseMajorVersion(version: unknown): number | null {
  if (typeof version !== 'string' || !SUPPORTED_VERSIONS.has(version)) return null
  return Number(version.split('.')[0])
}

export interface PreparedPlan {
  slots: SquadSlot[]
  lanes: StudentLane[]
  env: BattleEnv
  deckOrder: number[]
  nsScheduling: NsSchedulingConfig
  squadMode: SquadMode
  raidId: number
  multiTarget: MultiTargetPlanConfig
  warnings: string[]
}

export function durationFrames(bosses: Record<string, BossData> | null | undefined, bossId: number, difficulty: number): number {
  return (Object.values(bosses ?? {}).find(b => b.Id === bossId)?.BattleDuration[difficulty] ?? 180) * 30
}

/** Validate all structure before any store writes; battle legality is left to the engine. */
export function preparePlanImport(decoded: { version: string; data: unknown }, students: ReadonlyMap<number, Student>, bosses?: Record<string, BossData> | null): { plan: PreparedPlan } | { error: string } {
  try {
    const major = parseMajorVersion(decoded?.version)
    if (major === null) throw new Error(`不支持的分享码版本：${String(decoded?.version)}`)
    if (!decoded.data || typeof decoded.data !== 'object') throw new Error('方案数据格式无效')
    const d = decoded.data as Record<string, unknown>
    if (d.damage !== undefined && !isDamageConfig(d.damage)) throw new Error('伤害计算配置参数无效')
    if (major >= 5 && d.nsScheduling == null) throw new Error('缺少自动 NS 调度配置')
    if (major >= 6) {
      if (d.squadMode !== 'normal' && d.squadMode !== 'total_assault') throw new Error('缺少或无效的编队模式')
      if (typeof d.raidId !== 'number' || !Number.isInteger(d.raidId) || d.raidId < 0) throw new Error('缺少或无效的 RaidId')
    }
    if (major >= 8) {
      if (!d.multiTarget || typeof d.multiTarget !== 'object' || Array.isArray(d.multiTarget)) {
        throw new Error('缺少 v8 多目标配置')
      }
    }
    if (!Array.isArray(d.studentIds) || !Array.isArray(d.skills)) throw new Error('缺少编队或技能事件列表')
    const env = (d.env ?? { bossId: 0, difficulty: 5, armorType: 'LightArmor', terrain: 0 }) as Record<string, unknown>
    const armors = ['LightArmor', 'HeavyArmor', 'Unarmed', 'ElasticArmor', 'CompositeArmor']
    const v8EventExtras = new Map<string, {
      targetGroups?: TargetGroupEntry[]
      targetInteraction?: SkillInteractionKind
      targetSelectionStatus?: 'resolved' | 'pending_selection'
      targetSelectionReason?: string
      shotSplashIndices?: number[][]
    }>()
    const events = d.skills.map((value, index) => {
      if (!value || typeof value !== 'object') throw new Error('技能事件结构无效')
      const e = value as Record<string, unknown>
      if (e.crabTarget !== undefined) {
        if (major < 7) throw new Error('当前分享码版本不支持事件目标部位')
        if (!isCrabPart(e.crabTarget)) throw new Error('技能事件的目标部位无效')
      }
      const eventId = String(e.eventId ?? `legacy-${e.casterSlot}-${index}`)
      if (major >= 8) {
        v8EventExtras.set(eventId, {
          ...(Array.isArray(e.targetGroups) ? { targetGroups: e.targetGroups as TargetGroupEntry[] } : {}),
          ...(typeof e.targetInteraction === 'string' ? { targetInteraction: e.targetInteraction as SkillInteractionKind } : {}),
          ...(e.targetSelectionStatus === 'resolved' || e.targetSelectionStatus === 'pending_selection'
            ? { targetSelectionStatus: e.targetSelectionStatus }
            : {}),
          ...(typeof e.targetSelectionReason === 'string' ? { targetSelectionReason: e.targetSelectionReason } : {}),
          ...(Array.isArray(e.shotSplashIndices) ? { shotSplashIndices: e.shotSplashIndices as number[][] } : {}),
        })
      }
      return { ...e, eventId, skillRef: e.skillRef ?? { kind: 'ex' }, targetSlots: e.targetSlots ?? (e.targetSlot == null ? [] : [e.targetSlot]) }
    })
    const parsed = decodeV4(JSON.stringify({ ver: '4.0.0', form: d.studentIds.map(id => id === -1 ? null : id), events,
      env: [env.bossId, env.difficulty, armors.indexOf(String(env.armorType)), env.terrain],
      init: d.deckOrder ?? [], ranks: d.ranks, gear: d.gear, levels: d.levels, maxFrame: d.maxFrame,
    }))
    if (!parsed) throw new Error('方案中的槽位、技能等级或环境参数无效')
    const warnings: string[] = []
    if (!parsed.levels) warnings.push('旧版分享码未包含技能等级，已按默认等级（EX 5 / NS 10 / SS 10）补齐。')
    if (parsed.maxFrame == null) warnings.push('旧版分享码未包含战斗时长，已按目标默认时长（缺省 5400 帧）推导。')
    const scheduling = d.nsScheduling == null
      ? { enabled: false, ruleVersion: rules.nsScheduling.version, nsModes: parsed.studentIds.map(() => 'manual' as const) }
      : d.nsScheduling as NsSchedulingConfig
    try { rules.nsScheduling.validateConfig(scheduling, parsed.studentIds.map(id => id === -1 ? null : id)) }
    catch { throw new Error('自动 NS 调度规则版本或槽位模式无效') }
    if (d.nsScheduling == null) warnings.push('旧版分享码未包含自动 NS 调度配置，已默认设为手动模式。')
    const squadMode: SquadMode = d.squadMode === 'normal' || d.squadMode === 'total_assault'
      ? d.squadMode
      : (parsed.studentIds.length > 6 ? 'total_assault' : 'normal')
    if (squadMode === 'normal' && parsed.studentIds.length > 6) throw new Error('编队槽位数超出常规模式上限')
    const raidId = typeof d.raidId === 'number' && Number.isInteger(d.raidId) && d.raidId >= 0
      ? d.raidId
      : parsed.env.bossId
    const mainCount = squadMode === 'total_assault' ? 6 : 4
    const slots = parsed.studentIds.map((id, index): SquadSlot => {
      const student = id === -1 ? null : students.get(id)
      if (student === undefined) throw new Error(`未识别的角色 ID：${id}`)
      const rank = parsed.ranks[index]
      const starLevel = student ? rank?.[0] ?? student.StarGrade : 0
      const uniqueWeaponLevel = student ? rank?.[1] ?? 0 : 0
      if (student && (starLevel < student.StarGrade || starLevel > 5 || uniqueWeaponLevel > 4 || uniqueWeaponLevel > 0 && starLevel !== 5)) throw new Error(`角色 ${id} 的星级或专武等级超出有效范围`)
      const level = parsed.levels?.[index] ?? [5, 10, 10]
      return { index, student, locked: !!student, slotType: index < mainCount ? 'Main' : 'Support', label: index < mainCount ? `STRIKER ${index + 1}` : `SPECIAL ${index - mainCount + 1}`, exLevel: level[0], nsLevel: level[1], ssLevel: level[2], starLevel, uniqueWeaponLevel, gearLevel: parsed.gear[index] as 0 | 1 | 2 }
    })
    const lanes: StudentLane[] = slots.map(slot => ({ slotIndex: slot.index, student: slot.student, studentId: slot.student?.Id ?? null, label: slot.label, skills: [] }))
    for (const e of parsed.skills) {
      const lane = lanes[e.casterSlot]
      if (!lane?.student) throw new Error('事件施放者所在槽位为空')
      const ref: SkillRef = e.skillRef
      const resolved = resolveSkill(lane.student, ref)
      if (!resolved) throw new Error(`角色 ${lane.student.Id} 的技能引用无效`)
      const targets = e.targetSlots.map(slot => {
        if (slot === -1) return -1
        const target = lanes[slot]?.student
        if (!target) throw new Error('技能作用目标所在槽位为空')
        return target.Id
      })
      const extras = v8EventExtras.get(e.eventId)
      lanes[e.casterSlot].skills.push({
        ...e,
        type: resolved.action.toLowerCase() as 'ex' | 'ns' | 'ss',
        name: resolved.name,
        startFrame: e.frame,
        studentId: lane.student.Id,
        targetIds: targets,
        targetId: targets[0] ?? (extras?.targetGroups?.length ? undefined : lane.student.Id),
        ...(extras?.targetGroups ? { targetGroups: structuredClone(extras.targetGroups) } : {}),
        ...(extras?.targetInteraction ? { targetInteraction: extras.targetInteraction } : {}),
        ...(extras?.targetSelectionStatus ? { targetSelectionStatus: extras.targetSelectionStatus } : {}),
        ...(extras?.targetSelectionReason ? { targetSelectionReason: extras.targetSelectionReason } : {}),
        ...(extras?.shotSplashIndices ? { shotSplashIndices: structuredClone(extras.shotSplashIndices) } : {}),
      })
    }

    let multiTarget: MultiTargetPlanConfig = defaultMultiTargetPlanConfig()
    if (major >= 8) {
      const rawMt = d.multiTarget as Record<string, unknown>
      if (
        typeof rawMt.startingPhaseIndex !== 'number' ||
        !Number.isInteger(rawMt.startingPhaseIndex) ||
        rawMt.startingPhaseIndex < 0 ||
        !Array.isArray(rawMt.phaseTransitions) ||
        !rawMt.phaseDefaultFocus ||
        typeof rawMt.phaseDefaultFocus !== 'object' ||
        Array.isArray(rawMt.phaseDefaultFocus) ||
        !Array.isArray(rawMt.perCastOverrides)
      ) {
        throw new Error('v8 多目标配置缺少必要字段或格式无效')
      }
      multiTarget = {
        startingPhaseIndex: rawMt.startingPhaseIndex,
        phaseTransitions: structuredClone(rawMt.phaseTransitions) as MultiTargetPlanConfig['phaseTransitions'],
        phaseDefaultFocus: structuredClone(rawMt.phaseDefaultFocus) as MultiTargetPlanConfig['phaseDefaultFocus'],
        studentPhaseDefaultFocus:
          rawMt.studentPhaseDefaultFocus &&
          typeof rawMt.studentPhaseDefaultFocus === 'object' &&
          !Array.isArray(rawMt.studentPhaseDefaultFocus)
            ? (structuredClone(rawMt.studentPhaseDefaultFocus) as Record<number, Record<number, string>>)
            : {},
        autoTargetSwitches: Array.isArray(rawMt.autoTargetSwitches)
          ? (structuredClone(rawMt.autoTargetSwitches) as MultiTargetPlanConfig['autoTargetSwitches'])
          : [],
        perCastOverrides: structuredClone(rawMt.perCastOverrides) as MultiTargetPlanConfig['perCastOverrides'],
        ...(rawMt.crabConfig !== undefined ? { crabConfig: structuredClone(rawMt.crabConfig as CrabConfig) } : {}),
      }
      if (getBossDifficultyCatalog(parsed.env.bossId, parsed.env.difficulty)) {
        const snapshotToValidate: MultiTargetTimelineSnapshotV8 = {
          version: 8,
          bossId: parsed.env.bossId,
          difficulty: parsed.env.difficulty as RaidDifficulty,
          startingPhaseIndex: multiTarget.startingPhaseIndex,
          phaseTransitions: multiTarget.phaseTransitions,
          phaseDefaultFocus: multiTarget.phaseDefaultFocus,
          studentPhaseDefaultFocus: multiTarget.studentPhaseDefaultFocus,
          autoTargetSwitches: multiTarget.autoTargetSwitches,
          perCastOverrides: multiTarget.perCastOverrides,
          ...(multiTarget.crabConfig ? { crabConfig: multiTarget.crabConfig } : {}),
          events: lanes.flatMap((lane) =>
            lane.skills.map((skill) => {
              const effRef = skill.skillRef ?? { kind: skill.type === 'ex' ? 'ex' as const : skill.type === 'ns' ? 'public' as const : 'extra_passive' as const }
              const resolvedEff = lane.student ? resolveSkill(lane.student, effRef)?.effects : undefined
              const interactions = resolvedEff ? inferSkillInteractions(resolvedEff) : undefined
              return {
                eventId: skill.eventId ?? '',
                studentId: skill.studentId,
                action: skill.type.toUpperCase() as SkillActionKind,
                interaction: skill.targetInteraction ?? 'attack',
                ...(interactions && interactions.length > 1 ? { interactions } : {}),
                startFrame: skill.startFrame,
                ...(skill.targetGroups ? { groups: skill.targetGroups } : {}),
                ...(skill.targetSelectionStatus ? { selectionStatus: skill.targetSelectionStatus } : {}),
                ...(skill.targetSelectionReason ? { selectionReason: skill.targetSelectionReason } : {}),
              }
            }),
          ),
        }
        const check = validateSnapshotV8(snapshotToValidate)
        if (!check.valid) {
          const firstErr = check.issues.find((i) => i.severity === 'error')
          throw new Error(firstErr?.message ?? 'v8 多目标配置校验未通过')
        }
        // 技能级上限与晴奈（正月）爆炸波及校验
        for (const lane of lanes) {
          for (const skill of lane.skills) {
            const effRef = skill.skillRef ?? { kind: skill.type === 'ex' ? 'ex' as const : skill.type === 'ns' ? 'public' as const : 'extra_passive' as const }
            if (skill.shotSplashIndices !== undefined && !isHarunaNewYearEx(skill.studentId, effRef)) {
              throw new Error('仅晴奈（正月）EX 支持逐发爆炸波及覆盖')
            }
            if (!skill.targetGroups || skill.targetGroups.length === 0) {
              if (skill.shotSplashIndices !== undefined) {
                throw new Error('晴奈（正月）EX 爆炸波及覆盖需要有效的目标分组')
              }
              continue
            }
            const maxTotalHits = resolveSkillMaxTotalHits(lane.student, effRef)
            const phase = resolvePhaseAtFrame(
              multiTarget.startingPhaseIndex,
              multiTarget.phaseTransitions,
              skill.startFrame,
            )
            const resolvedEff = lane.student ? resolveSkill(lane.student, effRef)?.effects : undefined
            const derivedInteractions = resolvedEff ? inferSkillInteractions(resolvedEff) : undefined
            if (maxTotalHits !== undefined || skill.shotSplashIndices !== undefined) {
              const skillCheck = validateTargetGroups(
                parsed.env.bossId,
                parsed.env.difficulty,
                phase,
                skill.targetGroups,
                {
                  action: skill.type.toUpperCase() as SkillActionKind,
                  interaction: skill.targetInteraction ?? 'attack',
                  ...(derivedInteractions && derivedInteractions.length > 1 ? { interactions: derivedInteractions } : {}),
                  ...(maxTotalHits !== undefined ? { maxTotalHits } : {}),
                },
              )
              if (!skillCheck.valid) {
                const firstErr = skillCheck.issues.find((i) => i.severity === 'error')
                throw new Error(firstErr?.message ?? '技能目标数量超过技能限制')
              }
              if (skill.shotSplashIndices !== undefined) {
                const splashCheck = validateHarunaNySplashIndices(skill.shotSplashIndices, skillCheck.totalHits)
                if (!splashCheck.valid) {
                  throw new Error(splashCheck.reason ?? '晴奈（正月）EX 爆炸波及配置非法')
                }
              }
            }
          }
        }
      }
    } else if (major < 8 && getBossDifficultyCatalog(parsed.env.bossId, parsed.env.difficulty)) {
      // Legacy v1-v7 migration: never read local transitions from another plan
      const legacyEvents = lanes.flatMap((lane) =>
        lane.skills.map((skill) => ({
          eventId: skill.eventId,
          studentId: skill.studentId,
          action: skill.type.toUpperCase() as SkillActionKind,
          startFrame: skill.startFrame,
          targetIds: skill.targetIds,
          targetSummonIds: skill.targetSummonIds,
          crabTarget: skill.crabTarget,
        })),
      )
      const damageCfg = d.damage as DamageConfig | undefined
      const migrated = migrateLegacySnapshotToV8({
        sourceVersion: Math.max(1, Math.min(7, major)) as 1 | 2 | 3 | 4 | 5 | 6 | 7,
        bossId: parsed.env.bossId,
        difficulty: parsed.env.difficulty as RaidDifficulty,
        bossPhaseIndex: damageCfg?.bossPhaseIndex,
        events: legacyEvents,
      })
      multiTarget = {
        startingPhaseIndex: migrated.snapshot.startingPhaseIndex,
        phaseTransitions: [...migrated.snapshot.phaseTransitions],
        phaseDefaultFocus: { ...migrated.snapshot.phaseDefaultFocus },
        studentPhaseDefaultFocus: {},
        autoTargetSwitches: [...(migrated.snapshot.autoTargetSwitches ?? [])],
        perCastOverrides: [...migrated.snapshot.perCastOverrides],
      }
      const migratedByEventId = new Map(migrated.snapshot.events.map((ev) => [ev.eventId, ev]))
      for (const lane of lanes) {
        for (const skill of lane.skills) {
          if (!skill.eventId) continue
          const m = migratedByEventId.get(skill.eventId)
          if (!m) continue
          if (m.groups && m.groups.length > 0) skill.targetGroups = structuredClone([...m.groups])
          skill.targetInteraction = m.interaction
          if (m.selectionStatus) skill.targetSelectionStatus = m.selectionStatus
          if (m.selectionReason) skill.targetSelectionReason = m.selectionReason
        }
      }
      for (const notice of migrated.notices) {
        warnings.push(notice.message)
      }
    }

    return { plan: { slots, lanes, env: { ...parsed.env, ...(d.damage ? { damage: structuredClone(d.damage as DamageConfig) } : {}), maxFrame: parsed.maxFrame ?? durationFrames(bosses, parsed.env.bossId, parsed.env.difficulty) }, deckOrder: parsed.deckOrder, nsScheduling: scheduling, squadMode, raidId, multiTarget, warnings } }
  } catch (error) { return { error: error instanceof Error ? error.message : '方案结构校验未通过' } }
}

export function exportPlanSnapshot(input: {
  lanes: StudentLane[]
  slots: SquadSlot[]
  deckOrder: number[] | null
  env: BattleEnv
  nsScheduling?: NsSchedulingConfig
  pendingSuggestions?: number
  squadMode?: SquadMode
  raidId?: number
  multiTarget?: MultiTargetPlanConfig
}) {
  if (input.pendingSuggestions) throw new Error('存在未确认的 NS 参考节点，请先确认或清除后再导出分享码')
  const { lanes, slots, deckOrder, env } = input
  const sorted = [...lanes].sort((left, right) => left.slotIndex - right.slotIndex)
  const inputScheduling = input.nsScheduling ?? { enabled: false, ruleVersion: rules.nsScheduling.version, nsModes: [] }
  const nsTargets = inputScheduling.nsTargets
    ? sorted.map(lane => lane.student ? inputScheduling.nsTargets?.[lane.slotIndex] : undefined)
    : undefined
  const nsScheduling = {
    ...inputScheduling,
    nsModes: sorted.map(lane => lane.student ? inputScheduling.nsModes[lane.slotIndex] ?? 'manual' : 'manual' as const),
    ...(nsTargets?.some(Boolean) ? { nsTargets } : { nsTargets: undefined }),
  }
  const squadMode: SquadMode = input.squadMode
    ?? ((slots.length > 6 || sorted.length > 6 || slots.filter(slot => slot.slotType === 'Main').length > 4) ? 'total_assault' : 'normal')
  const raidId = input.raidId ?? env.bossId
  return encodeShareCode(lanes, env.bossId, env.difficulty, env.armorType, env.terrain, deckOrder ?? undefined, slots, env.maxFrame, nsScheduling, env.damage, squadMode, raidId, input.multiTarget)
}
