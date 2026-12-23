import { useState } from 'react'
import type { StudentLane, NsSuggestion } from '../../types/timeline'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { SkillEventEditor } from './SkillEventEditor'

export function NsSuggestionTrack({ lane, pxPerFrame }: { lane: StudentLane; pxPerFrame: number }) {
  const suggestions = useTimelineStore(s => s.suggestions)
  const lanes = useTimelineStore(s => s.lanes)
  const [editing, setEditing] = useState<NsSuggestion | null>(null)
  const selected = suggestions.filter(s => s.slotIndex === lane.slotIndex && s.block.studentId === lane.studentId)
  if (!selected.length) return null
  return <div className="flex h-8 border-b" style={{ borderColor: 'var(--border)' }} aria-label="NS 参考节点">
    <button className="sticky left-0 z-10 w-20 shrink-0 border-r text-[10px]" style={{ background: 'var(--bg-surface)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }} title="清除本行全部未确认的 NS 参考节点" onClick={() => useTimelineStore.getState().replaceSuggestions(suggestions.filter(s => s.slotIndex !== lane.slotIndex))}>清除参考</button>
    <div className="relative flex-1">
      {selected.map(s => <button key={s.id} className="absolute top-1 whitespace-nowrap border border-dashed rounded px-2 py-0.5 text-xs" style={{ left: s.block.startFrame * pxPerFrame, color: 'var(--text-primary)', background: 'var(--bg-surface)', borderColor: 'var(--warn)' }} title={`F${s.block.startFrame} · ${s.block.name} · 点击编辑并确认为手动事件`} onClick={() => setEditing(s)}>NS 参考</button>)}
    </div>
    {editing && <SkillEventEditor lanes={lanes} skill={editing.block} onClose={() => setEditing(null)} onSave={patch => { useTimelineStore.getState().confirmSuggestion(editing.id, patch); setEditing(null) }} />}
  </div>
}
