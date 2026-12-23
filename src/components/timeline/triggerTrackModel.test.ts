import { describe, expect, it } from 'vitest'
import type { Student } from '../../types/student'
import type { SkillBlock } from '../../types/timeline'
import type { EffectAuditRecord, NsScheduleRecord, SimulationResult } from '../../engine/model/types'
import { buildAutoNsLaneBlocks, buildTriggerTrackModel } from './triggerTrackModel'

function makeStudent(id: number, overrides: Partial<Student> = {}): Student {
  return {
    Id: id,
    Name: `Student-${id}`,
    Icon: 'test',
    School: 'Millennium',
    SquadType: 'Main',
    TacticRole: 'DamageDealer',
    Position: 'Middle',
    StarGrade: 3,
    BulletType: 'Pierce',
    ArmorType: 'LightArmor',
    WeaponType: 'AR',
    Cover: false,
    Street: 2,
    Outdoor: 2,
    Indoor: 2,
    ATK: 1000,
    HP: 10000,
    DEF: 100,
    HEAL: 1000,
    Dodge: 100,
    Accuracy: 100,
    Crit: 100,
    CritDMG: 20000,
    Ammo: 10,
    AmmoCost: 1,
    Range: 600,
    Sight: 600,
    Regen: 700,
    Favor: [],
    Skills: {
      N: {
        Frames: {
          AttackEnterDuration: 10,
          AttackStartDuration: 10,
          AttackEndDuration: 10,
          AttackBurstRoundOverDelay: 10,
          AttackIngDuration: 10,
          AttackReloadDuration: 30,
        },
      },
      E: { Name: 'EX', Desc: '', Parameters: [], Cost: [3], Duration: 60, Range: 600, Icon: '', Effects: [] },
      P: { Name: 'NS', Desc: '', Parameters: [], Duration: 45, Range: 600, Icon: '', Effects: [] },
      G: { Name: 'NS+', Desc: '', Parameters: [], Duration: 45, Range: 600, Icon: '', Effects: [] },
      PS: { Name: 'PS', Desc: '', Parameters: [], Icon: '', Effects: [] },
      WP: { Name: 'WP', Desc: '', Parameters: [], Icon: '', Effects: [] },
      EP: {
        Name: 'SS',
        Desc: '',
        Parameters: [],
        Icon: '',
        Effects: [{ Type: 'Buff', Stat: 'AttackPower_Coefficient', Duration: 10000 }],
      },
    },
    Weapon: { ATK: 100, HP: 100, HEAL: 100 },
    HasGear: false,
    ...overrides,
  }
}

function makeSimulation(
  overrides: Partial<Pick<SimulationResult, 'effectAudit' | 'nsScheduling' | 'actionLogs' | 'maxFrame'>> = {},
): Pick<SimulationResult, 'effectAudit' | 'nsScheduling' | 'actionLogs' | 'maxFrame'> {
  return {
    maxFrame: 5400,
    effectAudit: [],
    actionLogs: [],
    nsScheduling: { slots: [], records: [] },
    ...overrides,
  }
}

function epAudit(overrides: Partial<EffectAuditRecord> = {}): EffectAuditRecord {
  return {
    frame: 0,
    issuerId: 99999,
    targetIds: [99999],
    skillRef: { kind: 'extra_passive' },
    effectIndex: 0,
    effectType: 'Buff',
    action: 'applied',
    stat: 'AttackPower_Coefficient',
    ...overrides,
  }
}

function nsRecord(overrides: Partial<NsScheduleRecord> = {}): NsScheduleRecord {
  return {
    id: 'ns-1',
    studentId: 99999,
    slotIndex: 0,
    skillRef: { kind: 'public' },
    triggerFrame: 600,
    castFrame: 600,
    status: 'executed',
    waits: [],
    ...overrides,
  }
}

describe('triggerTrackModel', () => {
  it('does not emit a fake frame-0 SS trigger just because EP has Buff/Special', () => {
    const conditionalStudent = makeStudent(99999, {
      Skills: {
        ...makeStudent(99999).Skills,
        EP: {
          Name: '条件被动',
          Desc: '',
          Parameters: [],
          Icon: '',
          Effects: [
            { Type: 'Buff', Stat: 'AttackPower_Coefficient', Duration: 15000 },
            { Type: 'Special', Key: 'Focus' },
          ],
        },
      },
    })

    const withoutSim = buildTriggerTrackModel({
      student: conditionalStudent,
      slotIndex: 0,
      skills: [],
      simulation: null,
    })
    expect(withoutSim.ssMode).toBe('conditional')
    expect(withoutSim.permanentSs).toBeNull()
    expect(withoutSim.hasConditionalSs).toBe(true)
    expect(withoutSim.markers).toHaveLength(0)

    const withSim = buildTriggerTrackModel({
      student: conditionalStudent,
      slotIndex: 0,
      skills: [],
      simulation: makeSimulation(),
    })
    expect(withSim.ssMode).toBe('conditional')
    expect(withSim.permanentSs).toBeNull()
    expect(withSim.markers).toHaveLength(0)
  })

  it('marks true battle-start permanent SS explicitly instead of a generic dot', () => {
    // 20000 (亚子/Kotama 等开场常驻 SS，或在审计中以 entry- 开场且无过期)
    const student = makeStudent(99998)
    const sim = makeSimulation({
      effectAudit: [
        epAudit({
          issuerId: 99998,
          sourceEventId: 'entry-0-extra_passive',
          frame: 0,
          effectId: 11,
          stat: 'RegenCost_Coefficient',
        }),
      ],
    })

    const model = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      skills: [],
      simulation: sim,
    })

    expect(model.ssMode).toBe('permanent')
    expect(model.permanentSs).toEqual({
      startFrame: 0,
      skillName: 'SS',
      effectCount: 1,
      stats: ['RegenCost_Coefficient'],
    })
    expect(model.markers).toHaveLength(0)
  })

  it('distinguishes timed opening SS and actual conditional SS triggers from permanent SS', () => {
    const student = makeStudent(99997)
    const sim = makeSimulation({
      effectAudit: [
        // 限时开场（有 expiresAt）不是常驻
        epAudit({
          issuerId: 99997,
          sourceEventId: 'entry-0-extra_passive',
          frame: 0,
          effectId: 1,
          expiresAt: 450,
        }),
        // 自动联动实际触发（同帧 2 条效果应合并为 1 个标记）
        epAudit({
          issuerId: 99997,
          sourceEventId: 'auto-ss-0-0',
          frame: 360,
          effectId: 2,
          expiresAt: 660,
          stat: 'AttackPower_Coefficient',
        }),
        epAudit({
          issuerId: 99997,
          sourceEventId: 'auto-ss-0-0',
          frame: 360,
          effectId: 3,
          expiresAt: 660,
          stat: 'CriticalDamageRate_Coefficient',
        }),
      ],
    })

    const model = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      skills: [],
      simulation: sim,
    })

    expect(model.permanentSs).toBeNull()
    expect(model.actualSsCount).toBe(2)
    expect(model.markers.map((m) => [m.frame, m.source, m.state, m.count])).toEqual([
      [0, 'opening', 'actual', 1],
      [360, 'auto', 'actual', 2],
    ])
  })

  it('distinguishes NS condition-ready (waiting/rejected) from actual NS cast', () => {
    const student = makeStudent(99999)
    const sim = makeSimulation({
      nsScheduling: {
        slots: [],
        records: [
          nsRecord({ id: 'ns-1', triggerFrame: 600, castFrame: 615, status: 'executed' }),
          nsRecord({ id: 'ns-2', triggerFrame: 1200, castFrame: undefined, status: 'waiting' }),
          nsRecord({ id: 'ns-3', triggerFrame: 1800, castFrame: undefined, status: 'rejected', message: '目标缺失' }),
        ],
      },
    })

    const model = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      skills: [],
      simulation: sim,
    })

    expect(model.actualNsCount).toBe(1)
    expect(model.conditionNsCount).toBe(2)
    expect(model.markers.map((m) => [m.frame, m.state, m.readyFrame])).toEqual([
      [615, 'actual', 600],
      [1200, 'condition', 1200],
      [1800, 'condition', 1800],
    ])
  })

  it('deduplicates automatic NS and manual NS at the same frame or ready frame', () => {
    const student = makeStudent(99999)
    const manualSkills: SkillBlock[] = [
      { type: 'ns', name: 'NS', startFrame: 600, studentId: 99999 },
      { type: 'ns', name: 'NS', startFrame: 1200, studentId: 99999 },
      { type: 'ns', name: 'NS', startFrame: 2400, studentId: 99999 },
    ]
    const sim = makeSimulation({
      nsScheduling: {
        slots: [],
        records: [
          // F600 就绪、F615 实际施放 -> 与 F600 手动去重
          nsRecord({ id: 'ns-1', triggerFrame: 600, castFrame: 615, status: 'executed' }),
          // F1200 仅条件就绪未施放 -> 手动确认升级为实际触发且去重
          nsRecord({ id: 'ns-2', triggerFrame: 1200, castFrame: undefined, status: 'waiting' }),
        ],
      },
    })

    const model = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      skills: manualSkills,
      simulation: sim,
    })

    expect(model.markers).toHaveLength(3)
    expect(model.actualNsCount).toBe(3)
    expect(model.conditionNsCount).toBe(0)
    expect(model.markers[0]).toMatchObject({ frame: 615, state: 'actual', source: 'auto', dedupedManual: true })
    expect(model.markers[1]).toMatchObject({ frame: 1200, state: 'actual', source: 'manual', dedupedManual: true })
    expect(model.markers[2]).toMatchObject({ frame: 2400, state: 'actual', source: 'manual' })
  })

  it('builds deduplicated auto NS lane blocks for TimelineLane', () => {
    const student = makeStudent(99999)
    const manualSkills: SkillBlock[] = [
      { type: 'ns', name: 'NS', startFrame: 600, studentId: 99999 },
    ]
    const sim = makeSimulation({
      actionLogs: [
        {
          recordId: 'act-1',
          studentId: 99999,
          slotIndex: 0,
          actionType: 'NS',
          startFrame: 600,
          effectFrame: 620,
          endFrame: 645,
          wasInterrupted: false,
          isManualOverride: false,
          status: 'completed',
          nsScheduleId: 'ns-1',
          triggerFrame: 600,
        },
        {
          recordId: 'act-2',
          studentId: 99999,
          slotIndex: 0,
          actionType: 'NS',
          startFrame: 1210,
          effectFrame: 1230,
          endFrame: 1255,
          wasInterrupted: false,
          isManualOverride: false,
          status: 'completed',
          nsScheduleId: 'ns-2',
          triggerFrame: 1200,
        },
      ],
      nsScheduling: {
        slots: [],
        records: [
          nsRecord({ id: 'ns-1', triggerFrame: 600, castFrame: 600, actionId: 'act-1', status: 'executed' }),
          nsRecord({ id: 'ns-2', triggerFrame: 1200, castFrame: 1210, actionId: 'act-2', status: 'executed' }),
          nsRecord({ id: 'ns-3', triggerFrame: 1800, castFrame: undefined, status: 'waiting' }),
        ],
      },
    })

    const blocks = buildAutoNsLaneBlocks({
      student,
      slotIndex: 0,
      gearLevel: 0,
      skills: manualSkills,
      simulation: sim,
    })

    expect(blocks).toEqual([
      {
        id: 'ns-2',
        startFrame: 1210,
        endFrame: 1255,
        readyFrame: 1200,
        effectFrame: 1230,
        interrupted: false,
        status: 'completed',
        skillName: 'NS',
      },
    ])
  })

  it('selects NS vs NS+ according to gearLevel (0 vs >=1)', () => {
    const student = makeStudent(99999, { HasGear: true })
    const simPublic = makeSimulation({
      nsScheduling: {
        slots: [],
        records: [
          nsRecord({ id: 'ns-p', skillRef: { kind: 'public' }, triggerFrame: 600, castFrame: 600, status: 'executed' }),
        ],
      },
    })
    const simGear = makeSimulation({
      nsScheduling: {
        slots: [],
        records: [
          nsRecord({ id: 'ns-g', skillRef: { kind: 'gear_public' }, triggerFrame: 600, castFrame: 600, status: 'executed' }),
        ],
      },
    })

    const blocksNoGear = buildAutoNsLaneBlocks({
      student,
      slotIndex: 0,
      gearLevel: 0,
      skills: [],
      simulation: simPublic,
    })
    const blocksWithGear = buildAutoNsLaneBlocks({
      student,
      slotIndex: 0,
      gearLevel: 1,
      skills: [],
      simulation: simGear,
    })

    expect(blocksNoGear[0]?.skillName).toBe('NS')
    expect(blocksWithGear[0]?.skillName).toBe('NS+')

    const modelNoGear = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      gearLevel: 0,
      skills: [],
      simulation: simPublic,
    })
    const modelWithGear = buildTriggerTrackModel({
      student,
      slotIndex: 0,
      gearLevel: 1,
      skills: [],
      simulation: simGear,
    })

    expect(modelNoGear.markers[0]?.detail).toContain('NS · ')
    expect(modelWithGear.markers[0]?.detail).toContain('NS+ · ')
  })
})
