import { describe, expect, it } from 'vitest'
import type { Student, SquadType, SkillEffect } from '../types/student'
import type { SkillBlock, StudentLane } from '../types/timeline'
import type { CrabPart } from '../domain/oilCrab'
import { exportNaturalLanguage } from './planExport'

type SkillBlockWithCrabTarget = SkillBlock & { crabTarget?: CrabPart }
import {
  formatFrameTime,
  looksLikeNaturalLanguagePlan,
  parseNaturalLanguageImport,
} from './naturalLanguageImport'

function makeStudent(opts: {
  id: number
  name: string
  squadType?: SquadType
  starGrade?: number
  exName?: string
  exEffects?: SkillEffect[]
  extraSkills?: Student['Skills']['E']['ExtraSkills']
  nsName?: string
  nsEffects?: SkillEffect[]
  gearNsName?: string
  hasGear?: boolean
}): Student {
  const nsSkill = {
    Name: opts.nsName ?? `${opts.name} NS`,
    Desc: '',
    Parameters: [],
    Duration: 45,
    Range: 0,
    Icon: '',
    Effects: opts.nsEffects ?? [{ Type: 'Buff', Target: 'Self', Stat: 'AttackPower_Base', Value: [[10]], Duration: 10_000 }],
  }
  return {
    Id: opts.id,
    Name: opts.name,
    Icon: '',
    School: 'Trinity',
    SquadType: opts.squadType ?? 'Main',
    TacticRole: 'DamageDealer',
    Position: 'Middle',
    StarGrade: opts.starGrade ?? 3,
    BulletType: 'Pierce',
    ArmorType: 'LightArmor',
    WeaponType: 'SMG',
    Cover: false,
    Street: 3,
    Outdoor: 3,
    Indoor: 3,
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
    Range: 500,
    Sight: 600,
    Regen: 700,
    Favor: [],
    HasGear: opts.hasGear ?? false,
    Weapon: { ATK: 0, HP: 0, HEAL: 0 },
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
      E: {
        Name: opts.exName ?? `${opts.name} EX`,
        Desc: '',
        Parameters: [],
        Cost: [3, 3, 3, 3, 3],
        Duration: 60,
        Range: 0,
        Icon: '',
        Effects: opts.exEffects ?? [{ Type: 'Damage', Target: 'Enemy', Scale: [10000] }],
        ...(opts.extraSkills ? { ExtraSkills: opts.extraSkills } : {}),
      },
      P: nsSkill,
      G: opts.gearNsName ? { ...nsSkill, Name: opts.gearNsName } : nsSkill,
      PS: { Name: `${opts.name} PS`, Desc: '', Parameters: [], Icon: '', Effects: [] },
      WP: { Name: `${opts.name} WP`, Desc: '', Parameters: [], Icon: '', Effects: [] },
      EP: { Name: `${opts.name} SS`, Desc: '', Parameters: [], Icon: '', Effects: [] },
    },
  }
}

function buildRoster() {
  const mika = makeStudent({
    id: 10001,
    name: '未花',
    squadType: 'Main',
    exName: 'Kyrie Eleison',
    exEffects: [{ Type: 'Damage', Target: 'Enemy', Scale: [10000] }],
    extraSkills: [
      {
        Id: 'mika_extra_1',
        Name: '星辰流星',
        Desc: '',
        Parameters: [],
        Cost: [0, 0, 0, 0, 0],
        Duration: 45,
        Range: 0,
        Icon: '',
        Effects: [{ Type: 'Damage', Target: 'Enemy', Scale: [5000] }],
      },
    ],
  })
  const hoshinoSwimsuit = makeStudent({
    id: 10002,
    name: '星野（泳装）',
    squadType: 'Main',
    exName: '水上支援',
    exEffects: [{ Type: 'Buff', Target: 'Self', Stat: 'AttackPower_Base', Value: [[30]], Duration: 50_000 }],
  })
  const hoshinoArmed = makeStudent({
    id: 10003,
    name: '星野（临战）',
    squadType: 'Main',
    exName: '战术切换',
    exEffects: [{ Type: 'Shield', Target: 'Self', Scale: [5000], Duration: 30_000 }],
  })
  const ako = makeStudent({
    id: 20001,
    name: '亚子',
    squadType: 'Support',
    exName: '分享爱意',
    exEffects: [{ Type: 'Buff', Target: 'Ally', Stat: 'CriticalPoint', Value: [[3000]], Duration: 16_000 }],
  })
  const himari = makeStudent({
    id: 20002,
    name: '日鞠',
    squadType: 'Support',
    exName: '天才病弱美少女的优雅',
    exEffects: [{ Type: 'Buff', Target: 'Ally', Stat: 'AttackPower_Base', Value: [[10500]], Duration: 13_000 }],
  })
  const roster = new Map<number, Student>([
    [mika.Id, mika],
    [hoshinoSwimsuit.Id, hoshinoSwimsuit],
    [hoshinoArmed.Id, hoshinoArmed],
    [ako.Id, ako],
    [himari.Id, himari],
  ])
  return { mika, hoshinoSwimsuit, hoshinoArmed, ako, himari, roster }
}

describe('naturalLanguageImport', () => {
  it('round-trips planExport.ts exportNaturalLanguage output including multi-word skills and targets', () => {
    const { mika, hoshinoSwimsuit, ako, himari, roster } = buildRoster()
    const lanes: StudentLane[] = [
      {
        slotIndex: 0,
        label: 'STRIKER 1',
        student: mika,
        studentId: mika.Id,
        skills: [
          {
            type: 'ex',
            name: mika.Skills.E.Name,
            startFrame: 700,
            studentId: mika.Id,
            targetIds: [-1],
            targetId: -1,
          },
        ],
      },
      {
        slotIndex: 1,
        label: 'STRIKER 2',
        student: hoshinoSwimsuit,
        studentId: hoshinoSwimsuit.Id,
        skills: [
          {
            type: 'ex',
            name: hoshinoSwimsuit.Skills.E.Name,
            startFrame: 300,
            studentId: hoshinoSwimsuit.Id,
            targetIds: [hoshinoSwimsuit.Id],
            targetId: hoshinoSwimsuit.Id,
          },
        ],
      },
      {
        slotIndex: 4,
        label: 'SPECIAL 1',
        student: ako,
        studentId: ako.Id,
        skills: [
          {
            type: 'ex',
            name: ako.Skills.E.Name,
            startFrame: 660,
            studentId: ako.Id,
            targetIds: [mika.Id, hoshinoSwimsuit.Id],
            targetId: mika.Id,
          },
        ],
      },
      {
        slotIndex: 5,
        label: 'SPECIAL 2',
        student: himari,
        studentId: himari.Id,
        skills: [],
      },
    ]

    const exported = exportNaturalLanguage(lanes)
    const result = parseNaturalLanguageImport(exported, roster, { maxFrame: 5400 })

    expect(result.canApply).toBe(true)
    expect(result.errorCount).toBe(0)
    expect(result.plan).not.toBeNull()
    expect(result.preview.formationExplicit).toBe(true)
    expect(result.preview.mode).toBe('normal')
    expect(result.preview.strikers.map(s => s.Id)).toEqual([mika.Id, hoshinoSwimsuit.Id])
    expect(result.preview.specials.map(s => s.Id)).toEqual([ako.Id, himari.Id])

    expect(result.preview.events).toHaveLength(3)
    expect(result.preview.events[0]).toMatchObject({
      frame: 300,
      caster: hoshinoSwimsuit,
      skillRef: { kind: 'ex' },
      targetIds: [hoshinoSwimsuit.Id],
    })
    expect(result.preview.events[1]).toMatchObject({
      frame: 660,
      caster: ako,
      skillRef: { kind: 'ex' },
      targetIds: [mika.Id, hoshinoSwimsuit.Id],
    })
    expect(result.preview.events[2]).toMatchObject({
      frame: 700,
      caster: mika,
      skillRef: { kind: 'ex' },
      targetIds: [-1],
    })
    expect(formatFrameTime(700)).toBe('0:23.333')
  })

  it('parses common shorthand formats (700帧, 750f, m:ss, 23.5s, EX/NS/EX2) and infers formation', () => {
    const { mika, hoshinoSwimsuit, ako, roster } = buildRoster()
    const text = [
      '# 注释行会被忽略',
      '700帧 亚子 EX 未花',
      '750f 星野(泳装) EX',
      '0:30 未花 EX Boss',
      '31.5s 未花 EX2 Boss',
      '1:05 未花 NS 自身',
    ].join('\n')

    const result = parseNaturalLanguageImport(text, roster, { maxFrame: 5400 })
    expect(result.canApply).toBe(true)
    expect(result.issues).toEqual([])
    expect(result.preview.formationExplicit).toBe(false)
    expect(result.preview.strikers.map(s => s.Id)).toEqual([mika.Id, hoshinoSwimsuit.Id])
    expect(result.preview.specials.map(s => s.Id)).toEqual([ako.Id])
    expect(result.preview.events.map(e => [e.frame, e.caster.Id, e.skillRef, e.targetIds])).toEqual([
      [700, ako.Id, { kind: 'ex' }, [mika.Id]],
      [750, hoshinoSwimsuit.Id, { kind: 'ex' }, [hoshinoSwimsuit.Id]],
      [900, mika.Id, { kind: 'ex' }, [-1]],
      [945, mika.Id, { kind: 'extra_ex', extraSkillId: 'mika_extra_1' }, [-1]],
      [1950, mika.Id, { kind: 'gear_public' }, [mika.Id]],
    ])
    expect(result.plan?.lanes.flatMap(l => l.skills).every(s => s.triggerSource === 'manual' && s.trigger?.source === 'manual')).toBe(true)
  })

  it('reports ambiguity, out-of-range frames, invalid lines, and blocks atomic apply', () => {
    const { roster } = buildRoster()
    const text = [
      '700帧 星野 EX 自身',          // 歧义：星野（泳装） vs 星野（临战）
      '5401帧 未花 EX Boss',        // 越界 > 5400
      '-5帧 未花 EX Boss',          // 越界 < 0
      '1:75 未花 EX Boss',          // 非法时间（秒 >= 60）
      '[3.50 Cost] 亚子 分享爱意 -> 未花', // Cost 导出不支持
      '这是一行无效内容',            // 无效行
      '700帧 亚子 EX',              // select-ally 缺少目标
      '700帧 未花 不存在的技能 Boss', // 未知技能
      '800帧 未花 EX Boss',         // 合法行（预览中仍可见，但因其他行报错而禁止应用）
    ].join('\n')

    const result = parseNaturalLanguageImport(text, roster, { maxFrame: 5400 })
    expect(result.canApply).toBe(false)
    expect(result.plan).toBeNull()
    expect(result.preview.events).toHaveLength(1)
    expect(result.preview.events[0]?.frame).toBe(800)

    const codes = result.issues.map(i => [i.lineNumber, i.code])
    expect(codes).toEqual([
      [1, 'ambiguous_student'],
      [2, 'frame_out_of_range'],
      [3, 'frame_out_of_range'],
      [4, 'invalid_time'],
      [5, 'cost_only_unsupported'],
      [6, 'invalid_line'],
      [7, 'missing_target'],
      [8, 'unknown_skill'],
    ])
    expect(result.issues[0]?.candidates).toEqual(['星野（泳装）', '星野（临战）'])
  })

  it('validates explicit formation constraints (squad type mismatch, out-of-formation, duplicates, overflow)', () => {
    const { roster } = buildRoster()
    const text = [
      '[编队]',
      'striker:未花,未花,亚子',
      'special:日鞠',
      '[轴]',
      '700帧 亚子 EX 未花',
      '720帧 日鞠 EX 星野（泳装）',
    ].join('\n')

    const result = parseNaturalLanguageImport(text, roster)
    expect(result.canApply).toBe(false)
    expect(result.issues.map(i => [i.lineNumber, i.severity, i.code])).toEqual([
      [2, 'warning', 'duplicate_student'],
      [2, 'error', 'squad_type_mismatch'],
      [5, 'error', 'caster_not_in_formation'],
      [6, 'error', 'target_not_in_formation'],
    ])

    // Slot overflow (>6 strikers)
    const many = new Map<number, Student>()
    for (let i = 1; i <= 7; i++) {
      const s = makeStudent({ id: 30000 + i, name: `前排${i}`, squadType: 'Main' })
      many.set(s.Id, s)
    }
    const overflow = parseNaturalLanguageImport(
      `[编队]\nstriker:${Array.from({ length: 7 }, (_, i) => `前排${i + 1}`).join(',')}`,
      many,
    )
    expect(overflow.canApply).toBe(false)
    expect(overflow.issues.some(i => i.code === 'slot_overflow')).toBe(true)
    expect(overflow.issues.some(i => i.code === 'no_events')).toBe(false)

    // Valid formation-only input (no errors) emits no_events warning and remains applicable
    const formationOnly = parseNaturalLanguageImport('[编队]\nstriker:未花\nspecial:亚子', roster)
    expect(formationOnly.canApply).toBe(true)
    expect(formationOnly.issues.map(i => [i.lineNumber, i.severity, i.code])).toEqual([
      [0, 'warning', 'no_events'],
    ])
  })

  it('upgrades to total_assault (6+4) when 5+ strikers or 3+ specials are present', () => {
    const roster = new Map<number, Student>()
    for (let i = 1; i <= 5; i++) {
      const s = makeStudent({ id: 40000 + i, name: `主C${i}`, squadType: 'Main' })
      roster.set(s.Id, s)
    }
    const result = parseNaturalLanguageImport(
      '[编队]\nstriker:主C1,主C2,主C3,主C4,主C5\n[轴]\n0:10 主C1 EX Boss',
      roster,
    )
    expect(result.canApply).toBe(true)
    expect(result.plan?.mode).toBe('total_assault')
    expect(result.plan?.slots).toHaveLength(10)
    expect(result.plan?.lanes).toHaveLength(10)
  })

  it('distinguishes natural language text from share codes', () => {
    expect(looksLikeNaturalLanguagePlan('700帧 未花 EX Boss')).toBe(true)
    expect(looksLikeNaturalLanguagePlan('[编队]\nstriker:未花')).toBe(true)
    expect(looksLikeNaturalLanguagePlan('0:23.333 未花 Kyrie Eleison -> Boss')).toBe(true)
    expect(looksLikeNaturalLanguagePlan('eyJ2ZXIiOiI1LjAuMCJ9')).toBe(false)
  })

  it('round-trips per-skill crabTarget via exportNaturalLanguage and parseNaturalLanguageImport', () => {
    const { mika, hoshinoSwimsuit, roster } = buildRoster()
    const mikaSkills: SkillBlockWithCrabTarget[] = [
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 120, studentId: mika.Id, targetIds: [-1], targetId: -1 },
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 240, studentId: mika.Id, targetIds: [-1], targetId: -1, crabTarget: 'belly' },
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 360, studentId: mika.Id, targetIds: [-1], targetId: -1, crabTarget: 'left' },
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 480, studentId: mika.Id, targetIds: [-1, hoshinoSwimsuit.Id], targetId: -1, crabTarget: 'right' },
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 600, studentId: mika.Id, targetIds: [-1], targetId: -1, crabTarget: 'ship' },
      { type: 'ex', name: mika.Skills.E.Name, startFrame: 720, studentId: mika.Id, targetIds: [-1], targetId: -1, crabTarget: 'steel' },
    ]
    const lanes: StudentLane[] = [
      { slotIndex: 0, label: 'STRIKER 1', student: mika, studentId: mika.Id, skills: mikaSkills },
      { slotIndex: 1, label: 'STRIKER 2', student: hoshinoSwimsuit, studentId: hoshinoSwimsuit.Id, skills: [] },
    ]

    const exported = exportNaturalLanguage(lanes)
    expect(exported).toContain('-> Boss\n')
    expect(exported).toContain('-> Boss(蟹腹)')
    expect(exported).toContain('-> Boss(左螯)')
    expect(exported).toContain('-> Boss(右螯), 星野（泳装）')
    expect(exported).toContain('-> Boss(损坏的船体)')
    expect(exported).toContain('-> Boss(钢铁蟹螯)')

    const imported = parseNaturalLanguageImport(exported, roster, { maxFrame: 5400 })
    expect(imported.canApply).toBe(true)
    expect(imported.errorCount).toBe(0)
    expect(imported.preview.events.map(e => [e.frame, e.targetIds, e.crabTarget])).toEqual([
      [120, [-1], undefined],
      [240, [-1], 'belly'],
      [360, [-1], 'left'],
      [480, [-1, hoshinoSwimsuit.Id], 'right'],
      [600, [-1], 'ship'],
      [720, [-1], 'steel'],
    ])
    const restoredBlocks = imported.plan!.lanes[0].skills as SkillBlockWithCrabTarget[]
    expect(restoredBlocks.map(b => [b.startFrame, b.targetIds, b.crabTarget])).toEqual([
      [120, [-1], undefined],
      [240, [-1], 'belly'],
      [360, [-1], 'left'],
      [480, [-1, hoshinoSwimsuit.Id], 'right'],
      [600, [-1], 'ship'],
      [720, [-1], 'steel'],
    ])
  })

  it('parses shorthand crabTarget forms and rejects invalid or conflicting crab parts without silent fallback', () => {
    const { mika, roster } = buildRoster()
    const validText = [
      '100帧 未花 EX Boss（左螯）',
      '200帧 未花 EX Boss:ship',
      '300帧 未花 EX 钢螯',
      '400帧 未花 EX right',
      '500帧 未花 EX Boss',
    ].join('\n')
    const valid = parseNaturalLanguageImport(validText, roster, { maxFrame: 5400 })
    expect(valid.canApply).toBe(true)
    expect(valid.preview.events.map(e => [e.frame, e.caster.Id, e.targetIds, e.crabTarget])).toEqual([
      [100, mika.Id, [-1], 'left'],
      [200, mika.Id, [-1], 'ship'],
      [300, mika.Id, [-1], 'steel'],
      [400, mika.Id, [-1], 'right'],
      [500, mika.Id, [-1], undefined],
    ])

    const invalidText = [
      '100帧 未花 EX Boss(未知部位)',
      '200帧 未花 EX Boss()',
      '300帧 未花 EX Boss(左螯), Boss(右螯)',
    ].join('\n')
    const invalid = parseNaturalLanguageImport(invalidText, roster, { maxFrame: 5400 })
    expect(invalid.canApply).toBe(false)
    expect(invalid.plan).toBeNull()
    expect(invalid.issues.map(i => [i.lineNumber, i.code])).toEqual([
      [1, 'unknown_target'],
      [2, 'unknown_target'],
      [3, 'unknown_target'],
    ])
  })
})
