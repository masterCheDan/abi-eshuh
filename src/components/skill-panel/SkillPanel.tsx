import { useMemo } from 'react'
import { useSquadStore } from '../../stores/useSquadStore'
import { useUiStore } from '../../stores/useUiStore'
import { StudentSkillCard } from './StudentSkillCard'
import { StudentAvatar } from '../student-panel/StudentAvatar'
import { useI18n } from '../../i18n'

export function SkillPanel() {
  const { t } = useI18n()
  const slots = useSquadStore((s) => s.config.slots)
  const focusedStudentId = useUiStore((s) => s.focusedStudentId)
  const focusStudentSkill = useUiStore((s) => s.focusStudentSkill)
  const cardsCollapsedTarget = useUiStore((s) => s.cardsCollapsedTarget)
  const setAllCardsCollapsed = useUiStore((s) => s.setAllCardsCollapsed)

  const assignedStudents = useMemo(
    () => slots.filter((s) => s.student).map((s) => s.student!),
    [slots],
  )

  const activeFocusId = useMemo(
    () => (focusedStudentId != null && assignedStudents.some((s) => s.Id === focusedStudentId) ? focusedStudentId : null),
    [focusedStudentId, assignedStudents],
  )

  const visibleStudents = useMemo(
    () => (activeFocusId != null ? assignedStudents.filter((s) => s.Id === activeFocusId) : assignedStudents),
    [assignedStudents, activeFocusId],
  )

  return (
    <div className="ba-panel ba-cut-panel p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="ba-eyebrow">{t.skill.title}</h2>
        {assignedStudents.length > 1 && activeFocusId == null && (
          <button
            type="button"
            onClick={() => setAllCardsCollapsed(!cardsCollapsedTarget)}
            className="text-[10px] px-2 py-0.5 rounded border transition-colors"
            style={{
              background: 'var(--bg-control)',
              color: 'var(--text-secondary)',
              borderColor: 'var(--border)',
            }}
          >
            {cardsCollapsedTarget ? t.workspace.expand_all : t.workspace.collapse_all}
          </button>
        )}
      </div>

      {assignedStudents.length === 0 ? (
        <p className="text-xs text-center py-6" style={{ color: 'var(--text-muted)' }}>
          {t.skill.empty}
        </p>
      ) : (
        <>
          <div
            className="flex items-center gap-1.5 flex-wrap pb-2 border-b"
            style={{ borderColor: 'var(--border-light)' }}
          >
            <button
              type="button"
              onClick={() => focusStudentSkill(null)}
              data-active={activeFocusId == null}
              className="ba-layer-pill"
            >
              {t.workspace.filter_all} ({assignedStudents.length})
            </button>
            {assignedStudents.map((student) => {
              const active = activeFocusId === student.Id
              return (
                <button
                  key={student.Id}
                  type="button"
                  title={student.Name}
                  onClick={() => focusStudentSkill(active ? null : student.Id)}
                  className="rounded-lg p-0.5 border transition-all"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border)',
                    background: active ? 'var(--accent-soft)' : 'var(--bg-control)',
                  }}
                >
                  <StudentAvatar student={student} size={26} />
                </button>
              )
            })}
          </div>

          <div className="space-y-2.5">
            {visibleStudents.map((student) => (
              <StudentSkillCard key={student.Id} student={student} isFocused={activeFocusId === student.Id} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
