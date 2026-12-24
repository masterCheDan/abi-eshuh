/**
 * Boss 14（油桶蟹 / Drumbarka）精致紧凑机制校准面板
 *
 * - 支持 zh / en / ja 三语与明/暗主题
 * - 双装甲标识（特殊甲：蟹腹/左螯/右螯；轻甲：损坏的船体/钢铁蟹螯）
 * - P2 与转场复用既有 Boss 机制校准
 * - 可编辑左螯/右螯/损坏的船体破坏、左螯/右螯/钢铁蟹螯/起重机虚弱窗口、目标切换（按帧/动作/学生）、油桶移除层数
 * - 控制面板仅作刺击期间人工机制说明
 */

import { useMemo, useState } from 'react'
import { OIL_CRAB_PART_ARMOR, oilCrabDrumMaxStacks, type CrabPart } from '../../domain/oilCrab'
import { useI18n } from '../../i18n'
import { useSquadStore } from '../../stores/useSquadStore'
import {
  getOilCrabConsistencyWarnings,
  isOilCrabConfigEmpty,
  OIL_CRAB_MIN_DRUM_STACKS,
  useOilCrabStore,
  type OilCrabActionScope,
  type OilCrabBreakPart,
  type OilCrabWindowKind,
} from '../../stores/useOilCrabStore'
import {
  resetOilCrabDifficultySynced,
  setOilCrabPhaseTimingSynced,
} from '../../stores/phaseTransitions'
import { formatFramesToTime } from '../timeline/bossMechanicsModel'
import { TimePointInput } from '../common/TimePointInput'
import { getCrabPartArmor, getOilCrabI18n } from './oilCrabI18n'

type PanelTab = 'phase' | 'windows' | 'targets' | 'drums'

const ALL_PARTS: ReadonlyArray<CrabPart> = ['belly', 'left', 'right', 'ship', 'steel']
const BREAK_PARTS: ReadonlyArray<OilCrabBreakPart> = ['left', 'right', 'ship']
const WINDOW_KINDS: ReadonlyArray<OilCrabWindowKind> = ['left', 'right', 'steel', 'groggy']
const ACTION_SCOPES: ReadonlyArray<OilCrabActionScope> = ['all', 'EX', 'NS', 'AA']

function armorColor(armor: 'Unarmed' | 'LightArmor'): string {
  return armor === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
}

interface OilCrabPanelProps {
  difficulty: number
  totalFrames: number
}

export function OilCrabPanel({ difficulty, totalFrames }: OilCrabPanelProps) {
  const { locale } = useI18n()
  const copy = useMemo(() => getOilCrabI18n(locale), [locale])

  const revision = useOilCrabStore((s) => s.revision)
  const byDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getConfig = useOilCrabStore((s) => s.getConfig)
  const setBrokenPart = useOilCrabStore((s) => s.setBrokenPart)
  const addWindow = useOilCrabStore((s) => s.addWindow)
  const removeWindow = useOilCrabStore((s) => s.removeWindow)
  const upsertTarget = useOilCrabStore((s) => s.upsertTarget)
  const removeTarget = useOilCrabStore((s) => s.removeTarget)
  const upsertDrum = useOilCrabStore((s) => s.upsertDrum)
  const removeDrum = useOilCrabStore((s) => s.removeDrum)

  const slots = useSquadStore((s) => s.config.slots)
  const occupiedStudents = useMemo(
    () => slots.map((slot) => slot.student).filter((st): st is NonNullable<typeof st> => st != null),
    [slots],
  )
  const studentNameMap = useMemo(
    () => new Map(occupiedStudents.map((st) => [st.Id, st.Name])),
    [occupiedStudents],
  )

  const config = useMemo(() => {
    void revision
    void byDifficulty
    return getConfig(difficulty)
  }, [difficulty, revision, byDifficulty, getConfig])

  const [tab, setTab] = useState<PanelTab>('phase')

  // Phase / Transition draft (undefined = follow synced config, null = cleared)
  const [transDraft, setTransDraft] = useState<number | null | undefined>(undefined)
  const [p2Draft, setP2Draft] = useState<number | null | undefined>(undefined)
  const [phaseError, setPhaseError] = useState<string | null>(null)

  const transValue = transDraft !== undefined ? transDraft : (config.transitionStart ?? null)
  const p2Value = p2Draft !== undefined ? p2Draft : (config.p2Frame ?? null)

  // Break drafts (key absent = follow synced config)
  const [breakDrafts, setBreakDrafts] = useState<Partial<Record<OilCrabBreakPart, number | null>>>({})
  const getBreakValue = (part: OilCrabBreakPart): number | null =>
    part in breakDrafts ? (breakDrafts[part] ?? null) : (config.broken?.[part] ?? null)

  // Windows form
  const [winKind, setWinKind] = useState<OilCrabWindowKind>('left')
  const [winStart, setWinStart] = useState<number | null>(null)
  const [winEnd, setWinEnd] = useState<number | null>(null)
  const [winError, setWinError] = useState<string | null>(null)

  // Targets form (default target: belly)
  const [targetFrame, setTargetFrame] = useState<number | null>(null)
  const [targetPart, setTargetPart] = useState<CrabPart>('belly')
  const [targetAction, setTargetAction] = useState<OilCrabActionScope>('all')
  const [targetStudentId, setTargetStudentId] = useState<string>('')
  const [editingTargetIdx, setEditingTargetIdx] = useState<number | null>(null)
  const [targetError, setTargetError] = useState<string | null>(null)

  // Drums form
  const [drumFrame, setDrumFrame] = useState<number | null>(null)
  const [drumStacksText, setDrumStacksText] = useState('1')
  const [editingDrumIdx, setEditingDrumIdx] = useState<number | null>(null)
  const [drumError, setDrumError] = useState<string | null>(null)

  const handleApplyPhase = () => {
    const transFrame = transValue ?? undefined
    const p2Frame = p2Value ?? undefined
    if (transFrame == null && p2Frame == null) {
      setOilCrabPhaseTimingSynced(difficulty, undefined, undefined)
      setTransDraft(undefined)
      setP2Draft(undefined)
      setPhaseError(null)
      return
    }
    if (
      (transFrame != null && transFrame > totalFrames) ||
      (p2Frame != null && p2Frame > totalFrames)
    ) {
      setPhaseError(copy.phaseSection.invalidTime)
      return
    }
    if (transFrame != null && p2Frame != null && p2Frame <= transFrame) {
      setPhaseError(copy.phaseSection.invalidOrder)
      return
    }
    setPhaseError(null)
    setOilCrabPhaseTimingSynced(difficulty, p2Frame, transFrame)
    setTransDraft(undefined)
    setP2Draft(undefined)
  }

  const handleApplyBreak = (part: OilCrabBreakPart, overrideFrame?: number | null) => {
    const frame = overrideFrame !== undefined ? overrideFrame : getBreakValue(part)
    if (frame == null) {
      setBrokenPart(difficulty, part, undefined)
      setBreakDrafts((prev) => {
        const next = { ...prev }
        delete next[part]
        return next
      })
      return
    }
    setBrokenPart(difficulty, part, Math.min(totalFrames, frame))
    setBreakDrafts((prev) => {
      const next = { ...prev }
      delete next[part]
      return next
    })
  }

  const handleAddWindow = () => {
    const start = winStart
    const end = winEnd
    if (start == null || end == null || end <= start || end > totalFrames) {
      setWinError(copy.windowsSection.invalidRange)
      return
    }
    setWinError(null)
    addWindow(difficulty, { kind: winKind, start, end })
    setWinStart(null)
    setWinEnd(null)
  }

  const handleSubmitTarget = (overrideFrame?: number | null) => {
    const frame = overrideFrame !== undefined ? overrideFrame : targetFrame
    if (frame == null || frame > totalFrames) {
      setTargetError(copy.phaseSection.invalidTime)
      return
    }
    setTargetError(null)
    const sid = targetStudentId ? Number(targetStudentId) : undefined
    upsertTarget(
      difficulty,
      {
        frame,
        part: targetPart,
        action: targetAction,
        ...(sid && sid > 0 ? { studentId: sid } : {}),
      },
      editingTargetIdx ?? undefined,
    )
    setTargetFrame(null)
    setEditingTargetIdx(null)
  }

  const maxDrumStacks = oilCrabDrumMaxStacks(difficulty)

  const handleSubmitDrum = (overrideFrame?: number | null) => {
    const frame = overrideFrame !== undefined ? overrideFrame : drumFrame
    if (frame == null || frame > totalFrames) {
      setDrumError(copy.phaseSection.invalidTime)
      return
    }
    const stacks = Number(drumStacksText.trim())
    if (!Number.isInteger(stacks) || stacks < OIL_CRAB_MIN_DRUM_STACKS || stacks > maxDrumStacks) {
      setDrumError(`${copy.drumsSection.invalidStacks} (1..${maxDrumStacks})`)
      return
    }
    const duplicateExists = (config.drums ?? []).some(
      (item, idx) => item.frame === frame && idx !== editingDrumIdx,
    )
    if (duplicateExists) {
      setDrumError(copy.drumsSection.duplicateFrame)
      return
    }
    setDrumError(null)
    upsertDrum(difficulty, { frame, stacks }, editingDrumIdx ?? undefined)
    setDrumFrame(null)
    setDrumStacksText('1')
    setEditingDrumIdx(null)
  }

  const consistencyWarnings = useMemo(() => getOilCrabConsistencyWarnings(config), [config])
  const hasConfig = !isOilCrabConfigEmpty(config)
  const windowsCount = config.windows?.length ?? 0
  const targetsCount = config.targets?.length ?? 0
  const drumsCount = config.drums?.length ?? 0

  return (
    <div
      className="rounded-lg border p-2.5 space-y-2.5"
      style={{
        background: 'var(--bg-surface-alt)',
        borderColor: 'var(--border)',
      }}
    >
      {/* Header + Dual Armor Badges */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold tracking-wide" style={{ color: 'var(--text-primary)' }}>
            {copy.panelTitle}
          </span>
        </div>
        {hasConfig && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm(copy.resetConfirm)) resetOilCrabDifficultySynced(difficulty)
            }}
            className="text-[10px] px-1.5 py-0.5 rounded border hover:opacity-85"
            style={{
              borderColor: 'var(--border)',
              color: 'var(--danger)',
              background: 'var(--bg-control)',
            }}
          >
            {copy.resetBtn}
          </button>
        )}
      </div>

      {/* Dual Armor Pill Row */}
      <div className="flex flex-wrap gap-1.5 text-[10px]">
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium"
          style={{
            color: 'var(--type-blue)',
            borderColor: 'color-mix(in srgb, var(--type-blue) 40%, var(--border))',
            background: 'color-mix(in srgb, var(--type-blue) 12%, transparent)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--type-blue)' }} />
          {copy.armorUnarmedParts}
        </span>
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium"
          style={{
            color: 'var(--type-red)',
            borderColor: 'color-mix(in srgb, var(--type-red) 40%, var(--border))',
            background: 'color-mix(in srgb, var(--type-red) 12%, transparent)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--type-red)' }} />
          {copy.armorLightParts}
        </span>
      </div>

      {/* Defense Reference & Independent Local Calibration Notice */}
      <div className="space-y-0.5 text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
        <p className="font-mono" style={{ color: 'var(--text-secondary)' }}>{copy.defenseSummary}</p>
        <p>{copy.localOnlyNotice}</p>
      </div>

      {/* Consistency Warnings (P1 break crossing transition / P2 crane groggy mismatch) */}
      {consistencyWarnings.length > 0 && (
        <div
          role="alert"
          className="rounded border px-2 py-1.5 space-y-0.5 text-[10px] leading-snug"
          style={{
            background: 'var(--danger-soft)',
            borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--border))',
            color: 'var(--danger)',
          }}
        >
          <div className="font-semibold">{copy.warnings.title}</div>
          {consistencyWarnings.map((w, idx) => (
            <div key={`${w.code}-${idx}`}>
              •{' '}
              {w.code === 'break_after_transition'
                ? copy.warnings.breakAfterTransition(copy.parts[w.part], w.frame, w.p1End)
                : w.code === 'groggy_without_p2'
                  ? copy.warnings.groggyWithoutP2(w.start, w.end)
                  : copy.warnings.groggyBeforeP2(w.start, w.end, w.p2Frame)}
            </div>
          ))}
        </div>
      )}

      {/* Compact 4-Tab Segmented Switcher */}
      <div className="ba-segmented w-full" role="tablist" aria-label={copy.panelTitle}>
        {([
          ['phase', copy.tabs.phase, null],
          ['windows', copy.tabs.windows, windowsCount || null],
          ['targets', copy.tabs.targets, targetsCount || null],
          ['drums', copy.tabs.drums, drumsCount || null],
        ] as const).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            data-active={tab === key}
            onClick={() => setTab(key)}
            className="ba-segmented-item flex-1 py-1 px-1 text-[10px] whitespace-nowrap"
          >
            <span>{label}</span>
            {count != null && (
              <span
                className="ml-1 text-[9px] font-mono px-1 rounded-full"
                style={{
                  background: tab === key ? 'var(--bg-surface)' : 'var(--bg-control)',
                  color: tab === key ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: Phase / Transition + Part Breaks + Control Panel Note */}
      {tab === 'phase' && (
        <div className="space-y-2.5">
          {/* P2 & Transition */}
          <div className="rounded border p-2 space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <div className="text-[10px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              {copy.phaseSection.title}
            </div>
            <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {copy.phaseSection.reusedHint}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.phaseSection.transitionStart}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={transValue}
                  onChange={(f) => { setTransDraft(f); setPhaseError(null) }}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.phaseSection.transitionStart}
                  dataTestId="oil-crab-trans-start-time"
                />
              </div>
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.phaseSection.p2Start}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={p2Value}
                  onChange={(f) => { setP2Draft(f); setPhaseError(null) }}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.phaseSection.p2Start}
                  dataTestId="oil-crab-p2-time"
                />
              </div>
            </div>
            {phaseError && (
              <p className="text-[10px]" style={{ color: 'var(--danger)' }}>{phaseError}</p>
            )}
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-mono" style={{ color: 'var(--text-muted)' }}>
                {config.p2Frame != null
                  ? `${config.transitionStart != null ? `${config.transitionStart}F → ` : ''}${config.p2Frame}F`
                  : 'P1'}
              </span>
              <div className="flex items-center gap-1">
                {(config.p2Frame != null || config.transitionStart != null) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOilCrabPhaseTimingSynced(difficulty, undefined, undefined)
                      setTransDraft(undefined)
                      setP2Draft(undefined)
                      setPhaseError(null)
                    }}
                    className="ba-layer-pill text-[10px]"
                  >
                    {copy.phaseSection.clear}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleApplyPhase}
                  className="ba-layer-pill text-[10px]"
                  data-active="true"
                >
                  {copy.phaseSection.apply}
                </button>
              </div>
            </div>
          </div>

          {/* Part Breaks (Left / Right / Ship) */}
          <div className="rounded border p-2 space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <div className="text-[10px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              {copy.breakSection.title}
            </div>
            <div className="space-y-1.5">
              {BREAK_PARTS.map((part) => {
                const current = config.broken?.[part]
                return (
                  <div key={part} className="flex items-center justify-between gap-1.5 text-[11px] flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: armorColor(OIL_CRAB_PART_ARMOR[part]) }}
                      />
                      <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        {copy.parts[part]}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 ml-auto">
                      <TimePointInput
                        layout="narrow"
                        size="xs"
                        value={getBreakValue(part)}
                        onChange={(f) => setBreakDrafts((prev) => ({ ...prev, [part]: f }))}
                        onEnter={(f) => handleApplyBreak(part, f)}
                        allowEmpty
                        minFrame={0}
                        ariaLabelPrefix={`${copy.parts[part]} ${copy.breakSection.title}`}
                        dataTestId={`oil-crab-break-${part}-time`}
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyBreak(part)}
                        className="px-1.5 py-0.5 rounded border text-[10px]"
                        style={{ background: 'var(--bg-control)', borderColor: 'var(--border)', color: 'var(--accent)' }}
                      >
                        {copy.phaseSection.apply}
                      </button>
                      {current != null && (
                        <button
                          type="button"
                          onClick={() => {
                            setBrokenPart(difficulty, part, undefined)
                            setBreakDrafts((prev) => {
                              const next = { ...prev }
                              delete next[part]
                              return next
                            })
                          }}
                          className="px-1 py-0.5 rounded text-[10px]"
                          style={{ color: 'var(--danger)' }}
                          aria-label={`${copy.phaseSection.clear} ${copy.parts[part]}`}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Control Panel Manual Cue (Informational only) */}
          <div
            className="rounded border px-2 py-1.5 text-[10px] leading-relaxed"
            style={{
              background: 'color-mix(in srgb, var(--warn) 8%, var(--bg-surface))',
              borderColor: 'color-mix(in srgb, var(--warn) 32%, var(--border))',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="font-semibold" style={{ color: 'var(--warn)' }}>
              {copy.controlPanelNote.title}
            </div>
            <div>{copy.controlPanelNote.body}</div>
          </div>
        </div>
      )}

      {/* TAB 2: Claw / Steel / Crane Groggy Windows */}
      {tab === 'windows' && (
        <div className="space-y-2">
          <p className="text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
            {copy.windowsSection.hint}
          </p>
          <div className="rounded border p-2 space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
              <span>{copy.windowsSection.kind}</span>
              <select
                value={winKind}
                onChange={(e) => setWinKind(e.target.value as OilCrabWindowKind)}
                className="px-1.5 py-1 rounded border text-[11px]"
                style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              >
                {WINDOW_KINDS.map((k) => (
                  <option key={k} value={k}>{copy.windowKinds[k]}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.windowsSection.start}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={winStart}
                  onChange={(f) => { setWinStart(f); setWinError(null) }}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.windowsSection.start}
                  dataTestId="oil-crab-win-start-time"
                />
              </div>
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.windowsSection.end}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={winEnd}
                  onChange={(f) => { setWinEnd(f); setWinError(null) }}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.windowsSection.end}
                  dataTestId="oil-crab-win-end-time"
                />
              </div>
            </div>
            {winError && <p className="text-[10px]" style={{ color: 'var(--danger)' }}>{winError}</p>}
            <div className="flex justify-end">
              <button type="button" onClick={handleAddWindow} className="ba-layer-pill text-[10px]" data-active="true">
                + {copy.windowsSection.add}
              </button>
            </div>
          </div>

          {windowsCount === 0 ? (
            <p className="text-[10px] text-center py-1" style={{ color: 'var(--text-muted)' }}>
              {copy.windowsSection.empty}
            </p>
          ) : (
            <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
              {(config.windows ?? []).map((win, idx) => {
                const badgeColor = win.kind === 'groggy'
                  ? 'var(--ok)'
                  : armorColor(OIL_CRAB_PART_ARMOR[win.kind])
                return (
                  <div
                    key={`${win.kind}-${win.start}-${win.end}-${idx}`}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded border text-[11px]"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                  >
                    <span
                      className="text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0"
                      style={{
                        color: badgeColor,
                        background: `color-mix(in srgb, ${badgeColor} 14%, transparent)`,
                      }}
                    >
                      {copy.windowKinds[win.kind]}
                    </span>
                    <span className="font-mono text-[10px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      [{formatFramesToTime(win.start)}, {formatFramesToTime(win.end)}) ({win.start}–{win.end}F)
                    </span>
                    <button
                      type="button"
                      onClick={() => removeWindow(difficulty, idx)}
                      className="text-[10px] px-1 hover:opacity-80"
                      style={{ color: 'var(--danger)' }}
                      aria-label="Remove window"
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Editable Target Switches */}
      {tab === 'targets' && (
        <div className="space-y-2">
          <p className="text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
            {copy.targetsSection.hint}
          </p>

          <div className="rounded border p-2 space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.targetsSection.frame}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={targetFrame}
                  onChange={(f) => { setTargetFrame(f); setTargetError(null) }}
                  onEnter={(f) => handleSubmitTarget(f)}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.targetsSection.frame}
                  dataTestId="oil-crab-target-time"
                />
              </div>
              <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.targetsSection.part}</span>
                <select
                  value={targetPart}
                  onChange={(e) => setTargetPart(e.target.value as CrabPart)}
                  className="px-1.5 py-1 rounded border text-[11px]"
                  style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                >
                  {ALL_PARTS.map((p) => (
                    <option key={p} value={p}>{copy.parts[p]}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.targetsSection.action}</span>
                <select
                  value={targetAction}
                  onChange={(e) => setTargetAction(e.target.value as OilCrabActionScope)}
                  className="px-1.5 py-1 rounded border text-[11px]"
                  style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                >
                  {ACTION_SCOPES.map((a) => (
                    <option key={a} value={a}>{copy.actions[a]}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.targetsSection.student}</span>
                <select
                  value={targetStudentId}
                  onChange={(e) => setTargetStudentId(e.target.value)}
                  className="px-1.5 py-1 rounded border text-[11px]"
                  style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                >
                  <option value="">{copy.targetsSection.allStudents}</option>
                  {occupiedStudents.map((st) => (
                    <option key={st.Id} value={String(st.Id)}>{st.Name}</option>
                  ))}
                </select>
              </label>
            </div>
            {targetError && <p className="text-[10px]" style={{ color: 'var(--danger)' }}>{targetError}</p>}
            <div className="flex justify-end gap-1.5">
              {editingTargetIdx !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTargetIdx(null)
                    setTargetFrame(null)
                  }}
                  className="ba-layer-pill text-[10px]"
                >
                  {copy.targetsSection.cancel}
                </button>
              )}
              <button type="button" onClick={() => handleSubmitTarget()} className="ba-layer-pill text-[10px]" data-active="true">
                {editingTargetIdx !== null ? copy.targetsSection.update : `+ ${copy.targetsSection.add}`}
              </button>
            </div>
          </div>

          {targetsCount === 0 ? (
            <p className="text-[10px] text-center py-1" style={{ color: 'var(--text-muted)' }}>
              {copy.targetsSection.empty}
            </p>
          ) : (
            <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
              {(config.targets ?? []).map((rule, idx) => {
                const col = armorColor(getCrabPartArmor(rule.part))
                const studentLabel = rule.studentId
                  ? (studentNameMap.get(rule.studentId) ?? `#${rule.studentId}`)
                  : copy.targetsSection.allStudents
                return (
                  <div
                    key={`${rule.frame}-${rule.part}-${rule.action}-${rule.studentId ?? 'all'}-${idx}`}
                    className="flex items-center justify-between gap-1.5 px-2 py-1 rounded border text-[10px]"
                    style={{
                      background: editingTargetIdx === idx ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      borderColor: editingTargetIdx === idx ? 'var(--accent)' : 'var(--border)',
                    }}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="font-mono font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        {formatFramesToTime(rule.frame)}
                      </span>
                      <span
                        className="px-1 py-px rounded font-medium"
                        style={{ color: col, background: `color-mix(in srgb, ${col} 14%, transparent)` }}
                      >
                        {copy.parts[rule.part]}
                      </span>
                      <span className="px-1 py-px rounded font-mono" style={{ background: 'var(--bg-control)', color: 'var(--text-secondary)' }}>
                        {copy.actions[rule.action]}
                      </span>
                      <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                        {studentLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTargetIdx(idx)
                          setTargetFrame(rule.frame)
                          setTargetPart(rule.part)
                          setTargetAction(rule.action)
                          setTargetStudentId(rule.studentId ? String(rule.studentId) : '')
                        }}
                        className="px-1 py-0.5 rounded hover:opacity-80"
                        style={{ color: 'var(--accent)' }}
                      >
                        {copy.targetsSection.edit}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingTargetIdx === idx) setEditingTargetIdx(null)
                          removeTarget(difficulty, idx)
                        }}
                        className="px-1 py-0.5 rounded hover:opacity-80"
                        style={{ color: 'var(--danger)' }}
                        aria-label="Remove target switch"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Drum Removal Stacks */}
      {tab === 'drums' && (
        <div className="space-y-2">
          <p className="text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
            {copy.drumsSection.hint}
          </p>

          <div className="rounded border p-2 space-y-1.5" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.drumsSection.frame}</span>
                <TimePointInput
                  layout="narrow"
                  size="xs"
                  value={drumFrame}
                  onChange={(f) => { setDrumFrame(f); setDrumError(null) }}
                  onEnter={(f) => handleSubmitDrum(f)}
                  allowEmpty
                  minFrame={0}
                  ariaLabelPrefix={copy.drumsSection.frame}
                  dataTestId="oil-crab-drum-time"
                />
              </div>
              <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>{copy.drumsSection.stacks}</span>
                <input
                  type="number"
                  min={OIL_CRAB_MIN_DRUM_STACKS}
                  max={maxDrumStacks}
                  step={1}
                  value={drumStacksText}
                  onChange={(e) => setDrumStacksText(e.target.value)}
                  className="px-1.5 py-1 rounded border text-[11px] font-mono"
                  style={{ background: 'var(--bg-surface-alt)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                />
              </label>
            </div>
            {drumError && <p className="text-[10px]" style={{ color: 'var(--danger)' }}>{drumError}</p>}
            <div className="flex justify-end gap-1.5">
              {editingDrumIdx !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingDrumIdx(null)
                    setDrumFrame(null)
                    setDrumStacksText('1')
                  }}
                  className="ba-layer-pill text-[10px]"
                >
                  {copy.drumsSection.cancel}
                </button>
              )}
              <button type="button" onClick={() => handleSubmitDrum()} className="ba-layer-pill text-[10px]" data-active="true">
                {editingDrumIdx !== null ? copy.drumsSection.update : `+ ${copy.drumsSection.add}`}
              </button>
            </div>
          </div>

          {drumsCount === 0 ? (
            <p className="text-[10px] text-center py-1" style={{ color: 'var(--text-muted)' }}>
              {copy.drumsSection.empty}
            </p>
          ) : (
            <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
              {(config.drums ?? []).map((entry, idx) => (
                <div
                  key={`${entry.frame}-${entry.stacks}-${idx}`}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded border text-[10px]"
                  style={{
                    background: editingDrumIdx === idx ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: editingDrumIdx === idx ? 'var(--accent)' : 'var(--border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {formatFramesToTime(entry.frame)} ({entry.frame}F)
                    </span>
                    <span
                      className="px-1.5 py-px rounded font-mono font-semibold"
                      style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                    >
                      {copy.drumsSection.stackBadge(entry.stacks)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDrumIdx(idx)
                        setDrumFrame(entry.frame)
                        setDrumStacksText(String(entry.stacks))
                      }}
                      className="px-1 py-0.5 rounded hover:opacity-80"
                      style={{ color: 'var(--accent)' }}
                    >
                      {copy.drumsSection.edit}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingDrumIdx === idx) setEditingDrumIdx(null)
                        removeDrum(difficulty, idx)
                      }}
                      className="px-1 py-0.5 rounded hover:opacity-80"
                      style={{ color: 'var(--danger)' }}
                      aria-label="Remove drum stack"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
