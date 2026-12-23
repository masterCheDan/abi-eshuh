/**
 * Boss 机制时间轴背景层（全轨贯穿）
 *
 * 位于 Timeline 滚动容器内部、左侧 5rem 轨道标签栏之后、TimelineRuler (42px) 之下：
 * - pointer-events-none，不阻断任何拖拽/点击/悬浮交互
 * - z-index 低于左侧 sticky 标签 (z-10)、技能块 (z-20) 与刻度尺 (z-30)
 * - 自动叠加：阶段底色、转场分界/过渡带、特殊状态斜条纹
 * - 适配明/暗主题、时间裁剪与任意缩放倍率
 */

import { useThemeStore } from '../../stores/useThemeStore'
import {
  bandPixelMetrics,
  getPhaseThemeStyle,
  getSpecialStateThemeStyle,
  getTransitionThemeStyle,
  type BossMechanicsLayerModel,
} from './bossMechanicsModel'
import type { OilCrabTimelineMarker } from './oilCrabTimeline'

interface BossMechanicsOverlayProps {
  model: BossMechanicsLayerModel | null
  visible: boolean
  pxPerFrame: number
  totalWidth: number
  /** 可选：伤害统计时间窗口，仅用于视觉弱化窗口外区域 */
  damageSlice?: { startFrame: number; endFrame: number } | null
  /** 可选：Boss 14 油桶蟹事件竖线标记 */
  oilCrabMarkers?: OilCrabTimelineMarker[]
}

const RULER_HEIGHT = 42

export function BossMechanicsOverlay({
  model,
  visible,
  pxPerFrame,
  totalWidth,
  damageSlice,
  oilCrabMarkers,
}: BossMechanicsOverlayProps) {
  const theme = useThemeStore((s) => s.resolved)

  if (!visible || !model || totalWidth <= 0) {
    return null
  }

  const transitionStyle = getTransitionThemeStyle(theme)
  const sliceLeftPx = damageSlice ? Math.max(0, damageSlice.startFrame * pxPerFrame) : null
  const sliceRightPx = damageSlice ? Math.min(totalWidth, damageSlice.endFrame * pxPerFrame) : null

  return (
    <div
      aria-hidden="true"
      data-testid="boss-mechanics-overlay"
      className="absolute bottom-0 pointer-events-none overflow-hidden z-[5]"
      style={{
        top: RULER_HEIGHT,
        left: '5rem',
        width: totalWidth,
      }}
    >
      {/* 1. 阶段底色带 */}
      {model.phases.map((phase) => {
        const { leftPx, widthPx } = bandPixelMetrics(phase.startFrame, phase.endFrame, pxPerFrame, 1)
        const palette = getPhaseThemeStyle(phase.phaseIndex, theme)
        return (
          <div
            key={`phase-${phase.phaseIndex}-${phase.startFrame}`}
            className="absolute top-0 bottom-0"
            style={{
              left: leftPx,
              width: widthPx,
              background: palette.overlayBg,
              borderLeft: phase.phaseIndex > 0 && !phase.clippedLeft
                ? `1px solid ${palette.border}`
                : undefined,
            }}
          />
        )
      })}

      {/* 2. 特殊状态条纹 */}
      {model.specialStates.map((state) => {
        const { leftPx, widthPx } = bandPixelMetrics(state.startFrame, state.endFrame, pxPerFrame, 2)
        const palette = getSpecialStateThemeStyle(state.kind, theme)
        const borderStyle = state.estimated ? 'dashed' : 'solid'
        return (
          <div
            key={`state-${state.id}`}
            className="absolute top-0 bottom-0"
            style={{
              left: leftPx,
              width: widthPx,
              background: palette.stripeBg,
              opacity: state.estimated ? 0.85 : 1,
              borderLeft: state.clippedLeft ? undefined : `1px ${borderStyle} ${palette.border}`,
              borderRight: state.clippedRight ? undefined : `1px ${borderStyle} ${palette.border}`,
            }}
          />
        )
      })}

      {/* 3. 转场竖线 / 过渡斜纹带 */}
      {model.transitions.map((trans) => {
        const isSpan = trans.endFrame > trans.startFrame
        const { leftPx, widthPx } = bandPixelMetrics(
          trans.startFrame,
          isSpan ? trans.endFrame : trans.startFrame,
          pxPerFrame,
          2,
        )
        return (
          <div
            key={`trans-${trans.fromPhaseIndex}-${trans.toPhaseIndex}-${trans.startFrame}`}
            className="absolute top-0 bottom-0"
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
                    width: 0,
                    borderLeft: `2px dashed ${transitionStyle.lineColor}`,
                  }
            }
          />
        )
      })}

      {/* 3.5 油桶蟹破坏 / 目标切换 / 油桶层数参考竖线 */}
      {oilCrabMarkers && oilCrabMarkers.map((marker) => (
        <div
          key={`overlay-${marker.id}`}
          className="absolute top-0 bottom-0"
          style={{
            left: marker.frame * pxPerFrame,
            width: 0,
            borderLeft: `1px dotted ${marker.accentColor}`,
            opacity: marker.kind === 'break' ? 0.55 : 0.35,
          }}
        />
      ))}

      {/* 4. 若启用伤害统计时间窗口，轻度压暗窗口外区域以呼应时间裁剪 */}
      {sliceLeftPx != null && sliceRightPx != null && sliceLeftPx > 0 && (
        <div
          className="absolute top-0 bottom-0 left-0"
          style={{
            width: sliceLeftPx,
            background: theme === 'light' ? 'rgba(15, 23, 42, 0.04)' : 'rgba(2, 6, 23, 0.22)',
          }}
        />
      )}
      {sliceLeftPx != null && sliceRightPx != null && sliceRightPx < totalWidth && (
        <div
          className="absolute top-0 bottom-0"
          style={{
            left: sliceRightPx,
            width: Math.max(0, totalWidth - sliceRightPx),
            background: theme === 'light' ? 'rgba(15, 23, 42, 0.04)' : 'rgba(2, 6, 23, 0.22)',
          }}
        />
      )}
    </div>
  )
}
