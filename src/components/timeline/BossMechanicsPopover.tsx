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
  formatFramesToTime,
  getPhaseThemeStyle,
  getSpecialStateThemeStyle,
  type BossDifficultyCalibration,
  type BossMechanicsLayerModel,
  type CalibratedSpecialState,
} from './bossMechanicsModel'
import { TimePointInput } from '../common/TimePointInput'

interface BossMechanicsPopoverProps {
  boss: BossData
  difficulty: number
  totalFrames: number
  model: BossMechanicsLayerModel
  calibration: BossDifficultyCalibration | null
  isMultiPhase?: boolean
  onOpenPhaseTransitions?: () => void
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
  isMultiPhase = false,
  onOpenPhaseTransitions,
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

  // 新增特殊状态表单
  const defaultTemplate = model.templates[0]
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(defaultTemplate?.id ?? '__custom__')
  const [stateKind, setStateKind] = useState<SpecialStateKind>(defaultTemplate?.kind ?? 'groggy')
  const [stateLabel, setStateLabel] = useState<string>(defaultTemplate ? defaultTemplate.label[locale] : '')
  const [stateStart, setStateStart] = useState<number | null>(null)
  const [stateEnd, setStateEnd] = useState<number | null>(null)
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

  const handleAddSpecialState = () => {
    const startFrame = stateStart
    const endFrame = stateEnd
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
    setStateStart(null)
    setStateEnd(null)
  }

  const hasAnyCalibration = (calibration?.specialStates.length ?? 0) > 0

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
          {/* 1. 多阶段只读摘要 + 跳转至统一「调整转场」入口（消除重复矛盾编辑表单） */}
          {isMultiPhase && (
            <section
              className="rounded-lg border p-3 space-y-2"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-control)' }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <h4 className="ba-eyebrow">{copy.sections.phases}</h4>
                  <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {copy.popoverPhaseHint}
                  </p>
                </div>
                {onOpenPhaseTransitions && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenPhaseTransitions()
                    }}
                    className="ba-layer-pill text-xs shrink-0"
                    data-active="true"
                  >
                    {copy.popoverOpenTransitionsBtn}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {model.phaseSlots.map((slot) => {
                  const palette = getPhaseThemeStyle(slot.phaseIndex, theme)
                  const completeFrame =
                    slot.startFrame != null ? slot.startFrame + slot.transitionDurationFrames : null
                  return (
                    <span
                      key={slot.phaseIndex}
                      className="inline-flex items-center gap-1.5 text-[10px] px-2 py-0.5 rounded border font-mono"
                      style={{
                        borderColor: 'var(--border)',
                        background: 'var(--bg-surface)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <span
                        className="font-semibold px-1 rounded"
                        style={{ background: palette.badgeBg, color: palette.badgeText }}
                      >
                        {copy.phaseBadge(slot.phaseIndex)}
                      </span>
                      <span className="font-sans" style={{ color: 'var(--text-primary)' }}>
                        {slot.name}
                      </span>
                      <span>
                        {completeFrame != null
                          ? `${formatFramesToTime(completeFrame)} (${completeFrame}F)`
                          : copy.uncalibratedTag}
                      </span>
                    </span>
                  )
                })}
              </div>
            </section>
          )}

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

              <div className="space-y-2">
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <div className="flex items-center justify-between gap-1">
                      <span>{copy.fields.start}</span>
                      {stateStart != null && <span className="font-mono">{stateStart}F</span>}
                    </div>
                    <TimePointInput
                      layout="wide"
                      size="sm"
                      value={stateStart}
                      onChange={(f) => { setStateStart(f); setStateError(null) }}
                      allowEmpty
                      minFrame={0}
                      ariaLabelPrefix={copy.fields.start}
                      dataTestId="boss-mechanics-state-start"
                    />
                  </div>

                  <div className="flex flex-col gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <div className="flex items-center justify-between gap-1">
                      <span>{copy.fields.end}</span>
                      {stateEnd != null && <span className="font-mono">{stateEnd}F</span>}
                    </div>
                    <TimePointInput
                      layout="wide"
                      size="sm"
                      value={stateEnd}
                      onChange={(f) => { setStateEnd(f); setStateError(null) }}
                      allowEmpty
                      minFrame={0}
                      ariaLabelPrefix={copy.fields.end}
                      dataTestId="boss-mechanics-state-end"
                    />
                  </div>
                </div>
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
