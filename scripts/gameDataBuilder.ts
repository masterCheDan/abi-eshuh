/**
 * 统一数据构建器（唯一 source of truth）。
 *
 * 从 SchaleDB 原始 `data/students.json` / `data/raids.json` / `data/equipment.json` / `data/enemies.json`
 * 生成精简后的 `students.min.json` / `bosses.min.json` / `equipment.min.json`，同一产物同时写入：
 *   - src/data    （测试与静态模块使用）
 *   - public/data （运行时 fetch）
 *
 * 运行：node scripts/gameDataBuilder.ts
 * 依赖：Node >= 23.6（原生 TS 类型剥离），无第三方依赖。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import catalog from '../src/domain/rules/catalog.json' with { type: 'json' }
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

/** Effect 保留字段（与旧 minify_students.py 的 keep_keys 一致）。 */
const KEEP_EFFECT_KEYS = new Set([
  'Type', 'ApplyFrame', 'Duration', 'Scale', 'Hits', 'Target', 'Stat', 'Value', 'Period',
  'SummonId', 'Chance', 'Condition', 'StackLabel', 'StackSame',
  'Block', 'CriticalCheck', 'Channel', 'Icon', 'Key', 'CasterStat', 'ExtraStatSource', 'ExtraStatRate',
  'ValueType', 'Uses', 'DescParamId', 'TargetCount',
])

const EQUIPMENT_CATEGORIES = new Set([
  'Hat', 'Gloves', 'Shoes',
  'Bag', 'Badge', 'Hairpin',
  'Charm', 'Watch', 'Necklace',
])

/** 总力战难度等级表（Normal..Lunatic 0..7） */
const RAID_DIFFICULTY_LEVELS = [17, 25, 35, 50, 70, 80, 90, 90]

/**
 * 数据修正：这些学生的 EX 文本为“指定 1 名友方”，但 SchaleDB 原始 Target 写成
 * AllyMain（全体前锋）。与忧（10035）等正常单体技能一致，规范化为 Ally。
 * 伊吹（泳装）20060 为特殊机制，不在此列。
 */
const SINGLE_ALLY_EX_IDS = new Set([
  '10030', '10064', '10085', '10089', '10117', '10123', '10149',
  '20008', '20020', '20039', '20041', '20048', '20050', '20064',
])

type RawEffect = Record<string, unknown>
type RawSkill = Record<string, unknown>

function interpolateStandardStat(stat1: number, stat100: number, level: number): number {
  const levelScale = Number(((level - 1) / 99).toFixed(4))
  return Math.ceil(Number(Math.round(Number((stat1 + (stat100 - stat1) * levelScale).toFixed(4))).toFixed(4)))
}

function cleanEffects(effects: unknown): RawEffect[] {
  if (!Array.isArray(effects)) return []
  return effects
    .filter((effect): effect is RawEffect => !!effect && typeof effect === 'object')
    // Damage estimation must see unimplemented modifiers too, so it can report exclusions.
    .map(effect => ['Damage', 'DamageDebuff'].includes(String(effect.Type)) ? { ...effect }
      : Object.fromEntries(Object.entries(effect).filter(([key]) => KEEP_EFFECT_KEYS.has(key))))
}

function cleanEx(skill: RawSkill | undefined | null): Record<string, unknown> | null {
  if (!skill) return null
  const cleaned: Record<string, unknown> = {
    Name: skill.Name ?? '',
    Desc: skill.Desc ?? '',
    Parameters: skill.Parameters ?? [],
    Cost: skill.Cost ?? [],
    Duration: skill.Duration ?? 0,
    Range: skill.Range ?? 0,
    Radius: skill.Radius ?? null,
    Icon: skill.Icon ?? '',
    ...(typeof skill.TargetCount === 'string' ? { TargetCount: skill.TargetCount } : {}),
    Effects: cleanEffects(skill.Effects),
  }
  if (Array.isArray(skill.ExtraSkills)) {
    cleaned.ExtraSkills = skill.ExtraSkills.map(extra => {
      const es = extra as RawSkill
      return {
        Id: es.Id ?? null,
        Name: es.Name ?? '',
        Desc: es.Desc ?? '',
        Parameters: es.Parameters ?? [],
        Cost: es.Cost ?? [],
        Duration: es.Duration ?? 0,
        Range: es.Range ?? 0,
        Radius: es.Radius ?? null,
        Icon: es.Icon ?? '',
        ...(typeof es.TargetCount === 'string' ? { TargetCount: es.TargetCount } : {}),
        Effects: cleanEffects(es.Effects),
      }
    })
  }
  return cleaned
}

function cleanPublic(skill: RawSkill | undefined | null): Record<string, unknown> | null {
  if (!skill) return null
  return {
    Name: skill.Name ?? '',
    Desc: skill.Desc ?? '',
    Parameters: skill.Parameters ?? [],
    Duration: skill.Duration ?? 0,
    Range: skill.Range ?? 0,
    Radius: skill.Radius ?? null,
    Icon: skill.Icon ?? '',
    ...(typeof skill.TargetCount === 'string' ? { TargetCount: skill.TargetCount } : {}),
    Effects: cleanEffects(skill.Effects),
  }
}

function cleanPassive(skill: RawSkill | undefined | null): Record<string, unknown> | null {
  if (!skill) return null
  return {
    Name: skill.Name ?? '',
    Desc: skill.Desc ?? '',
    Parameters: skill.Parameters ?? [],
    Icon: skill.Icon ?? '',
    ...(typeof skill.TargetCount === 'string' ? { TargetCount: skill.TargetCount } : {}),
    Effects: cleanEffects(skill.Effects),
  }
}

function cleanNormal(skill: RawSkill | undefined | null): Record<string, unknown> | null {
  if (!skill) return null
  // 普攻是一棵动作数据树，不使用技能效果的精简白名单：保留 FormChange、
  // FixedFrameRate 和伤害修正字段。新增字段由规则门禁报告，不能在构建时丢弃。
  return structuredClone(skill)
}

function normalizeSingleAllyEx(ex: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!ex) return ex
  for (const effect of ex.Effects as RawEffect[]) {
    const target = effect.Target
    if (target === 'AllyMain') {
      effect.Target = 'Ally'
    } else if (Array.isArray(target)) {
      effect.Target = target.map(value => value === 'AllyMain' ? 'Ally' : value)
    }
  }
  return ex
}

/**
 * 泳装伊吹 20060：基础 EX 中的暴伤 Buff 属于变形技能「选哪个好呢？」，
 * SchaleDB 原始数据把它错位放在基础 EX Effects。这里移动到 CH0347Ex02，
 * 避免首放「伊吹的好朋友！」时错误地给全体前锋加暴伤。
 */
function normalizeIbukiSwimsuitEx(ex: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!ex) return ex
  const baseEffects = (ex.Effects as RawEffect[] | undefined) ?? []
  const critIndex = baseEffects.findIndex(effect =>
    effect.Type === 'Buff' && effect.Stat === 'CriticalDamageRate_Coefficient')
  if (critIndex < 0) return ex
  const [critEffect] = baseEffects.splice(critIndex, 1)
  const target = ((ex.ExtraSkills as RawSkill[] | undefined) ?? []).find(extra => extra.Id === 'CH0347Ex02')
  if (!target) return ex
  target.Effects = critEffect ? [critEffect] : []
  return ex
}

/**
 * 乐队状态施放源：和纱/好美/夏/爱莉的 EX 按技能等级施加 CH0220_Public 层数。
 * 人工核对 Desc 后显式登记（禁止从文本推导）；Value 行按 EX 等级 1-5 索引。
 */
const BAND_STATE_EX_IDS: Readonly<Record<string, readonly (readonly number[])[]>> = catalog.band.exGrants

function appendBandStateEx(ex: Record<string, unknown> | null, sid: string): Record<string, unknown> | null {
  if (!ex) return ex
  const layers = BAND_STATE_EX_IDS[sid]
  if (!layers) return ex
  const effects = (ex.Effects as RawEffect[] | undefined) ?? []
  effects.push({ Type: 'Special', Target: 'Self', Key: 'CH0220_Public', Value: layers })
  ex.Effects = effects
  return ex
}

function buildStudents(raw: Record<string, RawSkill>): Record<string, unknown> {
  const minified: Record<string, unknown> = {}
  for (const [sid, s] of Object.entries(raw)) {
    const skills = (s.Skills ?? {}) as Record<string, RawSkill | undefined>
    const weapon = (s.Weapon ?? {}) as RawEffect
    const gear = (s.Gear ?? {}) as RawEffect
    const favorTypes = Array.isArray(s.FavorStatType) ? s.FavorStatType : []
    const favorValues = Array.isArray(s.FavorStatValue) ? s.FavorStatValue : []

    const favorStats = favorTypes.map((t, index) => ({
      t,
      v: favorValues.map(row => Array.isArray(row) ? Number(row[index] ?? 0) : 0),
    }))

    let ex = cleanEx(skills.Ex)
    if (SINGLE_ALLY_EX_IDS.has(sid)) ex = normalizeSingleAllyEx(ex)
    if (sid === '20060') ex = normalizeIbukiSwimsuitEx(ex)
    ex = appendBandStateEx(ex, sid)

    const hasGear = Array.isArray(gear.Released)
      ? (gear.Released as unknown[]).some(Boolean)
      : false
    const gearStats = hasGear && Array.isArray(gear.StatType) && Array.isArray(gear.StatValue) && gear.StatType.length > 0
      ? { StatType: gear.StatType, StatValue: gear.StatValue }
      : undefined
    const favorAlts = Array.isArray(s.FavorAlts) && s.FavorAlts.length > 0 ? s.FavorAlts : undefined

    minified[sid] = {
      Id: s.Id,
      Name: s.Name,
      // SchaleDB 部分学生 Icon 为 null（联动/早期数据）；头像资源按学生 ID 命名，
      // 与 fetch-images.mjs 的 `s.Icon || id` 命名约定对齐。
      Icon: s.Icon ?? String(s.Id),
      School: s.School ?? '',
      SquadType: s.SquadType ?? '',
      TacticRole: s.TacticRole ?? '',
      Position: s.Position ?? '',
      StarGrade: s.StarGrade ?? 1,
      BulletType: s.BulletType ?? '',
      ArmorType: s.ArmorType ?? '',
      WeaponType: s.WeaponType ?? '',
      Cover: s.Cover ?? false,
      Street: s.StreetBattleAdaptation ?? 0,
      Outdoor: s.OutdoorBattleAdaptation ?? 0,
      Indoor: s.IndoorBattleAdaptation ?? 0,
      ATK1: s.AttackPower1 ?? 0,
      ATK: s.AttackPower100 ?? 0,
      HP1: s.MaxHP1 ?? 0,
      HP: s.MaxHP100 ?? 0,
      DEF1: s.DefensePower1 ?? 0,
      DEF: s.DefensePower100 ?? 0,
      HEAL1: s.HealPower1 ?? 0,
      HEAL: s.HealPower100 ?? 0,
      Dodge: s.DodgePoint ?? 0,
      Accuracy: s.AccuracyPoint ?? 0,
      Crit: s.CriticalPoint ?? 0,
      CritDMG: s.CriticalDamageRate ?? 0,
      Stability: s.StabilityPoint ?? 0,
      Ammo: s.AmmoCount ?? 0,
      AmmoCost: s.AmmoCost ?? 0,
      Range: s.Range ?? 0,
      Sight: s.SightPoint ?? 0,
      Regen: s.RegenCost ?? 0,
      Favor: favorStats,
      ...(favorAlts ? { FavorAlts: favorAlts } : {}),
      Equipment: Array.isArray(s.Equipment) ? s.Equipment : [],
      // 召唤物来源与掩体元数据；引擎按此关联独立 Summon 实例。
      Summons: s.Summons ?? [],
      Skills: {
        N: cleanNormal(skills.Normal),
        E: ex,
        P: cleanPublic(skills.Public),
        G: cleanPublic(skills.GearPublic),
        PS: cleanPassive(skills.Passive),
        WP: cleanPassive(skills.WeaponPassive),
        EP: cleanPassive(skills.ExtraPassive),
      },
      Weapon: {
        ATK1: weapon.AttackPower1 ?? 0,
        ATK: weapon.AttackPower100 ?? 0,
        HP1: weapon.MaxHP1 ?? 0,
        HP: weapon.MaxHP100 ?? 0,
        HEAL1: weapon.HealPower1 ?? 0,
        HEAL: weapon.HealPower100 ?? 0,
        ...(weapon.AdaptationType ? { AdaptationType: weapon.AdaptationType } : {}),
        ...(typeof weapon.AdaptationValue === 'number' ? { AdaptationValue: weapon.AdaptationValue } : {}),
        ...(weapon.StatLevelUpType ? { StatLevelUpType: weapon.StatLevelUpType } : {}),
      },
      HasGear: hasGear,
      ...(gearStats ? { GearStats: gearStats } : {}),
    }
  }
  return minified
}

function buildEquipment(raw: Record<string, RawSkill>): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {}
  for (const cat of EQUIPMENT_CATEGORIES) result[cat] = {}
  for (const item of Object.values(raw)) {
    const id = Number(item.Id ?? 0)
    const maxLevel = Number(item.MaxLevel ?? 0)
    const category = String(item.Category ?? '')
    const tier = Number(item.Tier ?? 0)
    if (id >= 10000 || maxLevel <= 0 || !EQUIPMENT_CATEGORIES.has(category) || !(tier >= 1)) continue
    const statType = Array.isArray(item.StatType) ? item.StatType : []
    const statValue = Array.isArray(item.StatValue) ? item.StatValue : []
    const maxValues = statValue.map((pair: unknown) => {
      if (Array.isArray(pair)) return Number(pair[1] ?? pair[0] ?? 0)
      return Number(pair ?? 0)
    })
    result[category][String(tier)] = {
      tier,
      name: String(item.Name ?? ''),
      statType,
      maxValues,
    }
  }
  return result
}

const VALID_BOSS_ARMOR_TYPES = new Set([
  'LightArmor',
  'HeavyArmor',
  'Unarmed',
  'ElasticArmor',
  'CompositeArmor',
])

function toEnemyPhaseTarget(enemy: RawSkill, level: number, overrideName?: string): Record<string, unknown> {
  const hp100 = Number(enemy.MaxHP100 ?? 0)
  const hp1 = Number(enemy.MaxHP1 ?? hp100)
  const atk100 = Number(enemy.AttackPower100 ?? 0)
  const atk1 = Number(enemy.AttackPower1 ?? atk100)
  const def100 = Number(enemy.DefensePower100 ?? 0)
  const def1 = Number(enemy.DefensePower1 ?? def100)
  const groggy = Number(enemy.GroggyGauge ?? 0)
  const target: Record<string, unknown> = {
    id: Number(enemy.Id ?? 0),
    name: overrideName ?? String(enemy.Name ?? ''),
    maxHp: interpolateStandardStat(hp1, hp100, level),
    attack: interpolateStandardStat(atk1, atk100, level),
    defense: interpolateStandardStat(def1, def100, level),
    evasion: Number(enemy.DodgePoint ?? 0),
    criticalResistance: Number(enemy.CriticalResistPoint ?? 100),
    criticalDamageResistance: Number(enemy.CriticalDamageResistRate ?? 5000),
  }
  if (groggy > 0 && groggy < 900000000) target.groggyGauge = groggy
  return target
}

function toEnemyUnitTarget(enemy: RawSkill, level: number): Record<string, unknown> {
  const base = toEnemyPhaseTarget(enemy, level)
  const armorType = typeof enemy.ArmorType === 'string' && VALID_BOSS_ARMOR_TYPES.has(enemy.ArmorType)
    ? enemy.ArmorType
    : undefined
  const rank = typeof enemy.Rank === 'string' && enemy.Rank.length > 0 ? enemy.Rank : undefined
  return {
    ...base,
    ...(armorType ? { armorType } : {}),
    ...(rank ? { rank } : {}),
  }
}

function buildBossDifficultyStats(
  entry: RawSkill,
  enemiesMap: Record<string, RawSkill> | null,
): (Record<string, unknown> | null)[] | undefined {
  if (!enemiesMap || !Array.isArray(entry.EnemyList)) return undefined
  const stats: (Record<string, unknown> | null)[] = []
  for (let diff = 0; diff < 8; diff++) {
    const ids = entry.EnemyList[diff]
    if (!Array.isArray(ids) || ids.length === 0) {
      stats.push(null)
      continue
    }
    const level = RAID_DIFFICULTY_LEVELS[diff] ?? 90
    const found = ids
      .map(id => enemiesMap[String(id)])
      .filter((e): e is RawSkill => !!e && typeof e === 'object')
    if (found.length === 0) {
      stats.push(null)
      continue
    }
    const bossTargets = found.filter(e => e.Rank === 'Boss')
    const primary = bossTargets[0] ?? found[0]
    const phaseTargets: Record<string, unknown>[] = bossTargets.map(e => toEnemyPhaseTarget(e, level))
    // Kaiten (Id=5): P1 为五色回转者共享血条（Rank === 'Elite'），P2 为 KAITEN FX 0型
    if (Number(entry.Id) === 5) {
      const kaitenRanger = found.find(e => e.Rank === 'Elite' && Number(e.MaxHP100 ?? 0) > 0)
      if (kaitenRanger) {
        phaseTargets.unshift(toEnemyPhaseTarget(kaitenRanger, level, '回转者 (P1)'))
      }
    }
    const primaryTarget = toEnemyPhaseTarget(primary, level)
    const unitTargets = found.map(e => toEnemyUnitTarget(e, level))
    stats.push({
      level,
      ...primaryTarget,
      ...(phaseTargets.length > 1 ? { phases: phaseTargets } : {}),
      units: unitTargets,
    })
  }
  return stats
}

function buildBosses(
  raw: Record<string, unknown>,
  enemiesMap: Record<string, RawSkill> | null,
): Record<string, unknown> {
  const bosses: Record<string, unknown> = {}
  const raids = Array.isArray(raw.Raid) ? raw.Raid : []
  for (const entry of raids as RawSkill[]) {
    const difficultyStats = buildBossDifficultyStats(entry, enemiesMap)
    bosses[String(entry.Id)] = {
      Id: entry.Id,
      PathName: entry.PathName,
      Name: entry.Name ?? entry.PathName,
      ArmorType: entry.ArmorType,
      BulletType: entry.BulletType,
      BulletTypeInsane: entry.BulletTypeInsane ?? entry.BulletType,
      Terrain: entry.Terrain,
      BattleDuration: entry.BattleDuration ?? Array(8).fill(180),
      MaxDifficulty: entry.MaxDifficulty ?? Array(3).fill(6),
      ...(difficultyStats ? { DifficultyStats: difficultyStats } : {}),
    }
  }
  return bosses
}

function writeJson(relativePath: string, data: unknown): void {
  const target = path.join(ROOT, relativePath)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, JSON.stringify(data), 'utf8')
}

function main(): void {
  const students = JSON.parse(readFileSync(path.join(ROOT, 'data/students.json'), 'utf8')) as Record<string, RawSkill>
  const studentsOnly = process.argv.includes('--students-only')
  const raidsPath = path.join(ROOT, 'data/raids.json')
  const equipmentPath = path.join(ROOT, 'data/equipment.json')
  const enemiesPath = path.join(ROOT, 'data/enemies.json')

  const raids = !studentsOnly && existsSync(raidsPath)
    ? JSON.parse(readFileSync(raidsPath, 'utf8')) as Record<string, unknown>
    : null
  const equipmentRaw = !studentsOnly && existsSync(equipmentPath)
    ? JSON.parse(readFileSync(equipmentPath, 'utf8')) as Record<string, RawSkill>
    : null
  const enemiesRaw = !studentsOnly && existsSync(enemiesPath)
    ? JSON.parse(readFileSync(enemiesPath, 'utf8')) as Record<string, unknown>
    : null
  const enemiesMap = enemiesRaw
    ? ((enemiesRaw.Enemies ?? enemiesRaw) as Record<string, RawSkill>)
    : null

  const studentData = buildStudents(students)
  const bossData = raids ? buildBosses(raids, enemiesMap) : null
  const equipmentData = equipmentRaw ? buildEquipment(equipmentRaw) : null

  for (const dir of ['src/data', 'public/data']) {
    writeJson(`${dir}/students.min.json`, studentData)
    if (bossData) writeJson(`${dir}/bosses.min.json`, bossData)
    if (equipmentData) writeJson(`${dir}/equipment.min.json`, equipmentData)
  }

  const originalSize = statSync(path.join(ROOT, 'data/students.json')).size
  const outputSize = statSync(path.join(ROOT, 'src/data/students.min.json')).size
  console.log(`原始大小: ${(originalSize / 1024 / 1024).toFixed(2)} MB`)
  console.log(`精简大小: ${(outputSize / 1024 / 1024).toFixed(2)} MB`)
  console.log(`压缩比: ${(outputSize / originalSize * 100).toFixed(1)}%`)
  console.log(`学生数量: ${Object.keys(studentData).length}`)
  if (bossData) {
    const bossSize = statSync(path.join(ROOT, 'src/data/bosses.min.json')).size
    console.log(`Boss 数量: ${Object.keys(bossData).length} (${(bossSize / 1024).toFixed(1)} KB)`)
  }
  if (equipmentData) {
    const eqSize = statSync(path.join(ROOT, 'src/data/equipment.min.json')).size
    console.log(`装备类别: ${Object.keys(equipmentData).length} (${(eqSize / 1024).toFixed(1)} KB)`)
  }
  console.log('已写入 src/data 与 public/data（同一产物）')
}

main()
