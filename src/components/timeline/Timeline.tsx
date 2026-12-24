import { useRef, useState, useEffect, useMemo } from 'react'
import { useTimelineStore } from '../../stores/useTimelineStore'
import { useSimulationStore, getSimulationSummary } from '../../stores/useSimulationStore'
import { useBossStore } from '../../stores/useBossStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useDamageStore } from '../../stores/useDamageStore'
import { useUiStore } from '../../stores/useUiStore'
import { OIL_CRAB_BOSS_ID, useOilCrabStore } from '../../stores/useOilCrabStore'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { getEffectivePhaseTransitions, isMultiPhaseBoss } from '../../stores/phaseTransitions'
import { resolveDamageFrameWindow } from '../../engine/system/damageSummary'
import { rules } from '../../domain/rules/GameRules'
import { scheduleNsBlocks } from '../../utils/nsSchedule'
import { TimelineLane } from './TimelineLane'
import { NsSuggestionTrack } from './NsSuggestionTrack'
import { AttackTrack } from './AttackTrack'
import { BuffTrack } from './BuffTrack'
import { TriggerTrack } from './TriggerTrack'
import { CostTrack } from './CostTrack'
import { BossTrack } from './BossTrack'
import { BossMechanicsOverlay } from './BossMechanicsOverlay'
import { BossMechanicsPopover } from './BossMechanicsPopover'
import { PhaseTransitionDialog } from './PhaseTransitionDialog'
import { getBossMechanicsI18n } from './bossMechanicsI18n'
import {
  clearSpecialStateCalibrations,
  formatFramesToTime,
  getBossCalibration,
  loadBossMechanicsVisible,
  removeSpecialStateCalibration,
  resolveBossMechanicsLayer,
  saveBossMechanicsVisible,
  upsertSpecialStateCalibration,
  type BossDifficultyCalibration,
  type PlanPhaseTransitionState,
} from './bossMechanicsModel'
import { buildOilCrabTimelineVisuals } from './oilCrabTimeline'
import { SimulationErrorPanel } from './SimulationErrorPanel'
import { TimelineRuler } from './TimelineRuler'
import { useI18n, tpl } from '../../i18n'
import { getStudentHue } from '../../utils/studentColors'
import { IconClock, IconLayers, IconPan, IconTimelineGrid, IconZoom } from '../common/Icons'

const BASE_PX_PER_FRAME = 2
const ZOOM_STEP = 0.25
const MIN_ZOOM = 0.5
const MAX_ZOOM = 8

export function Timeline() {
  const { locale, t } = useI18n()
  const bossCopy = useMemo(() => getBossMechanicsI18n(locale), [locale])
  const lanes = useTimelineStore((s) => s.lanes)
  const frameLimit = useTimelineStore((s) => s.frameLimit)
  const simResult = useSimulationStore((s) => s.result)
  const simComputing = useSimulationStore((s) => s.computing)
  const summary = getSimulationSummary(simResult)
  const getSelectedBoss = useBossStore((s) => s.getSelectedBoss)
  const selectedDifficulty = useBossStore((s) => s.selectedDifficulty)
  const selectedBoss = getSelectedBoss()
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollMode = useTimelineStore((s) => s.scrollMode)
  const toggleScrollMode = useTimelineStore((s) => s.toggleScrollMode)
  const trackLayers = useUiStore((s) => s.trackLayers)
  const toggleTrackLayer = useUiStore((s) => s.toggleTrackLayer)
  const focusStudentSkill = useUiStore((s) => s.focusStudentSkill)

  const [zoom, setZoom] = useState(1)
  const [collapsedLanes, setCollapsedLanes] = useState<Set<number>>(new Set())
  const [highlightedFrame, setHighlightedFrame] = useState<number | null>(null)
  const [showBossMechanics, setShowBossMechanics] = useState<boolean>(() => loadBossMechanicsVisible())
  const [showBossCalibration, setShowBossCalibration] = useState(false)
  const [showPhaseTransitions, setShowPhaseTransitions] = useState(false)
  const [calibrationRevision, setCalibrationRevision] = useState(0)

  const mtConfig = useMultiTargetStore((s) => s.config)
  const oilCrabRevision = useOilCrabStore((s) => s.revision)
  const oilCrabByDifficulty = useOilCrabStore((s) => s.byDifficulty)
  const getOilCrabConfig = useOilCrabStore((s) => s.getConfig)

  const handleJumpToFrame = (frame: number) => {
    setHighlightedFrame(frame)
    setTimeout(() => setHighlightedFrame(null), 1500)
  }

  const toggleLane = (slotIndex: number) =>
    setCollapsedLanes((prev) => {
      const next = new Set(prev)
      if (prev.has(slotIndex)) next.delete(slotIndex)
      else next.add(slotIndex)
      return next
    })

  const activeLanes = lanes.filter((l) => l.student)
  const allLanesCollapsed = activeLanes.length > 0 && activeLanes.every((l) => collapsedLanes.has(l.slotIndex))
  const toggleAllLanes = () => {
    if (allLanesCollapsed) setCollapsedLanes(new Set())
    else setCollapsedLanes(new Set(lanes.map((l) => l.slotIndex)))
  }

  const bossDurationSec = selectedBoss
    ? (selectedBoss.BattleDuration[selectedDifficulty] ?? 180)
    : 180
  const totalFrames = frameLimit ?? bossDurationSec * 30
  const damageConfig = useDamageStore((s) => s.config)
  const damageSlice = damageConfig.enabled && damageConfig.timeWindow?.enabled
    ? resolveDamageFrameWindow(totalFrames, damageConfig.timeWindow)
    : null

  const bossCalibration: BossDifficultyCalibration | null = useMemo(() => {
    void calibrationRevision
    void oilCrabRevision
    if (!selectedBoss) return null
    return getBossCalibration(selectedBoss.Id, selectedDifficulty)
  }, [selectedBoss, selectedDifficulty, calibrationRevision, oilCrabRevision])

  const studentNameMap = useMemo(
    () => new Map(activeLanes.filter((l) => l.student).map((l) => [l.student!.Id, l.student!.Name])),
    [activeLanes],
  )

  const oilCrabConfig = useMemo(() => {
    void oilCrabRevision
    void oilCrabByDifficulty
    if (selectedBoss?.Id !== OIL_CRAB_BOSS_ID) return null
    return getOilCrabConfig(selectedDifficulty)
  }, [selectedBoss, selectedDifficulty, oilCrabRevision, oilCrabByDifficulty, getOilCrabConfig])

  const isMultiPhase = useMemo(
    () => (selectedBoss ? isMultiPhaseBoss(selectedBoss.Id, selectedDifficulty) : false),
    [selectedBoss, selectedDifficulty],
  )

  const effectivePhaseState = useMemo(
    () => (selectedBoss ? getEffectivePhaseTransitions(selectedBoss.Id, selectedDifficulty, mtConfig, oilCrabConfig) : null),
    [selectedBoss, selectedDifficulty, mtConfig, oilCrabConfig],
  )

  const planPhaseState: PlanPhaseTransitionState | null = useMemo(() => {
    if (!selectedBoss || !effectivePhaseState) return null
    return {
      startingPhaseIndex: effectivePhaseState.startingPhaseIndex,
      transitions: effectivePhaseState.phaseTransitions.map((tr) => {
        const durationFrames =
          selectedBoss.Id === OIL_CRAB_BOSS_ID &&
          tr.toPhaseIndex === 1 &&
          effectivePhaseState.oilCrabTransitionStart !== undefined &&
          tr.completeFrame > effectivePhaseState.oilCrabTransitionStart
            ? tr.completeFrame - effectivePhaseState.oilCrabTransitionStart
            : 0
        return {
          toPhaseIndex: tr.toPhaseIndex,
          completeFrame: tr.completeFrame,
          ...(durationFrames > 0 ? { durationFrames } : {}),
        }
      }),
    }
  }, [selectedBoss, effectivePhaseState])

  const oilCrabVisuals = useMemo(() => {
    if (!oilCrabConfig) return null
    return buildOilCrabTimelineVisuals(oilCrabConfig, totalFrames, locale, studentNameMap)
  }, [oilCrabConfig, totalFrames, locale, studentNameMap])

  const bossMechanicsModel = useMemo(() => {
    const base = resolveBossMechanicsLayer({
      boss: selectedBoss,
      difficulty: selectedDifficulty,
      totalFrames,
      locale,
      calibration: bossCalibration,
      planPhaseState,
    })
    if (!base || !oilCrabVisuals || oilCrabVisuals.windowStates.length === 0) return base
    const mergedStates = [...base.specialStates, ...oilCrabVisuals.windowStates].sort(
      (a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame,
    )
    return { ...base, specialStates: mergedStates }
  }, [selectedBoss, selectedDifficulty, totalFrames, locale, bossCalibration, planPhaseState, oilCrabVisuals])

  const p2Transition = effectivePhaseState?.phaseTransitions.find((tr) => tr.toPhaseIndex === 1)
    ?? effectivePhaseState?.phaseTransitions[0]
    ?? null
  const manualSpecialStateCount = bossCalibration?.specialStates.length ?? 0

  const toggleBossMechanics = () => {
    setShowBossMechanics((prev) => {
      const next = !prev
      saveBossMechanicsVisible(next)
      return next
    })
  }

  /** Legacy prequeue never writes an automatic fact. Anything outside the reviewed engine scheduler stays a suggestion. */
  const refreshNsSuggestions = () => {
    const timeline = useTimelineStore.getState()
    const squadSlots = useSquadStore.getState().config.slots
    const suggestions = timeline.lanes.flatMap((lane) => {
      if (!lane.student) return []
      const gearLevel = squadSlots[lane.slotIndex]?.gearLevel ?? 1
      const rule = rules.nsTrigger.rule(lane.student.Id)
      if (!rule) return []
      const blocks = scheduleNsBlocks({ lane, student: lane.student, rule, totalFrames, gearLevel })
      const reviewed = rules.nsScheduling.eligibility(lane.student, gearLevel).eligible
      const intervalCandidates = reviewed
        ? []
        : blocks.automatic.map((block) => ({
            id: `review-${block.eventId ?? `${lane.slotIndex}-${block.startFrame}`}`,
            slotIndex: lane.slotIndex,
            block: {
              ...block,
              eventId: `ns-confirmed-${block.eventId ?? `${lane.slotIndex}-${block.startFrame}`}`,
              triggerSource: 'manual' as const,
              trigger: { source: 'manual' as const, reasons: ['interval' as const] },
            },
          }))
      return [...blocks.suggestions, ...intervalCandidates]
    })
    timeline.replaceSuggestions(suggestions)
  }

  const pxPerFrame = BASE_PX_PER_FRAME * zoom
  const totalWidth = totalFrames * pxPerFrame

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const handler = (e: WheelEvent) => {
      e.preventDefault()
      if (scrollMode === 'pan') {
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
        el.scrollLeft += delta
      } else {
        setZoom((prev) => {
          const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
          return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev + delta))
        })
      }
    }

    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [scrollMode])

  return (
    <div className="ba-panel ba-cut-panel timeline-panel flex flex-col h-full">
      <div className="timeline-toolbar flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="timeline-title">
            <span aria-hidden="true">
              <IconTimelineGrid size={13} />
            </span>
            {t.timeline.title}
          </span>
          {simComputing && (
            <span
              className="inline-block w-2 h-2 rounded-full animate-pulse"
              style={{ background: 'var(--accent)' }}
              aria-label="computing"
            />
          )}
          {summary && summary.total > 0 && (
            <span
              className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              {tpl(t.timeline.problems, { n: summary.total })}
            </span>
          )}
          {summary && summary.total === 0 && !simComputing && activeLanes.length > 0 && (
            <span
              className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
              style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
            >
              {t.timeline.valid}
            </span>
          )}
          <button
            type="button"
            onClick={refreshNsSuggestions}
            className="ba-layer-pill"
            title="生成未启用自动调度的周期 NS 参考节点（确认后转为手动事件）"
          >
            <IconClock size={11} />
            NS 参考
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* 子轨道图层开关 */}
          <div className="flex items-center gap-1 mr-1" role="group" aria-label="Track layers">
            <span className="text-[10px] mr-0.5 flex items-center" style={{ color: 'var(--text-muted)' }}>
              <IconLayers size={12} />
            </span>
            <button
              type="button"
              data-active={trackLayers.attack}
              onClick={() => toggleTrackLayer('attack')}
              className="ba-layer-pill"
            >
              {t.workspace.layer_attack}
            </button>
            <button
              type="button"
              data-active={trackLayers.buff}
              onClick={() => toggleTrackLayer('buff')}
              className="ba-layer-pill"
            >
              {t.workspace.layer_buff}
            </button>
            <button
              type="button"
              data-active={trackLayers.trigger}
              onClick={() => toggleTrackLayer('trigger')}
              className="ba-layer-pill"
            >
              {t.workspace.layer_trigger}
            </button>
            {selectedBoss && (
              <>
                {isMultiPhase && (
                  <button
                    type="button"
                    data-testid="timeline-adjust-transitions-btn"
                    data-active={showPhaseTransitions || Boolean(p2Transition)}
                    onClick={() => setShowPhaseTransitions(true)}
                    className="ba-layer-pill"
                    title={bossCopy.adjustTransitionsBtnTitle}
                  >
                    <span>{bossCopy.adjustTransitionsBtn}</span>
                    {p2Transition ? (
                      <span
                        className="text-[9px] px-1.5 py-px rounded-full font-mono font-semibold"
                        style={{ background: 'var(--bg-surface)', color: 'var(--accent)' }}
                      >
                        P{p2Transition.toPhaseIndex + 1} {formatFramesToTime(p2Transition.completeFrame)}
                      </span>
                    ) : effectivePhaseState && effectivePhaseState.startingPhaseIndex > 0 ? (
                      <span
                        className="text-[9px] px-1.5 py-px rounded-full font-mono font-semibold"
                        style={{ background: 'var(--bg-surface)', color: 'var(--accent)' }}
                      >
                        {bossCopy.adjustTransitionsStartBadge(effectivePhaseState.startingPhaseIndex)}
                      </span>
                    ) : null}
                  </button>
                )}
                <button
                  type="button"
                  data-active={showBossMechanics}
                  onClick={toggleBossMechanics}
                  className="ba-layer-pill"
                  title={bossCopy.layerToggleTitle}
                >
                  {bossCopy.layerToggle}
                </button>
                <button
                  type="button"
                  data-active={showBossCalibration}
                  onClick={() => setShowBossCalibration(true)}
                  className="ba-layer-pill"
                  title={bossCopy.calibrateBtnTitle}
                >
                  {bossCopy.calibrateBtn}
                  {manualSpecialStateCount > 0 && (
                    <span
                      className="text-[9px] px-1 rounded-full font-mono"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {manualSpecialStateCount}
                    </span>
                  )}
                </button>
              </>
            )}
            {activeLanes.length > 0 && (
              <button
                type="button"
                onClick={toggleAllLanes}
                className="ba-layer-pill"
              >
                {allLanesCollapsed ? t.workspace.expand_lanes : t.workspace.collapse_lanes}
              </button>
            )}
          </div>

          {/* 滚轮模式与缩放组 */}
          <button
            type="button"
            onClick={toggleScrollMode}
            data-active={scrollMode === 'pan'}
            className="ba-layer-pill"
            title={scrollMode === 'zoom' ? t.timeline.scroll_zoom_hint : t.timeline.scroll_pan_hint}
          >
            {scrollMode === 'zoom' ? <IconZoom size={12} /> : <IconPan size={12} />}
          </button>
          <div className="inline-flex items-center rounded-md border overflow-hidden" style={{ borderColor: 'var(--border)', background: 'var(--bg-control)' }}>
            <button
              type="button"
              aria-label={t.timeline.zoom_out}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP))}
              className="px-2 py-0.5 text-xs font-mono border-0"
              style={{ minWidth: 24, minHeight: 24, border: 'none' }}
            >
              −
            </button>
            <span
              className="text-[10px] font-mono w-10 text-center select-none"
              style={{ color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label={t.timeline.zoom_in}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP))}
              className="px-2 py-0.5 text-xs font-mono border-0"
              style={{ minWidth: 24, minHeight: 24, border: 'none' }}
            >
              +
            </button>
          </div>
        </div>
      </div>

      <div className="timeline-legend" aria-label={t.timeline.student_legend}>
        {activeLanes.map((lane) => (
          <button
            key={lane.slotIndex}
            type="button"
            onClick={() => focusStudentSkill(lane.student!.Id)}
            className="timeline-chip"
            title={`${lane.student!.Name} · 定位至技能面板`}
            style={{ color: `hsl(${getStudentHue(lane.slotIndex)} 65% var(--legend-lightness))` }}
          >
            <i aria-hidden="true" />
            {lane.student!.Name}
          </button>
        ))}
        <span className="timeline-duration">
          0:00 — {Math.floor(totalFrames / 1800)}:{String(Math.floor(totalFrames / 30) % 60).padStart(2, '0')}
        </span>
      </div>

      {frameLimit != null && (
        <div
          className="mx-3 mb-2 px-3 py-1.5 rounded-lg border flex items-center justify-between text-xs"
          style={{ background: 'var(--warn-soft)', borderColor: 'color-mix(in srgb, var(--warn) 35%, var(--border))', color: 'var(--warn)' }}
        >
          <span>{tpl(t.workspace.imported_duration, { frames: frameLimit })}</span>
          <button
            type="button"
            onClick={() => useTimelineStore.getState().setTotalFrames(null)}
            className="underline font-medium hover:opacity-80"
          >
            {t.workspace.restore_duration}
          </button>
        </div>
      )}

      <div ref={scrollRef} className="timeline-viewport flex-1 overflow-x-auto overflow-y-auto min-h-0">
        <div style={{ width: `calc(${totalWidth}px + 5rem)`, minHeight: '100%', paddingBottom: 48 }} className="relative">
          <BossMechanicsOverlay
            model={bossMechanicsModel}
            visible={showBossMechanics}
            pxPerFrame={pxPerFrame}
            totalWidth={totalWidth}
            damageSlice={damageSlice}
            oilCrabMarkers={oilCrabVisuals?.markers}
          />
          <TimelineRuler totalFrames={totalFrames} pxPerFrame={pxPerFrame} damageSlice={damageSlice} />
          <CostTrack pxPerFrame={pxPerFrame} totalWidth={totalWidth} />
          <BossTrack
            totalWidth={totalWidth}
            totalFrames={totalFrames}
            bossId={selectedBoss?.Id}
            bossName={selectedBoss?.Name}
            armorType={selectedBoss?.ArmorType}
            pxPerFrame={pxPerFrame}
            mechanicsModel={bossMechanicsModel}
            showMechanics={showBossMechanics}
            onOpenCalibration={() => setShowBossCalibration(true)}
            onOpenPhaseTransitions={isMultiPhase ? () => setShowPhaseTransitions(true) : undefined}
            oilCrabMarkers={oilCrabVisuals?.markers}
          />

          {lanes.map((lane) => {
            const isCollapsed = collapsedLanes.has(lane.slotIndex)
            return (
              <div key={lane.slotIndex} className="timeline-student-group">
                <TimelineLane
                  lane={lane}
                  pxPerFrame={pxPerFrame}
                  isCollapsed={isCollapsed}
                  onToggleCollapse={() => toggleLane(lane.slotIndex)}
                  highlightedFrame={highlightedFrame}
                />
                {!isCollapsed && (
                  <>
                    <NsSuggestionTrack lane={lane} pxPerFrame={pxPerFrame} />
                    {trackLayers.attack && <AttackTrack lane={lane} pxPerFrame={pxPerFrame} totalFrames={totalFrames} />}
                    {trackLayers.buff && <BuffTrack lane={lane} pxPerFrame={pxPerFrame} />}
                    {trackLayers.trigger && <TriggerTrack lane={lane} pxPerFrame={pxPerFrame} />}
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="timeline-summary">
        <span>
          <strong>{activeLanes.length}</strong>
          {t.timeline.students_count}
        </span>
        <span>
          <strong>{lanes.reduce((count, lane) => count + lane.skills.length, 0)}</strong>
          {t.timeline.events_count}
        </span>
        {simResult && simResult.nsScheduling.records.length > 0 && (
          <span>
            <strong style={{ color: 'var(--type-green)' }}>
              {simResult.nsScheduling.records.filter((r) => r.status === 'executed').length}
            </strong>
            {t.audit.filter_auto_ns}
          </span>
        )}
        <span className="timeline-summary-hint">{t.timeline.phase_legend}</span>
      </div>

      <SimulationErrorPanel
        errors={summary?.errors ?? []}
        pxPerFrame={pxPerFrame}
        scrollRef={scrollRef}
        onJumpToFrame={handleJumpToFrame}
      />

      {showBossCalibration && selectedBoss && bossMechanicsModel && (
        <BossMechanicsPopover
          key={`${selectedBoss.Id}:${selectedDifficulty}`}
          boss={selectedBoss}
          difficulty={selectedDifficulty}
          totalFrames={totalFrames}
          model={bossMechanicsModel}
          calibration={bossCalibration}
          isMultiPhase={isMultiPhase}
          onOpenPhaseTransitions={isMultiPhase ? () => setShowPhaseTransitions(true) : undefined}
          onSaveSpecialState={(state) => {
            upsertSpecialStateCalibration(selectedBoss.Id, selectedDifficulty, state)
            setCalibrationRevision((r) => r + 1)
          }}
          onRemoveSpecialState={(stateId) => {
            removeSpecialStateCalibration(selectedBoss.Id, selectedDifficulty, stateId)
            setCalibrationRevision((r) => r + 1)
          }}
          onResetAll={() => {
            clearSpecialStateCalibrations(selectedBoss.Id, selectedDifficulty)
            setCalibrationRevision((r) => r + 1)
          }}
          onClose={() => setShowBossCalibration(false)}
        />
      )}

      {showPhaseTransitions && selectedBoss && isMultiPhase && (
        <PhaseTransitionDialog
          key={`pt-${selectedBoss.Id}:${selectedDifficulty}`}
          boss={selectedBoss}
          difficulty={selectedDifficulty}
          totalFrames={totalFrames}
          onClose={() => setShowPhaseTransitions(false)}
        />
      )}
    </div>
  )
}
