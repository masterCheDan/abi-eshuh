import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../stores/useThemeStore', () => ({
  useThemeStore: (selector: (s: { mode: 'dark'; resolved: 'dark'; setMode: () => void }) => unknown) =>
    selector({ mode: 'dark', resolved: 'dark', setMode: () => {} }),
}))

import { I18nContext, PACKS } from '../../i18n/context'

import {
  formatTimePointDraft,
  framesToTimePointParts,
  msToSubSecondFrame,
  resolveDraftToTotalFrames,
  subSecondFrameToMs,
  updateTimePointDraftSegment,
} from './timePointModel'
import { TimePointInput } from './TimePointInput'
import { DualRangeSlider } from '../timeline/DualRangeSlider'
import { defaultDamageTimeWindow, isDamageTimeWindowConfig } from '../../domain/damage'
import { SkillEventEditor } from '../timeline/SkillEventEditor'
import { PhaseTransitionDialog } from '../timeline/PhaseTransitionDialog'
import { BossMechanicsPopover } from '../timeline/BossMechanicsPopover'
import { resolveBossMechanicsLayer } from '../timeline/bossMechanicsModel'
import { getBossMechanicsI18n } from '../timeline/bossMechanicsI18n'
import { PhaseTargetPanel } from '../boss-panel/PhaseTargetPanel'
import { OilCrabPanel } from '../boss-panel/OilCrabPanel'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { ExSkillCard } from '../skill-panel/ExSkillCard'
import { useMultiTargetStore } from '../../stores/useMultiTargetStore'
import { useSquadStore } from '../../stores/useSquadStore'
import bossesJson from '../../data/bosses.min.json'
import studentsJson from '../../../public/data/students.min.json'
import type { BossData } from '../../types/boss'
import type { Student } from '../../types/student'

const REAL_BOSSES = Object.values(bossesJson as unknown as Record<string, BossData>)
const REAL_STUDENTS = studentsJson as unknown as Record<string, Student>

function renderZh(element: ReactElement): string {
  return renderToStaticMarkup(
    createElement(
      I18nContext.Provider,
      { value: { locale: 'zh', t: PACKS.zh, setLocale: () => {} } },
      element,
    ),
  )
}

describe('timePointModel: 30fps conversion, carry & draft normalization', () => {
  it('guarantees exact round-trip for every sub-second frame 0..29', () => {
    for (let ff = 0; ff < 30; ff++) {
      const ms = subSecondFrameToMs(ff)
      const back = msToSubSecondFrame(ms)
      expect(back.carrySec).toBe(0)
      expect(back.frame).toBe(ff)
      expect(back.normalizedMs).toBe(ms)
    }
  })

  it('guarantees exact total-frame round-trip across minutes, seconds, and sub-second frames', () => {
    const samples = [0, 1, 15, 29, 30, 59, 60, 120, 900, 1799, 1800, 1801, 3659, 5400, 7199, 10799]
    for (const total of samples) {
      const draft = formatTimePointDraft(total)
      const fromFrame = resolveDraftToTotalFrames(draft, 'frame', { clampToRange: false })
      const fromMs = resolveDraftToTotalFrames(draft, 'ms', { clampToRange: false })
      expect(fromFrame).toEqual({ ok: true, frame: total })
      expect(fromMs).toEqual({ ok: true, frame: total })
    }
  })

  it('carries ms >= 984 across seconds and minute boundaries on 30fps nearest-frame rounding', () => {
    expect(msToSubSecondFrame(983)).toEqual({ carrySec: 0, frame: 29, normalizedMs: 967 })
    expect(msToSubSecondFrame(984)).toEqual({ carrySec: 1, frame: 0, normalizedMs: 0 })
    expect(msToSubSecondFrame(999)).toEqual({ carrySec: 1, frame: 0, normalizedMs: 0 })

    // 00:59.999 -> carries to 01:00.000 / 00f (1800F)
    const carried = resolveDraftToTotalFrames(
      { min: '00', sec: '59', ms: '999', frame: '00' },
      'ms',
    )
    expect(carried).toEqual({ ok: true, frame: 1800 })
    expect(formatTimePointDraft(1800)).toEqual({ min: '01', sec: '00', ms: '000', frame: '00' })
  })

  it('preserves user draft while typing and prevents ff from being treated as total frames', () => {
    let draft = formatTimePointDraft(0)

    // Typing "1", "12", "123" into ms keeps exact draft without swallowing digits
    let step = updateTimePointDraftSegment(draft, 'ms', '1')
    expect(step.nextDraft.ms).toBe('1')
    expect(step.nextDraft.frame).toBe('00')

    step = updateTimePointDraftSegment(step.nextDraft, 'ms', '12')
    expect(step.nextDraft.ms).toBe('12')
    expect(step.nextDraft.frame).toBe('00')

    step = updateTimePointDraftSegment(step.nextDraft, 'ms', '123')
    expect(step.nextDraft.ms).toBe('123')
    expect(step.nextDraft.frame).toBe('04')
    expect(resolveDraftToTotalFrames(step.nextDraft, 'ms')).toEqual({ ok: true, frame: 4 })

    // Typing "999" in ms preserves sec in draft until commit carries +1s
    draft = { min: '00', sec: '01', ms: '000', frame: '00' }
    step = updateTimePointDraftSegment(draft, 'ms', '999')
    expect(step.nextDraft.sec).toBe('01')
    expect(step.nextDraft.ms).toBe('999')
    expect(resolveDraftToTotalFrames(step.nextDraft, 'ms')).toEqual({ ok: true, frame: 60 })

    // ff is capped at 2 digits (sub-second, never total frame like "900")
    step = updateTimePointDraftSegment(formatTimePointDraft(0), 'frame', '900')
    expect(step.nextDraft.frame).toBe('90')
    expect(step.nextDraft.frame.length).toBeLessThanOrEqual(2)
  })

  it('supports optional empty values and min/max clamping vs rejection', () => {
    const empty = formatTimePointDraft(null)
    expect(empty).toEqual({ min: '', sec: '', ms: '', frame: '' })
    expect(resolveDraftToTotalFrames(empty, 'frame', { allowEmpty: true })).toEqual({ ok: true, frame: null })
    expect(resolveDraftToTotalFrames(empty, 'frame', { allowEmpty: false })).toEqual({ ok: false, reason: 'empty' })

    const big = { min: '05', sec: '00', ms: '000', frame: '00' } // 9000F
    expect(resolveDraftToTotalFrames(big, 'frame', { maxFrame: 5400, clampToRange: true })).toEqual({
      ok: true,
      frame: 5400,
    })
    expect(resolveDraftToTotalFrames(big, 'frame', { maxFrame: 5400, clampToRange: false })).toEqual({
      ok: false,
      reason: 'out_of_range',
      rawFrame: 9000,
    })
  })

  it('decomposes total frames with zero-padded parts', () => {
    expect(framesToTimePointParts(2505)).toEqual({
      min: 1,
      sec: 23,
      ms: 500,
      frame: 15,
      totalFrames: 2505,
    })
    expect(formatTimePointDraft(2505)).toEqual({
      min: '01',
      sec: '23',
      ms: '500',
      frame: '15',
    })
  })
})

describe('TimePointInput: Plan A (wide) & Plan B (narrow) SSR layout and accessibility', () => {
  it('renders Plan A (wide) with 4 zero-padded inputs, [MM]:[SS].[mmm] / [ff]f separators, and aria labels', () => {
    const html = renderToStaticMarkup(
      createElement(TimePointInput, {
        layout: 'wide',
        value: 2505, // 01:23.500 / 15f
        ariaLabelPrefix: '测试时间',
        dataTestId: 'tp-wide',
      }),
    )
    expect(html).toContain('data-testid="tp-wide"')
    expect(html).toContain('data-layout="wide"')
    expect((html.match(/<input\b/g) ?? []).length).toBe(4)
    expect(html).toContain('aria-label="测试时间 分钟"')
    expect(html).toContain('aria-label="测试时间 秒"')
    expect(html).toContain('aria-label="测试时间 毫秒"')
    expect(html).toContain('aria-label="测试时间 秒内帧"')
    expect(html).toContain('value="01"')
    expect(html).toContain('value="23"')
    expect(html).toContain('value="500"')
    expect(html).toContain('value="15"')
    expect(html).toContain('>:</span>')
    expect(html).toContain('>.</span>')
    expect(html).toContain('>/</span>')
    expect(html).toContain('>f</span>')
  })

  it('renders Plan B (narrow) with [MM]:[SS] and stacked [mmm]ms / [ff]f', () => {
    const html = renderToStaticMarkup(
      createElement(TimePointInput, {
        layout: 'narrow',
        value: 900, // 00:30.000 / 00f
        ariaLabelPrefix: '窄栏时间',
        dataTestId: 'tp-narrow',
      }),
    )
    expect(html).toContain('data-testid="tp-narrow"')
    expect(html).toContain('data-layout="narrow"')
    expect((html.match(/<input\b/g) ?? []).length).toBe(4)
    expect(html).toContain('value="00"')
    expect(html).toContain('value="30"')
    expect(html).toContain('value="000"')
    expect(html).toContain('>ms</span>')
    expect(html).toContain('>f</span>')
  })

  it('renders empty placeholders when allowEmpty is true and value is null', () => {
    const html = renderToStaticMarkup(
      createElement(TimePointInput, {
        layout: 'wide',
        value: null,
        allowEmpty: true,
        ariaLabelPrefix: '可选时间',
      }),
    )
    expect(html).toContain('placeholder="MM"')
    expect(html).toContain('placeholder="SS"')
    expect(html).toContain('placeholder="mmm"')
    expect(html).toContain('placeholder="ff"')
  })
})

describe('Migrated entry points render unified TimePointInput', () => {
  it('renders segmented Plan A inputs in DualRangeSlider, SkillEventEditor, PhaseTransitionDialog, BossMechanicsPopover, and ExSkillCard', () => {
    const sliderHtml = renderZh(
      createElement(DualRangeSlider, {
        maxFrame: 5400,
        startFrame: 300,
        endFrame: 2700,
        onChangeRange: () => {},
        onReset: () => {},
      }),
    )
    expect(sliderHtml).toContain('data-testid="damage-range-start-time"')
    expect(sliderHtml).toContain('data-testid="damage-range-end-time"')
    expect(sliderHtml).toContain('data-layout="wide"')
    expect(sliderHtml).toContain('00:10.000 / 00f')
    expect(sliderHtml).toContain('01:30.000 / 00f')
    expect(sliderHtml).toContain('跨度 01:20.000 / 00f (2400F)')
    expect(sliderHtml).not.toContain('aria-label="时间单位"')
    expect(sliderHtml).not.toContain('毫秒 (ms)')

    // Backward-compatible timeWindow schema (accepts both legacy displayUnit and new omitted format)
    expect(isDamageTimeWindowConfig(defaultDamageTimeWindow())).toBe(true)
    expect(isDamageTimeWindowConfig({ enabled: true, startFrame: 300, endFrame: 2700, displayUnit: 'ms' })).toBe(true)
    expect(isDamageTimeWindowConfig({ enabled: true, startFrame: 300, endFrame: 2700, displayUnit: 'frame' })).toBe(true)

    const haruna = structuredClone(REAL_STUDENTS['10002'])
    const editorHtml = renderZh(
      createElement(SkillEventEditor, {
        lanes: [{ slotIndex: 0, label: '前排 1', studentId: haruna.Id, student: haruna, skills: [] }],
        skill: {
          eventId: 'sk-1',
          type: 'ex',
          name: haruna.Skills.E.Name,
          startFrame: 450,
          studentId: haruna.Id,
          targetId: -1,
          skillRef: { kind: 'ex' },
        },
        onSave: () => {},
        onClose: () => {},
      }),
    )
    expect(editorHtml).toContain('data-testid="skill-editor-cast-time"')
    expect(editorHtml).toContain('data-testid="skill-editor-end-time"')

    const kaiten = REAL_BOSSES.find((b) => b.Id === 5)!
    const transitionDialogHtml = renderZh(
      createElement(PhaseTransitionDialog, {
        boss: kaiten,
        difficulty: 5,
        totalFrames: 5400,
        onClose: () => {},
      }),
    )
    expect(transitionDialogHtml).toContain('data-testid="phase-transition-time-1"')
    expect(transitionDialogHtml).toContain('data-layout="wide"')
    expect(transitionDialogHtml).toContain('分:秒.毫秒 / 秒内帧 00~29')
    expect(transitionDialogHtml).not.toContain('>分:秒 / 秒<')

    const mechanicsModel = resolveBossMechanicsLayer({
      boss: kaiten,
      difficulty: 5,
      totalFrames: 5400,
      locale: 'zh',
      calibration: null,
      planPhaseState: null,
    })!
    const popoverHtml = renderZh(
      createElement(BossMechanicsPopover, {
        boss: kaiten,
        difficulty: 5,
        totalFrames: 5400,
        model: mechanicsModel,
        calibration: null,
        isMultiPhase: true,
        onSaveSpecialState: () => {},
        onRemoveSpecialState: () => {},
        onResetAll: () => {},
        onClose: () => {},
      }),
    )
    expect(popoverHtml).toContain('data-testid="boss-mechanics-state-start"')
    expect(popoverHtml).toContain('data-testid="boss-mechanics-state-end"')

    const exCardHtml = renderZh(createElement(ExSkillCard, { student: haruna }))
    expect(exCardHtml).toContain('data-testid="ex-skill-time-input"')
    expect(exCardHtml).toContain('data-layout="wide"')
  })

  it('renders segmented Plan B (narrow) inputs in PhaseTargetPanel and OilCrabPanel', () => {
    const savedSlots = structuredClone(useSquadStore.getState().config.slots)
    const haruna = structuredClone(REAL_STUDENTS['10002'])
    try {
      useSquadStore.getState().setModeConfig('normal')
      useSquadStore.getState().assignSlotConfig(0, haruna)
      useMultiTargetStore.getState().reset()

      const phasePanelHtml = renderZh(
        createElement(PhaseTargetPanel, {
          bossId: 5,
          difficulty: 5,
          totalFrames: 5400,
        }),
      )
      expect(phasePanelHtml).toContain('data-testid="phase-transition-add-time"')
      expect(phasePanelHtml).toContain('data-testid="switch-point-time-input"')
      expect(phasePanelHtml).toContain('data-layout="narrow"')

      const oilCrabHtml = renderZh(
        createElement(OilCrabPanel, {
          difficulty: 5,
          totalFrames: 7200,
        }),
      )
      expect(oilCrabHtml).toContain('data-testid="oil-crab-trans-start-time"')
      expect(oilCrabHtml).toContain('data-testid="oil-crab-p2-time"')
      expect(oilCrabHtml).toContain('data-testid="oil-crab-break-left-time"')
      expect(oilCrabHtml).toContain('data-layout="narrow"')
      expect(oilCrabHtml).toContain('秒内帧 00~29')
    } finally {
      useMultiTargetStore.getState().reset()
      useSquadStore.getState().replaceAllSlots(savedSlots)
    }
  })

  it('keeps zh/en/ja time-input labels and hints aligned with MM:SS.mmm / sub-second frame 00..29', () => {
    expect(getBossMechanicsI18n('zh').transitionDialog.timeLabel).toContain('00~29')
    expect(getBossMechanicsI18n('en').transitionDialog.timeLabel).toContain('00–29')
    expect(getBossMechanicsI18n('ja').transitionDialog.timeLabel).toContain('00〜29')

    expect(getOilCrabI18n('zh').phaseSection.reusedHint).toContain('00~29')
    expect(getOilCrabI18n('en').phaseSection.reusedHint).toContain('00–29')
    expect(getOilCrabI18n('ja').phaseSection.reusedHint).toContain('00〜29')
  })
})
