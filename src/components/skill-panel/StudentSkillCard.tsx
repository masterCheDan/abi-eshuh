import { useMemo, useState } from 'react'
import type { Student } from '../../types/student'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { ExSkillCard } from './ExSkillCard'
import { ExtraSkillCard } from './ExtraSkillCard'
import { nsSkillFor } from '../../domain/student'
import { StudentAvatar } from '../student-panel/StudentAvatar'
import { SkillIcon } from './SkillIcon'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID, type CrabPart } from '../../domain/oilCrab'
import {
  findTargetInPhase,
  inferSkillInteractions,
  resolvePhaseAtFrame,
  resolveSkillMaxTotalHits,
  validateTargetGroups,
  type TargetGroupEntry,
} from '../../domain/multiTarget'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { OilCrabPartPicker } from '../boss-panel/OilCrabPartPicker'
import { MultiTargetGroupPicker } from '../boss-panel/MultiTargetGroupPicker'
import { inferSkillInteraction } from '../boss-panel/multiTargetGroupUtils'
import { useI18n, tpl } from '../../i18n'
import { TargetPicker } from './TargetPicker'
import { SummonTargetPicker } from './SummonTargetPicker'
import { rules, type SkillTargetPolicy } from '../../domain/rules/GameRules'
import { StudentRankSelector } from '../squad/StudentRankSelector'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { activeSummonsAtFrame } from '../../engine'
import { useNsSchedulingStore } from '../../stores/useNsSchedulingStore'
import { useUiStore } from '../../stores/useUiStore'
import { IconChevron } from '../common/Icons'

interface StudentSkillCardProps {
    student: Student
    isFocused?: boolean
}

const BULLET_COLORS: Record<string, string> = {
    Explosion: 'var(--type-red)', Pierce: 'var(--type-gold)', Mystic: 'var(--type-blue)', Sonic: 'var(--type-purple)',
}

const ARMOR_COLORS: Record<string, string> = {
    LightArmor: 'var(--type-red)', HeavyArmor: 'var(--type-gold)',
    CompositeArmor: 'var(--type-green)', ElasticArmor: 'var(--type-purple)', Unarmed: 'var(--type-blue)',
}

const TERRAIN_KEYS = ['Street', 'Outdoor', 'Indoor'] as const
const EMPTY_TARGET_GROUPS: TargetGroupEntry[] = []

type ManualTargetPolicy = Extract<SkillTargetPolicy, 'select-ally' | 'select-any'>

function resolvedTargetIds(policy: SkillTargetPolicy, studentId: number, selected: number[]): number[] {
    return policy === 'select-ally' || policy === 'select-any' ? selected : rules.targeting.fixedTargetIds(policy, studentId)
}

export function StudentSkillCard({ student, isFocused = false }: StudentSkillCardProps) {
    const { t } = useI18n()
    const cardsCollapsedVersion = useUiStore((s) => s.cardsCollapsedVersion)
    const cardsCollapsedTarget = useUiStore((s) => s.cardsCollapsedTarget)
    const [collapseOverride, setCollapseOverride] = useState<{ version: number; collapsed: boolean }>({ version: 0, collapsed: false })
    const collapsed = collapseOverride.version === cardsCollapsedVersion ? collapseOverride.collapsed : cardsCollapsedTarget
    const slots = useSquadStore((s) => s.config.slots)
    const slot = useMemo(() => slots.find((s) => s.student?.Id === student.Id), [slots, student.Id])
    const slotIndex = slot?.index ?? -1
    const nsLevel = slot?.nsLevel ?? 10
    const ssLevel = slot?.ssLevel ?? 10
    const selectedBossTerrain = useBossStore((s) => s.selectedTerrain)


    const gearLevel = slot?.gearLevel ?? 1
    const ns = nsSkillFor(student, gearLevel)
    const ep = student.Skills.EP

    const isStriker = student.SquadType === 'Main'

    return (
        <div className="rounded-xl border overflow-hidden transition-colors" style={{ background: 'var(--bg-surface)', borderColor: isFocused ? 'var(--accent)' : 'var(--border)' }}>
            {/* ═══ 学生头部 ═══ */}
            <div className="flex items-start gap-3 px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
                {/* 头像 */}
                <div className="shrink-0 pt-0.5">
                    <StudentAvatar student={student} size={44} />
                </div>
                {/* 信息区 */}
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                        <span className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>{student.Name}</span>
                        <span className="text-xs shrink-0 font-game" style={{ color: isStriker ? 'var(--type-red)' : 'var(--type-blue)' }}>
                            {isStriker ? 'STRIKER' : 'SPECIAL'}
                        </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {/* 学校logo */}
                        <img
                            src={`${import.meta.env.BASE_URL}logos/schools/${student.School}.png`}
                            alt=""
                            className="theme-symbol w-4 h-4 rounded shrink-0 object-contain"
                            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                        {/* 角色定位图标 */}
                        <img
                            src={`${import.meta.env.BASE_URL}ui/Role_${student.TacticRole}.png`}
                            alt=""
                            className="theme-symbol w-4 h-4 object-contain"
                            title={t.role[student.TacticRole] || student.TacticRole}
                            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                        <span className="text-[10px] px-1.5 py-0.5 rounded font-medium" style={{ background: `color-mix(in srgb, ${BULLET_COLORS[student.BulletType] || '#6b7280'} 10%, transparent)`, color: BULLET_COLORS[student.BulletType] || '#6b7280' }}>
                            {t.bullet[student.BulletType] || student.BulletType}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded font-medium" style={{ background: `color-mix(in srgb, ${ARMOR_COLORS[student.ArmorType] || '#6b7280'} 10%, transparent)`, color: ARMOR_COLORS[student.ArmorType] || '#6b7280' }}>
                            {t.armor[student.ArmorType] || student.ArmorType}
                        </span>
                        <span className="mx-0.5 h-3 w-px shrink-0" style={{ background: 'var(--border-light)' }} />
                        {/* 地形适性 */}
                        <div className="flex items-center gap-1">
                            {TERRAIN_KEYS.map((key) => {
                                const adaptValue = student[key] as number
                                const isActive = key === selectedBossTerrain
                                return (
                                    <div
                                        key={key}
                                        className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg ${isActive ? 'border' : ''}`}
                                        style={{
                                            background: isActive ? 'var(--accent-soft)' : 'transparent',
                                            borderColor: isActive ? 'var(--accent)' : 'transparent',
                                        }}
                                    >
                                        <img
                                            src={`${import.meta.env.BASE_URL}ui/Terrain_${key}.png`}
                                            alt=""
                                            className="theme-symbol w-3.5 h-3.5 object-contain"
                                            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                                        />
                                        <img
                                            src={`${import.meta.env.BASE_URL}ui/Adaptresult${adaptValue}.png`}
                                            alt=""
                                            className="w-3 h-3 object-contain"
                                            title={tpl(t.skill.terrain_adapt, { terrain: t.terrain[key] })}
                                            onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                                        />
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                    {slot && (
                        <div className="mt-1.5 space-y-1.5">
                            <StudentRankSelector slotIndex={slot.index} />
                            {student.HasGear && (
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{t.skill.gear_title}</span>
                                    <select
                                        value={slot.gearLevel}
                                        onChange={(e) => useSquadStore.getState().setGearLevel(slot.index, Number(e.target.value) as 0 | 1 | 2)}
                                        className="text-[10px] px-1 py-0.5 rounded border"
                                        style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                                    >
                                        <option value={0}>{t.skill.gear_none}</option>
                                        <option value={1}>T1</option>
                                        <option value={2}>T2</option>
                                    </select>
                                </div>
                            )}
                        </div>
                    )}
                </div>
                <button
                    type="button"
                    aria-label={collapsed ? t.skill.expand : t.skill.collapse}
                    onClick={() => setCollapseOverride({ version: cardsCollapsedVersion, collapsed: !collapsed })}
                    className="mt-0.5 w-6 h-6 flex items-center justify-center rounded shrink-0 transition-colors"
                    style={{ color: 'var(--text-muted)', background: 'var(--bg-control)' }}
                >
                    <IconChevron expanded={!collapsed} size={13} />
                </button>
            </div>

            {!collapsed && (
            <div className="p-3 space-y-2">
                {/* ── EX 子卡片 ── */}
                <ExSkillCard student={student} />

                {/* ── ExtraSkills（形态切换后技能） ── */}
                {student.Skills.E.ExtraSkills && student.Skills.E.ExtraSkills.length > 0 && (
                    <div className="relative">
                        {/* 从属关系标签 */}
                        <div className="flex items-center gap-1.5 mb-1 ml-3">
                            <svg className="w-3 h-3" style={{ color: '#a855f7' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                            </svg>
                            <span className="text-[9px] font-medium" style={{ color: 'var(--type-purple)' }}>
                                {t.skill.extra_skills}
                            </span>
                        </div>
                        {student.Skills.E.ExtraSkills.map((es, i) => (
                            <ExtraSkillCard key={es.Id || i} student={student} extraSkill={es} />
                        ))}
                    </div>
                )}

                {/* ── NS 子卡片 ── */}
                {ns && (
                    <NsSubCard student={student} ns={ns} slotIndex={slotIndex} nsLevel={nsLevel} />
                )}

                {/* ── SS 子卡片（ExtraPassive） ── */}
                {ep && ep.Name && (
                    <SsSubCard student={student} ep={ep} slotIndex={slotIndex} ssLevel={ssLevel} />
                )}
            </div>
            )}
        </div>
    )
}

/** NS 子卡片组件 */
function NsSubCard({ student, ns, slotIndex, nsLevel }: { student: Student; ns: NonNullable<ReturnType<typeof nsSkillFor>>; slotIndex: number; nsLevel: number }) {
    const { t } = useI18n()
    const addSkillBlock = useTimelineStore((s) => s.addSkillBlock)
    const slots = useSquadStore((s) => s.config.slots)
    const gearLevel = slots[slotIndex]?.gearLevel ?? 1
    const squadStudents = useMemo(() => slots.filter(slot => slot.student).map(slot => slot.student!), [slots])
    const [targetIds, setTargetIds] = useState<number[]>([])
    const [targetSummonIds, setTargetSummonIds] = useState<string[]>([])
    const [scopedTargetGroups, setScopedTargetGroups] = useState<{ scope: string; groups: TargetGroupEntry[] }>({
        scope: '',
        groups: [],
    })
    const [crabTarget, setCrabTarget] = useState<CrabPart | undefined>(undefined)
    const selectedBossId = useBossStore((s) => s.selectedBossId)
    const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
    const targetScopeKey = `${selectedBossId}:${selectedDifficulty}`
    const targetGroups = scopedTargetGroups.scope === targetScopeKey ? scopedTargetGroups.groups : EMPTY_TARGET_GROUPS
    const setTargetGroups = (groups: TargetGroupEntry[]) => setScopedTargetGroups({ scope: targetScopeKey, groups })
    const mtConfig = useMultiTargetStore((s) => s.config)
    const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID
    const simulation = useSimulationStore((s) => s.result)
    const activeSummons = useMemo(() => activeSummonsAtFrame(simulation?.effectAudit, 0), [simulation?.effectAudit])
    const ref = useMemo(
        () => (gearLevel > 0 && student.Skills.G ? ({ kind: 'gear_public' } as const) : ({ kind: 'public' } as const)),
        [gearLevel, student.Skills.G],
    )
    const scheduling = useNsSchedulingStore(s => s.config)
    const setStudentMode = useNsSchedulingStore(s => s.setStudentMode)
    const setStudentTarget = useNsSchedulingStore(s => s.setStudentTarget)
    const hasNsFacts = useTimelineStore(s => s.lanes.find(lane => lane.slotIndex === slotIndex)?.skills.some(
        skill => skill.type === 'ns' || skill.skillRef?.kind === 'public' || skill.skillRef?.kind === 'gear_public',
    ) ?? false)
    const eligibility = rules.nsScheduling.eligibility(student, gearLevel)
    const canAutomate = eligibility.eligible && !hasNsFacts
    const automatic = scheduling.enabled && scheduling.nsModes[slotIndex] === 'automatic'
    const activeEligibility = rules.nsScheduling.eligibility(student, gearLevel, scheduling.ruleVersion)
    const policy = rules.targeting.policy(ns.Effects)
    const nsInteraction = useMemo(() => inferSkillInteraction(ns.Effects), [ns.Effects])
    const nsInteractions = useMemo(() => inferSkillInteractions(ns.Effects), [ns.Effects])
    const nsHasAllyInteraction = nsInteractions.some((i) => i === 'heal' || i === 'shield' || i === 'buff')
    const needsAutoTarget = !eligibility.inheritExTarget && (policy === 'formation' || policy === 'select-ally' || policy === 'select-any')
    const autoTargetIds = scheduling.nsTargets?.[slotIndex] ?? []
    const selectedTargetIds = resolvedTargetIds(policy, student.Id, targetIds)
    const targetsEnemy = isManualTargetPolicy(policy) ? targetIds.includes(-1) : (policy === 'boss' || policy === 'mixed')
    const showOilCrabPicker = isOilCrab && targetsEnemy
    const effectiveCrabTarget = showOilCrabPicker ? crabTarget : undefined
    const showMultiTargetPicker = !automatic && selectedBossId > 0 && !isOilCrab && (
        targetsEnemy || nsHasAllyInteraction || nsInteractions.includes('cc')
    )
    const nsPhaseAtStart = resolvePhaseAtFrame(mtConfig.startingPhaseIndex, mtConfig.phaseTransitions, 0)
    const isDeviceOnlyAllyNs =
        targetGroups.length > 0 &&
        nsHasAllyInteraction &&
        targetIds.length === 0 &&
        targetGroups.every((g) => {
            const entry = findTargetInPhase(selectedBossId, selectedDifficulty, nsPhaseAtStart, g.targetId)
            return Boolean(entry && (entry.faction === 'ally' || (entry.faction === 'device' && entry.eligibility.interactions.attack === 'forbidden')))
        })
    const nsFinalTargetIds = isDeviceOnlyAllyNs ? [] : selectedTargetIds
    const nsMaxTotalHits = useMemo(() => resolveSkillMaxTotalHits(student, ref), [student, ref])
    const nsGroupsValid = useMemo(() => {
        if (!showMultiTargetPicker || targetGroups.length === 0) return true
        return validateTargetGroups(selectedBossId, selectedDifficulty, nsPhaseAtStart, targetGroups, {
            action: 'NS',
            interaction: nsInteraction,
            interactions: nsInteractions,
            maxTotalHits: nsMaxTotalHits,
        }).valid
    }, [showMultiTargetPicker, targetGroups, selectedBossId, selectedDifficulty, nsPhaseAtStart, nsInteraction, nsInteractions, nsMaxTotalHits])

    const handleAddNs = () => {
        if (automatic || !nsGroupsValid) return
        addSkillBlock(slotIndex, {
            type: 'ns',
            name: ns.Name,
            startFrame: 0,
            studentId: student.Id,
            ...(isDeviceOnlyAllyNs ? {} : { targetId: nsFinalTargetIds[0] ?? student.Id }),
            targetIds: nsFinalTargetIds,
            targetSummonIds,
            ...(targetGroups.length > 0 ? { targetGroups: structuredClone(targetGroups), targetInteraction: nsInteraction, targetSelectionStatus: 'resolved' as const } : {}),
            ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
            skillRef: ref,
            triggerSource: 'manual',
        })
    }

    return (
        <div className="rounded-lg border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
                <SkillIcon icon={ns.Icon} bulletType={student.BulletType} size={24} />
                <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium truncate flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                        <span className="text-[10px] font-bold uppercase px-1 py-0.5 rounded font-game" style={{ background: 'rgba(16,185,129,0.15)', color: 'var(--type-green)' }}>NS</span>
                        <select
                            value={nsLevel}
                            onChange={(e) => useSquadStore.getState().setSkillLevel(slotIndex, 'ns', Number(e.target.value))}
                            className="text-[9px] px-1 py-0.5 rounded border"
                            style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                        >
                            {Array.from({ length: 10 }, (_, i) => i + 1).map((l) => (
                                <option key={l} value={l}>Lv.{l}</option>
                            ))}
                        </select>
                        {ns.Name}
                    </div>
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{t.skill.ns_mode}</span>
                <div role="group" aria-label={`${student.Name} NS ${t.skill.ns_mode}`} className="flex rounded-md border p-0.5" style={{ borderColor: 'var(--border)' }}>
                    {(['manual', 'automatic'] as const).map(mode => (
                        <button key={mode} type="button" aria-pressed={automatic === (mode === 'automatic')}
                            disabled={mode === 'automatic' && !canAutomate}
                            onClick={() => setStudentMode(slotIndex, mode)}
                            className="rounded px-3 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2"
                            style={{ background: automatic === (mode === 'automatic') ? 'var(--accent-soft)' : 'transparent', color: automatic === (mode === 'automatic') ? 'var(--accent)' : 'var(--text-secondary)' }}>
                            {mode === 'manual' ? t.skill.ns_mode_manual : t.skill.ns_mode_auto}
                        </button>
                    ))}
                </div>
            </div>
            {showMultiTargetPicker && (
                <div className="px-3 pb-2">
                    <MultiTargetGroupPicker
                        bossId={selectedBossId}
                        difficulty={selectedDifficulty}
                        frame={0}
                        action="NS"
                        interaction={nsInteraction}
                        value={targetGroups}
                        onChange={setTargetGroups}
                        compact
                    />
                </div>
            )}
            {(!canAutomate || automatic && !activeEligibility.eligible) && <details className="mx-3 mb-2 text-[11px]" style={{ color: automatic ? 'var(--danger)' : 'var(--text-muted)' }}>
                <summary className="cursor-pointer w-fit">{automatic ? t.skill.ns_paused : t.skill.ns_unavailable}</summary>
                <p className="mt-1 leading-relaxed">{hasNsFacts ? t.skill.ns_existing_events : automatic && canAutomate && !activeEligibility.eligible ? t.skill.ns_upgrade : t.skill.ns_manual_help}</p>
            </details>}
            {automatic && canAutomate && activeEligibility.eligible && <>
                {needsAutoTarget && (
                    <div className="px-3 pb-2 space-y-1.5">
                        <TargetPicker
                            options={targetOptions(policy === 'select-any' ? 'select-any' : 'select-ally', squadStudents, t.event_log.target_boss)}
                            selectedIds={autoTargetIds}
                            onChange={(ids) => setStudentTarget(slotIndex, ids)}
                            label={t.skill.target}
                        />
                        {autoTargetIds.length === 0 && (
                            <p className="text-[11px]" style={{ color: 'var(--warn)' }}>{t.skill.ns_select_target_hint}</p>
                        )}
                    </div>
                )}
                {(!needsAutoTarget || autoTargetIds.length > 0) && (
                    <p className="px-3 pb-3 text-[11px]" style={{ color: 'var(--ok)' }}>
                        {eligibility.trigger?.kind === 'ex_count'
                            ? (eligibility.inheritExTarget ? t.skill.ns_after_ex : t.skill.ns_ex_action)
                            : tpl(t.skill.ns_interval, { n: (eligibility.periodFrames ?? 0) / 30 })}
                        {eligibility.maxCasts != null && ` · ${tpl(t.skill.ns_max_casts, { n: eligibility.maxCasts })}`}
                    </p>
                )}
            </>}
            {!automatic && <>
            <div className="px-3 pb-1">
                {isManualTargetPolicy(policy) ? (
                    <div className="space-y-2">
                        <TargetPicker options={targetOptions(policy, squadStudents, t.event_log.target_boss)} selectedIds={targetIds} onChange={setTargetIds} label={t.skill.target} />
                        <SummonTargetPicker summons={activeSummons} selectedIds={targetSummonIds} onChange={setTargetSummonIds} />
                        {showOilCrabPicker && (
                            <OilCrabPartPicker
                                compact
                                value={crabTarget}
                                onChange={setCrabTarget}
                                frame={0}
                                action="NS"
                                studentId={student.Id}
                            />
                        )}
                    </div>
                ) : showOilCrabPicker ? (
                    <div className="space-y-1">
                        {policy === 'mixed' && <FixedTarget policy="self" t={t} />}
                        <OilCrabPartPicker
                            compact
                            value={crabTarget}
                            onChange={setCrabTarget}
                            frame={0}
                            action="NS"
                            studentId={student.Id}
                        />
                    </div>
                ) : <FixedTarget policy={policy} t={t} />}
                {showMultiTargetPicker && (
                    <div className="mt-1.5">
                        <MultiTargetGroupPicker
                            bossId={selectedBossId}
                            difficulty={selectedDifficulty}
                            frame={0}
                            action="NS"
                            interaction={nsInteraction}
                            interactions={nsInteractions}
                            value={targetGroups}
                            onChange={setTargetGroups}
                            maxTotalHits={nsMaxTotalHits}
                            compact
                        />
                    </div>
                )}
            </div>
            <div className="flex items-center justify-end gap-1.5 px-3 pb-2.5 pt-1">
                <button
                    draggable={nsGroupsValid}
                    onDragStart={nsGroupsValid ? (e) => {
                        e.dataTransfer.setData('application/x-skill-block', JSON.stringify({
                            type: 'ns', name: ns.Name, startFrame: 0,
                            studentId: student.Id,
                            ...(isDeviceOnlyAllyNs ? {} : { targetId: nsFinalTargetIds[0] ?? student.Id }),
                            targetIds: nsFinalTargetIds, targetSummonIds,
                            ...(targetGroups.length > 0 ? { targetGroups: structuredClone(targetGroups), targetInteraction: nsInteraction, targetSelectionStatus: 'resolved' as const } : {}),
                            ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
                            skillRef: ref, triggerSource: 'manual',
                        }))
                        e.dataTransfer.effectAllowed = 'copyMove'
                    } : undefined}
                    className={`text-[11px] px-2 py-0.5 rounded border ${nsGroupsValid ? 'cursor-grab active:cursor-grabbing' : 'cursor-not-allowed opacity-40'}`}
                    style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                >
                    {t.skill.drag}
                </button>
                <button
                    onClick={handleAddNs}
                    disabled={!nsGroupsValid}
                    className={`text-[11px] px-2 py-0.5 rounded font-medium ${nsGroupsValid ? 'skill-action' : 'skill-action-disabled'}`}
                >
                    {t.skill.add}
                </button>
            </div>
            </>}
        </div>
    )
}

/** SS 子卡片组件（ExtraPassive） */
function SsSubCard({ student, ep, slotIndex, ssLevel }: { student: Student; ep: Student['Skills']['EP']; slotIndex: number; ssLevel: number }) {
    const { t } = useI18n()
    const autoSs = rules.skill.selfExBuffEpIds.has(student.Id)
    const addSkillBlock = useTimelineStore((s) => s.addSkillBlock)
    const slots = useSquadStore((s) => s.config.slots)
    const squadStudents = useMemo(() => slots.filter(slot => slot.student).map(slot => slot.student!), [slots])
    const [targetIds, setTargetIds] = useState<number[]>([])
    const [targetSummonIds, setTargetSummonIds] = useState<string[]>([])
    const [crabTarget, setCrabTarget] = useState<CrabPart | undefined>(undefined)
    const isOilCrab = useBossStore((s) => s.selectedBossId === OIL_CRAB_BOSS_ID)
    const simulation = useSimulationStore((s) => s.result)
    const activeSummons = useMemo(() => activeSummonsAtFrame(simulation?.effectAudit, 0), [simulation?.effectAudit])
    const policy = rules.targeting.policy(ep.Effects)
    const selectedTargetIds = resolvedTargetIds(policy, student.Id, targetIds)
    const targetsEnemy = isManualTargetPolicy(policy) ? targetIds.includes(-1) : (policy === 'boss' || policy === 'mixed')
    const showOilCrabPicker = isOilCrab && targetsEnemy
    const effectiveCrabTarget = showOilCrabPicker ? crabTarget : undefined

    const handleAddSs = () => {
        addSkillBlock(slotIndex, {
            type: 'ss',
            name: ep.Name,
            startFrame: 0,
            studentId: student.Id,
            targetId: selectedTargetIds[0] ?? student.Id,
            targetIds: selectedTargetIds,
            targetSummonIds,
            ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
            skillRef: { kind: 'extra_passive' }, triggerSource: 'manual',
        })
    }

    return (
        <div className="rounded-lg border" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}>
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
                <SkillIcon icon={ep.Icon} bulletType={student.BulletType} size={24} />
                <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium truncate flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                        <span className="text-[10px] font-bold uppercase px-1 py-0.5 rounded font-game" style={{ background: 'rgba(245,158,11,0.15)', color: 'var(--type-gold)' }}>SS</span>
                        <select
                            value={ssLevel}
                            onChange={(e) => useSquadStore.getState().setSkillLevel(slotIndex, 'ss', Number(e.target.value))}
                            className="text-[9px] px-1 py-0.5 rounded border"
                            style={{ background: 'var(--bg-surface-alt)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                        >
                            {Array.from({ length: 10 }, (_, i) => i + 1).map((l) => (
                                <option key={l} value={l}>Lv.{l}</option>
                            ))}
                        </select>
                        {ep.Name}
                    </div>
                    <div className="text-[10px] mt-0.5 flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                        <span>{t.skill.ss_passive}</span>
                    </div>
                </div>
            </div>
            <div className="px-3 pb-1">
                {isManualTargetPolicy(policy) ? (
                    <div className="space-y-2">
                        <TargetPicker options={targetOptions(policy, squadStudents, t.event_log.target_boss)} selectedIds={targetIds} onChange={setTargetIds} label={t.skill.target} />
                        <SummonTargetPicker summons={activeSummons} selectedIds={targetSummonIds} onChange={setTargetSummonIds} />
                        {showOilCrabPicker && (
                            <OilCrabPartPicker
                                compact
                                value={crabTarget}
                                onChange={setCrabTarget}
                                frame={0}
                                action="NS"
                                studentId={student.Id}
                            />
                        )}
                    </div>
                ) : showOilCrabPicker ? (
                    <div className="space-y-1">
                        {policy === 'mixed' && <FixedTarget policy="self" t={t} />}
                        <OilCrabPartPicker
                            compact
                            value={crabTarget}
                            onChange={setCrabTarget}
                            frame={0}
                            action="NS"
                            studentId={student.Id}
                        />
                    </div>
                ) : <FixedTarget policy={policy} t={t} />}
            </div>
            <div className="flex items-center justify-end gap-1.5 px-3 pb-2.5 pt-1">
                {autoSs ? (
                    <span className="text-[10px] px-2 py-1 rounded" style={{ color: 'var(--accent-2)', background: 'rgba(245,158,11,0.12)' }}>
                        {t.skill.parent_triggered}
                    </span>
                ) : (
                    <>
                        <button
                            draggable
                            onDragStart={(e) => {
                                e.dataTransfer.setData('application/x-skill-block', JSON.stringify({
                                    type: 'ss', name: ep.Name, startFrame: 0,
                                    studentId: student.Id, targetId: selectedTargetIds[0] ?? student.Id, targetIds: selectedTargetIds, targetSummonIds,
                                    ...(effectiveCrabTarget !== undefined ? { crabTarget: effectiveCrabTarget } : {}),
                                    skillRef: { kind: 'extra_passive' }, triggerSource: 'manual',
                                }))
                                e.dataTransfer.effectAllowed = 'copyMove'
                            }}
                            className="text-[11px] px-2 py-0.5 rounded border cursor-grab active:cursor-grabbing"
                            style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                        >
                            {t.skill.drag}
                        </button>
                        <button
                            onClick={handleAddSs}
                            className="text-[11px] px-2 py-0.5 rounded font-medium skill-action"
                        >
                            {t.skill.add}
                        </button>
                    </>
                )}
            </div>
        </div>
    )
}

function isManualTargetPolicy(policy: SkillTargetPolicy): policy is ManualTargetPolicy {
    return policy === 'select-ally' || policy === 'select-any'
}

function targetOptions(policy: ManualTargetPolicy, students: Student[], bossLabel: string) {
    const allies = students.map(target => ({ id: target.Id, label: target.Name }))
    return policy === 'select-any' ? [{ id: -1, label: bossLabel }, ...allies] : allies
}

function FixedTarget({ policy, t }: { policy: Exclude<SkillTargetPolicy, ManualTargetPolicy>; t: ReturnType<typeof useI18n>['t'] }) {
    const label = policy === 'self' ? t.skill.target_self : policy === 'boss' ? t.event_log.target_boss : policy === 'mixed' ? `${t.skill.target_self} / ${t.event_log.target_boss}` : '固定编队范围'
    return <div className="flex items-center gap-1.5 text-[10px]"><span style={{ color: 'var(--text-muted)' }}>{t.skill.target}</span><span className="rounded px-2 py-1" style={{ color: 'var(--text-secondary)', background: 'var(--bg-surface)' }}>{label}</span></div>
}
