/**
 * Boss 机制手动标定弹窗
 *
 * 用于为缺失确定时点的阶段转场与特殊状态（如 Groggy、核开、护盾、高压机制）手动填入实战时刻，
 * 并按 Boss + 难度独立持久化。绝不自动虚构时间。
 */

import { useEffect, useMemo, useState } from 'react'
import type { BossData } from '../../types/boss'
import type { SpecialStateKind } from '../../data/bossMechanicsData'
import { useI18n } from '../../i18n'
import { useThemeStore } from '../../stores/useThemeStore'
import { getBossMechanicsI18n } from './bossMechanicsI18n'
import {
  FPS,
  formatFramesToTime,
  getPhaseThemeStyle,
  getSpecialStateThemeStyle,
  parseTimeInputToFrames,
  type BossDifficultyCalibration,
  type BossMechanicsLayerModel,
  type CalibratedSpecialState,
  type CalibratedTransition,
} from './bossMechanicsModel'

interface BossMechanicsPopoverProps {
  boss: BossData
  difficulty: number
  totalFrames: number
  model: BossMechanicsLayerModel
  calibration: BossDifficultyCalibration | null
  onSaveTransition: (transition: CalibratedTransition) => void
  onRemoveTransition: (phaseIndex: number) => void
  onSaveSpecialState: (state: CalibratedSpecialState) => void
  onRemoveSpecialState: (stateId: string) => void
  onResetAll: () => void
  onClose: () => void
}

const ALL_STATE_KINDS: SpecialStateKind[] = [
  'groggy',
  'vulnerable',
  'shield',
  'hazard',
  'field',
  'custom',
]

function createStateId(): string {
  try {
    return `bs-${crypto.randomUUID().slice(0, 8)}`
  } catch {
    return `bs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  }
}

export function BossMechanicsPopover({
  boss,
  difficulty,
  totalFrames,
  model,
  calibration,
  onSaveTransition,
  onRemoveTransition,
  onSaveSpecialState,
  onRemoveSpecialState,
  onResetAll,
  onClose,
}: BossMechanicsPopoverProps) {
  const { locale, t } = useI18n()
  const theme = useThemeStore((s) => s.resolved)
  const copy = useMemo(() => getBossMechanicsI18n(locale), [locale])
  const difficultyLabel = t.difficulty[difficulty] ?? `Lv${difficulty}`
  const maxTimeText = formatFramesToTime(totalFrames)

  // 每个阶段转场的草稿输入（key = phaseIndex）
  const [phaseDrafts, setPhaseDrafts] = useState<Record<number, { start: string; durationSec: string }>>(() => {
    const init: Record<number, { start: string; durationSec: string }> = {}
    for (const slot of model.phaseSlots) {
      if (slot.phaseIndex === 0) continue
      init[slot.phaseIndex] = {
        start: slot.startFrame != null ? formatFramesToTime(slot.startFrame) : '',
        durationSec: slot.transitionDurationFrames > 0
          ? String(Number((slot.transitionDurationFrames / FPS).toFixed(1)))
          : '',
      }
    }
    return init
  })
  const [phaseErrors, setPhaseErrors] = useState<Record<number, string>>({})

  // 新增特殊状态表单
  const defaultTemplate = model.templates[0]
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(defaultTemplate?.id ?? '__custom__')
  const [stateKind, setStateKind] = useState<SpecialStateKind>(defaultTemplate?.kind ?? 'groggy')
  const [stateLabel, setStateLabel] = useState<string>(defaultTemplate ? defaultTemplate.label[locale] : '')
  const [stateStart, setStateStart] = useState('')
  const [stateEnd, setStateEnd] = useState('')
  const [stateError, setStateError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleTemplateChange = (templateId: string) => {
    setSelectedTemplateId(templateId)
    if (templateId === '__custom__') {
      setStateKind('custom')
      setStateLabel('')
      return
    }
    const found = model.templates.find((tpl) => tpl.id === templateId)
    if (found) {
      setStateKind(found.kind)
      setStateLabel(found.label[locale])
    }
  }

  const handleSavePhase = (phaseIndex: number) => {
    const draft = phaseDrafts[phaseIndex] ?? { start: '', durationSec: '' }
    const startFrame = parseTimeInputToFrames(draft.start)
    if (startFrame == null) {
      setPhaseErrors((prev) => ({ ...prev, [phaseIndex]: copy.validation.invalidTime }))
      return
    }
    if (startFrame < 0 || startFrame > totalFrames) {
      setPhaseErrors((prev) => ({ ...prev, [phaseIndex]: copy.validation.outOfRange(maxTimeText) }))
      return
    }

    let durationFrames = 0
    if (draft.durationSec.trim()) {
      const sec = Number(draft.durationSec.trim())
      if (!Number.isFinite(sec) || sec < 0) {
        setPhaseErrors((prev) => ({ ...prev, [phaseIndex]: copy.validation.invalidTime }))
        return
      }
      durationFrames = Math.round(sec * FPS)
    }

    setPhaseErrors((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
    onSaveTransition({
      phaseIndex,
      startFrame,
      ...(durationFrames > 0 ? { durationFrames } : {}),
    })
  }

  const handleClearPhase = (phaseIndex: number) => {
    onRemoveTransition(phaseIndex)
    setPhaseDrafts((prev) => ({ ...prev, [phaseIndex]: { start: '', durationSec: '' } }))
    setPhaseErrors((prev) => {
      const next = { ...prev }
      delete next[phaseIndex]
      return next
    })
  }

  const handleAddSpecialState = () => {
    const startFrame = parseTimeInputToFrames(stateStart)
    const endFrame = parseTimeInputToFrames(stateEnd)
    if (startFrame == null || endFrame == null) {
      setStateError(copy.validation.invalidTime)
      return
    }
    if (startFrame < 0 || endFrame > totalFrames) {
      setStateError(copy.validation.outOfRange(maxTimeText))
      return
    }
    if (endFrame <= startFrame) {
      setStateError(copy.validation.endBeforeStart)
      return
    }

    setStateError(null)
    onSaveSpecialState({
      id: createStateId(),
      ...(selectedTemplateId !== '__custom__' ? { templateId: selectedTemplateId } : {}),
      kind: stateKind,
      ...(stateLabel.trim() ? { label: stateLabel.trim() } : {}),
      startFrame,
      endFrame,
    })
    setStateStart('')
    setStateEnd('')
  }

  const hasAnyCalibration =
    (calibration?.transitions.length ?? 0) > 0 || (calibration?.specialStates.length ?? 0) > 0

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0, 0, 0, 0.55)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={copy.popoverTitle}
    >
      <div
        className="w-full max-w-xl max-h-[84vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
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
              <h3 className="text-sm font-semibold">{copy.popoverTitle}</h3>
              <span
                className="text-[11px] font-game px-2 py-0.5 rounded-full"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {boss.Name} · {difficultyLabel}
              </span>
            </div>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {copy.popoverSubtitle}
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
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* 1. 阶段与转场 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="ba-eyebrow">{copy.sections.phases}</h4>
              <span className="text-[10px] font-mono" style={{ color: 'var(--text-muted)' }}>
                0:00 — {maxTimeText}
              </span>
            </div>

            <div className="space-y-2">
              {model.phaseSlots.map((slot) => {
                const palette = getPhaseThemeStyle(slot.phaseIndex, theme)
                const draft = phaseDrafts[slot.phaseIndex] ?? { start: '', durationSec: '' }
                const err = phaseErrors[slot.phaseIndex]
                const isFirst = slot.phaseIndex === 0

                return (
                  <div
                    key={slot.phaseIndex}
                    className="rounded-lg border p-2.5 space-y-2"
                    style={{
                      borderColor: 'var(--border)',
                      background: 'var(--bg-control)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded"
                          style={{ background: palette.badgeBg, color: palette.badgeText }}
                        >
                          {copy.phaseBadge(slot.phaseIndex)}
                        </span>
                        <span className="text-xs font-medium truncate">{slot.name}</span>
                        {slot.fromDb && (
                          <span
                            className="text-[9px] px-1.5 py-0.5 rounded border"
                            style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                          >
                            {copy.fromDbTag}
                          </span>
                        )}
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          · {copy.triggerType[slot.triggerType]}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-[10px]">
                        {slot.maxHp != null && (
                          <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                            {copy.tooltip.hp} {slot.maxHp.toLocaleString()}
                          </span>
                        )}
                        <span
                          className="px-1.5 py-0.5 rounded-full font-medium"
                          style={
                            slot.source === 'missing'
                              ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                              : slot.source === 'manual'
                                ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                                : { background: 'var(--ok-soft)', color: 'var(--ok)' }
                          }
                        >
                          {slot.source === 'missing'
                            ? copy.uncalibratedTag
                            : slot.source === 'manual'
                              ? copy.manualTag
                              : copy.autoDataTag}
                        </span>
                      </div>
                    </div>

                    {isFirst ? (
                      <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                        {copy.phaseStartLabel}: 0:00 (0F)
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {slot.source === 'missing' && (
                          <div className="space-y-1">
                            <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {copy.missingTimeNote}
                            </p>
                            {model.pendingPeriodicRules
                              .filter((r) => r.anchorPhaseIndex === slot.phaseIndex)
                              .map((r) => (
                                <p key={r.ruleId} className="text-[10px]" style={{ color: 'var(--accent)' }}>
                                  {copy.pendingRuleHint(r.skillId, r.note)}
                                </p>
                              ))}
                          </div>
                        )}
                        <div className="flex items-center gap-2 flex-wrap">
                          <label className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            <span>{copy.phaseStartLabel}</span>
                            <input
                              type="text"
                              value={draft.start}
                              placeholder={copy.fields.timePlaceholder}
                              onChange={(e) =>
                                setPhaseDrafts((prev) => ({
                                  ...prev,
                                  [slot.phaseIndex]: { ...draft, start: e.target.value },
                                }))
                              }
                              className="w-24 px-2 py-1 rounded border text-xs font-mono"
                              style={{
                                background: 'var(--bg-surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </label>
                          <label className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            <span>{copy.fields.transitionSec}</span>
                            <input
                              type="text"
                              value={draft.durationSec}
                              placeholder="0"
                              onChange={(e) =>
                                setPhaseDrafts((prev) => ({
                                  ...prev,
                                  [slot.phaseIndex]: { ...draft, durationSec: e.target.value },
                                }))
                              }
                              className="w-14 px-2 py-1 rounded border text-xs font-mono"
                              style={{
                                background: 'var(--bg-surface)',
                                borderColor: 'var(--border)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => handleSavePhase(slot.phaseIndex)}
                            className="ba-layer-pill"
                            data-active="true"
                          >
                            {copy.fields.apply}
                          </button>
                          {slot.source === 'manual' && (
                            <button
                              type="button"
                              onClick={() => handleClearPhase(slot.phaseIndex)}
                              className="ba-layer-pill"
                            >
                              {copy.fields.clear}
                            </button>
                          )}
                        </div>
                        {err && (
                          <p className="text-[10px]" style={{ color: 'var(--danger)' }}>
                            {err}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          {/* 2. 特殊状态条纹 */}
          <section className="space-y-2.5">
            <h4 className="ba-eyebrow">{copy.sections.specialStates}</h4>

            {model.specialStates.length > 0 && (
              <div className="space-y-1.5">
                {model.specialStates.map((st) => {
                  const palette = getSpecialStateThemeStyle(st.kind, theme)
                  return (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs"
                      style={{
                        borderColor: 'var(--border)',
                        background: 'var(--bg-control)',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3.5 h-3.5 rounded-sm shrink-0 border"
                          style={{ background: palette.stripeBg, borderColor: palette.border }}
                        />
                        <span className="font-medium truncate">{st.label}</span>
                        <span
                          className="text-[10px] px-1.5 py-0.5 rounded"
                          style={{ background: palette.chipBg, color: palette.chipText }}
                        >
                          {copy.stateKind[st.kind]}
                        </span>
                        {st.estimated && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full"
                            style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                          >
                            {copy.estimatedTag}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                          {formatFramesToTime(st.originalStartFrame)} — {formatFramesToTime(st.originalEndFrame)}
                        </span>
                        {st.source === 'manual' ? (
                          <button
                            type="button"
                            onClick={() => onRemoveSpecialState(st.id)}
                            className="text-[10px] px-1.5 py-0.5 rounded border hover:opacity-80"
                            style={{ borderColor: 'var(--border)', color: 'var(--danger)' }}
                          >
                            {copy.fields.remove}
                          </button>
                        ) : (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded-full"
                            style={{
                              background: st.estimated ? 'var(--warn-soft)' : 'var(--ok-soft)',
                              color: st.estimated ? 'var(--warn)' : 'var(--ok)',
                            }}
                          >
                            {st.estimated ? copy.estimatedTag : copy.autoDataTag}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* 新增特殊状态表单 */}
            <div
              className="rounded-lg border p-3 space-y-2.5"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-surface-alt)' }}
            >
              <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                {copy.sections.addCustomState}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{copy.fields.template}</span>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => handleTemplateChange(e.target.value)}
                    className="px-2 py-1 rounded border text-xs"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {model.templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.label[locale]}
                      </option>
                    ))}
                    <option value="__custom__">{copy.fields.customTemplate}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{copy.fields.kind}</span>
                  <select
                    value={stateKind}
                    onChange={(e) => setStateKind(e.target.value as SpecialStateKind)}
                    className="px-2 py-1 rounded border text-xs"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {ALL_STATE_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {copy.stateKind[kind]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{copy.fields.label}</span>
                  <input
                    type="text"
                    value={stateLabel}
                    onChange={(e) => setStateLabel(e.target.value)}
                    className="px-2 py-1 rounded border text-xs"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>

                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{copy.fields.start}</span>
                  <input
                    type="text"
                    value={stateStart}
                    placeholder={copy.fields.timePlaceholder}
                    onChange={(e) => setStateStart(e.target.value)}
                    className="px-2 py-1 rounded border text-xs font-mono"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>

                <label className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{copy.fields.end}</span>
                  <input
                    type="text"
                    value={stateEnd}
                    placeholder={copy.fields.timePlaceholder}
                    onChange={(e) => setStateEnd(e.target.value)}
                    className="px-2 py-1 rounded border text-xs font-mono"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </label>
              </div>

              {stateError && (
                <p className="text-[10px]" style={{ color: 'var(--danger)' }}>
                  {stateError}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleAddSpecialState}
                  className="ba-layer-pill"
                  data-active="true"
                >
                  + {copy.fields.add}
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-surface-alt)' }}
        >
          <button
            type="button"
            disabled={!hasAnyCalibration}
            onClick={() => {
              if (window.confirm(copy.resetConfirm)) {
                onResetAll()
                setPhaseDrafts({})
                setPhaseErrors({})
              }
            }}
            className="ba-icon-btn text-xs"
            style={hasAnyCalibration ? { color: 'var(--danger)' } : undefined}
          >
            {copy.resetAll}
          </button>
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
