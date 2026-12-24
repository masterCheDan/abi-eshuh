/**
 * Focused Phase Transition Editor Dialog.
 *
 * Opened directly from the Timeline top "Adjust Transitions" button (and BossTrack/Popover).
 * Uses the unified plan data source (`useMultiTargetStore` + `useOilCrabStore` sync for Boss 14).
 * Supports adding, editing, and deleting phase transition completion times in m:ss, seconds,
 * or exact frames (30fps), with strict range [0, totalFrames] and forward-order validation.
 */

import { useEffect, useMemo, useState } from 'react'
import type { BossData } from '../../types/boss'
import { getBossDifficultyCatalog } from '../../domain/multiTarget'
import { useI18n } from '../../i18n'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import {
  getEffectivePhaseTransitions,
  removeBossPhaseTransition,
  setBossStartingPhase,
  upsertBossPhaseTransition,
  type PhaseTransitionValidationError,
} from '../../stores/phaseTransitions'
import { useThemeStore } from '../../stores/useThemeStore'
import { getBossMechanicsI18n } from './bossMechanicsI18n'
import {
  formatFramesToTime,
  getPhaseThemeStyle,
} from './bossMechanicsModel'
import { TimePointInput } from '../common/TimePointInput'

export interface PhaseTransitionDialogProps {
  boss: BossData
  difficulty: number
  totalFrames: number
  onClose: () => void
}

export function PhaseTransitionDialog({
  boss,
  difficulty,
  totalFrames,
  onClose,
}: PhaseTransitionDialogProps) {
  const { locale, t } = useI18n()
  const theme = useThemeStore((s) => s.resolved)
  const copy = useMemo(() => getBossMechanicsI18n(locale), [locale])
  const dialogCopy = copy.transitionDialog
  const difficultyLabel = t.difficulty[difficulty] ?? `Lv${difficulty}`
  const isOilCrab = boss.Id === OIL_CRAB_BOSS_ID

  const mtConfig = useMultiTargetStore((s) => s.config)
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)

  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return isOilCrab ? getOilCrabConfig(difficulty) : null
  }, [isOilCrab, difficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])

  const catalog = useMemo(
    () => getBossDifficultyCatalog(boss.Id, difficulty),
    [boss.Id, difficulty],
  )

  const effective = useMemo(
    () => getEffectivePhaseTransitions(boss.Id, difficulty, mtConfig, oilCrabConfig),
    [boss.Id, difficulty, mtConfig, oilCrabConfig],
  )

  const safeTotalFrames = Math.max(0, Math.round(totalFrames))
  const maxTimeText = formatFramesToTime(safeTotalFrames)

  const [drafts, setDrafts] = useState<Record<number, number | null>>({})
  const [errors, setErrors] = useState<Record<number, string>>({})

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  if (!catalog || catalog.phases.length <= 1) {
    return null
  }

  const transitionByPhase = new Map(
    effective.phaseTransitions.map((tr) => [tr.toPhaseIndex, tr]),
  )

  const getRowFrame = (phaseIndex: number): number | null => {
    if (phaseIndex in drafts) return drafts[phaseIndex]
    const saved = transitionByPhase.get(phaseIndex)
    return saved ? saved.completeFrame : null
  }

  const formatValidationError = (err: PhaseTransitionValidationError): string => {
    switch (err.code) {
      case 'invalid_frame':
        return dialogCopy.invalidFrame
      case 'out_of_range':
        return dialogCopy.outOfRange(maxTimeText, safeTotalFrames)
      case 'invalid_order':
        return dialogCopy.invalidOrder
      case 'transition_start_out_of_range':
        return dialogCopy.transitionStartOutOfRange(
          formatFramesToTime(err.minCompleteFrame),
          err.minCompleteFrame,
          err.durationFrames,
        )
      case 'not_multi_phase':
        return dialogCopy.invalidOrder
    }
  }

  const handleRowFrameChange = (phaseIndex: number, frame: number | null) => {
    setDrafts((prev) => ({
      ...prev,
      [phaseIndex]: frame,
    }))
    setErrors((prev) => {
      if (!(phaseIndex in prev)) return prev
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
  }

  const handleSaveRow = (phaseIndex: number, overrideFrame?: number | null) => {
    const completeFrame = overrideFrame !== undefined ? overrideFrame : getRowFrame(phaseIndex)

    if (completeFrame == null) {
      setErrors((prev) => ({
        ...prev,
        [phaseIndex]: dialogCopy.invalidTime,
      }))
      return
    }

    const validationErr = upsertBossPhaseTransition({
      bossId: boss.Id,
      difficulty,
      totalFrames: safeTotalFrames,
      toPhaseIndex: phaseIndex,
      completeFrame,
    })

    if (validationErr) {
      setErrors((prev) => ({ ...prev, [phaseIndex]: formatValidationError(validationErr) }))
      return
    }

    setErrors((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
  }

  const handleRemoveRow = (phaseIndex: number) => {
    removeBossPhaseTransition({
      bossId: boss.Id,
      difficulty,
      toPhaseIndex: phaseIndex,
    })
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
    setErrors((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
  }

  const editablePhases = catalog.phases.filter((p) => p.phaseIndex > effective.startingPhaseIndex)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0, 0, 0, 0.55)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={dialogCopy.title}
      data-testid="phase-transition-dialog"
    >
      <div
        className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
        style={{
          background: 'var(--bg-surface)',
          borderColor: 'var(--border)',
          color: 'var(--text-primary)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-start justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-surface-alt)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold">{dialogCopy.title}</h3>
              <span
                className="text-[11px] font-game px-2 py-0.5 rounded-full"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {boss.Name} · {difficultyLabel}
              </span>
            </div>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {dialogCopy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ba-icon-btn px-2 text-xs shrink-0"
            aria-label={copy.close}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Completion-time rule notice */}
          <div
            className="rounded-lg border px-3 py-2 text-[11px] leading-snug space-y-0.5"
            style={{
              background: 'var(--bg-surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <div>{dialogCopy.completionNote}</div>
            <div className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {dialogCopy.rangeHint(maxTimeText, safeTotalFrames)}
            </div>
          </div>

          {/* Starting phase selector (non-Oil-Crab bosses) */}
          {!isOilCrab && (
            <div className="flex items-center justify-between gap-2 text-xs px-1">
              <span style={{ color: 'var(--text-secondary)' }}>{dialogCopy.startingPhase}</span>
              <select
                aria-label={dialogCopy.startingPhase}
                value={Math.min(effective.startingPhaseIndex, catalog.phases.length - 1)}
                onChange={(e) => {
                  setBossStartingPhase({
                    bossId: boss.Id,
                    difficulty,
                    startingPhaseIndex: Number(e.target.value),
                  })
                  setDrafts({})
                  setErrors({})
                }}
                className="rounded border px-2 py-1 text-xs"
                style={{
                  background: 'var(--bg-control)',
                  color: 'var(--text-primary)',
                  borderColor: 'var(--border)',
                }}
              >
                {catalog.phases.map((p) => (
                  <option key={p.phaseIndex} value={p.phaseIndex}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Phase transition rows */}
          <div className="space-y-2.5">
            {editablePhases.map((phaseDef) => {
              const saved = transitionByPhase.get(phaseDef.phaseIndex)
              const draftFrame = getRowFrame(phaseDef.phaseIndex)
              const err = errors[phaseDef.phaseIndex]
              const palette = getPhaseThemeStyle(phaseDef.phaseIndex, theme)

              return (
                <div
                  key={phaseDef.phaseIndex}
                  className="rounded-lg border p-3 space-y-2"
                  style={{
                    background: 'var(--bg-control)',
                    borderColor: err ? 'var(--danger)' : 'var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0"
                        style={{ background: palette.badgeBg, color: palette.badgeText }}
                      >
                        → {phaseDef.code}
                      </span>
                      <span className="text-xs font-medium truncate">{phaseDef.name}</span>
                    </div>
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded-full"
                      style={
                        saved
                          ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                          : { background: 'var(--warn-soft)', color: 'var(--warn)' }
                      }
                    >
                      {saved
                        ? `${dialogCopy.setTag} · ${dialogCopy.currentSummary(formatFramesToTime(saved.completeFrame), saved.completeFrame)}`
                        : dialogCopy.unsetTag}
                    </span>
                  </div>

                  <div className="flex items-end gap-2 flex-wrap">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        <span>{dialogCopy.timeLabel}</span>
                        {draftFrame != null && (
                          <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                            {draftFrame}F
                          </span>
                        )}
                      </div>
                      <TimePointInput
                        layout="wide"
                        size="sm"
                        value={draftFrame}
                        onChange={(f) => handleRowFrameChange(phaseDef.phaseIndex, f)}
                        onEnter={(f) => handleSaveRow(phaseDef.phaseIndex, f)}
                        allowEmpty
                        minFrame={0}
                        ariaLabelPrefix={`${phaseDef.code} ${dialogCopy.timeLabel}`}
                        dataTestId={`phase-transition-time-${phaseDef.phaseIndex}`}
                      />
                    </div>

                    <div className="flex items-center gap-1.5 ml-auto">
                      <button
                        type="button"
                        onClick={() => handleSaveRow(phaseDef.phaseIndex)}
                        className="ba-layer-pill text-xs px-2.5 py-1"
                        data-active="true"
                      >
                        {saved ? dialogCopy.save : dialogCopy.add}
                      </button>
                      {saved && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(phaseDef.phaseIndex)}
                          className="ba-layer-pill text-xs px-2 py-1"
                          style={{ color: 'var(--danger)' }}
                        >
                          {dialogCopy.remove}
                        </button>
                      )}
                    </div>
                  </div>

                  {err && (
                    <p role="alert" className="text-[11px]" style={{ color: 'var(--danger)' }}>
                      {err}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-end shrink-0"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-surface-alt)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="ba-icon-btn text-xs"
            data-active="true"
          >
            {copy.close}
          </button>
        </div>
      </div>
    </div>
  )
}
