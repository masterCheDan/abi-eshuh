/**
 * SchaleDB CharacterStats / SupportStats 精确复刻模块。
 *
 * 所有属性以四元组 `[base, flat, coeff, outerFlat]` 维护，
 * 求值公式：`round((base + flat) * max(coeff, 0.2)) + outerFlat`
 * 确保装备百分比词条（如 T10 帽子 +50% ATK）与局内技能百分比 Buff 同乘区相加，
 * 并完整计入星级突破、固有武器、专三地形适性提升、爱用品、好感度、能力解放与后排属性支援继承。
 */
import equipmentJson from '../data/equipment.min.json'
import type { EquipmentCategory, EquipmentDB, Student } from '../types/student'
import type { SquadMode } from '../types/squad'
import {
  defaultDamageStats,
  defaultStudentGrowth,
  defaultWeaponLevelForStar,
  maxBondForStar,
  type DamageConfig,
  type StudentGrowthConfig,
} from './damage'

export type StatTuple = [base: number, flat: number, coeff: number, outerFlat: number]

export type CombatStatKey =
  | 'MaxHP'
  | 'AttackPower'
  | 'DefensePower'
  | 'HealPower'
  | 'AccuracyPoint'
  | 'DodgePoint'
  | 'CriticalPoint'
  | 'CriticalDamageRate'
  | 'CriticalChanceResistPoint'
  | 'CriticalDamageResistRate'
  | 'StabilityPoint'
  | 'StabilityRate'
  | 'DefensePenetration'

export const EQUIPMENT_DB = equipmentJson as unknown as EquipmentDB

export const EQUIPMENT_UNLOCK_LEVELS = [1, 15, 35] as const

const TRANSCENDENCE_ATK = [0, 1000, 1200, 1400, 1700] as const
const TRANSCENDENCE_HP = [0, 500, 700, 900, 1400] as const
const TRANSCENDENCE_HEAL = [0, 750, 1000, 1200, 1500] as const

const STRIKER_BONUS_NORMAL = {
  MaxHP: 0.1,
  AttackPower: 0.1,
  DefensePower: 0.05,
  HealPower: 0.05,
} as const

const STRIKER_BONUS_EXTENDED = {
  MaxHP: 0.05,
  AttackPower: 0.05,
  DefensePower: 0.05,
  HealPower: 0.05,
} as const

export function evalStatTuple([base, flat, coeff, outerFlat]: StatTuple, allowUncapped = false): number {
  const c = allowUncapped ? coeff : Math.max(coeff, 0.2)
  const total = Math.round(Number(((base + flat) * c).toFixed(4))) + outerFlat
  return allowUncapped ? total : Math.max(total, 0)
}

export function getTranscendenceMultiplier(table: readonly number[], starLevel: number): number {
  const stars = Math.min(Math.max(Math.trunc(starLevel), 1), 5)
  let mult = 1
  for (let i = 0; i < stars; i++) mult += table[i] / 10000
  return mult
}

/** Exact SchaleDB CharacterStats.interpolateStat (Standard growth) */
export function interpolateBaseStat(
  stat1: number,
  stat100: number,
  level: number,
  transcendence = 1,
): number {
  const clampedLevel = Math.max(1, Math.trunc(level))
  const levelScale = Number(((clampedLevel - 1) / 99).toFixed(4))
  const baseAtLevel = Math.round(Number((stat1 + (stat100 - stat1) * levelScale).toFixed(4)))
  return Math.ceil(Number((baseAtLevel * transcendence).toFixed(4)))
}

export function createBaseStatTuples(
  student: Student,
  level: number,
  starLevel: number,
): Record<CombatStatKey, StatTuple> {
  const atk1 = student.ATK1 ?? student.ATK
  const hp1 = student.HP1 ?? student.HP
  const def1 = student.DEF1 ?? student.DEF
  const heal1 = student.HEAL1 ?? student.HEAL

  const transAtk = getTranscendenceMultiplier(TRANSCENDENCE_ATK, starLevel)
  const transHp = getTranscendenceMultiplier(TRANSCENDENCE_HP, starLevel)
  const transHeal = getTranscendenceMultiplier(TRANSCENDENCE_HEAL, starLevel)

  return {
    MaxHP: [interpolateBaseStat(hp1, student.HP, level, transHp), 0, 1, 0],
    AttackPower: [interpolateBaseStat(atk1, student.ATK, level, transAtk), 0, 1, 0],
    DefensePower: [interpolateBaseStat(def1, student.DEF, level, 1), 0, 1, 0],
    HealPower: [interpolateBaseStat(heal1, student.HEAL, level, transHeal), 0, 1, 0],
    AccuracyPoint: [student.Accuracy ?? 0, 0, 1, 0],
    DodgePoint: [student.Dodge ?? 0, 0, 1, 0],
    CriticalPoint: [student.Crit ?? 0, 0, 1, 0],
    CriticalDamageRate: [student.CritDMG ?? 20000, 0, 1, 0],
    CriticalChanceResistPoint: [100, 0, 1, 0],
    CriticalDamageResistRate: [5000, 0, 1, 0],
    StabilityPoint: [student.Stability ?? 0, 0, 1, 0],
    StabilityRate: [2000, 0, 1, 0],
    DefensePenetration: [0, 0, 1, 0],
  }
}

export function addTupleBuff(
  tuples: Record<CombatStatKey, StatTuple>,
  statName: string,
  amount: number,
  separatedFlat = false,
): void {
  if (!Number.isFinite(amount) || amount === 0) return
  if (statName.endsWith('_BaseOuter')) {
    const key = statName.slice(0, -10) as CombatStatKey
    if (key in tuples) tuples[key][3] += amount
    return
  }
  if (statName.endsWith('_Base')) {
    const key = statName.slice(0, -5) as CombatStatKey
    if (key in tuples) tuples[key][separatedFlat ? 3 : 1] += amount
    return
  }
  if (statName.endsWith('_Coefficient')) {
    const key = statName.slice(0, -12) as CombatStatKey
    if (key in tuples) tuples[key][2] += amount / 10000
    return
  }
  const key = statName as CombatStatKey
  if (key in tuples) tuples[key][separatedFlat ? 3 : 1] += amount
}

/** Exact SchaleDB getBondStats(student, level) */
export function computeBondBonuses(
  favor: Student['Favor'],
  bondLevel: number,
): Record<string, number> {
  const capped = Math.min(Math.max(Math.trunc(bondLevel), 1), 50)
  const bonuses: Record<string, number> = {}
  if (!Array.isArray(favor) || favor.length === 0) return bonuses
  for (const entry of favor) {
    if (!entry || !Array.isArray(entry.v)) continue
    let sum = 0
    for (let i = 1; i < capped; i++) {
      const bracket = i < 20 ? Math.floor(i / 5) : 2 + Math.floor(i / 10)
      sum += Number(entry.v[bracket] ?? 0)
    }
    if (sum !== 0) bonuses[entry.t] = (bonuses[entry.t] ?? 0) + sum
  }
  return bonuses
}

/** Exact SchaleDB getWeaponStats(student, weaponLevel) */
export function computeWeaponBonuses(
  weapon: Student['Weapon'],
  weaponLevel: number,
): { AttackPower: number; MaxHP: number; HealPower: number } {
  if (!weapon || !(weaponLevel >= 1)) return { AttackPower: 0, MaxHP: 0, HealPower: 0 }
  const rawScale = (Math.trunc(weaponLevel) - 1) / 99
  const scale = weapon.StatLevelUpType === 'Standard' || weapon.StatLevelUpType === undefined
    ? Number(rawScale.toFixed(4))
    : rawScale
  const atk1 = weapon.ATK1 ?? weapon.ATK
  const hp1 = weapon.HP1 ?? weapon.HP
  const heal1 = weapon.HEAL1 ?? weapon.HEAL
  return {
    AttackPower: Math.round(atk1 + (weapon.ATK - atk1) * scale),
    MaxHP: Math.round(hp1 + (weapon.HP - hp1) * scale),
    HealPower: Math.round(heal1 + (weapon.HEAL - heal1) * scale),
  }
}

/** Exact SchaleDB CharacterStats.getPotentialStatAmount (level >= 90, 0.2% per level) */
export function computePotentialBonus(
  stat1: number,
  stat100: number,
  level: number,
  potentialLevel: number,
): number {
  if (level < 90 || !(potentialLevel >= 1)) return 0
  return Math.round(interpolateBaseStat(stat1, stat100, level, 1) * (potentialLevel * 0.002))
}

export interface SlotRankInput {
  studentId: number
  slotType: 'Main' | 'Support'
  starLevel: number
  uniqueWeaponLevel: number
  gearLevel: number
}

export interface PreBattleStudentStats {
  studentId: number
  mode: 'auto' | 'manual'
  level: number
  starLevel: number
  uniqueWeaponLevel: number
  weaponLevel: number
  gearLevel: number
  bondLevel: number
  equipment: [number, number, number]
  tuples: Record<CombatStatKey, StatTuple>
  terrain: { Street: number; Outdoor: number; Indoor: number }
  totals: {
    maxHp: number
    attack: number
    defense: number
    heal: number
    accuracy: number
    evasion: number
    critical: number
    criticalDamage: number
    stability: number
    penetration: number
  }
  supportBonus: { maxHp: number; attack: number; defense: number; heal: number }
}

export interface SquadPreBattleStats {
  byStudent: Map<number, PreBattleStudentStats>
  supportTotalBonus: { maxHp: number; attack: number; defense: number; heal: number }
  supportCount: number
}

function summarizeTotals(tuples: Record<CombatStatKey, StatTuple>): PreBattleStudentStats['totals'] {
  return {
    maxHp: evalStatTuple(tuples.MaxHP),
    attack: evalStatTuple(tuples.AttackPower),
    defense: evalStatTuple(tuples.DefensePower),
    heal: evalStatTuple(tuples.HealPower),
    accuracy: evalStatTuple(tuples.AccuracyPoint),
    evasion: evalStatTuple(tuples.DodgePoint),
    critical: evalStatTuple(tuples.CriticalPoint),
    criticalDamage: evalStatTuple(tuples.CriticalDamageRate),
    stability: evalStatTuple(tuples.StabilityPoint),
    penetration: evalStatTuple(tuples.DefensePenetration),
  }
}

export function resolveEffectiveStudentGrowth(
  student: Student,
  starLevel: number,
  config: DamageConfig | undefined,
): { mode: 'auto' | 'manual'; growth: StudentGrowthConfig } {
  const key = String(student.Id)
  const explicitGrowth = config?.growth?.[key]
  if (explicitGrowth) {
    return { mode: explicitGrowth.mode, growth: explicitGrowth }
  }
  if (config?.students?.[key] != null) {
    return {
      mode: 'manual',
      growth: { ...defaultStudentGrowth(starLevel), mode: 'manual', level: config.students[key].level },
    }
  }
  return { mode: 'auto', growth: defaultStudentGrowth(starLevel) }
}

export function synthesizeSinglePreBattleStats(
  student: Student,
  slot: SlotRankInput,
  config: DamageConfig | undefined,
  allStudents?: ReadonlyMap<number, Student> | Record<string, Student> | null,
  equipmentDb: EquipmentDB = EQUIPMENT_DB,
): PreBattleStudentStats {
  const starLevel = Math.min(Math.max(Math.trunc(slot.starLevel || student.StarGrade || 3), 1), 5)
  const uniqueWeaponLevel = starLevel === 5 ? Math.min(Math.max(Math.trunc(slot.uniqueWeaponLevel || 0), 0), 4) : 0
  const gearLevel = student.HasGear ? Math.min(Math.max(Math.trunc(slot.gearLevel ?? 0), 0), 2) : 0
  const { mode, growth } = resolveEffectiveStudentGrowth(student, starLevel, config)

  const terrain = {
    Street: Number(student.Street ?? 2),
    Outdoor: Number(student.Outdoor ?? 2),
    Indoor: Number(student.Indoor ?? 2),
  }
  if (starLevel === 5 && uniqueWeaponLevel >= 3 && student.Weapon?.AdaptationType && student.Weapon?.AdaptationValue) {
    const tKey = student.Weapon.AdaptationType
    terrain[tKey] = Math.min(5, terrain[tKey] + student.Weapon.AdaptationValue)
  }

  if (mode === 'manual') {
    const manual = config?.students?.[String(student.Id)] ?? defaultDamageStats(student)
    const tuples: Record<CombatStatKey, StatTuple> = {
      MaxHP: [student.HP, 0, 1, 0],
      AttackPower: [manual.attack, 0, 1, 0],
      DefensePower: [manual.defense, 0, 1, 0],
      HealPower: [student.HEAL, 0, 1, 0],
      AccuracyPoint: [manual.accuracy, 0, 1, 0],
      DodgePoint: [student.Dodge ?? 0, 0, 1, 0],
      CriticalPoint: [manual.critical, 0, 1, 0],
      CriticalDamageRate: [manual.criticalDamage, 0, 1, 0],
      CriticalChanceResistPoint: [100, 0, 1, 0],
      CriticalDamageResistRate: [5000, 0, 1, 0],
      StabilityPoint: [manual.stability, 0, 1, 0],
      StabilityRate: [2000, 0, 1, 0],
      DefensePenetration: [0, 0, 1, 0],
    }
    return {
      studentId: student.Id,
      mode: 'manual',
      level: manual.level,
      starLevel,
      uniqueWeaponLevel,
      weaponLevel: 0,
      gearLevel,
      bondLevel: growth.bondLevel,
      equipment: growth.equipment,
      tuples,
      terrain,
      totals: summarizeTotals(tuples),
      supportBonus: { maxHp: 0, attack: 0, defense: 0, heal: 0 },
    }
  }

  const level = Math.min(Math.max(Math.trunc(growth.level), 1), 200)
  const tuples = createBaseStatTuples(student, level, starLevel)

  // 1. Equipment (3 slots)
  const categories = student.Equipment ?? []
  for (let i = 0; i < 3; i++) {
    const cat = categories[i] as EquipmentCategory | undefined
    const tier = growth.equipment[i] ?? 0
    if (!cat || !(tier >= 1) || level < EQUIPMENT_UNLOCK_LEVELS[i]) continue
    const eq = equipmentDb[cat]?.[String(tier)]
    if (!eq) continue
    for (let j = 0; j < eq.statType.length; j++) {
      addTupleBuff(tuples, eq.statType[j], eq.maxValues[j] ?? 0)
    }
  }

  // 2. Bond Gear (T1 or T2; gear stats unlock at T1 and stay active at T2)
  if (gearLevel >= 1 && student.GearStats) {
    const { StatType, StatValue } = student.GearStats
    for (let i = 0; i < StatType.length; i++) {
      const row = StatValue[i]
      if (!Array.isArray(row) || row.length === 0) continue
      const valIdx = Math.min(gearLevel - 1, row.length - 1)
      addTupleBuff(tuples, StatType[i], Number(row[valIdx] ?? row[0] ?? 0))
    }
  }

  // 3. Unique Weapon (5★ & UW1..4)
  const maxWeaponLv = defaultWeaponLevelForStar(uniqueWeaponLevel)
  const weaponLevel = uniqueWeaponLevel >= 1
    ? Math.min(Math.max(Math.trunc(growth.weaponLevel ?? maxWeaponLv), 1), maxWeaponLv)
    : 0
  if (starLevel === 5 && uniqueWeaponLevel >= 1 && weaponLevel >= 1) {
    const wStats = computeWeaponBonuses(student.Weapon, weaponLevel)
    addTupleBuff(tuples, 'AttackPower_Base', wStats.AttackPower)
    addTupleBuff(tuples, 'MaxHP_Base', wStats.MaxHP)
    addTupleBuff(tuples, 'HealPower_Base', wStats.HealPower)
  }

  // 4. Bond (self + optional alt costumes at Lv.20)
  const effectiveBond = Math.min(Math.max(Math.trunc(growth.bondLevel), 1), maxBondForStar(starLevel))
  const selfBond = computeBondBonuses(student.Favor, effectiveBond)
  for (const [statKey, val] of Object.entries(selfBond)) {
    addTupleBuff(tuples, statKey, val)
  }
  if (growth.includeAltBonds && Array.isArray(student.FavorAlts) && allStudents) {
    for (const altId of student.FavorAlts) {
      const alt = allStudents instanceof Map
        ? allStudents.get(altId)
        : (allStudents as ReadonlyMap<number, Student>).get
          ? (allStudents as ReadonlyMap<number, Student>).get(altId)
          : (allStudents as Record<string, Student>)[String(altId)]
      if (!alt) continue
      const altBond = computeBondBonuses(alt.Favor, 20)
      for (const [statKey, val] of Object.entries(altBond)) {
        addTupleBuff(tuples, statKey, val)
      }
    }
  }

  // 5. Potential / Ability Release (level >= 90)
  if (level >= 90) {
    const hpPot = computePotentialBonus(student.HP1 ?? student.HP, student.HP, level, growth.potential.hp)
    const atkPot = computePotentialBonus(student.ATK1 ?? student.ATK, student.ATK, level, growth.potential.atk)
    const healPot = computePotentialBonus(student.HEAL1 ?? student.HEAL, student.HEAL, level, growth.potential.heal)
    addTupleBuff(tuples, 'MaxHP_Base', hpPot)
    addTupleBuff(tuples, 'AttackPower_Base', atkPot)
    addTupleBuff(tuples, 'HealPower_Base', healPot)
  }

  return {
    studentId: student.Id,
    mode: 'auto',
    level,
    starLevel,
    uniqueWeaponLevel,
    weaponLevel,
    gearLevel,
    bondLevel: effectiveBond,
    equipment: growth.equipment,
    tuples,
    terrain,
    totals: summarizeTotals(tuples),
    supportBonus: { maxHp: 0, attack: 0, defense: 0, heal: 0 },
  }
}

export function computeSquadPreBattleStats(input: {
  mode: SquadMode
  slots: readonly SlotRankInput[]
  students: ReadonlyMap<number, Student> | Record<string, Student>
  config: DamageConfig | undefined
  equipmentDb?: EquipmentDB
}): SquadPreBattleStats {
  const { mode, slots, students, config, equipmentDb = EQUIPMENT_DB } = input
  const lookup = (id: number): Student | undefined =>
    'get' in students && typeof students.get === 'function'
      ? (students as ReadonlyMap<number, Student>).get(id)
      : (students as Record<string, Student>)[String(id)]

  const byStudent = new Map<number, PreBattleStudentStats>()
  const supportEntries: PreBattleStudentStats[] = []

  for (const slot of slots) {
    const student = lookup(slot.studentId)
    if (!student) continue
    const single = synthesizeSinglePreBattleStats(student, slot, config, students, equipmentDb)
    byStudent.set(student.Id, single)
    if (slot.slotType === 'Support') supportEntries.push(single)
  }

  const rates = mode === 'total_assault' || supportEntries.length > 2
    ? STRIKER_BONUS_EXTENDED
    : STRIKER_BONUS_NORMAL

  const supportTotalBonus = { maxHp: 0, attack: 0, defense: 0, heal: 0 }
  const includeTransfer = config?.includeSupportTransfer ?? true
  if (includeTransfer) {
    for (const sup of supportEntries) {
      supportTotalBonus.maxHp += Math.floor(sup.totals.maxHp * rates.MaxHP)
      supportTotalBonus.attack += Math.floor(sup.totals.attack * rates.AttackPower)
      supportTotalBonus.defense += Math.floor(sup.totals.defense * rates.DefensePower)
      supportTotalBonus.heal += Math.floor(sup.totals.heal * rates.HealPower)
    }

    for (const slot of slots) {
      if (slot.slotType !== 'Main') continue
      const striker = byStudent.get(slot.studentId)
      if (!striker || striker.mode !== 'auto') continue
      addTupleBuff(striker.tuples, 'MaxHP_Base', supportTotalBonus.maxHp)
      addTupleBuff(striker.tuples, 'AttackPower_Base', supportTotalBonus.attack)
      addTupleBuff(striker.tuples, 'DefensePower_Base', supportTotalBonus.defense)
      addTupleBuff(striker.tuples, 'HealPower_Base', supportTotalBonus.heal)
      striker.supportBonus = { ...supportTotalBonus }
      striker.totals = summarizeTotals(striker.tuples)
    }
  }

  return {
    byStudent,
    supportTotalBonus,
    supportCount: supportEntries.length,
  }
}
