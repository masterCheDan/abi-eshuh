import { useEffect, useRef, useState } from 'react'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useI18n } from '../../i18n'
import { exportNaturalLanguage, exportCostBased } from '../../utils/planExport'
import { exportPlanSnapshot } from '../../utils/planTransfer'
import { currentPlanSnapshot } from '../../stores/currentPlan'
import { useBossStore } from '../../stores/useBossStore'
import { OIL_CRAB_BOSS_ID } from '../../stores/useOilCrabStore'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { IconCheck } from '../common/Icons'

interface ExportDialogProps {
  onClose: () => void
}

type ExportMode = 'natural' | 'natural_cost' | 'share'

export function ExportDialog({ onClose }: ExportDialogProps) {
  const { locale, t } = useI18n()
  const oilCrabCopy = getOilCrabI18n(locale)
  const lanes = useTimelineStore((s) => s.lanes)
  const squadSlots = useSquadStore((s) => s.config.slots)
  useSquadStore((s) => s.deckOrder)
  const bossState = useBossStore((s) => s)
  const selectedBossId = bossState.selectedBossId
  useTimelineStore((s) => s.frameLimit)
  useTimelineStore((s) => s.suggestions)
  const overlayRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<ExportMode>('natural')
  const [copied, setCopied] = useState(false)

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) onClose()
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const output = (() => {
    try {
      if (mode === 'natural') return { text: exportNaturalLanguage(lanes) }
      if (mode === 'natural_cost') return { text: exportCostBased(lanes, 'normal', squadSlots) }
      return { text: exportPlanSnapshot(currentPlanSnapshot()).code }
    } catch (error) {
      return { text: '', error: error instanceof Error ? error.message : '导出失败' }
    }
  })()
  const text = output.text

  const handleCopy = () => {
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleDownload = () => {
    if (!text) return
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = mode === 'natural_cost' ? 'plan-cost.txt' : mode === 'natural' ? 'plan.txt' : 'plan-share.txt'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div
      ref={overlayRef}
      onClick={handleOverlayClick}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    >
      <div
        className="rounded-xl border shadow-2xl w-[min(540px,94vw)] max-h-[82vh] flex flex-col"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t.timeline.export}</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded-md border flex items-center justify-center text-xs transition-colors"
            style={{ background: 'var(--bg-control)', color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
          >
            ✕
          </button>
        </div>

        {mode === 'share' && (
          <div className="px-4 pt-2.5 space-y-1">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              包含编队养成、自动 NS 调度与伤害计算参数（旧版客户端导入时将忽略扩展字段）。
            </p>
            {selectedBossId === OIL_CRAB_BOSS_ID && (
              <p className="text-[11px] font-medium" style={{ color: 'var(--warn)' }}>
                {oilCrabCopy.shareCodeNotice}
              </p>
            )}
          </div>
        )}
        {output.error && (
          <p role="alert" className="mx-4 mt-2.5 px-3 py-2 rounded-lg text-xs" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
            {output.error}
          </p>
        )}

        <div className="flex flex-col flex-1 min-h-0 p-4">
          <div className="flex items-center gap-2 mb-3 text-xs flex-wrap">
            <span style={{ color: 'var(--text-muted)' }}>{t.timeline.export}:</span>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as ExportMode)
                setCopied(false)
              }}
              className="rounded-md px-2.5 py-1 border"
              style={{ background: 'var(--bg-control)', color: 'var(--text-primary)', borderColor: 'var(--border)' }}
            >
              <option value="natural">{t.timeline.export_natural}</option>
              <option value="natural_cost">{t.timeline.export_cost}</option>
              <option value="share">{t.timeline.export_share}</option>
            </select>
            <div className="flex-1" />
            <button
              type="button"
              onClick={handleCopy}
              disabled={!text}
              className="ba-icon-btn"
              data-active={copied}
            >
              {copied && <IconCheck size={12} />}
              {copied ? t.timeline.export_copied : t.timeline.export_copy}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!text}
              className="ba-icon-btn"
            >
              {t.timeline.export_download}
            </button>
          </div>

          <pre
            className="flex-1 min-h-0 overflow-y-auto rounded-lg border p-3 text-xs font-mono leading-relaxed whitespace-pre-wrap break-all"
            style={{ background: 'var(--bg-app)', color: 'var(--text-primary)', borderColor: 'var(--border-light)' }}
          >
            {text}
          </pre>
        </div>
      </div>
    </div>
  )
}
