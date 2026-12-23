interface TimelineRulerProps {
  totalFrames: number
  pxPerFrame: number
  /** 可选：伤害估算开启时间轴截取时的高亮窗口 */
  damageSlice?: { startFrame: number; endFrame: number } | null
}

const MAIN_TICK_INTERVAL = 150 // 5秒 @ 30fps
const SUB_TICK_INTERVAL = 30   // 1秒 @ 30fps

export function TimelineRuler({ totalFrames, pxPerFrame, damageSlice }: TimelineRulerProps) {
  const ticks: { frame: number; isMain: boolean }[] = []

  for (let f = 0; f <= totalFrames; f += SUB_TICK_INTERVAL) {
    ticks.push({ frame: f, isMain: f % MAIN_TICK_INTERVAL === 0 })
  }

  const sliceStart = damageSlice ? Math.max(0, Math.min(totalFrames, damageSlice.startFrame)) : null
  const sliceEnd = damageSlice ? Math.max(0, Math.min(totalFrames, damageSlice.endFrame)) : null

  return (
    <div
      className="timeline-ruler sticky top-0 z-30 flex shrink-0 border-b"
      style={{ height: 42, background: 'var(--bg-surface-alt)', borderColor: 'var(--border)' }}
    >
      {/* 与左侧标签等宽的占位 */}
      <div className="sticky left-0 z-10 w-20 shrink-0 border-r flex items-center justify-center text-[10px]" style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-muted)' }}>m:ss</div>

      {/* 刻度尺区域 */}
      <div style={{ width: totalFrames * pxPerFrame, position: 'relative', height: '100%' }}>
        {sliceStart != null && sliceEnd != null && (
          <div
            aria-label="伤害统计时间窗口"
            title={`伤害统计窗口：${sliceStart}F — ${sliceEnd}F`}
            className="absolute top-0 bottom-0 pointer-events-none"
            style={{
              left: sliceStart * pxPerFrame,
              width: Math.max(2, (sliceEnd - sliceStart) * pxPerFrame),
              background: 'color-mix(in srgb, var(--accent) 22%, transparent)',
              borderLeft: '2px solid var(--accent)',
              borderRight: '2px solid var(--accent)',
            }}
          />
        )}
        {ticks.map(({ frame, isMain }) => {
          const x = frame * pxPerFrame
          const seconds = Math.floor(frame / 30)
          const secs = seconds % 60
          const mins = Math.floor(seconds / 60)
          return (
            <div key={frame} className="absolute top-0" style={{ left: x }}>
              <div
                style={{ width: 1, height: 42, background: isMain ? 'var(--border)' : 'var(--grid-line)' }}
              />
              {isMain && (
                <span className="absolute text-[11px] font-semibold text-gray-300 select-none whitespace-nowrap left-2 top-3">
                  {mins}:{String(secs).padStart(2, '0')}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
