/**
 * Boss 14（油桶蟹）单次技能部位选择器
 *
 * - 提供「自动」+ 5 个真实部位（蟹腹/左螯/右螯/损坏的船体/钢铁蟹螯）
 * - 展示各部位真实名称、甲型（特殊甲/轻甲）、适用阶段（P1/P2）
 * - 在不支持的时段/窗口/动作类型下明确提示无效且不自动回退
 * - 支持 zh / en / ja 三语，无需用户先去 Boss 校准页即可直接选择
 */

import { useMemo } from 'react'
import type { CrabAction, CrabPart } from '../../domain/oilCrab'
import { useI18n } from '../../i18n'
import { useBossStore } from '../../stores/useBossStore'
import { useOilCrabStore } from '../../stores/useOilCrabStore'
import { getOilCrabI18n } from './oilCrabI18n'
import {
  evaluateOilCrabTargetState,
  formatOilCrabBlockedReason,
  OIL_CRAB_PART_OPTIONS,
} from './oilCrabTargetModel'

export interface OilCrabPartPickerProps {
  value: CrabPart | undefined
  onChange: (part: CrabPart | undefined) => void
  frame: number
  action: CrabAction
  studentId: number
  compact?: boolean
  label?: string
}

export function OilCrabPartPicker({
  value,
  onChange,
  frame,
  action,
  studentId,
  compact = false,
  label,
}: OilCrabPartPickerProps) {
  const { locale } = useI18n()
  const copy = useMemo(() => getOilCrabI18n(locale), [locale])
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)

  const config = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    return getOilCrabConfig(selectedDifficulty)
  }, [oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig, selectedDifficulty])

  const autoState = useMemo(
    () =>
      evaluateOilCrabTargetState({
        config,
        difficulty: selectedDifficulty,
        frame,
        action,
        studentId,
        crabTarget: undefined,
      }),
    [config, selectedDifficulty, frame, action, studentId],
  )

  const currentState = useMemo(
    () =>
      value === undefined
        ? autoState
        : evaluateOilCrabTargetState({
            config,
            difficulty: selectedDifficulty,
            frame,
            action,
            studentId,
            crabTarget: value,
          }),
    [config, selectedDifficulty, frame, action, studentId, value, autoState],
  )

  const optionStates = useMemo(
    () =>
      OIL_CRAB_PART_OPTIONS.map((meta) => ({
        meta,
        state: evaluateOilCrabTargetState({
          config,
          difficulty: selectedDifficulty,
          frame,
          action,
          studentId,
          crabTarget: meta.part,
        }),
      })),
    [config, selectedDifficulty, frame, action, studentId],
  )

  const blockedMessage = formatOilCrabBlockedReason(currentState.blocked, locale)
  const fieldLabel = label ?? copy.selector.fieldLabel
  const autoPartName = copy.parts[autoState.part]

  return (
    <div
      className={`rounded-lg border ${compact ? 'p-1.5 space-y-1' : 'p-2 space-y-1.5'}`}
      style={{
        background: 'var(--bg-surface)',
        borderColor: currentState.blocked
          ? 'color-mix(in srgb, var(--danger) 55%, var(--border))'
          : 'var(--border)',
      }}
      data-testid="oil-crab-part-picker"
    >
      {/* 头部：标题 + 当前阶段 + 自动解析状态 */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {fieldLabel}
        </span>
        <div className="flex items-center gap-1 text-[9px]">
          <span
            className="px-1 py-px rounded font-mono font-semibold"
            style={{ background: 'var(--bg-control)', color: 'var(--text-secondary)' }}
          >
            {copy.damage.phaseLabel(currentState.phase)}
          </span>
          {value === undefined && (
            <span style={{ color: 'var(--text-muted)' }}>
              {copy.selector.autoResolved(autoPartName)}
            </span>
          )}
        </div>
      </div>

      {/* 选项按钮组：自动 + 5 个部位 */}
      <div
        role="group"
        aria-label={fieldLabel}
        className="flex flex-wrap gap-1"
      >
        <button
          type="button"
          aria-pressed={value === undefined}
          title={copy.selector.autoTooltip}
          onClick={() => onChange(undefined)}
          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors"
          style={{
            background: value === undefined ? 'var(--accent-soft)' : 'var(--bg-surface-alt)',
            borderColor: value === undefined ? 'var(--accent)' : 'var(--border)',
            color: value === undefined ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          <span className="font-medium">{copy.selector.autoLabel}</span>
          <span className="text-[9px] opacity-80">({copy.partsShort[autoState.part]})</span>
        </button>

        {optionStates.map(({ meta, state }) => {
          const active = value === meta.part
          const armorColor = meta.armor === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
          const isBlocked = Boolean(state.blocked)
          const blockedTip = formatOilCrabBlockedReason(state.blocked, locale)
          const tooltip = [
            copy.parts[meta.part],
            copy.selector.armorShort[meta.armor],
            copy.selector.partPhase[meta.part],
            blockedTip,
          ]
            .filter(Boolean)
            .join(' · ')

          return (
            <button
              key={meta.part}
              type="button"
              aria-pressed={active}
              title={tooltip}
              data-crab-part={meta.part}
              data-crab-blocked={isBlocked ? 'true' : 'false'}
              onClick={() => onChange(meta.part)}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors"
              style={{
                background: active
                  ? isBlocked
                    ? 'var(--danger-soft)'
                    : `color-mix(in srgb, ${armorColor} 16%, var(--bg-surface))`
                  : 'var(--bg-surface-alt)',
                borderColor: active
                  ? isBlocked
                    ? 'var(--danger)'
                    : armorColor
                  : isBlocked
                    ? 'color-mix(in srgb, var(--danger) 30%, var(--border))'
                    : 'var(--border)',
                color: active
                  ? isBlocked
                    ? 'var(--danger)'
                    : armorColor
                  : 'var(--text-primary)',
                opacity: !active && isBlocked ? 0.78 : 1,
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: armorColor }}
                aria-hidden="true"
              />
              <span className="font-medium">{copy.parts[meta.part]}</span>
              <span
                className="text-[9px] opacity-85"
                style={{ color: active ? 'inherit' : armorColor }}
              >
                {copy.selector.armorShort[meta.armor]}
              </span>
              <span className="text-[8.5px] font-mono opacity-70">
                {copy.selector.partPhase[meta.part]}
              </span>
              {isBlocked && (
                <span
                  className="text-[9px] font-bold"
                  style={{ color: 'var(--danger)' }}
                  aria-label={copy.selector.invalidBadge}
                >
                  !
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* 无效窗口 / 不支持时段提示（明确告警，绝不回退） */}
      {blockedMessage && (
        <div
          role="alert"
          className="flex items-start gap-1 rounded px-1.5 py-1 text-[10px] leading-snug"
          style={{
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          <span className="font-bold shrink-0">[{copy.selector.invalidBadge}]</span>
          <span>{blockedMessage}</span>
        </div>
      )}
    </div>
  )
}
