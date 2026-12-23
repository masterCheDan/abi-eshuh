import { useMemo } from 'react'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useStudentStore } from '../../stores/useStudentStore'
import { useUiStore } from '../../stores/useUiStore'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import { useI18n, tpl } from '../../i18n'
import { SkillIcon } from '../skill-panel/SkillIcon'
import { IconArrowRight } from '../common/Icons'
import type { BulletType } from '../../types/student'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import {
  evaluateOilCrabTargetState,
  formatOilCrabTargetLabel,
  getSkillCrabTarget,
  type OilCrabTargetLabelView,
} from '../boss-panel/oilCrabTargetModel'

function formatTime(totalFrames: number, frameTpl: string): { ms: string; frame: string } {
  const f = totalFrames % 30
  const totalSeconds = Math.floor(totalFrames / 30)
  const ms = Math.round((totalFrames / 30 - totalSeconds) * 1000)
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  const ss = String(s).padStart(2, '0')
  return { ms: `${m}:${ss}.${String(ms).padStart(3, '0')}`, frame: tpl(frameTpl, { m, ss, f }) }
}

interface TimelineEventItem {
  frame: number
  kind: 'ex' | 'auto_ns'
  skillName: string
  skillIcon: string
  bulletType: BulletType
  casterName: string
  casterIcon: string
  targetName: string
  targetIcon: string
  isBoss: boolean
  isSelf: boolean
  crabLabel?: OilCrabTargetLabelView
}

export function EventLog() {
  const { locale, t } = useI18n()
  const oilCrabCopy = useMemo(() => getOilCrabI18n(locale), [locale])
  const lanes = useTimelineStore((s) => s.lanes)
  const simResult = useSimulationStore((s) => s.result)
  const getStudent = useStudentStore((s) => s.getStudent)
  const showAutoNs = useUiStore((s) => s.showAutoNsInLog)
  const setShowAutoNs = useUiStore((s) => s.setShowAutoNsInLog)
  const selectedBossId = useBossStore((s) => s.selectedBossId)
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
  const isOilCrab = selectedBossId === OIL_CRAB_BOSS_ID
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)

  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return isOilCrab ? getOilCrabConfig(selectedDifficulty) : null
  }, [isOilCrab, selectedDifficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])

  const events = useMemo(() => {
    const list: TimelineEventItem[] = []
    const idToInfo = new Map<number, { name: string; icon: string }>()
    for (const lane of lanes) {
      if (lane.student) idToInfo.set(lane.student.Id, { name: lane.student.Name, icon: lane.student.Icon })
    }

    for (const lane of lanes) {
      const caster = lane.student
      if (!caster) continue
      for (const skill of lane.skills) {
        if (skill.type !== 'ex') continue
        const targetId = skill.targetIds?.[0] ?? skill.targetId ?? skill.studentId
        const target = idToInfo.get(targetId)
        const isSelf = targetId === skill.studentId && targetId !== -1
        const isBoss = (skill.targetIds?.includes(-1) ?? false) || targetId === -1
        const crabTarget = getSkillCrabTarget(skill)
        const crabLabel = isBoss && isOilCrab && oilCrabConfig
          ? formatOilCrabTargetLabel({
              crabTarget,
              state: evaluateOilCrabTargetState({
                config: oilCrabConfig,
                difficulty: selectedDifficulty,
                frame: skill.startFrame,
                action: 'EX',
                studentId: caster.Id,
                crabTarget,
              }),
              locale,
            })
          : undefined
        list.push({
          frame: skill.startFrame,
          kind: 'ex',
          skillName: skill.name,
          skillIcon: caster.Skills.E.Icon,
          bulletType: caster.BulletType,
          casterName: caster.Name,
          casterIcon: caster.Icon,
          targetName: crabLabel ? crabLabel.text : isBoss ? t.event_log.target_boss : isSelf ? caster.Name : target?.name ?? '',
          targetIcon: isBoss || isSelf ? '' : target?.icon ?? '',
          isBoss,
          isSelf,
          crabLabel,
        })
      }
    }

    if (showAutoNs && simResult) {
      for (const rec of simResult.nsScheduling.records) {
        if (rec.status !== 'executed' || rec.castFrame == null) continue
        const caster = getStudent(rec.studentId)
        if (!caster) continue
        const nsSkill = rec.skillRef.kind === 'gear_public' && caster.Skills.G ? caster.Skills.G : caster.Skills.P
        const actionLog = simResult.actionLogs.find((a) => a.recordId === rec.actionId)
        const targetId = rec.targetIds?.[0] ?? actionLog?.targetIds?.[0] ?? (nsSkill.Effects[0]?.Target === 'Self' ? caster.Id : -1)
        const target = idToInfo.get(targetId)
        const isSelf = targetId === caster.Id
        const isBoss = targetId === -1
        const crabLabel = isBoss && isOilCrab && oilCrabConfig
          ? formatOilCrabTargetLabel({
              crabTarget: undefined,
              state: evaluateOilCrabTargetState({
                config: oilCrabConfig,
                difficulty: selectedDifficulty,
                frame: rec.castFrame,
                action: 'NS',
                studentId: caster.Id,
                crabTarget: undefined,
              }),
              locale,
            })
          : undefined
        list.push({
          frame: rec.castFrame,
          kind: 'auto_ns',
          skillName: nsSkill.Name,
          skillIcon: nsSkill.Icon,
          bulletType: caster.BulletType,
          casterName: caster.Name,
          casterIcon: caster.Icon,
          targetName: crabLabel ? crabLabel.text : isBoss ? t.event_log.target_boss : isSelf ? caster.Name : target?.name ?? '',
          targetIcon: isBoss || isSelf ? '' : target?.icon ?? '',
          isBoss,
          isSelf,
          crabLabel,
        })
      }
    }

    list.sort((a, b) => a.frame - b.frame || (a.kind === 'ex' ? -1 : 1))
    return list
  }, [lanes, simResult, showAutoNs, getStudent, t, isOilCrab, oilCrabConfig, selectedDifficulty, locale])

  const DOT_SIZE = 10
  const LINE_WIDTH = 2
  const LINE_LEFT = 14

  return (
    <div className="ba-panel ba-cut-panel overflow-hidden flex flex-col h-full">
      <div
        className="px-3 py-2 border-b shrink-0 flex items-center justify-between gap-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        <span className="ba-eyebrow">{t.event_log.title}</span>
        <button
          type="button"
          data-active={showAutoNs}
          onClick={() => setShowAutoNs(!showAutoNs)}
          className="ba-layer-pill"
        >
          {t.workspace.include_auto_ns}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {events.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.event_log.empty}</span>
          </div>
        ) : (
          <div className="relative pl-8 pr-2.5 py-3">
            <div
              className="absolute rounded-full"
              style={{ left: LINE_LEFT - LINE_WIDTH / 2, top: 0, bottom: 0, width: LINE_WIDTH, background: 'var(--border)' }}
            />
            {events.map((ev, i) => {
              const isAutoNs = ev.kind === 'auto_ns'
              return (
                <div key={`${ev.frame}-${ev.kind}-${i}`} className="relative mb-4 last:mb-0">
                  <div className="flex items-center gap-1.5">
                    <div
                      className="absolute rounded-full border-2 z-10"
                      style={{
                        left: -(LINE_LEFT + DOT_SIZE / 2 + 4),
                        top: 5,
                        width: DOT_SIZE,
                        height: DOT_SIZE,
                        background: isAutoNs ? 'var(--bg-surface)' : ev.isBoss ? 'var(--danger)' : ev.isSelf ? 'var(--ok)' : 'var(--accent)',
                        borderColor: isAutoNs ? 'var(--type-green)' : ev.isBoss ? 'var(--danger)' : ev.isSelf ? 'var(--ok)' : 'var(--accent)',
                      }}
                    />
                    <div className="flex items-baseline gap-1.5 font-mono">
                      <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {formatTime(ev.frame, t.event_log.time_frame_tpl).ms}
                      </span>
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        ({formatTime(ev.frame, t.event_log.time_frame_tpl).frame})
                      </span>
                    </div>
                  </div>
                  <div
                    className={`mt-1 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 ${isAutoNs ? 'border-dashed' : ''}`}
                    style={{
                      background: isAutoNs ? 'color-mix(in srgb, var(--type-green) 6%, var(--bg-surface))' : 'var(--bg-surface-alt)',
                      borderColor: isAutoNs ? 'color-mix(in srgb, var(--type-green) 45%, var(--border))' : 'var(--border)',
                    }}
                  >
                    <img
                      src={`${import.meta.env.BASE_URL}icons/${ev.casterIcon}.webp`}
                      alt={ev.casterName}
                      title={ev.casterName}
                      className="w-6 h-6 rounded-md shrink-0 object-cover"
                      style={{ background: 'var(--bg-control)' }}
                    />
                    {ev.skillIcon && <SkillIcon icon={ev.skillIcon} bulletType={ev.bulletType} size={18} />}
                    {isAutoNs && (
                      <span
                        className="text-[9px] font-bold px-1 py-px rounded font-game"
                        style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                      >
                        NS
                      </span>
                    )}
                    <IconArrowRight size={11} style={{ color: 'var(--text-muted)' }} />
                    {ev.isBoss ? (
                      ev.crabLabel ? (
                        <span className="inline-flex items-center gap-1 flex-wrap">
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded font-game"
                            style={{
                              background: ev.crabLabel.blocked
                                ? 'var(--danger-soft)'
                                : `color-mix(in srgb, ${ev.crabLabel.armorColor} 16%, transparent)`,
                              color: ev.crabLabel.blocked ? 'var(--danger)' : ev.crabLabel.armorColor,
                            }}
                            title={[
                              ev.crabLabel.text,
                              oilCrabCopy.selector.armorShort[ev.crabLabel.armor],
                              oilCrabCopy.damage.phaseLabel(ev.crabLabel.phase),
                              ev.crabLabel.blockedText,
                            ].filter(Boolean).join(' · ')}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ background: ev.crabLabel.blocked ? 'var(--danger)' : ev.crabLabel.armorColor }}
                              aria-hidden="true"
                            />
                            {ev.crabLabel.text}
                          </span>
                          {ev.crabLabel.blocked && (
                            <span
                              className="text-[9px] font-bold px-1 py-0.5 rounded"
                              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                              title={ev.crabLabel.blockedText ?? undefined}
                            >
                              {oilCrabCopy.selector.invalidBadge}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded font-game"
                          style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                        >
                          {t.event_log.target_boss}
                        </span>
                      )
                    ) : ev.isSelf ? (
                      <span
                        className="text-[10px] font-bold px-1.5 py-0.5 rounded font-game"
                        style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                      >
                        {t.event_log.self}
                      </span>
                    ) : (
                      <img
                        src={`${import.meta.env.BASE_URL}icons/${ev.targetIcon}.webp`}
                        alt={ev.targetName}
                        title={ev.targetName}
                        className="w-6 h-6 rounded-md shrink-0 object-cover"
                        style={{ background: 'var(--bg-control)' }}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
