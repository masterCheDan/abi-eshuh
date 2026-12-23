import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { StateCreator, StoreApi, UseBoundStore } from 'zustand'

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand')
  const wrap = (bound: UseBoundStore<StoreApi<unknown>>) => {
    const hook = (selector?: (state: unknown) => unknown) => {
      const state = bound.getState()
      return selector ? selector(state) : state
    }
    return Object.assign(hook, bound)
  }
  const create = ((initializer?: StateCreator<unknown>) =>
    typeof initializer === 'function'
      ? wrap(actual.create<unknown>(initializer))
      : (fn: StateCreator<unknown>) => wrap(actual.create<unknown>(fn))
  ) as typeof actual.create
  return { ...actual, create }
})

vi.mock('../../stores/useThemeStore', () => ({
  useThemeStore: <T,>(selector: (state: { mode: 'dark'; resolved: 'dark'; setMode: () => void }) => T) =>
    selector({ mode: 'dark', resolved: 'dark', setMode: () => {} }),
}))

import { OIL_CRAB_BOSS_ID, OIL_CRAB_PART_ARMOR, type CrabConfig } from '../../domain/oilCrab'
import { I18nContext, PACKS, type SupportedLocale } from '../../i18n/context'
import { useBossStore } from '../../stores/useBossStore'
import { defaultNsScheduling, useNsSchedulingStore } from '../../stores/useNsSchedulingStore'
import { useOilCrabStore } from '../../stores/useOilCrabStore'
import { useSquadStore } from '../../stores/useSquadStore'
import { useTimelineStore } from '../../stores/useTimelineStore'
import type { Student } from '../../types/student'
import { getOilCrabI18n } from './oilCrabI18n'
import { OilCrabPartPicker } from './OilCrabPartPicker'
import {
  evaluateOilCrabTargetState,
  formatOilCrabBlockedReason,
  formatOilCrabTargetLabel,
  getSkillCrabTarget,
  OIL_CRAB_PART_OPTIONS,
  skillTargetsEnemy,
  skillTypeToCrabAction,
} from './oilCrabTargetModel'
import { ExSkillCard } from '../skill-panel/ExSkillCard'
import { ExtraSkillCard } from '../skill-panel/ExtraSkillCard'
import { StudentSkillCard } from '../skill-panel/StudentSkillCard'
import { SkillEventEditor } from '../timeline/SkillEventEditor'
import { EventLog } from '../timeline/EventLog'
import { TimelineLane } from '../timeline/TimelineLane'

function renderWithLocale(node: ReactNode, locale: SupportedLocale = 'zh'): string {
  return renderToStaticMarkup(
    createElement(
      I18nContext.Provider,
      { value: { locale, t: PACKS[locale], setLocale: () => {} } },
      node,
    ),
  )
}

function makeStudent(overrides?: Partial<Student>): Student {
  return {
    Id: 10001,
    IsReleased: [true, true, true],
    DefaultOrder: 1,
    PathName: 'test_student',
    DevName: 'test_student',
    Name: '测试学生',
    School: 'Trinity',
    Club: 'None',
    StarGrade: 3,
    SquadType: 'Main',
    TacticRole: 'DamageDealer',
    Position: 'Middle',
    BulletType: 'Mystic',
    ArmorType: 'LightArmor',
    Street: 2,
    Outdoor: 3,
    Indoor: 2,
    WeaponType: 'AR',
    WeaponImg: 'weapon',
    Cover: false,
    Equipment: ['Hat', 'Hairpin', 'Watch'],
    CollectionBG: 'bg',
    FamilyName: 'Test',
    PersonalName: 'Student',
    SchoolYear: '1',
    CharacterAge: '16',
    Birthday: '1/1',
    CharacterSSRNew: '',
    ProfileIntroduction: '',
    Hobby: '',
    CharacterVoice: '',
    BirthDay: '1/1',
    Illustrator: '',
    Designer: '',
    CharHeightMetric: '160',
    CharHeightImperial: '5\'3"',
    StabilityPoint: 1000,
    AttackPower1: 100,
    AttackPower100: 1000,
    MaxHP1: 1000,
    MaxHP100: 10000,
    DefensePower1: 100,
    DefensePower100: 200,
    HealPower1: 100,
    HealPower100: 1000,
    DodgePoint: 100,
    AccuracyPoint: 100,
    CriticalPoint: 200,
    CriticalDamageRate: 20000,
    AmmoCount: 10,
    AmmoCost: 1,
    Range: 600,
    RegenCost: 700,
    Icon: '10001',
    HasGear: false,
    Skills: {
      E: {
        Name: '主炮轰击',
        Desc: '对敌方造成伤害',
        Parameters: [],
        Cost: [3, 3, 3, 3, 3],
        Duration: 60,
        Range: 600,
        Icon: 'ex_icon',
        Effects: [{ Type: 'Damage', ApplyFrame: 30, Target: 'Enemy', Scale: [5000] }],
        ExtraSkills: [
          {
            Id: 'extra_1',
            Name: '额外炮击',
            Desc: '对敌方造成额外伤害',
            Parameters: [],
            Cost: [0, 0, 0, 0, 0],
            Duration: 45,
            Range: 600,
            Icon: 'extra_icon',
            Effects: [{ Type: 'Damage', ApplyFrame: 20, Target: 'Enemy', Scale: [3000] }],
          },
        ],
      },
      P: {
        Name: '常规炮击',
        Desc: '对敌方造成伤害',
        Parameters: [],
        Duration: 40,
        Range: 600,
        Icon: 'ns_icon',
        Effects: [{ Type: 'Damage', ApplyFrame: 20, Target: 'Enemy', Scale: [2000] }],
      },
      PS: {
        Name: '被动',
        Desc: '',
        Parameters: [],
        Icon: 'ps_icon',
        Effects: [],
      },
      EP: {
        Name: '追击支援',
        Desc: '对敌方造成额外伤害',
        Parameters: [],
        Icon: 'ss_icon',
        Effects: [{ Type: 'Damage', ApplyFrame: 15, Target: 'Enemy', Scale: [1500] }],
      },
      NA: {
        Name: '普攻',
        Desc: '',
        Parameters: [],
        Duration: 30,
        Range: 600,
        Icon: 'na_icon',
        Effects: [],
      },
    },
    ...overrides,
  } as Student
}

beforeEach(() => {
  useBossStore.setState({
    selectedBossId: OIL_CRAB_BOSS_ID,
    selectedDifficulty: 5,
  })
  useOilCrabStore.setState({
    byDifficulty: {},
    revision: 0,
  })
  useTimelineStore.getState().initLanes('normal')
  useSquadStore.getState().setModeConfig('normal')
  useNsSchedulingStore.setState({ config: defaultNsScheduling(6) })
})

describe('oilCrabTargetModel', () => {
  it('exposes all 5 parts with accurate armor, phase, and trilingual copy', () => {
    expect(OIL_CRAB_PART_OPTIONS.map((o) => o.part)).toEqual(['belly', 'left', 'right', 'ship', 'steel'])
    for (const opt of OIL_CRAB_PART_OPTIONS) {
      expect(opt.armor).toBe(OIL_CRAB_PART_ARMOR[opt.part])
    }
    for (const locale of ['zh', 'en', 'ja'] as const) {
      const copy = getOilCrabI18n(locale)
      expect(copy.selector.autoLabel.length).toBeGreaterThan(0)
      expect(copy.selector.invalidBadge.length).toBeGreaterThan(0)
      expect(copy.selector.clickToEdit.length).toBeGreaterThan(0)
      for (const opt of OIL_CRAB_PART_OPTIONS) {
        expect(copy.parts[opt.part].length).toBeGreaterThan(0)
        expect(copy.selector.armorShort[opt.armor].length).toBeGreaterThan(0)
        expect(copy.selector.partPhase[opt.part]).toBe(opt.phase)
      }
    }
  })

  it('prefers explicit crabTarget over switch rules, preserves undefined auto behavior, and reports blocked without fallback', () => {
    const config: CrabConfig = {
      transitionStart: 1700,
      p2Frame: 1800,
      broken: { ship: 1200 },
      windows: [
        { kind: 'left', start: 300, end: 600 },
        { kind: 'steel', start: 2100, end: 2400 },
      ],
      targets: [
        { frame: 0, part: 'ship', action: 'all' },
      ],
    }

    // undefined follows existing auto target rules (targets -> ship at F100)
    const autoP1 = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 100,
      action: 'EX',
      studentId: 10001,
      crabTarget: undefined,
    })
    expect(autoP1.part).toBe('ship')
    expect(autoP1.blocked).toBeUndefined()

    // explicit crabTarget overrides switch rules only for this evaluation
    const explicitBelly = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 100,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'belly',
    })
    expect(explicitBelly.part).toBe('belly')
    expect(explicitBelly.blocked).toBeUndefined()

    // steel in P1 -> blocked without fallback
    const steelInP1 = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 100,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'steel',
    })
    expect(steelInP1.part).toBe('steel')
    expect(steelInP1.blocked).toBe('steel_unavailable_in_p1')

    // left claw outside window in P1 -> same-phase window_closed stripped, EX allowed; NS still ex_only
    const leftOutsideWindow = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 100,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'left',
    })
    expect(leftOutsideWindow.part).toBe('left')
    expect(leftOutsideWindow.blocked).toBeUndefined()

    // left claw inside window with EX -> valid; with NS -> ex_only
    const leftExOpen = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 400,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'left',
    })
    expect(leftExOpen.blocked).toBeUndefined()

    const leftNsOpen = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 400,
      action: 'NS',
      studentId: 10001,
      crabTarget: 'left',
    })
    expect(leftNsOpen.blocked).toBe('ex_only')

    // broken ship at F1300 -> part_broken
    const brokenShip = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 1300,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'ship',
    })
    expect(brokenShip.blocked).toBe('part_broken')

    // transition window at F1750 -> transition
    const inTrans = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 1750,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'belly',
    })
    expect(inTrans.blocked).toBe('transition')

    // ship in P2 -> part_unavailable_in_p2
    const shipInP2 = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 2200,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'ship',
    })
    expect(shipInP2.part).toBe('ship')
    expect(shipInP2.blocked).toBe('part_unavailable_in_p2')

    // steel in P2 inside window -> valid
    const steelInP2Open = evaluateOilCrabTargetState({
      config,
      difficulty: 5,
      frame: 2200,
      action: 'EX',
      studentId: 10001,
      crabTarget: 'steel',
    })
    expect(steelInP2Open.part).toBe('steel')
    expect(steelInP2Open.blocked).toBeUndefined()

    // label formatting & trilingual blocked reasons
    for (const locale of ['zh', 'en', 'ja'] as const) {
      expect(formatOilCrabBlockedReason('window_closed', locale)).toBeTruthy()
      expect(formatOilCrabBlockedReason('steel_unavailable_in_p1', locale)).toBeTruthy()
      const label = formatOilCrabTargetLabel({ crabTarget: 'steel', state: steelInP1, locale })
      expect(label.blocked).toBe(true)
      expect(label.blockedText).toBeTruthy()
      expect(label.text).toBe(getOilCrabI18n(locale).parts.steel)
    }
  })

  it('preserves crabTarget across timeline store add, move, and update', () => {
    const student = makeStudent()
    const store = useTimelineStore.getState()
    store.assignSlot(0, student)
    store.addSkillBlock(0, {
      type: 'ex',
      name: student.Skills.E.Name,
      startFrame: 120,
      studentId: student.Id,
      targetId: -1,
      targetIds: [-1],
      crabTarget: 'ship',
    })

    const added = useTimelineStore.getState().lanes[0].skills[0]
    expect(getSkillCrabTarget(added)).toBe('ship')
    expect(skillTargetsEnemy(added)).toBe(true)
    expect(skillTypeToCrabAction(added.type, added.skillRef?.kind)).toBe('EX')

    // Moving the event keeps crabTarget bound to that event
    useTimelineStore.getState().moveSkillBlock(0, 0, 0, 480)
    const moved = useTimelineStore.getState().lanes[0].skills[0]
    expect(moved.startFrame).toBe(480)
    expect(getSkillCrabTarget(moved)).toBe('ship')

    // Updating crabTarget to undefined returns to auto
    useTimelineStore.getState().updateSkillBlock(0, 0, { crabTarget: undefined })
    const updated = useTimelineStore.getState().lanes[0].skills[0]
    expect(getSkillCrabTarget(updated)).toBeUndefined()
  })
})

describe('Oil Crab UI components', () => {
  it('renders OilCrabPartPicker with 5 real parts, armor, phase, auto, and invalid window alert in zh/en/ja without calibration', () => {
    for (const locale of ['zh', 'en', 'ja'] as const) {
      const copy = getOilCrabI18n(locale)
      const html = renderWithLocale(
        createElement(OilCrabPartPicker, {
          value: 'steel',
          onChange: () => {},
          frame: 60,
          action: 'EX',
          studentId: 10001,
        }),
        locale,
      )
      expect(html).toContain(copy.selector.autoLabel)
      expect(html).toContain(copy.parts.belly)
      expect(html).toContain(copy.parts.left)
      expect(html).toContain(copy.parts.right)
      expect(html).toContain(copy.parts.ship)
      expect(html).toContain(copy.parts.steel)
      expect(html).toContain(copy.selector.armorShort.Unarmed)
      expect(html).toContain(copy.selector.armorShort.LightArmor)
      expect(html).toContain('P1/P2')
      expect(html).toContain('role="alert"')
      expect(html).toContain(copy.selector.invalidBadge)
    }
  })

  it('replaces fixed enemy placeholder on EX, ExtraEX, manual NS and SS cards for Oil Crab only, without affecting allies or other bosses', () => {
    const enemyStudent = makeStudent()
    useSquadStore.getState().assignSlotConfig(0, enemyStudent)

    // Oil Crab: EX, ExtraEX, NS, SS all render OilCrabPartPicker
    const exHtml = renderWithLocale(createElement(ExSkillCard, { student: enemyStudent }), 'zh')
    expect(exHtml).toContain('data-testid="oil-crab-part-picker"')
    expect(exHtml).toContain('损坏的船体')

    const extraHtml = renderWithLocale(
      createElement(ExtraSkillCard, { student: enemyStudent, extraSkill: enemyStudent.Skills.E.ExtraSkills![0] }),
      'zh',
    )
    expect(extraHtml).toContain('data-testid="oil-crab-part-picker"')

    const cardHtml = renderWithLocale(createElement(StudentSkillCard, { student: enemyStudent }), 'zh')
    expect(cardHtml.match(/data-testid="oil-crab-part-picker"/g)?.length).toBe(4)

    // Automatic NS mode must NOT render OilCrabPartPicker for NS (only EX + ExtraEX + SS = 3)
    useNsSchedulingStore.setState({
      config: {
        ...defaultNsScheduling(6),
        enabled: true,
        nsModes: ['automatic', 'manual', 'manual', 'manual', 'manual', 'manual'],
      },
    })
    const autoNsCardHtml = renderWithLocale(createElement(StudentSkillCard, { student: enemyStudent }), 'zh')
    expect(autoNsCardHtml.match(/data-testid="oil-crab-part-picker"/g)?.length).toBe(3)
    useNsSchedulingStore.setState({ config: defaultNsScheduling(6) })

    // Ally-only / self skill on Oil Crab does NOT render OilCrabPartPicker
    const allyStudent = makeStudent({
      Id: 10002,
      Skills: {
        ...enemyStudent.Skills,
        E: {
          ...enemyStudent.Skills.E,
          Effects: [{ Type: 'Buff', ApplyFrame: 15, Target: 'Self', Stat: 'AttackPower', Value: [[1000]] }],
          ExtraSkills: [],
        },
        P: {
          ...enemyStudent.Skills.P,
          Effects: [{ Type: 'Buff', ApplyFrame: 15, Target: 'Self', Stat: 'AttackPower', Value: [[1000]] }],
        },
        EP: {
          ...enemyStudent.Skills.EP,
          Effects: [{ Type: 'Buff', ApplyFrame: 15, Target: 'Self', Stat: 'AttackPower', Value: [[1000]] }],
        },
      },
    })
    useSquadStore.getState().assignSlotConfig(1, allyStudent)
    const allyExHtml = renderWithLocale(createElement(ExSkillCard, { student: allyStudent }), 'zh')
    expect(allyExHtml).not.toContain('data-testid="oil-crab-part-picker"')

    // Other Boss (e.g. Boss 1): does NOT render OilCrabPartPicker
    useBossStore.setState({ selectedBossId: 1 })
    const otherBossExHtml = renderWithLocale(createElement(ExSkillCard, { student: enemyStudent }), 'zh')
    expect(otherBossExHtml).not.toContain('data-testid="oil-crab-part-picker"')
    expect(otherBossExHtml).toContain(PACKS.zh.event_log.target_boss)
  })

  it('renders Oil Crab part picker in SkillEventEditor and part labels in TimelineLane and EventLog', () => {
    const student = makeStudent()
    useTimelineStore.getState().assignSlot(0, student)
    useTimelineStore.getState().addSkillBlock(0, {
      type: 'ex',
      name: student.Skills.E.Name,
      startFrame: 90,
      studentId: student.Id,
      targetId: -1,
      targetIds: [-1],
      crabTarget: 'ship',
    })
    useTimelineStore.getState().addSkillBlock(0, {
      type: 'ex',
      name: student.Skills.E.Name,
      startFrame: 210,
      studentId: student.Id,
      targetId: -1,
      targetIds: [-1],
      crabTarget: 'steel',
    })

    const lanes = useTimelineStore.getState().lanes
    const skill = lanes[0].skills[0]

    // SkillEventEditor shows OilCrabPartPicker on Oil Crab
    const editorHtml = renderWithLocale(
      createElement(SkillEventEditor, { lanes, skill, onSave: () => {}, onClose: () => {} }),
      'zh',
    )
    expect(editorHtml).toContain('data-testid="oil-crab-part-picker"')
    expect(editorHtml).toContain('损坏的船体')

    // TimelineLane renders part labels, invalid marker for steel in P1, and obvious edit button
    const laneHtml = renderWithLocale(
      createElement(TimelineLane, { lane: lanes[0], pxPerFrame: 2 }),
      'zh',
    )
    expect(laneHtml).toContain('船体')
    expect(laneHtml).toContain('钢螯')
    expect(laneHtml).toContain('aria-label="编辑"')
    expect(laneHtml).toContain('点击编辑目标与事件')

    // EventLog renders real Oil Crab part names and invalid badge for steel in P1
    const logHtml = renderWithLocale(createElement(EventLog), 'zh')
    expect(logHtml).toContain('损坏的船体')
    expect(logHtml).toContain('钢铁蟹螯')
    expect(logHtml).toContain('无效')

    // Switching to another Boss restores standard target_boss label
    useBossStore.setState({ selectedBossId: 1 })
    const otherLogHtml = renderWithLocale(createElement(EventLog), 'zh')
    expect(otherLogHtml).toContain(PACKS.zh.event_log.target_boss)
    expect(otherLogHtml).not.toContain('损坏的船体')
  })
})
