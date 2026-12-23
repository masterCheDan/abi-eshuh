/**
 * 分享码 v6：紧凑二进制格式（LEB128 varint + 事件帧差分 + CRC-32 完整性校验），
 * 明确存储编队模式 (squadMode) 与 RaidId，100% 无损保留 v5 所有字段。
 */
import type { SkillRef, TriggerEvidence, ManualTriggerReason } from '../../engine'
import { normalizeTrigger } from '../../domain/triggerEvidence'
import type { NsSchedulingConfig } from '../../domain/rules/nsSchedulingRules'
import { validateNsSchedulingConfig } from '../../domain/rules/nsSchedulingRules'
import { catalog } from '../../domain/rules/catalog'
import {
  defaultDamageConfig,
  isDamageConfig,
  type DamageConfig,
  type DamageScopeMode,
  type StudentGrowthConfig,
} from '../../domain/damage'
import type { StudentLane } from '../../types/timeline'
import type { SquadMode, SquadSlot } from '../../types/squad'
import type { CrabPart } from '../../domain/oilCrab'
import { isCrabPart, type ImportEventV4, type SummonRefV4 } from './v4'
import type { ImportDataV5 } from './v5'
import {
  ByteReader,
  ByteWriter,
  base64ToBytes,
  bytesToBase64,
  crc32,
} from './binary'

export const VERSION = '6.0.0' as const
export const MAGIC = 0xae as const
export const FORMAT_VERSION = 6 as const

export const MAX_V6_ENCODED_CHARS = 65_536
export const MAX_V6_BYTES = 32_768
const MIN_V6_BYTES = 14
const MAX_EVENTS = 4_096
const MAX_TARGETS_PER_EVENT = 16
const MAX_SUMMONS_PER_EVENT = 32
const MAX_STRING_BYTES = 256
const MAX_NS_TARGETS_PER_SLOT = 32
const MAX_DAMAGE_ENTRIES = 1_000
const MAX_FRAME_VALUE = 1_000_000
const DEFAULT_MAX_FRAME = 5400

const ARMOR_TYPES = ['LightArmor', 'HeavyArmor', 'Unarmed', 'ElasticArmor', 'CompositeArmor'] as const
const SKILL_KINDS: readonly SkillRef['kind'][] = [
  'ex',
  'public',
  'gear_public',
  'passive',
  'weapon_passive',
  'extra_passive',
  'extra_ex',
]
const MANUAL_REASONS: readonly ManualTriggerReason[] = [
  'chance',
  'random_target',
  'hp_threshold',
  'external_state',
  'action_event',
  'interval',
]
const DAMAGE_SCOPES: readonly DamageScopeMode[] = ['ex_only', 'skills', 'all_with_aa']

export interface ImportDataV6 extends ImportDataV5 {
  squadMode: SquadMode
  raidId: number
}

function finiteInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value)
}

function inferSquadMode(lanes: StudentLane[], squadSlots?: SquadSlot[], explicit?: SquadMode): SquadMode {
  if (explicit !== undefined) {
    if (explicit !== 'normal' && explicit !== 'total_assault') {
      throw new Error(`Unsupported squad mode: ${String(explicit)}`)
    }
    return explicit
  }
  const mainSlots = squadSlots?.filter(slot => slot.slotType === 'Main').length ?? 0
  if (mainSlots > 4 || (squadSlots?.length ?? 0) > 6 || lanes.length > 6) {
    return 'total_assault'
  }
  return 'normal'
}

function slotMap(lanes: StudentLane[]) {
  const sorted = [...lanes].sort((a, b) => a.slotIndex - b.slotIndex)
  const denseByRaw = new Map(sorted.map((lane, index) => [lane.slotIndex, index]))
  const denseByStudent = new Map(sorted.flatMap((lane, index) => lane.student ? [[lane.student.Id, index] as const] : []))
  return { sorted, denseByRaw, denseByStudent }
}

function refOf(skill: StudentLane['skills'][number], lane: StudentLane, gearLevel: number): SkillRef {
  if (skill.skillRef) return skill.skillRef
  if (skill.type === 'ex') return { kind: 'ex' }
  if (skill.type === 'ns') return gearLevel > 0 && lane.student?.Skills.G ? { kind: 'gear_public' } : { kind: 'public' }
  return { kind: 'extra_passive' }
}

function triggerOf(skill: StudentLane['skills'][number]): TriggerEvidence {
  const result = normalizeTrigger(skill)
  if ('error' in result) throw new Error(result.error)
  return result.trigger
}

function eventIdOf(skill: StudentLane['skills'][number], denseCaster: number, ordinal: number): string {
  return skill.eventId ?? `e-${denseCaster}-${skill.startFrame}-${ordinal}`
}

function summonRefOf(id: string): SummonRefV4 | null {
  const match = /^summon-(.+)-([0-9]+)-([0-9]+)$/.exec(id)
  if (!match) return null
  return { sourceEventId: match[1]!, summonId: Number(match[2]), spawnIndex: Number(match[3]) }
}

function isDefaultEnemy(enemy: DamageConfig['enemy']): boolean {
  const def = defaultDamageConfig().enemy
  return enemy.level === def.level
    && enemy.defense === def.defense
    && enemy.evasion === def.evasion
    && enemy.criticalResistance === def.criticalResistance
    && enemy.criticalDamageResistance === def.criticalDamageResistance
    && enemy.hpPercent === def.hpPercent
    && enemy.damageMultiplier === def.damageMultiplier
}

function writeDamageConfig(w: ByteWriter, damage: DamageConfig): void {
  w.writeUvarint(damage.version)
  const nonDefaultEnemy = !isDefaultEnemy(damage.enemy)
  let flags = 0
  if (damage.enabled) flags |= 1 << 0
  if (damage.syncBoss !== undefined) {
    flags |= 1 << 1
    if (damage.syncBoss) flags |= 1 << 2
  }
  if (damage.bossPhaseIndex !== undefined) flags |= 1 << 3
  if (damage.includeSupportTransfer !== undefined) {
    flags |= 1 << 4
    if (damage.includeSupportTransfer) flags |= 1 << 5
  }
  if (damage.scopeMode !== undefined) flags |= 1 << 6
  if (damage.weakTypeOnly !== undefined) {
    flags |= 1 << 7
    if (damage.weakTypeOnly) flags |= 1 << 8
  }
  if (damage.timeWindow !== undefined) flags |= 1 << 9
  if (damage.probability !== undefined) flags |= 1 << 10
  if (damage.growth !== undefined) flags |= 1 << 11
  if (nonDefaultEnemy) flags |= 1 << 12
  w.writeUvarint(flags)

  if (nonDefaultEnemy) {
    const e = damage.enemy
    w.writeUvarint(e.level)
    w.writeCompactNumber(e.defense)
    w.writeCompactNumber(e.evasion)
    w.writeCompactNumber(e.criticalResistance)
    w.writeCompactNumber(e.criticalDamageResistance)
    w.writeCompactNumber(e.hpPercent)
    w.writeCompactNumber(e.damageMultiplier)
  }

  const studentEntries = Object.entries(damage.students)
  w.writeUvarint(studentEntries.length)
  for (const [idStr, stats] of studentEntries) {
    w.writeUvarint(Number(idStr))
    w.writeUvarint(stats.level)
    w.writeCompactNumber(stats.attack)
    w.writeCompactNumber(stats.defense)
    w.writeCompactNumber(stats.accuracy)
    w.writeCompactNumber(stats.critical)
    w.writeCompactNumber(stats.criticalDamage)
    w.writeCompactNumber(stats.stability)
  }

  if (damage.bossPhaseIndex !== undefined) {
    w.writeUvarint(damage.bossPhaseIndex)
  }
  if (damage.scopeMode !== undefined) {
    const idx = DAMAGE_SCOPES.indexOf(damage.scopeMode)
    if (idx < 0) throw new Error(`Invalid damage scopeMode: ${damage.scopeMode}`)
    w.writeUvarint(idx)
  }
  if (damage.timeWindow !== undefined) {
    const tw = damage.timeWindow
    let twFlags = 0
    if (tw.enabled) twFlags |= 1 << 0
    if (tw.startFrame !== null) twFlags |= 1 << 1
    if (tw.endFrame !== null) twFlags |= 1 << 2
    if (tw.displayUnit === 'frame') twFlags |= 1 << 3
    w.writeByte(twFlags)
    if (tw.startFrame !== null) w.writeUvarint(tw.startFrame)
    if (tw.endFrame !== null) w.writeUvarint(tw.endFrame)
  }
  if (damage.probability !== undefined) {
    const p = damage.probability
    let pFlags = 0
    if (p.enabled) pFlags |= 1 << 0
    if (p.lower !== null) pFlags |= 1 << 1
    if (p.upper !== null) pFlags |= 1 << 2
    w.writeByte(pFlags)
    if (p.lower !== null) w.writeCompactNumber(p.lower)
    if (p.upper !== null) w.writeCompactNumber(p.upper)
  }
  if (damage.growth !== undefined) {
    const growthEntries = Object.entries(damage.growth)
    w.writeUvarint(growthEntries.length)
    for (const [idStr, g] of growthEntries) {
      w.writeUvarint(Number(idStr))
      let gFlags = 0
      if (g.mode === 'manual') gFlags |= 1 << 0
      if (g.weaponLevel !== undefined) gFlags |= 1 << 1
      if (g.includeAltBonds !== undefined) {
        gFlags |= 1 << 2
        if (g.includeAltBonds) gFlags |= 1 << 3
      }
      w.writeByte(gFlags)
      w.writeUvarint(g.level)
      w.writeUvarint((g.equipment[0] & 0xf) | ((g.equipment[1] & 0xf) << 4) | ((g.equipment[2] & 0xf) << 8))
      if (g.weaponLevel !== undefined) w.writeUvarint(g.weaponLevel)
      w.writeUvarint(g.bondLevel)
      w.writeUvarint(g.potential.hp)
      w.writeUvarint(g.potential.atk)
      w.writeUvarint(g.potential.heal)
    }
  }
}

function readDamageConfig(r: ByteReader): DamageConfig | null {
  const version = r.readUvarint()
  if (version !== 1) return null
  const flags = r.readUvarint()
  if (flags >= (1 << 13)) return null

  const enabled = (flags & (1 << 0)) !== 0
  const hasSyncBoss = (flags & (1 << 1)) !== 0
  const syncBoss = (flags & (1 << 2)) !== 0
  if (!hasSyncBoss && syncBoss) return null
  const hasBossPhaseIndex = (flags & (1 << 3)) !== 0
  const hasIncludeSupportTransfer = (flags & (1 << 4)) !== 0
  const includeSupportTransfer = (flags & (1 << 5)) !== 0
  if (!hasIncludeSupportTransfer && includeSupportTransfer) return null
  const hasScopeMode = (flags & (1 << 6)) !== 0
  const hasWeakTypeOnly = (flags & (1 << 7)) !== 0
  const weakTypeOnly = (flags & (1 << 8)) !== 0
  if (!hasWeakTypeOnly && weakTypeOnly) return null
  const hasTimeWindow = (flags & (1 << 9)) !== 0
  const hasProbability = (flags & (1 << 10)) !== 0
  const hasGrowth = (flags & (1 << 11)) !== 0
  const nonDefaultEnemy = (flags & (1 << 12)) !== 0

  const enemy = nonDefaultEnemy
    ? {
        level: r.readUvarint(),
        defense: r.readCompactNumber(),
        evasion: r.readCompactNumber(),
        criticalResistance: r.readCompactNumber(),
        criticalDamageResistance: r.readCompactNumber(),
        hpPercent: r.readCompactNumber(),
        damageMultiplier: r.readCompactNumber(),
      }
    : defaultDamageConfig().enemy

  const studentCount = r.readUvarint()
  if (studentCount > MAX_DAMAGE_ENTRIES) return null
  const students: DamageConfig['students'] = {}
  for (let i = 0; i < studentCount; i++) {
    const id = r.readUvarint()
    if (id <= 0) return null
    const key = String(id)
    if (Object.prototype.hasOwnProperty.call(students, key)) return null
    students[key] = {
      level: r.readUvarint(),
      attack: r.readCompactNumber(),
      defense: r.readCompactNumber(),
      accuracy: r.readCompactNumber(),
      critical: r.readCompactNumber(),
      criticalDamage: r.readCompactNumber(),
      stability: r.readCompactNumber(),
    }
  }

  const config: DamageConfig = { version: 1, enabled, enemy, students }
  if (hasSyncBoss) config.syncBoss = syncBoss
  if (hasBossPhaseIndex) config.bossPhaseIndex = r.readUvarint()
  if (hasIncludeSupportTransfer) config.includeSupportTransfer = includeSupportTransfer
  if (hasScopeMode) {
    const scopeIdx = r.readUvarint()
    if (scopeIdx >= DAMAGE_SCOPES.length) return null
    config.scopeMode = DAMAGE_SCOPES[scopeIdx]
  }
  if (hasWeakTypeOnly) config.weakTypeOnly = weakTypeOnly
  if (hasTimeWindow) {
    const twFlags = r.readByte()
    if ((twFlags & ~0x0f) !== 0) return null
    config.timeWindow = {
      enabled: (twFlags & (1 << 0)) !== 0,
      startFrame: (twFlags & (1 << 1)) !== 0 ? r.readUvarint() : null,
      endFrame: (twFlags & (1 << 2)) !== 0 ? r.readUvarint() : null,
      displayUnit: (twFlags & (1 << 3)) !== 0 ? 'frame' : 'ms',
    }
  }
  if (hasProbability) {
    const pFlags = r.readByte()
    if ((pFlags & ~0x07) !== 0) return null
    config.probability = {
      enabled: (pFlags & (1 << 0)) !== 0,
      lower: (pFlags & (1 << 1)) !== 0 ? r.readCompactNumber() : null,
      upper: (pFlags & (1 << 2)) !== 0 ? r.readCompactNumber() : null,
    }
  }
  if (hasGrowth) {
    const growthCount = r.readUvarint()
    if (growthCount > MAX_DAMAGE_ENTRIES) return null
    const growth: Record<string, StudentGrowthConfig> = {}
    for (let i = 0; i < growthCount; i++) {
      const id = r.readUvarint()
      if (id <= 0) return null
      const key = String(id)
      if (Object.prototype.hasOwnProperty.call(growth, key)) return null
      const gFlags = r.readByte()
      if ((gFlags & ~0x0f) !== 0) return null
      if ((gFlags & (1 << 2)) === 0 && (gFlags & (1 << 3)) !== 0) return null
      const level = r.readUvarint()
      const equipPacked = r.readUvarint()
      if (equipPacked >= (1 << 12)) return null
      const equipment: [number, number, number] = [
        equipPacked & 0xf,
        (equipPacked >> 4) & 0xf,
        (equipPacked >> 8) & 0xf,
      ]
      const weaponLevel = (gFlags & (1 << 1)) !== 0 ? r.readUvarint() : undefined
      const bondLevel = r.readUvarint()
      const hp = r.readUvarint()
      const atk = r.readUvarint()
      const heal = r.readUvarint()
      const entry: StudentGrowthConfig = {
        mode: (gFlags & (1 << 0)) !== 0 ? 'manual' : 'auto',
        level,
        equipment,
        bondLevel,
        potential: { hp, atk, heal },
      }
      if (weaponLevel !== undefined) entry.weaponLevel = weaponLevel
      if ((gFlags & (1 << 2)) !== 0) entry.includeAltBonds = (gFlags & (1 << 3)) !== 0
      growth[key] = entry
    }
    config.growth = growth
  }

  return isDamageConfig(config) ? config : null
}

/** 将 v6 负载（不含魔数/版本与尾部 CRC-32）写入 ByteWriter，并返回排序后的事件列表（供 v6/v7 共用）。 */
export function writeV6Payload(
  w: ByteWriter,
  lanes: StudentLane[],
  bossId = 0,
  difficulty = 5,
  armorType = 'LightArmor',
  terrain = 0,
  deckOrder?: number[],
  squadSlots?: SquadSlot[],
  maxFrame = DEFAULT_MAX_FRAME,
  nsScheduling?: NsSchedulingConfig,
  damage?: DamageConfig,
  squadMode?: SquadMode,
  raidId?: number,
): ImportEventV4[] {
  const { sorted, denseByRaw, denseByStudent } = slotMap(lanes)
  const resolvedMode = inferSquadMode(sorted, squadSlots, squadMode)
  const resolvedRaidId = raidId ?? bossId
  const maxSlots = resolvedMode === 'total_assault' ? 10 : 6
  if (sorted.length < 1 || sorted.length > maxSlots) {
    throw new Error(`Invalid slot count ${sorted.length} for mode ${resolvedMode}`)
  }

  const armorIndex = ARMOR_TYPES.indexOf(armorType as (typeof ARMOR_TYPES)[number])
  if (armorIndex < 0) throw new Error(`Unsupported armor type: ${armorType}`)
  if (!finiteInt(bossId) || bossId < 0 || !finiteInt(resolvedRaidId) || resolvedRaidId < 0) {
    throw new Error('Invalid bossId or raidId')
  }
  if (!finiteInt(difficulty) || difficulty < 0 || difficulty > 7 || !finiteInt(terrain) || terrain < 0 || terrain > 2) {
    throw new Error('Invalid battle environment parameters')
  }
  if (!finiteInt(maxFrame) || maxFrame < 0 || maxFrame > MAX_FRAME_VALUE) {
    throw new Error(`Invalid maxFrame: ${maxFrame}`)
  }

  const form: Array<number | null> = sorted.map(lane => lane.student?.Id ?? null)
  const levels: Array<[number, number, number] | null> = sorted.map(lane => {
    if (!lane.student) return null
    const slot = squadSlots?.find(item => item.index === lane.slotIndex)
    return [slot?.exLevel ?? 5, slot?.nsLevel ?? 10, slot?.ssLevel ?? 10]
  })
  const ranks: Array<[number, number] | null> = squadSlots
    ? sorted.map(lane => {
        const slot = squadSlots.find(value => value.index === lane.slotIndex)
        return lane.student && slot ? [slot.starLevel, slot.uniqueWeaponLevel] : null
      })
    : form.map(() => null)
  const gear = sorted.map(lane => squadSlots?.find(item => item.index === lane.slotIndex)?.gearLevel ?? 1)
  const denseDeck = deckOrder?.length ? deckOrder.map(raw => denseByRaw.get(raw) ?? -2) : []

  const scheduling: NsSchedulingConfig = nsScheduling ?? {
    enabled: false,
    ruleVersion: catalog.nsScheduling.version,
    nsModes: form.map(() => 'manual' as const),
  }
  try {
    validateNsSchedulingConfig(scheduling, form)
  } catch {
    throw new Error('自动 NS 调度版本或逐槽位模式非法')
  }
  if (damage !== undefined && !isDamageConfig(damage)) {
    throw new Error('伤害估算设置非法')
  }

  const ordinals = new Map<number, number>()
  const events: ImportEventV4[] = lanes.flatMap(lane => {
    const casterSlot = denseByRaw.get(lane.slotIndex)
    if (casterSlot == null) return []
    return lane.skills.map(skill => {
      const ordinal = ordinals.get(lane.slotIndex) ?? 0
      ordinals.set(lane.slotIndex, ordinal + 1)
      const trigger = triggerOf(skill)
      const targetSummonRefs = [...(skill.targetSummonRefs ?? [])]
      const targetSummonIds: string[] = []
      for (const id of skill.targetSummonIds ?? []) {
        const ref = summonRefOf(id)
        if (ref) targetSummonRefs.push(ref)
        else targetSummonIds.push(id)
      }
      const rawCrabTarget = (skill as StudentLane['skills'][number] & { crabTarget?: unknown }).crabTarget
      if (rawCrabTarget !== undefined && !isCrabPart(rawCrabTarget)) {
        throw new Error(`Invalid crabTarget: ${String(rawCrabTarget)}`)
      }
      const crabTarget: CrabPart | undefined = rawCrabTarget
      return {
        eventId: eventIdOf(skill, casterSlot, ordinal),
        frame: skill.startFrame,
        casterSlot,
        targetSlots: (skill.targetIds ?? [skill.targetId ?? skill.studentId]).map(id => {
          if (id === -1) return -1
          const slot = denseByStudent.get(id)
          if (slot == null) throw new Error(`Unknown target student: ${id}`)
          return slot
        }),
        ...(targetSummonRefs.length ? { targetSummonRefs } : {}),
        ...(targetSummonIds.length ? { targetSummonIds } : {}),
        skillRef: refOf(skill, lane, squadSlots?.find(item => item.index === lane.slotIndex)?.gearLevel ?? 1),
        triggerSource: trigger.source,
        trigger,
        ...(skill.skillCost != null ? { skillCost: skill.skillCost } : {}),
        ...(skill.skillDuration != null ? { skillDuration: skill.skillDuration } : {}),
        ...(skill.overrideOffset != null ? { overrideOffset: skill.overrideOffset } : {}),
        ...(crabTarget !== undefined ? { crabTarget } : {}),
      }
    })
  }).sort((a, b) => a.frame - b.frame || a.casterSlot - b.casterSlot)

  if (events.length > MAX_EVENTS) {
    throw new Error(`Too many events: ${events.length}`)
  }

  const hasDeckOrder = denseDeck.length > 0
  const hasRanks = ranks.some(rank => rank !== null)
  const hasNonDefaultLevels = levels.some(level => level !== null && (level[0] !== 5 || level[1] !== 10 || level[2] !== 10))
  const hasNonDefaultGear = gear.some(g => g !== 1)
  const hasCustomMaxFrame = maxFrame !== DEFAULT_MAX_FRAME
  const hasDamage = damage !== undefined
  const hasDistinctBossId = bossId !== resolvedRaidId

  // 2. Header Flags
  let headerFlags = 0
  if (resolvedMode === 'total_assault') headerFlags |= 1 << 0
  if (hasDeckOrder) headerFlags |= 1 << 1
  if (hasRanks) headerFlags |= 1 << 2
  if (hasNonDefaultLevels) headerFlags |= 1 << 3
  if (hasNonDefaultGear) headerFlags |= 1 << 4
  if (hasCustomMaxFrame) headerFlags |= 1 << 5
  if (hasDamage) headerFlags |= 1 << 6
  if (hasDistinctBossId) headerFlags |= 1 << 7
  w.writeByte(headerFlags)

  // 3. Environment (explicit raidId + packed difficulty/armor/terrain + optional maxFrame)
  w.writeUvarint(resolvedRaidId)
  if (hasDistinctBossId) w.writeUvarint(bossId)
  w.writeByte((difficulty & 0x07) | ((armorIndex & 0x07) << 3) | ((terrain & 0x03) << 6))
  if (hasCustomMaxFrame) w.writeUvarint(maxFrame)

  // 4. Formation
  w.writeUvarint(form.length)
  let occupiedMask = 0
  for (let i = 0; i < form.length; i++) {
    if (form[i] !== null) occupiedMask |= 1 << i
  }
  w.writeUvarint(occupiedMask)
  for (let i = 0; i < form.length; i++) {
    const id = form[i]
    if (id !== null) w.writeUvarint(id)
  }

  if (hasNonDefaultLevels) {
    for (let i = 0; i < form.length; i++) {
      const level = levels[i]
      if (level !== null) {
        const packed = (level[0] - 1) | ((level[1] - 1) << 3) | ((level[2] - 1) << 7)
        w.writeUvarint(packed)
      }
    }
  }

  if (hasRanks) {
    let rankMask = 0
    for (let i = 0; i < ranks.length; i++) {
      if (ranks[i] !== null) rankMask |= 1 << i
    }
    w.writeUvarint(rankMask)
    for (let i = 0; i < ranks.length; i++) {
      const rank = ranks[i]
      if (rank !== null) {
        const [star, uw] = rank
        if (star >= 0 && star < 15 && uw >= 0 && uw < 15) {
          w.writeByte((star << 4) | uw)
        } else {
          w.writeByte(0xff)
          w.writeUvarint(star)
          w.writeUvarint(uw)
        }
      }
    }
  }

  if (hasNonDefaultGear) {
    let gearPacked = 0
    for (let i = 0; i < gear.length; i++) {
      gearPacked |= (gear[i] & 0x03) << (i * 2)
    }
    w.writeUvarint(gearPacked)
  }

  if (hasDeckOrder) {
    w.writeUvarint(denseDeck.length)
    for (let i = 0; i < denseDeck.length; i += 2) {
      const lo = denseDeck[i]
      const hi = i + 1 < denseDeck.length ? denseDeck[i + 1] : 0
      if (lo < 0 || lo >= form.length || (i + 1 < denseDeck.length && (hi < 0 || hi >= form.length))) {
        throw new Error('Invalid deckOrder slot index')
      }
      w.writeByte((lo & 0x0f) | ((hi & 0x0f) << 4))
    }
  }

  // 5. NS Scheduling
  const hasNsTargets = scheduling.nsTargets !== undefined && scheduling.nsTargets.some(t => t !== undefined && t !== null)
  const ruleVerLow = scheduling.ruleVersion < 63 ? scheduling.ruleVersion : 63
  let nsFlags = (ruleVerLow & 0x3f) << 2
  if (scheduling.enabled) nsFlags |= 1 << 0
  if (hasNsTargets) nsFlags |= 1 << 1
  w.writeByte(nsFlags)
  if (ruleVerLow === 63) w.writeUvarint(scheduling.ruleVersion)

  let nsModesMask = 0
  for (let i = 0; i < scheduling.nsModes.length; i++) {
    if (scheduling.nsModes[i] === 'automatic') nsModesMask |= 1 << i
  }
  w.writeUvarint(nsModesMask)

  if (hasNsTargets && scheduling.nsTargets) {
    let nsTargetsMask = 0
    for (let i = 0; i < scheduling.nsTargets.length; i++) {
      if (scheduling.nsTargets[i] !== undefined && scheduling.nsTargets[i] !== null) {
        nsTargetsMask |= 1 << i
      }
    }
    w.writeUvarint(nsTargetsMask)
    for (let i = 0; i < scheduling.nsTargets.length; i++) {
      const targets = scheduling.nsTargets[i]
      if (targets !== undefined && targets !== null) {
        w.writeUvarint(targets.length)
        for (const targetId of targets) {
          w.writeSvarint(targetId)
        }
      }
    }
  }

  // 6. Events (delta-encoded frames!)
  w.writeUvarint(events.length)
  let prevFrame = 0
  const sortedOrdinals = new Map<number, number>()
  for (const ev of events) {
    const frameDelta = ev.frame - prevFrame
    if (frameDelta < 0) throw new Error('Events must be sorted by frame')
    w.writeUvarint(frameDelta)
    prevFrame = ev.frame

    const kindIdx = SKILL_KINDS.indexOf(ev.skillRef.kind)
    if (kindIdx < 0) throw new Error(`Unsupported skill kind: ${ev.skillRef.kind}`)
    const evCore = (ev.casterSlot & 0x0f)
      | ((kindIdx & 0x07) << 4)
      | (ev.trigger.source === 'automatic' ? (1 << 7) : 0)
    w.writeByte(evCore)

    const ord = sortedOrdinals.get(ev.casterSlot) ?? 0
    sortedOrdinals.set(ev.casterSlot, ord + 1)
    const defaultId = `e-${ev.casterSlot}-${ev.frame}-${ord}`
    const hasCustomEventId = ev.eventId !== defaultId
    const hasMultiOrEmptyTargets = ev.targetSlots.length !== 1
    const hasReasons = ev.trigger.reasons !== undefined
    const hasConditionEndFrame = ev.trigger.conditionEndFrame !== undefined
    const hasSummons = (ev.targetSummonRefs?.length ?? 0) > 0 || (ev.targetSummonIds?.length ?? 0) > 0
    const hasSkillCost = ev.skillCost !== undefined
    const hasSkillDuration = ev.skillDuration !== undefined
    const hasOverrideOffset = ev.overrideOffset !== undefined

    let evFlags = 0
    if (hasCustomEventId) evFlags |= 1 << 0
    if (hasMultiOrEmptyTargets) evFlags |= 1 << 1
    if (hasReasons) evFlags |= 1 << 2
    if (hasConditionEndFrame) evFlags |= 1 << 3
    if (hasSummons) evFlags |= 1 << 4
    if (hasSkillCost) evFlags |= 1 << 5
    if (hasSkillDuration) evFlags |= 1 << 6
    if (hasOverrideOffset) evFlags |= 1 << 7
    w.writeByte(evFlags)

    if (ev.skillRef.kind === 'extra_ex') {
      let extraFlags = 0
      if (ev.skillRef.extraSkillId !== undefined) extraFlags |= 1 << 0
      if (ev.skillRef.extraSkillIndex !== undefined) extraFlags |= 1 << 1
      w.writeByte(extraFlags)
      if (ev.skillRef.extraSkillId !== undefined) w.writeString(ev.skillRef.extraSkillId, MAX_STRING_BYTES)
      if (ev.skillRef.extraSkillIndex !== undefined) w.writeUvarint(ev.skillRef.extraSkillIndex)
    }

    if (hasCustomEventId) {
      w.writeString(ev.eventId, MAX_STRING_BYTES)
    }

    if (!hasMultiOrEmptyTargets) {
      w.writeSvarint(ev.targetSlots[0])
    } else {
      w.writeUvarint(ev.targetSlots.length)
      for (const slot of ev.targetSlots) {
        w.writeSvarint(slot)
      }
    }

    if (hasReasons && ev.trigger.reasons) {
      const reasons = ev.trigger.reasons
      w.writeUvarint(reasons.length)
      for (let i = 0; i < reasons.length; i += 2) {
        const r0 = MANUAL_REASONS.indexOf(reasons[i])
        const r1 = i + 1 < reasons.length ? MANUAL_REASONS.indexOf(reasons[i + 1]) : 0
        if (r0 < 0 || (i + 1 < reasons.length && r1 < 0)) {
          throw new Error('Invalid trigger reason')
        }
        w.writeByte((r0 & 0x0f) | ((r1 & 0x0f) << 4))
      }
    }

    if (hasConditionEndFrame && ev.trigger.conditionEndFrame !== undefined) {
      w.writeSvarint(ev.trigger.conditionEndFrame - ev.frame)
    }

    if (hasSummons) {
      const refs = ev.targetSummonRefs ?? []
      w.writeUvarint(refs.length)
      for (const ref of refs) {
        w.writeUvarint(ref.summonId)
        w.writeString(ref.sourceEventId, MAX_STRING_BYTES)
        w.writeUvarint(ref.spawnIndex)
      }
      const ids = ev.targetSummonIds ?? []
      w.writeUvarint(ids.length)
      for (const id of ids) {
        w.writeString(id, MAX_STRING_BYTES)
      }
    }

    if (hasSkillCost && ev.skillCost !== undefined) w.writeCompactNumber(ev.skillCost)
    if (hasSkillDuration && ev.skillDuration !== undefined) w.writeUvarint(ev.skillDuration)
    if (hasOverrideOffset && ev.overrideOffset !== undefined) w.writeSvarint(ev.overrideOffset)
  }

  // 7. Optional DamageConfig
  if (hasDamage && damage) {
    writeDamageConfig(w, damage)
  }

  return events
}

/** 编码为紧凑二进制 Uint8Array（含魔数、版本、负载与尾部 CRC-32）。 */
export function encodeBytes(
  lanes: StudentLane[],
  bossId = 0,
  difficulty = 5,
  armorType = 'LightArmor',
  terrain = 0,
  deckOrder?: number[],
  squadSlots?: SquadSlot[],
  maxFrame = DEFAULT_MAX_FRAME,
  nsScheduling?: NsSchedulingConfig,
  damage?: DamageConfig,
  squadMode?: SquadMode,
  raidId?: number,
): Uint8Array {
  const w = new ByteWriter()
  w.writeByte(MAGIC)
  w.writeByte(FORMAT_VERSION)
  writeV6Payload(
    w,
    lanes,
    bossId,
    difficulty,
    armorType,
    terrain,
    deckOrder,
    squadSlots,
    maxFrame,
    nsScheduling,
    damage,
    squadMode,
    raidId,
  )

  // 8. Append CRC-32 checksum
  const body = w.toUint8Array()
  const checksum = crc32(body)
  const full = new Uint8Array(body.length + 4)
  full.set(body, 0)
  full[body.length] = (checksum >>> 24) & 0xff
  full[body.length + 1] = (checksum >>> 16) & 0xff
  full[body.length + 2] = (checksum >>> 8) & 0xff
  full[body.length + 3] = checksum & 0xff

  if (full.length > MAX_V6_BYTES || !decodeBytes(full)) {
    throw new Error('分享配置含非法槽位、等级、帧数或事件字段')
  }
  return full
}

/** 从 ByteReader 读取 v6 负载（不校验 EOF，供 v6/v7 共用）。 */
export function readV6Payload(r: ByteReader): ImportDataV6 | null {
  try {
    // 2. Header Flags
    const headerFlags = r.readByte()
    const squadMode: SquadMode = (headerFlags & (1 << 0)) !== 0 ? 'total_assault' : 'normal'
    const hasDeckOrder = (headerFlags & (1 << 1)) !== 0
    const hasRanks = (headerFlags & (1 << 2)) !== 0
    const hasNonDefaultLevels = (headerFlags & (1 << 3)) !== 0
    const hasNonDefaultGear = (headerFlags & (1 << 4)) !== 0
    const hasCustomMaxFrame = (headerFlags & (1 << 5)) !== 0
    const hasDamage = (headerFlags & (1 << 6)) !== 0
    const hasDistinctBossId = (headerFlags & (1 << 7)) !== 0

    // 3. Environment
    const raidId = r.readUvarint()
    const bossId = hasDistinctBossId ? r.readUvarint() : raidId
    const envByte = r.readByte()
    const difficulty = envByte & 0x07
    const armorIndex = (envByte >> 3) & 0x07
    const terrain = (envByte >> 6) & 0x03
    if (armorIndex >= ARMOR_TYPES.length || terrain > 2) return null
    const maxFrame = hasCustomMaxFrame ? r.readUvarint() : DEFAULT_MAX_FRAME
    if (maxFrame > MAX_FRAME_VALUE) return null

    // 4. Formation
    const slotCount = r.readUvarint()
    const maxSlots = squadMode === 'total_assault' ? 10 : 6
    if (slotCount < 1 || slotCount > maxSlots) return null

    const occupiedMask = r.readUvarint()
    if (occupiedMask >= (1 << slotCount)) return null

    const form: Array<number | null> = new Array(slotCount).fill(null)
    for (let i = 0; i < slotCount; i++) {
      if ((occupiedMask & (1 << i)) !== 0) {
        const id = r.readUvarint()
        if (!finiteInt(id) || id < 0) return null
        form[i] = id
      }
    }

    const levels: Array<[number, number, number] | null> = new Array(slotCount).fill(null)
    if (hasNonDefaultLevels) {
      for (let i = 0; i < slotCount; i++) {
        if (form[i] !== null) {
          const packed = r.readUvarint()
          if (packed >= (1 << 11)) return null
          const ex = (packed & 0x07) + 1
          const ns = ((packed >> 3) & 0x0f) + 1
          const ss = ((packed >> 7) & 0x0f) + 1
          if (ex < 1 || ex > 5 || ns < 1 || ns > 10 || ss < 1 || ss > 10) return null
          levels[i] = [ex, ns, ss]
        }
      }
    } else {
      for (let i = 0; i < slotCount; i++) {
        if (form[i] !== null) levels[i] = [5, 10, 10]
      }
    }

    const ranks: Array<[number, number] | null> = new Array(slotCount).fill(null)
    if (hasRanks) {
      const rankMask = r.readUvarint()
      if (rankMask >= (1 << slotCount) || (rankMask & ~occupiedMask) !== 0) return null
      for (let i = 0; i < slotCount; i++) {
        if ((rankMask & (1 << i)) !== 0) {
          const b = r.readByte()
          if (b === 0xff) {
            const star = r.readUvarint()
            const uw = r.readUvarint()
            ranks[i] = [star, uw]
          } else {
            const star = (b >> 4) & 0x0f
            const uw = b & 0x0f
            if (star === 15 || uw === 15) return null
            ranks[i] = [star, uw]
          }
        }
      }
    }

    const gear: number[] = new Array(slotCount).fill(1)
    if (hasNonDefaultGear) {
      const gearPacked = r.readUvarint()
      if (gearPacked >= (1 << (slotCount * 2))) return null
      for (let i = 0; i < slotCount; i++) {
        const g = (gearPacked >>> (i * 2)) & 0x03
        if (g > 2) return null
        gear[i] = g
      }
    }

    const deckOrder: number[] = []
    if (hasDeckOrder) {
      const deckLen = r.readUvarint()
      if (deckLen < 1 || deckLen > slotCount) return null
      const seenDeck = new Set<number>()
      for (let i = 0; i < deckLen; i += 2) {
        const b = r.readByte()
        const lo = b & 0x0f
        if (lo >= slotCount || seenDeck.has(lo)) return null
        seenDeck.add(lo)
        deckOrder.push(lo)
        if (i + 1 < deckLen) {
          const hi = (b >> 4) & 0x0f
          if (hi >= slotCount || seenDeck.has(hi)) return null
          seenDeck.add(hi)
          deckOrder.push(hi)
        } else if ((b >> 4) !== 0) {
          return null
        }
      }
    }

    // 5. NS Scheduling
    const nsFlags = r.readByte()
    const nsEnabled = (nsFlags & (1 << 0)) !== 0
    const hasNsTargets = (nsFlags & (1 << 1)) !== 0
    const ruleVerLow = (nsFlags >> 2) & 0x3f
    const ruleVersion = ruleVerLow === 63 ? r.readUvarint() : ruleVerLow

    const nsModesMask = r.readUvarint()
    if (nsModesMask >= (1 << slotCount) || (nsModesMask & ~occupiedMask) !== 0) return null
    const nsModes: Array<'manual' | 'automatic'> = new Array(slotCount)
    for (let i = 0; i < slotCount; i++) {
      nsModes[i] = (nsModesMask & (1 << i)) !== 0 ? 'automatic' : 'manual'
    }

    let nsTargets: Array<number[] | undefined> | undefined
    if (hasNsTargets) {
      const nsTargetsMask = r.readUvarint()
      if (nsTargetsMask >= (1 << slotCount)) return null
      nsTargets = new Array(slotCount).fill(undefined)
      for (let i = 0; i < slotCount; i++) {
        if ((nsTargetsMask & (1 << i)) !== 0) {
          const len = r.readUvarint()
          if (len > MAX_NS_TARGETS_PER_SLOT) return null
          const list: number[] = []
          for (let j = 0; j < len; j++) {
            list.push(r.readSvarint())
          }
          nsTargets[i] = list
        }
      }
    }

    const nsScheduling: NsSchedulingConfig = {
      enabled: nsEnabled,
      ruleVersion,
      nsModes,
      ...(nsTargets ? { nsTargets } : {}),
    }
    try {
      validateNsSchedulingConfig(nsScheduling, form)
    } catch {
      return null
    }

    // 6. Events (delta-decoded frames)
    const eventCount = r.readUvarint()
    if (eventCount > MAX_EVENTS) return null
    const skills: ImportEventV4[] = []
    const seenEventIds = new Set<string>()
    const sortedOrdinals = new Map<number, number>()
    let prevFrame = 0

    for (let i = 0; i < eventCount; i++) {
      const frameDelta = r.readUvarint()
      const frame = prevFrame + frameDelta
      if (!Number.isSafeInteger(frame) || frame < 0) return null
      prevFrame = frame

      const evCore = r.readByte()
      const casterSlot = evCore & 0x0f
      const kindIdx = (evCore >> 4) & 0x07
      const source = (evCore & (1 << 7)) !== 0 ? 'automatic' as const : 'manual' as const
      if (casterSlot >= slotCount || form[casterSlot] === null || kindIdx >= SKILL_KINDS.length) return null

      const evFlags = r.readByte()
      const hasCustomEventId = (evFlags & (1 << 0)) !== 0
      const hasMultiOrEmptyTargets = (evFlags & (1 << 1)) !== 0
      const hasReasons = (evFlags & (1 << 2)) !== 0
      const hasConditionEndFrame = (evFlags & (1 << 3)) !== 0
      const hasSummons = (evFlags & (1 << 4)) !== 0
      const hasSkillCost = (evFlags & (1 << 5)) !== 0
      const hasSkillDuration = (evFlags & (1 << 6)) !== 0
      const hasOverrideOffset = (evFlags & (1 << 7)) !== 0

      let skillRef: SkillRef
      const kind = SKILL_KINDS[kindIdx]
      if (kind === 'extra_ex') {
        const extraFlags = r.readByte()
        if ((extraFlags & ~0x03) !== 0 || extraFlags === 0) return null
        const extraRef: Extract<SkillRef, { kind: 'extra_ex' }> = { kind: 'extra_ex' }
        if ((extraFlags & (1 << 0)) !== 0) {
          const extraSkillId = r.readString(MAX_STRING_BYTES)
          if (!extraSkillId) return null
          extraRef.extraSkillId = extraSkillId
        }
        if ((extraFlags & (1 << 1)) !== 0) {
          extraRef.extraSkillIndex = r.readUvarint()
        }
        skillRef = extraRef
      } else {
        skillRef = { kind }
      }

      const ord = sortedOrdinals.get(casterSlot) ?? 0
      sortedOrdinals.set(casterSlot, ord + 1)
      const eventId = hasCustomEventId ? r.readString(MAX_STRING_BYTES) : `e-${casterSlot}-${frame}-${ord}`
      if (!eventId || seenEventIds.has(eventId)) return null
      seenEventIds.add(eventId)

      const targetSlots: number[] = []
      if (!hasMultiOrEmptyTargets) {
        const slot = r.readSvarint()
        if (slot < -1 || slot >= slotCount || (slot >= 0 && form[slot] === null)) return null
        targetSlots.push(slot)
      } else {
        const tLen = r.readUvarint()
        if (tLen > MAX_TARGETS_PER_EVENT) return null
        for (let t = 0; t < tLen; t++) {
          const slot = r.readSvarint()
          if (slot < -1 || slot >= slotCount || (slot >= 0 && form[slot] === null)) return null
          targetSlots.push(slot)
        }
      }

      const trigger: TriggerEvidence = { source }
      if (hasReasons) {
        const rLen = r.readUvarint()
        if (rLen > MANUAL_REASONS.length * 2) return null
        const reasons: ManualTriggerReason[] = []
        for (let k = 0; k < rLen; k += 2) {
          const b = r.readByte()
          const r0 = b & 0x0f
          if (r0 >= MANUAL_REASONS.length) return null
          reasons.push(MANUAL_REASONS[r0])
          if (k + 1 < rLen) {
            const r1 = (b >> 4) & 0x0f
            if (r1 >= MANUAL_REASONS.length) return null
            reasons.push(MANUAL_REASONS[r1])
          } else if ((b >> 4) !== 0) {
            return null
          }
        }
        trigger.reasons = reasons
      }

      if (hasConditionEndFrame) {
        const condEnd = frame + r.readSvarint()
        if (!Number.isSafeInteger(condEnd) || condEnd < 0) return null
        trigger.conditionEndFrame = condEnd
      }

      const normalized = normalizeTrigger({ trigger, triggerSource: source })
      if ('error' in normalized) return null

      let targetSummonRefs: SummonRefV4[] | undefined
      let targetSummonIds: string[] | undefined
      if (hasSummons) {
        const refCount = r.readUvarint()
        if (refCount > MAX_SUMMONS_PER_EVENT) return null
        if (refCount > 0) {
          targetSummonRefs = []
          for (let s = 0; s < refCount; s++) {
            const summonId = r.readUvarint()
            const sourceEventId = r.readString(MAX_STRING_BYTES)
            const spawnIndex = r.readUvarint()
            if (!sourceEventId) return null
            targetSummonRefs.push({ summonId, sourceEventId, spawnIndex })
          }
        }
        const idCount = r.readUvarint()
        if (idCount > MAX_SUMMONS_PER_EVENT) return null
        if (idCount > 0) {
          targetSummonIds = []
          for (let s = 0; s < idCount; s++) {
            targetSummonIds.push(r.readString(MAX_STRING_BYTES))
          }
        }
      }

      const event: ImportEventV4 = {
        eventId,
        frame,
        casterSlot,
        targetSlots,
        skillRef,
        trigger: normalized.trigger,
        triggerSource: normalized.triggerSource,
      }
      if (targetSummonRefs) event.targetSummonRefs = targetSummonRefs
      if (targetSummonIds) event.targetSummonIds = targetSummonIds
      if (hasSkillCost) {
        const cost = r.readCompactNumber()
        if (cost < 0) return null
        event.skillCost = cost
      }
      if (hasSkillDuration) event.skillDuration = r.readUvarint()
      if (hasOverrideOffset) event.overrideOffset = r.readSvarint()

      skills.push(event)
    }

    // 7. Optional DamageConfig
    let damage: DamageConfig | undefined
    if (hasDamage) {
      const parsedDamage = readDamageConfig(r)
      if (!parsedDamage) return null
      damage = parsedDamage
    }

    return {
      squadMode,
      raidId,
      studentIds: form.map(id => id ?? -1),
      skills,
      env: { bossId, difficulty, armorType: ARMOR_TYPES[armorIndex], terrain },
      deckOrder,
      ranks,
      gear,
      levels,
      maxFrame,
      nsScheduling,
      ...(damage ? { damage } : {}),
    }
  } catch {
    return null
  }
}

/** 解码紧凑二进制 Uint8Array → ImportDataV6（任何损坏、截断、超长或语义非法均返回 null）。 */
export function decodeBytes(bytes: Uint8Array): ImportDataV6 | null {
  try {
    if (!(bytes instanceof Uint8Array)) return null
    if (bytes.length < MIN_V6_BYTES || bytes.length > MAX_V6_BYTES) return null
    if (bytes[0] !== MAGIC || bytes[1] !== FORMAT_VERSION) return null

    // Verify CRC-32 integrity before parsing payload
    const payloadEnd = bytes.length - 4
    const expectedCrc = (
      ((bytes[payloadEnd] << 24) | (bytes[payloadEnd + 1] << 16) | (bytes[payloadEnd + 2] << 8) | bytes[payloadEnd + 3]) >>> 0
    )
    const actualCrc = crc32(bytes.subarray(0, payloadEnd))
    if (expectedCrc !== actualCrc) return null

    const r = new ByteReader(bytes, 2, payloadEnd)
    const data = readV6Payload(r)
    if (!data) return null

    // 8. Ensure no trailing garbage bytes
    r.assertEof()
    return data
  } catch {
    return null
  }
}

/** 编码为 Base64 字符串（与 v001–v5 codec 接口风格一致）。 */
export function encode(
  lanes: StudentLane[],
  bossId = 0,
  difficulty = 5,
  armorType = 'LightArmor',
  terrain = 0,
  deckOrder?: number[],
  squadSlots?: SquadSlot[],
  maxFrame = DEFAULT_MAX_FRAME,
  nsScheduling?: NsSchedulingConfig,
  damage?: DamageConfig,
  squadMode?: SquadMode,
  raidId?: number,
): string {
  return bytesToBase64(encodeBytes(lanes, bossId, difficulty, armorType, terrain, deckOrder, squadSlots, maxFrame, nsScheduling, damage, squadMode, raidId))
}

/** 从 Base64 字符串解码 v6 分享码。 */
export function decode(base64: string): ImportDataV6 | null {
  const bytes = base64ToBytes(base64, MAX_V6_ENCODED_CHARS, MAX_V6_BYTES)
  if (!bytes) return null
  return decodeBytes(bytes)
}
