import { useMemo } from 'react'
import type { StudentLane } from '../../types/timeline'
import { useSimulationStore } from '../../stores/useSimulationStore'
import { actionTrackSegments, nsWaitingSegments } from './actionTrackModel'

interface AttackTrackProps {
  lane: StudentLane
  pxPerFrame: number
  totalFrames: number
}

/** 主题感知颜色：深浅色均保持清晰对比度 */
const COLORS: Record<string, string> = {
  EX: 'var(--type-gold)',
  NS: 'var(--type-blue)',
  SS: 'var(--type-purple)',
  CC: 'var(--type-red)',
  AA: 'var(--text-muted)',
  RELOAD: 'var(--accent-2)',
}

interface ActionVisualSpec {
  top: number
  height: number
  fillPct: number
  borderWidth: number
  opacity: number
  zIndex: number
  showLabel: boolean
  fontWeight: number
}

/**
 * 视觉层级：EX/CC 最醒目，NS/SS 比 EX 更窄淡，普攻(AA)与换弹低权重退后。
 */
const VISUAL_SPEC: Record<string, ActionVisualSpec> = {
  EX: { top: 3, height: 14, fillPct: 26, borderWidth: 2, opacity: 1, zIndex: 3, showLabel: true, fontWeight: 600 },
  CC: { top: 3, height: 14, fillPct: 24, borderWidth: 2, opacity: 0.95, zIndex: 3, showLabel: true, fontWeight: 600 },
  NS: { top: 5.5, height: 9, fillPct: 14, borderWidth: 1.5, opacity: 0.78, zIndex: 2, showLabel: true, fontWeight: 500 },
  SS: { top: 5.5, height: 9, fillPct: 14, borderWidth: 1.5, opacity: 0.74, zIndex: 2, showLabel: true, fontWeight: 500 },
  RELOAD: { top: 6.5, height: 7, fillPct: 12, borderWidth: 1, opacity: 0.65, zIndex: 1, showLabel: false, fontWeight: 400 },
  AA: { top: 8, height: 4, fillPct: 10, borderWidth: 1, opacity: 0.38, zIndex: 1, showLabel: false, fontWeight: 400 },
}

const DEFAULT_SPEC: ActionVisualSpec = {
  top: 6,
  height: 8,
  fillPct: 14,
  borderWidth: 1,
  opacity: 0.6,
  zIndex: 1,
  showLabel: false,
  fontWeight: 400,
}

export function AttackTrack({ lane, pxPerFrame, totalFrames }: AttackTrackProps) {
  const result = useSimulationStore(s => s.result)
  const computing = useSimulationStore(s => s.computing)
  // Hide stale output during recomputation: it belongs to previous user facts.
  const visibleResult = computing ? null : result
  const segments = useMemo(() => actionTrackSegments(visibleResult, lane.slotIndex, totalFrames)
    .filter(record => record.studentId === lane.studentId), [visibleResult, lane.slotIndex, lane.studentId, totalFrames])
  const diagnostics = useMemo(() => visibleResult?.schedulingDiagnostics.filter(d => d.studentId === lane.studentId) ?? [], [visibleResult, lane.studentId])
  const waits = useMemo(() => nsWaitingSegments(visibleResult, lane.slotIndex, totalFrames)
    .filter(record => record.studentId === lane.studentId), [visibleResult, lane.slotIndex, lane.studentId, totalFrames])

  return (
    <div className="flex border-b" style={{ height: 20, borderColor: 'var(--border-light)' }}>
      <div
        className="sticky left-0 z-10 shrink-0 w-20 border-r"
        style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
      >
        {lane.student && (
          <details className="relative text-[9px]" style={{ color: 'var(--text-muted)' }}>
            <summary className="cursor-pointer px-1 py-0.5 whitespace-nowrap" title="查看动作轨说明">
              {computing ? '计算中' : '动作'}
            </summary>
            <div
              className="absolute left-0 top-full z-30 w-80 max-h-48 overflow-y-auto rounded border p-2 shadow-lg"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <p>粗实条：EX / 受控 · 细淡条：NS / SS · 极淡底条：普攻 · 虚线：自动 NS 等待区间</p>
              {lane.student.SquadType === 'Main' && <p className="mt-1">普攻以低权重弱化展示（伤害在伤害计算模块中独立统计）。</p>}
              {diagnostics.some(d => d.code === 'NS_AUTOMATION_BLOCKED') && <p className="mt-1">自动 NS 未启用（可在技能面板查看限制原因）。</p>}
              {diagnostics.filter(d => ['NS_TRIGGER_TARGET_UNRESOLVED', 'AUTO_NS_REJECTED', 'AUTO_NS_INTERRUPTED'].includes(d.code))
                .map((diagnostic, index) => <p key={index} className="mt-1" style={{ color: 'var(--danger)' }}>
                  {diagnostic.frame == null ? '' : `F${diagnostic.frame} · `}{diagnostic.message}
                </p>)}
            </div>
          </details>
        )}
      </div>
      <div className="relative flex-1">
        {waits.map(wait => (
          <div
            key={wait.id}
            tabIndex={0}
            className="absolute border-b border-dashed"
            style={{
              left: wait.startFrame * pxPerFrame,
              top: 16,
              height: 3,
              width: Math.max(3, (wait.endFrame - wait.startFrame) * pxPerFrame),
              borderColor: 'var(--type-blue)',
              opacity: 0.78,
            }}
            title={`NS 就绪 F${wait.triggerFrame} · ${wait.reason === 'control' ? '受控延后' : '动作占用延后'} F${wait.startFrame}—F${wait.endFrame} · ${wait.castFrame == null ? '未施放' : `实际施放 F${wait.castFrame}`}`}
          />
        ))}
        {segments.map(record => {
          const color = COLORS[record.actionType] ?? 'var(--text-muted)'
          const spec = VISUAL_SPEC[record.actionType] ?? DEFAULT_SPEC
          const width = (record.endFrame - record.startFrame) * pxPerFrame
          const status = record.status === 'interrupted' ? '中断于 F' + record.interruptedAt : record.status === 'completed' ? '已完成' : '截止帧仍在执行'
          return (
            <div
              key={record.recordId}
              tabIndex={0}
              className="absolute flex items-center overflow-hidden text-[8px] leading-none"
              style={{
                left: record.startFrame * pxPerFrame,
                top: spec.top,
                width: Math.max(width, 3),
                height: spec.height,
                zIndex: spec.zIndex,
                opacity: spec.opacity,
                fontWeight: spec.fontWeight,
                color,
                borderLeft: `${spec.borderWidth}px solid ${color}`,
                background: `color-mix(in srgb, ${color} ${spec.fillPct}%, transparent)`,
                borderRight: record.wasInterrupted ? `2px dashed ${color}` : undefined,
              }}
              title={record.actionType + ' · F' + record.startFrame + '—F' + record.endFrame + ' · ' + status + (record.triggerFrame == null ? '' : ' · 触发就绪 F' + record.triggerFrame) + (record.effectFrame == null ? ' · 无生效记录' : ' · 首次生效 F' + record.effectFrame)}
            >
              {spec.showLabel && width >= (record.actionType === 'EX' ? 14 : 16) && (
                <span className="ml-0.5">{record.actionType}</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
