/**
 * 触发器轨道 (Sub-T3) — SDD §6.2
 *
 * 区分真实常驻 SS、条件 SS、以及实际触发的 SS/NS 节点；
 * 自动 NS 与手动 NS 去重，并区分条件就绪与实际施放。
 */

import { useMemo } from 'react'
import type { StudentLane } from '../../types/timeline'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { buildTriggerTrackModel } from './triggerTrackModel'

interface TriggerTrackProps {
  lane: StudentLane
  pxPerFrame: number
}

const TRACK_HEIGHT = 18

export function TriggerTrack({ lane, pxPerFrame }: TriggerTrackProps) {
  const { student, skills, slotIndex } = lane
  const simulation = useSimulationStore((s) => s.result)
  const computing = useSimulationStore((s) => s.computing)
  const gearLevel = useSquadStore((s) => s.config.slots[slotIndex]?.gearLevel ?? 1)

  const visibleResult = computing ? null : simulation

  const model = useMemo(
    () =>
      buildTriggerTrackModel({
        student,
        slotIndex,
        gearLevel,
        skills,
        simulation: visibleResult,
      }),
    [student, slotIndex, gearLevel, skills, visibleResult],
  )

  if (!student) {
    return (
      <div
        className="flex border-b"
        style={{ height: TRACK_HEIGHT, borderColor: 'var(--border-light)' }}
      />
    )
  }

  return (
    <div
      className="flex border-b"
      style={{
        height: TRACK_HEIGHT,
        borderColor: 'var(--border-light)',
        background: 'color-mix(in srgb, var(--bg-surface) 35%, var(--bg-timeline))',
      }}
    >
      {/* 左侧固定区：轨道标签 + SS 常驻/条件状态 */}
      <div
        className="sticky left-0 z-10 shrink-0 w-20 flex items-center justify-between gap-1 px-1.5 border-r select-none"
        style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
      >
        <span className="text-[9px] whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
          触发
        </span>
        {model.ssMode === 'permanent' && (
          <span
            className="text-[8px] font-semibold px-1 rounded leading-[13px] whitespace-nowrap"
            style={{
              color: 'var(--type-purple)',
              background: 'color-mix(in srgb, var(--type-purple) 14%, transparent)',
              border: '1px solid color-mix(in srgb, var(--type-purple) 40%, transparent)',
            }}
            title={`${model.ssSkillName} · 真实常驻 SS（开场生效并持续至战斗结束）`}
          >
            常驻
          </span>
        )}
        {model.ssMode !== 'permanent' && model.hasConditionalSs && (
          <span
            className="text-[8px] px-1 rounded leading-[13px] whitespace-nowrap"
            style={{
              color: 'var(--text-muted)',
              border: '1px dashed color-mix(in srgb, var(--text-muted) 55%, transparent)',
            }}
            title={`${model.ssSkillName} · 条件触发 SS（仅在条件满足并实际生效时标记；当前实际触发 ${model.actualSsCount} 次）`}
          >
            条件
          </span>
        )}
      </div>

      {/* 右侧时间轴标记区 */}
      <div className="relative flex-1">
        {/* 真实常驻 SS 明确标识 */}
        {model.permanentSs && (
          <div
            tabIndex={0}
            className="absolute top-1/2 -translate-y-1/2 inline-flex items-center gap-0.5 px-1.5 rounded-full text-[8.5px] font-semibold leading-[13px] whitespace-nowrap"
            style={{
              left: 2,
              color: 'var(--type-purple)',
              background: 'color-mix(in srgb, var(--type-purple) 16%, var(--bg-timeline))',
              border: '1px solid color-mix(in srgb, var(--type-purple) 48%, transparent)',
            }}
            title={`${model.permanentSs.skillName} · 开场常驻 SS（∞ 持续至战斗结束${model.permanentSs.stats.length ? ` · ${model.permanentSs.stats.join(', ')}` : ''}）`}
            aria-label={`${model.permanentSs.skillName} 常驻 SS`}
          >
            <span aria-hidden="true">∞</span>
            <span>SS 常驻</span>
          </div>
        )}

        {/* 实际触发与条件就绪标记 */}
        {model.markers.map((marker) => {
          const left = marker.frame * pxPerFrame

          if (marker.skillType === 'SS') {
            return (
              <div
                key={marker.id}
                tabIndex={0}
                className="absolute top-1/2 -translate-y-1/2 rotate-45"
                style={{
                  left: left - 3.5,
                  width: 7,
                  height: 7,
                  background: 'var(--type-purple)',
                  boxShadow: '0 0 0 1px var(--bg-timeline)',
                  opacity: marker.source === 'manual' ? 0.95 : 0.88,
                }}
                title={marker.detail}
                aria-label={marker.detail}
              />
            )
          }

          if (marker.state === 'condition') {
            return (
              <div
                key={marker.id}
                tabIndex={0}
                className="absolute top-1/2 -translate-y-1/2 rounded-full"
                style={{
                  left: left - 3.5,
                  width: 7,
                  height: 7,
                  background: 'var(--bg-timeline)',
                  border: '1.5px dashed var(--type-blue)',
                  opacity: 0.9,
                }}
                title={marker.detail}
                aria-label={marker.detail}
              />
            )
          }

          // 实际触发的 NS（自动 NS 略淡于手动 NS，且已完成去重）
          return (
            <div
              key={marker.id}
              tabIndex={0}
              className="absolute top-1/2 -translate-y-1/2 rounded-full"
              style={{
                left: left - 2.5,
                width: 5,
                height: 9,
                background: marker.source === 'auto' ? 'var(--type-blue)' : 'var(--type-green)',
                boxShadow: '0 0 0 1px var(--bg-timeline)',
                opacity: marker.source === 'auto' ? 0.72 : 0.92,
              }}
              title={marker.detail}
              aria-label={marker.detail}
            />
          )
        })}
      </div>
    </div>
  )
}
