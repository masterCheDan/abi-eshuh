import { useMemo, useState } from 'react'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useStudentStore } from '../../stores/useStudentStore'
import { useI18n } from '../../i18n'
import {
  formatAuditAction,
  formatAuditFrame,
  formatAuditSummary,
  formatSkillSlotBadge,
  resolveAuditTargets,
} from '../../utils/effectAuditFormat'
import { IconArrowRight } from '../common/Icons'

type AuditFilter = 'all' | 'buff' | 'cost' | 'auto_ns'

export function EffectAuditPanel() {
  const { t, locale } = useI18n()
  const [filter, setFilter] = useState<AuditFilter>('all')
  const result = useSimulationStore((s) => s.result)
  const getStudent = useStudentStore((s) => s.getStudent)

  const records = useMemo(() => result?.effectAudit ?? [], [result])
  const schedules = useMemo(() => result?.nsScheduling.records ?? [], [result])

  const filteredRecords = useMemo(() => {
    if (filter === 'auto_ns') return []
    if (filter === 'buff') {
      return records.filter((r) => ['Buff', 'Shield', 'Heal', 'Regen', 'CrowdControl', 'Dispel'].includes(r.effectType))
    }
    if (filter === 'cost') {
      return records.filter((r) => ['CostChange', 'CostGrant', 'CostDebt', 'CardOrder'].includes(r.effectType) || r.detail?.startsWith('CostOverload'))
    }
    return records
  }, [records, filter])

  const showSchedules = filter === 'all' || filter === 'auto_ns'

  return (
    <div className="ba-panel ba-cut-panel overflow-hidden flex flex-col h-full">
      {/* 过滤器栏 */}
      <div
        className="px-2.5 py-2 border-b shrink-0 flex items-center gap-1 flex-wrap"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        {([
          ['all', `${t.audit.filter_all} (${records.length})`],
          ['buff', t.audit.filter_buff],
          ['cost', t.audit.filter_cost],
          ...(schedules.length > 0 ? [['auto_ns', `${t.audit.filter_auto_ns} (${schedules.length})`] as const] : []),
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-active={filter === key}
            onClick={() => setFilter(key)}
            className="ba-layer-pill"
          >
            {label}
          </button>
        ))}
      </div>

      {/* 列表内容 */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {showSchedules && schedules.map((record) => {
          const student = getStudent(record.studentId)
          return (
            <div
              key={record.id}
              className="px-3 py-2 border-b text-[11px] space-y-1"
              style={{ borderColor: 'var(--border-light)', background: 'color-mix(in srgb, var(--accent) 4%, transparent)' }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-primary)' }}>
                  {student && (
                    <img
                      src={`${import.meta.env.BASE_URL}icons/${student.Icon}.webp`}
                      alt=""
                      className="w-4 h-4 rounded-full object-cover"
                      style={{ background: 'var(--bg-surface-alt)' }}
                    />
                  )}
                  <span>{student?.Name ?? `#${record.studentId}`}</span>
                  <span
                    className="text-[9px] px-1 py-px rounded font-game"
                    style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                  >
                    {formatSkillSlotBadge(record.skillRef)}
                  </span>
                </span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--accent)' }}>
                  {record.castFrame != null ? formatAuditFrame(record.castFrame) : formatAuditFrame(record.triggerFrame)}
                </span>
              </div>
              <div className="text-[10px] flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                <span>{t.audit.auto_ns_due} {formatAuditFrame(record.triggerFrame)}</span>
                <IconArrowRight size={10} />
                <span style={{ color: record.status === 'rejected' ? 'var(--danger)' : record.castFrame != null ? 'var(--ok)' : 'var(--warn)' }}>
                  {record.castFrame == null
                    ? (record.status === 'rejected' ? t.audit.auto_ns_rejected : t.audit.auto_ns_waiting)
                    : `${t.audit.auto_ns_cast} ${formatAuditFrame(record.castFrame)}`}
                </span>
                {record.waits.map((wait, idx) => (
                  <span
                    key={idx}
                    className="px-1.5 py-px rounded text-[9px]"
                    style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                  >
                    {wait.reason === 'control' ? t.audit.wait_control : t.audit.wait_action}{' '}
                    {formatAuditFrame(wait.startFrame)}—{formatAuditFrame(wait.endFrame ?? result!.maxFrame)}
                  </span>
                ))}
              </div>
            </div>
          )
        })}

        {filteredRecords.length === 0 && (!showSchedules || schedules.length === 0) ? (
          <div className="flex items-center justify-center h-full py-8">
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.audit.empty}</span>
          </div>
        ) : (
          filteredRecords.map((record, index) => {
            const issuer = record.issuerId > 0 ? getStudent(record.issuerId) : undefined
            const actionBadge = formatAuditAction(record.action, t)
            const summaryText = formatAuditSummary(record, locale)
            const targets = resolveAuditTargets(record.targetIds, getStudent, t.event_log.target_boss, t.audit.summon_prefix)

            return (
              <div
                key={`${record.frame}-${record.issuerId}-${index}`}
                className="px-3 py-1.5 border-b text-[11px] hover:bg-[var(--bg-hover)] transition-colors"
                style={{ borderColor: 'var(--border-light)' }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                      {formatAuditFrame(record.frame)}
                    </span>
                    <span
                      className="text-[9px] px-1.5 py-px rounded font-semibold shrink-0"
                      style={{ background: actionBadge.bg, color: actionBadge.color }}
                    >
                      {actionBadge.label}
                    </span>
                    <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {summaryText}
                    </span>
                  </div>
                  <span
                    className="text-[9px] px-1 py-px rounded font-game shrink-0"
                    style={{ background: 'var(--bg-control)', color: 'var(--text-muted)' }}
                  >
                    {formatSkillSlotBadge(record.skillRef)}
                  </span>
                </div>

                <div className="mt-1 flex items-center gap-1 flex-wrap text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  {issuer && (
                    <span className="inline-flex items-center gap-1">
                      <img
                        src={`${import.meta.env.BASE_URL}icons/${issuer.Icon}.webp`}
                        alt=""
                        className="w-3.5 h-3.5 rounded-full object-cover"
                        style={{ background: 'var(--bg-surface-alt)' }}
                      />
                      <span>{issuer.Name}</span>
                    </span>
                  )}
                  {targets.length > 0 && (
                    <>
                      <IconArrowRight size={10} style={{ color: 'var(--text-muted)' }} />
                      {targets.map((target) => (
                        <span
                          key={target.key}
                          className="inline-flex items-center gap-1 px-1.5 py-px rounded"
                          style={{
                            background: target.isBoss ? 'var(--danger-soft)' : 'var(--bg-control)',
                            color: target.isBoss ? 'var(--danger)' : 'var(--text-secondary)',
                          }}
                        >
                          {target.icon && (
                            <img
                              src={`${import.meta.env.BASE_URL}icons/${target.icon}.webp`}
                              alt=""
                              className="w-3.5 h-3.5 rounded-full object-cover"
                            />
                          )}
                          <span>{target.label}</span>
                        </span>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
