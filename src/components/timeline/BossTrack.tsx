/**
 * Boss 轨道 (T2) — SDD v6.1 + Boss 机制层联动
 *
 * 标识 Boss 战斗全程区间、阶段分段、转场标记与特殊状态条纹：
 * - 未选 Boss → 隐藏
 * - 已选 Boss → 显示阶段底色分段、转场点、特殊状态条纹及手动标定入口
 */

import { useMemo } from 'react'
import { useI18n } from '../../i18n'
import { useThemeStore } from '../../stores/useThemeStore'
import { OIL_CRAB_BOSS_ID } from '../../stores/useOilCrabStore'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { getBossMechanicsI18n } from './bossMechanicsI18n'
import {
  bandPixelMetrics,
  formatFramesToTime,
  getPhaseThemeStyle,
  getSpecialStateThemeStyle,
  getTransitionThemeStyle,
  type BossMechanicsLayerModel,
} from './bossMechanicsModel'
import type { OilCrabTimelineMarker } from './oilCrabTimeline'

interface BossTrackProps {
  totalWidth: number
  totalFrames: number
  /** Boss ID */
  bossId?: number
  /** Boss 名称 (无则隐藏轨道) */
  bossName?: string
  /** Boss 护甲类型 */
  armorType?: string
  /** 当前缩放倍率下的每帧像素 */
  pxPerFrame?: number
  /** 解析后的 Boss 机制背景层模型 */
  mechanicsModel?: BossMechanicsLayerModel | null
  /** 是否显示机制背景层 */
  showMechanics?: boolean
  /** 打开手动标定弹窗 */
  onOpenCalibration?: () => void
  /** Boss 14 油桶蟹轨道标记 */
  oilCrabMarkers?: OilCrabTimelineMarker[]
}

const DEFAULT_TRACK_HEIGHT = 24
const MECHANICS_TRACK_HEIGHT = 32

const ARMOR_COLORS: Record<string, string> = {
  LightArmor: 'rgba(239,68,68,0.08)',
  HeavyArmor: 'rgba(234,179,8,0.08)',
  Unarmed: 'rgba(59,130,246,0.08)',
  ElasticArmor: 'rgba(168,85,247,0.08)',
  CompositeArmor: 'rgba(34,197,94,0.08)',
}

const ARMOR_LABELS: Record<string, string> = {
  LightArmor: '轻装甲',
  HeavyArmor: '重装甲',
  Unarmed: '特殊装甲',
  ElasticArmor: '弹力装甲',
  CompositeArmor: '复合装甲',
}

export function BossTrack({
  totalWidth,
  totalFrames,
  bossId,
  bossName,
  armorType,
  pxPerFrame,
  mechanicsModel,
  showMechanics = true,
  onOpenCalibration,
  oilCrabMarkers,
}: BossTrackProps) {
  const { locale, t } = useI18n()
  const theme = useThemeStore((s) => s.resolved)
  const copy = useMemo(() => getBossMechanicsI18n(locale), [locale])
  const oilCrabCopy = useMemo(() => getOilCrabI18n(locale), [locale])
  const durationSec = useMemo(() => totalFrames / 30, [totalFrames])

  if (!bossName) {
    return null
  }

  const isOilCrab = bossId === OIL_CRAB_BOSS_ID
  const effectivePxPerFrame = pxPerFrame ?? (totalFrames > 0 ? totalWidth / totalFrames : 2)
  const renderMechanics = Boolean(showMechanics && mechanicsModel && mechanicsModel.phases.length > 0)
  const trackHeight = renderMechanics ? MECHANICS_TRACK_HEIGHT : DEFAULT_TRACK_HEIGHT
  const bgColor = armorType ? (ARMOR_COLORS[armorType] ?? 'rgba(107,114,128,0.06)') : 'rgba(107,114,128,0.06)'
  const armorLabel = isOilCrab
    ? oilCrabCopy.dualArmorShort
    : armorType
      ? (t.armor[armorType as keyof typeof t.armor] ?? ARMOR_LABELS[armorType] ?? armorType)
      : ''
  const transitionStyle = getTransitionThemeStyle(theme)

  const uncalibratedCount = mechanicsModel?.uncalibratedPhaseCount ?? 0
  const calibratedCount = mechanicsModel?.calibratedCount ?? 0

  return (
    <div className="flex border-b" style={{ height: trackHeight, borderColor: 'var(--border)' }}>
      {/* 左侧标签 */}
      <div
        className="sticky left-0 z-10 shrink-0 w-20 border-r flex items-center justify-between gap-1 px-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        <span className="text-[10px] font-game tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>
          {t.boss_track.label}
        </span>
        {onOpenCalibration && (
          <button
            type="button"
            onClick={onOpenCalibration}
            title={copy.calibrateBtnTitle}
            aria-label={copy.calibrateBtn}
            className="shrink-0 px-1 py-0.5 rounded text-[9px] font-medium border transition-colors hover:border-[var(--accent)]"
            style={{
              background: uncalibratedCount > 0
                ? 'var(--warn-soft)'
                : calibratedCount > 0
                  ? 'var(--accent-soft)'
                  : 'var(--bg-control)',
              color: uncalibratedCount > 0
                ? 'var(--warn)'
                : calibratedCount > 0
                  ? 'var(--accent)'
                  : 'var(--text-muted)',
              borderColor: 'var(--border)',
            }}
          >
            {copy.calibrateBtn}
          </button>
        )}
      </div>

      {/* 轨道区域 */}
      <div
        className="relative flex-1 overflow-hidden"
        style={{ width: totalWidth, background: renderMechanics ? undefined : bgColor }}
      >
        {/* 阶段分段色条 */}
        {renderMechanics && mechanicsModel ? (
          <>
            {mechanicsModel.phases.map((phase) => {
              const { leftPx, widthPx, labelMode } = bandPixelMetrics(
                phase.startFrame,
                phase.endFrame,
                effectivePxPerFrame,
                2,
              )
              const palette = getPhaseThemeStyle(phase.phaseIndex, theme)
              const badge = copy.phaseBadge(phase.phaseIndex)
              const displayName = phase.name.startsWith(`${badge} `)
                ? phase.name.slice(badge.length + 1)
                : phase.name
              const timeRange = copy.tooltip.phaseRange(
                formatFramesToTime(phase.originalStartFrame),
                formatFramesToTime(phase.originalEndFrame),
              )
              const tooltipParts = [
                `${badge} ${displayName} (${timeRange})`,
                phase.maxHp != null ? `${copy.tooltip.hp}: ${phase.maxHp.toLocaleString()}` : null,
                phase.defense != null ? `${copy.tooltip.def}: ${phase.defense}` : null,
                phase.source === 'manual' ? copy.tooltip.sourceManual : copy.tooltip.sourceData,
                phase.clippedLeft ? copy.tooltip.clippedLeft : null,
                phase.clippedRight ? copy.tooltip.clippedRight : null,
              ].filter(Boolean)

              return (
                <div
                  key={`track-phase-${phase.phaseIndex}-${phase.startFrame}`}
                  title={tooltipParts.join(' · ')}
                  onClick={onOpenCalibration}
                  className={`absolute top-0 bottom-0 flex items-start px-1.5 pt-1 select-none overflow-hidden ${onOpenCalibration ? 'cursor-pointer' : ''}`}
                  style={{
                    left: leftPx,
                    width: widthPx,
                    background: palette.trackBg,
                    borderLeft: phase.phaseIndex > 0 && !phase.clippedLeft
                      ? `1px solid ${palette.border}`
                      : undefined,
                  }}
                >
                  {labelMode !== 'none' && (
                    <div className="flex items-center gap-1 min-w-0 truncate">
                      <span
                        className="text-[9px] font-mono font-semibold px-1 rounded shrink-0 leading-tight"
                        style={{ background: palette.badgeBg, color: palette.badgeText }}
                      >
                        {badge}
                      </span>
                      {labelMode === 'full' && (
                        <span className="text-[10px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                          {displayName}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {/* 转场标记 */}
            {mechanicsModel.transitions.map((trans) => {
              const isSpan = trans.endFrame > trans.startFrame
              const { leftPx, widthPx } = bandPixelMetrics(
                trans.startFrame,
                isSpan ? trans.endFrame : trans.startFrame,
                effectivePxPerFrame,
                2,
              )
              const title = isSpan
                ? `${copy.transitionLabel(trans.fromPhaseIndex, trans.toPhaseIndex)} · ${copy.tooltip.transitionSpan(
                    formatFramesToTime(trans.startFrame),
                    formatFramesToTime(trans.endFrame),
                  )}`
                : `${copy.transitionLabel(trans.fromPhaseIndex, trans.toPhaseIndex)} · ${copy.tooltip.transitionAt(
                    formatFramesToTime(trans.startFrame),
                  )}`

              return (
                <div
                  key={`track-trans-${trans.fromPhaseIndex}-${trans.toPhaseIndex}-${trans.startFrame}`}
                  title={title}
                  onClick={onOpenCalibration}
                  className={`absolute top-0 bottom-0 z-[2] ${onOpenCalibration ? 'cursor-pointer' : ''}`}
                  style={
                    isSpan
                      ? {
                          left: leftPx,
                          width: widthPx,
                          background: transitionStyle.bandBg,
                          borderLeft: trans.clippedLeft ? undefined : `1.5px dashed ${transitionStyle.lineColor}`,
                          borderRight: trans.clippedRight ? undefined : `1.5px dashed ${transitionStyle.lineColor}`,
                        }
                      : {
                          left: leftPx,
                          width: 2,
                          borderLeft: `2px dashed ${transitionStyle.lineColor}`,
                        }
                  }
                >
                  <span
                    className="absolute top-0.5 left-1 text-[8px] font-mono px-1 rounded whitespace-nowrap pointer-events-none"
                    style={{ background: transitionStyle.badgeBg, color: transitionStyle.badgeText }}
                  >
                    ⇄ {formatFramesToTime(trans.startFrame)}
                  </span>
                </div>
              )
            })}

            {/* 特殊状态底部条纹带 */}
            {mechanicsModel.specialStates.map((st) => {
              const { leftPx, widthPx, labelMode } = bandPixelMetrics(
                st.startFrame,
                st.endFrame,
                effectivePxPerFrame,
                3,
              )
              const palette = getSpecialStateThemeStyle(st.kind, theme)
              const borderStyle = st.estimated ? 'dashed' : 'solid'
              const displayLabel = st.estimated ? `[${copy.estimatedTag}] ${st.label}` : st.label
              const title = [
                `${displayLabel} (${copy.stateKind[st.kind]})`,
                `${formatFramesToTime(st.originalStartFrame)} — ${formatFramesToTime(st.originalEndFrame)}`,
                st.note ?? null,
                st.source === 'manual' ? copy.tooltip.sourceManual : copy.tooltip.sourceData,
              ].filter(Boolean).join(' · ')

              return (
                <div
                  key={`track-state-${st.id}`}
                  title={title}
                  onClick={onOpenCalibration}
                  className={`absolute bottom-0 h-[10px] z-[3] flex items-center px-1 overflow-hidden ${onOpenCalibration ? 'cursor-pointer' : ''}`}
                  style={{
                    left: leftPx,
                    width: widthPx,
                    background: palette.stripeBg,
                    borderTop: `1px ${borderStyle} ${palette.border}`,
                    borderLeft: st.clippedLeft ? undefined : `1px ${borderStyle} ${palette.border}`,
                    borderRight: st.clippedRight ? undefined : `1px ${borderStyle} ${palette.border}`,
                  }}
                >
                  {labelMode !== 'none' && (
                    <span
                      className="text-[8px] font-medium leading-none truncate pointer-events-none"
                      style={{ color: palette.chipText }}
                    >
                      {displayLabel}
                    </span>
                  )}
                </div>
              )
            })}

            {/* Boss 14 油桶蟹事件标点（破坏 / 目标切换 / 油桶层数） */}
            {isOilCrab && oilCrabMarkers && oilCrabMarkers.map((marker) => (
              <div
                key={marker.id}
                title={marker.tooltip}
                className="absolute top-0 bottom-0 z-[4] pointer-events-auto"
                style={{
                  left: marker.frame * effectivePxPerFrame,
                  borderLeft: `1.5px solid ${marker.accentColor}`,
                }}
              >
                <span
                  className="absolute top-0.5 left-0.5 text-[8px] font-mono px-1 rounded whitespace-nowrap leading-tight"
                  style={{
                    background: theme === 'light' ? 'rgba(255,255,255,0.92)' : 'rgba(14,25,35,0.92)',
                    color: marker.accentColor,
                    border: `1px solid color-mix(in srgb, ${marker.accentColor} 45%, transparent)`,
                  }}
                >
                  {marker.shortLabel}
                </span>
              </div>
            ))}

            {/* 右侧 Boss 概览角标 */}
            <div
              className="absolute top-1 right-2 z-[4] pointer-events-none flex items-center gap-1.5 text-[9px] px-1.5 py-0.5 rounded"
              style={{
                background: theme === 'light' ? 'rgba(255,255,255,0.78)' : 'rgba(14,25,35,0.78)',
                color: 'var(--text-muted)',
              }}
            >
              <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                {bossName}
              </span>
              <span>
                {armorLabel} · {Math.floor(durationSec / 60)}:{String(Math.floor(durationSec % 60)).padStart(2, '0')}
              </span>
            </div>
          </>
        ) : (
          /* 兜底：无机制层或关闭机制层时的基础全场色条 */
          <div
            className="absolute top-0 h-full flex items-center justify-between px-3 select-none"
            style={{
              left: 0,
              width: totalWidth,
              background: bgColor,
            }}
          >
            <span className="text-[10px] font-medium" style={{ color: 'var(--text-primary)' }}>
              {bossName}
            </span>
            <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
              {armorLabel} · {Math.floor(durationSec / 60)}:{String(Math.floor(durationSec % 60)).padStart(2, '0')}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
