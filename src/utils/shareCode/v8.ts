/**
 * 分享码 v8：在 v6 紧凑二进制负载基础上追加 v8 多目标扩展区，支持：
 * - 起始阶段 (startingPhaseIndex) 与严格单向递增转场完成帧 (phaseTransitions)
 * - 阶段默认焦点 (phaseDefaultFocus) 与逐次覆盖 (perCastOverrides)
 * - 事件级有序未合并目标分组 (targetGroups)、交互类型 (targetInteraction)、待指定状态及兼容 crabTarget
 * - 完整包体由尾部 CRC-32 校验，任何截断、篡改或非法语义均返回 null
 */

import type { NsSchedulingConfig } from '../../domain/rules/nsSchedulingRules'
import type { DamageConfig } from '../../domain/damage'
import type { CrabConfig } from '../../domain/oilCrab'
import type { StudentLane } from '../../types/timeline'
import type { SquadMode, SquadSlot } from '../../types/squad'
import type {
  AutoTargetSwitchPoint,
  PerCastTargetOverride,
  PhaseTransitionEvent,
  SkillInteractionKind,
  TargetGroupEntry,
} from '../../domain/multiTarget'
import { CRAB_PARTS, isCrabPart, type ImportEventV4 } from './v4'
import {
  MAGIC,
  MAX_V6_BYTES,
  MAX_V6_ENCODED_CHARS,
  readV6Payload,
  writeV6Payload,
  type ImportDataV6,
} from './v6'
import {
  ByteReader,
  ByteWriter,
  base64ToBytes,
  bytesToBase64,
  crc32,
} from './binary'

export { MAGIC }
export const VERSION = '8.0.0' as const
export const FORMAT_VERSION = 8 as const

export const MAX_V8_ENCODED_CHARS = MAX_V6_ENCODED_CHARS
export const MAX_V8_BYTES = MAX_V6_BYTES
const MIN_V8_BYTES = 15
const DEFAULT_MAX_FRAME = 5400

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

export interface MultiTargetSharePayload {
  startingPhaseIndex: number
  phaseTransitions: PhaseTransitionEvent[]
  phaseDefaultFocus: Record<number, string>
  studentPhaseDefaultFocus?: Record<number, Record<number, string>>
  autoTargetSwitches?: AutoTargetSwitchPoint[]
  perCastOverrides: PerCastTargetOverride[]
  crabConfig?: CrabConfig
}

export interface ImportEventV8 extends ImportEventV4 {
  targetGroups?: TargetGroupEntry[]
  targetInteraction?: SkillInteractionKind
  targetSelectionStatus?: 'resolved' | 'pending_selection'
  targetSelectionReason?: string
  shotSplashIndices?: number[][]
}

export interface ImportDataV8 extends Omit<ImportDataV6, 'skills'> {
  skills: ImportEventV8[]
  multiTarget?: MultiTargetSharePayload
}

interface V8EventExtensionWire {
  i: number
  g?: TargetGroupEntry[]
  x?: SkillInteractionKind
  s?: 'resolved' | 'pending_selection'
  r?: string
  c?: number
  sp?: number[][]
}

interface V8ExtensionWire {
  sp?: number
  tr?: Array<[number, number]>
  fc?: Record<string, string>
  sfc?: Record<string, Record<string, string>>
  sw?: Array<[number, string] | [number, string, number]>
  ov?: PerCastTargetOverride[]
  ev?: V8EventExtensionWire[]
  cr?: CrabConfig
}

const VALID_INTERACTIONS = new Set<string>(['attack', 'heal', 'shield', 'buff', 'cc'])
const VALID_CRAB_BREAK_PARTS = new Set<string>(['left', 'right', 'ship'])
const VALID_CRAB_WINDOW_KINDS = new Set<string>(['left', 'right', 'steel', 'groggy'])
const VALID_CRAB_ACTIONS = new Set<string>(['EX', 'NS', 'AA', 'all'])

function isNonNegInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isValidCrabConfigWire(value: unknown): value is CrabConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const c = value as Record<string, unknown>
  if (c.p2Frame !== undefined && !isNonNegInt(c.p2Frame)) return false
  if (c.transitionStart !== undefined && !isNonNegInt(c.transitionStart)) return false
  if (c.broken !== undefined) {
    if (!c.broken || typeof c.broken !== 'object' || Array.isArray(c.broken)) return false
    for (const [k, v] of Object.entries(c.broken as Record<string, unknown>)) {
      if (!VALID_CRAB_BREAK_PARTS.has(k) || !isNonNegInt(v)) return false
    }
  }
  if (c.windows !== undefined) {
    if (!Array.isArray(c.windows)) return false
    for (const w of c.windows) {
      if (!w || typeof w !== 'object' || Array.isArray(w)) return false
      const win = w as Record<string, unknown>
      if (
        typeof win.kind !== 'string' || !VALID_CRAB_WINDOW_KINDS.has(win.kind) ||
        !isNonNegInt(win.start) || !isNonNegInt(win.end) || win.end <= win.start
      ) return false
    }
  }
  if (c.targets !== undefined) {
    if (!Array.isArray(c.targets)) return false
    for (const t of c.targets) {
      if (!t || typeof t !== 'object' || Array.isArray(t)) return false
      const rule = t as Record<string, unknown>
      if (
        !isNonNegInt(rule.frame) ||
        !isCrabPart(rule.part) ||
        typeof rule.action !== 'string' || !VALID_CRAB_ACTIONS.has(rule.action) ||
        (rule.studentId !== undefined && (!isNonNegInt(rule.studentId) || rule.studentId < 1))
      ) return false
    }
  }
  if (c.drums !== undefined) {
    if (!Array.isArray(c.drums)) return false
    for (const d of c.drums) {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return false
      const drum = d as Record<string, unknown>
      if (!isNonNegInt(drum.frame) || !isNonNegInt(drum.stacks) || drum.stacks < 1 || drum.stacks > 5) return false
    }
  }
  return true
}

function isValidShotSplashWire(value: unknown): value is number[][] {
  if (!Array.isArray(value) || value.length !== 5) return false
  for (const row of value) {
    if (!Array.isArray(row) || row.length === 0) return false
    const seen = new Set<number>()
    for (const idx of row) {
      if (typeof idx !== 'number' || !Number.isSafeInteger(idx) || idx < 0 || seen.has(idx)) {
        return false
      }
      seen.add(idx)
    }
  }
  return true
}

function isValidTargetGroupList(value: unknown): value is TargetGroupEntry[] {
  if (!Array.isArray(value)) return false
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false
    const g = item as Partial<TargetGroupEntry>
    if (typeof g.targetId !== 'string' || g.targetId.length === 0) return false
    if (g.count !== undefined && (typeof g.count !== 'number' || !Number.isSafeInteger(g.count) || g.count < 1)) {
      return false
    }
  }
  return true
}

/** 编码为紧凑二进制 Uint8Array（0xAE + 0x08 + v6 负载 + v8 扩展区 + CRC-32）。 */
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
  multiTarget?: MultiTargetSharePayload,
): Uint8Array {
  const w = new ByteWriter()
  w.writeByte(MAGIC)
  w.writeByte(FORMAT_VERSION)

  const events = writeV6Payload(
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

  const sortedLanes = [...lanes].sort((a, b) => a.slotIndex - b.slotIndex)
  const denseByRaw = new Map(sortedLanes.map((lane, index) => [lane.slotIndex, index]))
  const skillByEventId = new Map<string, StudentLane['skills'][number]>()
  const ordinals = new Map<number, number>()
  for (const lane of lanes) {
    const casterSlot = denseByRaw.get(lane.slotIndex)
    if (casterSlot == null) continue
    for (const skill of lane.skills) {
      const ordinal = ordinals.get(lane.slotIndex) ?? 0
      ordinals.set(lane.slotIndex, ordinal + 1)
      const eventId = skill.eventId ?? `e-${casterSlot}-${skill.startFrame}-${ordinal}`
      skillByEventId.set(eventId, skill)
    }
  }

  const evExt: V8EventExtensionWire[] = []
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    const rawSkill = skillByEventId.get(ev.eventId)
    const entry: V8EventExtensionWire = { i }
    let hasFields = false
    if (rawSkill?.targetGroups && rawSkill.targetGroups.length > 0) {
      if (!isValidTargetGroupList(rawSkill.targetGroups)) {
        throw new Error('Invalid targetGroups in skill event')
      }
      entry.g = rawSkill.targetGroups
      hasFields = true
    }
    if (rawSkill?.targetInteraction !== undefined) {
      if (!VALID_INTERACTIONS.has(rawSkill.targetInteraction)) {
        throw new Error(`Invalid targetInteraction: ${String(rawSkill.targetInteraction)}`)
      }
      entry.x = rawSkill.targetInteraction
      hasFields = true
    }
    if (rawSkill?.targetSelectionStatus !== undefined) {
      entry.s = rawSkill.targetSelectionStatus
      hasFields = true
    }
    if (rawSkill?.targetSelectionReason !== undefined && rawSkill.targetSelectionReason.length > 0) {
      entry.r = rawSkill.targetSelectionReason
      hasFields = true
    }
    if (ev.crabTarget !== undefined) {
      const code = CRAB_PARTS.indexOf(ev.crabTarget)
      if (code < 0) throw new Error(`Invalid crabTarget: ${String(ev.crabTarget)}`)
      entry.c = code
      hasFields = true
    }
    if (rawSkill?.shotSplashIndices !== undefined && rawSkill.shotSplashIndices.length > 0) {
      if (!isValidShotSplashWire(rawSkill.shotSplashIndices)) {
        throw new Error('Invalid shotSplashIndices in skill event')
      }
      entry.sp = rawSkill.shotSplashIndices
      hasFields = true
    }
    if (hasFields) evExt.push(entry)
  }

  const wire: V8ExtensionWire = {}
  if (multiTarget) {
    if (multiTarget.startingPhaseIndex > 0) wire.sp = multiTarget.startingPhaseIndex
    if (multiTarget.phaseTransitions.length > 0) {
      wire.tr = multiTarget.phaseTransitions.map((t) => [t.toPhaseIndex, t.completeFrame])
    }
    if (Object.keys(multiTarget.phaseDefaultFocus).length > 0) {
      const fc: Record<string, string> = {}
      for (const [k, v] of Object.entries(multiTarget.phaseDefaultFocus)) {
        if (v) fc[k] = v
      }
      if (Object.keys(fc).length > 0) wire.fc = fc
    }
    if (multiTarget.studentPhaseDefaultFocus) {
      const sfc: Record<string, Record<string, string>> = {}
      for (const [sidKey, phaseMap] of Object.entries(multiTarget.studentPhaseDefaultFocus)) {
        const sid = Number(sidKey)
        if (!isNonNegInt(sid) || sid < 1 || !phaseMap || typeof phaseMap !== 'object') {
          throw new Error('Invalid studentPhaseDefaultFocus in v8 share payload')
        }
        const cleanPhases: Record<string, string> = {}
        for (const [pKey, targetId] of Object.entries(phaseMap)) {
          const pIdx = Number(pKey)
          if (!isNonNegInt(pIdx) || typeof targetId !== 'string' || targetId.length === 0) {
            throw new Error('Invalid studentPhaseDefaultFocus entry in v8 share payload')
          }
          cleanPhases[String(pIdx)] = targetId
        }
        if (Object.keys(cleanPhases).length > 0) {
          sfc[String(sid)] = cleanPhases
        }
      }
      if (Object.keys(sfc).length > 0) wire.sfc = sfc
    }
    if (multiTarget.autoTargetSwitches && multiTarget.autoTargetSwitches.length > 0) {
      const sortedSwitches = [...multiTarget.autoTargetSwitches].sort(
        (a, b) => a.frame - b.frame || (a.studentId ?? 0) - (b.studentId ?? 0),
      )
      const seenKeys = new Set<string>()
      const swWire: Array<[number, string] | [number, string, number]> = []
      for (const item of sortedSwitches) {
        const validStudent =
          item.studentId === undefined || (isNonNegInt(item.studentId) && item.studentId >= 1)
        const key = `${item.studentId ?? 'team'}:${item.frame}`
        if (
          !isNonNegInt(item.frame) ||
          typeof item.targetId !== 'string' ||
          item.targetId.length === 0 ||
          !validStudent ||
          seenKeys.has(key)
        ) {
          throw new Error('Invalid autoTargetSwitches in v8 share payload')
        }
        seenKeys.add(key)
        swWire.push(
          item.studentId !== undefined
            ? [item.frame, item.targetId, item.studentId]
            : [item.frame, item.targetId],
        )
      }
      if (swWire.length > 0) wire.sw = swWire
    }
    if (multiTarget.perCastOverrides.length > 0) {
      wire.ov = multiTarget.perCastOverrides
    }
    if (multiTarget.crabConfig && Object.keys(multiTarget.crabConfig).length > 0) {
      if (!isValidCrabConfigWire(multiTarget.crabConfig)) {
        throw new Error('Invalid crabConfig in v8 share payload')
      }
      wire.cr = multiTarget.crabConfig
    }
  }
  if (evExt.length > 0) wire.ev = evExt

  const jsonBytes = utf8Encoder.encode(JSON.stringify(wire))
  w.writeUvarint(jsonBytes.length)
  for (let i = 0; i < jsonBytes.length; i++) {
    w.writeByte(jsonBytes[i])
  }

  const body = w.toUint8Array()
  const checksum = crc32(body)
  const full = new Uint8Array(body.length + 4)
  full.set(body, 0)
  full[body.length] = (checksum >>> 24) & 0xff
  full[body.length + 1] = (checksum >>> 16) & 0xff
  full[body.length + 2] = (checksum >>> 8) & 0xff
  full[body.length + 3] = checksum & 0xff

  if (full.length > MAX_V8_BYTES || !decodeBytes(full)) {
    throw new Error('v8 分享配置含非法槽位、阶段转场或目标分组字段')
  }
  return full
}

/** 解码紧凑二进制 Uint8Array → ImportDataV8（任何损坏、截断、超长或语义非法均返回 null）。 */
export function decodeBytes(bytes: Uint8Array): ImportDataV8 | null {
  try {
    if (!(bytes instanceof Uint8Array)) return null
    if (bytes.length < MIN_V8_BYTES || bytes.length > MAX_V8_BYTES) return null
    if (bytes[0] !== MAGIC || bytes[1] !== FORMAT_VERSION) return null

    const payloadEnd = bytes.length - 4
    const expectedCrc = (
      ((bytes[payloadEnd] << 24) | (bytes[payloadEnd + 1] << 16) | (bytes[payloadEnd + 2] << 8) | bytes[payloadEnd + 3]) >>> 0
    )
    const actualCrc = crc32(bytes.subarray(0, payloadEnd))
    if (expectedCrc !== actualCrc) return null

    const r = new ByteReader(bytes, 2, payloadEnd)
    const baseData = readV6Payload(r)
    if (!baseData) return null

    const extLen = r.readUvarint()
    if (extLen > MAX_V8_BYTES) return null
    const extBytes = new Uint8Array(extLen)
    for (let i = 0; i < extLen; i++) {
      extBytes[i] = r.readByte()
    }
    r.assertEof()

    const parsed = JSON.parse(utf8Decoder.decode(extBytes)) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const wire = parsed as V8ExtensionWire

    const startingPhaseIndex = wire.sp ?? 0
    if (!Number.isInteger(startingPhaseIndex) || startingPhaseIndex < 0) return null

    const phaseTransitions: PhaseTransitionEvent[] = []
    if (wire.tr !== undefined) {
      if (!Array.isArray(wire.tr)) return null
      let prevPhase = startingPhaseIndex
      let prevFrame = -1
      for (const pair of wire.tr) {
        if (!Array.isArray(pair) || pair.length !== 2) return null
        const [toPhaseIndex, completeFrame] = pair
        if (
          typeof toPhaseIndex !== 'number' || !Number.isInteger(toPhaseIndex) || toPhaseIndex <= prevPhase ||
          typeof completeFrame !== 'number' || !Number.isInteger(completeFrame) || completeFrame <= prevFrame
        ) {
          return null
        }
        phaseTransitions.push({ toPhaseIndex, completeFrame })
        prevPhase = toPhaseIndex
        prevFrame = completeFrame
      }
    }

    const phaseDefaultFocus: Record<number, string> = {}
    if (wire.fc !== undefined) {
      if (!wire.fc || typeof wire.fc !== 'object' || Array.isArray(wire.fc)) return null
      for (const [k, v] of Object.entries(wire.fc)) {
        const phaseIdx = Number(k)
        if (!Number.isInteger(phaseIdx) || phaseIdx < 0 || typeof v !== 'string' || v.length === 0) return null
        phaseDefaultFocus[phaseIdx] = v
      }
    }

    const studentPhaseDefaultFocus: Record<number, Record<number, string>> = {}
    if (wire.sfc !== undefined) {
      if (!wire.sfc || typeof wire.sfc !== 'object' || Array.isArray(wire.sfc)) return null
      for (const [sidKey, phaseMap] of Object.entries(wire.sfc)) {
        const studentId = Number(sidKey)
        if (
          !Number.isSafeInteger(studentId) ||
          studentId < 1 ||
          !phaseMap ||
          typeof phaseMap !== 'object' ||
          Array.isArray(phaseMap)
        ) {
          return null
        }
        const cleanPhases: Record<number, string> = {}
        for (const [pKey, targetId] of Object.entries(phaseMap)) {
          const phaseIdx = Number(pKey)
          if (!Number.isInteger(phaseIdx) || phaseIdx < 0 || typeof targetId !== 'string' || targetId.length === 0) {
            return null
          }
          cleanPhases[phaseIdx] = targetId
        }
        if (Object.keys(cleanPhases).length > 0) {
          studentPhaseDefaultFocus[studentId] = cleanPhases
        }
      }
    }

    const autoTargetSwitches: AutoTargetSwitchPoint[] = []
    if (wire.sw !== undefined) {
      if (!Array.isArray(wire.sw)) return null
      const seenKeys = new Set<string>()
      for (const tuple of wire.sw) {
        if (!Array.isArray(tuple) || (tuple.length !== 2 && tuple.length !== 3)) return null
        const [frame, targetId, studentId] = tuple
        if (
          typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0 ||
          typeof targetId !== 'string' || targetId.length === 0 ||
          (studentId !== undefined && (typeof studentId !== 'number' || !Number.isSafeInteger(studentId) || studentId < 1))
        ) {
          return null
        }
        const key = `${studentId ?? 'team'}:${frame}`
        if (seenKeys.has(key)) return null
        seenKeys.add(key)
        autoTargetSwitches.push({
          frame,
          targetId,
          ...(studentId !== undefined ? { studentId } : {}),
        })
      }
      autoTargetSwitches.sort((a, b) => a.frame - b.frame || (a.studentId ?? 0) - (b.studentId ?? 0))
    }

    const perCastOverrides: PerCastTargetOverride[] = []
    if (wire.ov !== undefined) {
      if (!Array.isArray(wire.ov)) return null
      for (const item of wire.ov) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null
        const ov = item as Partial<PerCastTargetOverride>
        if (
          typeof ov.castId !== 'string' || ov.castId.length === 0 ||
          typeof ov.studentId !== 'number' || !Number.isInteger(ov.studentId) || ov.studentId < 1 ||
          !['EX', 'NS', 'SS', 'AA'].includes(String(ov.action)) ||
          !VALID_INTERACTIONS.has(String(ov.interaction)) ||
          typeof ov.frame !== 'number' || !Number.isInteger(ov.frame) || ov.frame < 0 ||
          typeof ov.phaseIndex !== 'number' || !Number.isInteger(ov.phaseIndex) || ov.phaseIndex < 0 ||
          !isValidTargetGroupList(ov.groups) || ov.groups.length === 0
        ) {
          return null
        }
        perCastOverrides.push(ov as PerCastTargetOverride)
      }
    }

    const skills: ImportEventV8[] = baseData.skills.map((s) => ({ ...s }))
    if (wire.ev !== undefined) {
      if (!Array.isArray(wire.ev)) return null
      for (const item of wire.ev) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null
        if (!Number.isInteger(item.i) || item.i < 0 || item.i >= skills.length) return null
        const target = skills[item.i]
        if (item.g !== undefined) {
          if (!isValidTargetGroupList(item.g)) return null
          target.targetGroups = item.g
        }
        if (item.x !== undefined) {
          if (!VALID_INTERACTIONS.has(item.x)) return null
          target.targetInteraction = item.x
        }
        if (item.s !== undefined) {
          if (item.s !== 'resolved' && item.s !== 'pending_selection') return null
          target.targetSelectionStatus = item.s
        }
        if (item.r !== undefined) {
          if (typeof item.r !== 'string') return null
          target.targetSelectionReason = item.r
        }
        if (item.c !== undefined) {
          if (!Number.isInteger(item.c) || item.c < 0 || item.c >= CRAB_PARTS.length) return null
          const part = CRAB_PARTS[item.c]
          if (!isCrabPart(part)) return null
          target.crabTarget = part
        }
        if (item.sp !== undefined) {
          if (!isValidShotSplashWire(item.sp)) return null
          target.shotSplashIndices = item.sp
        }
      }
    }

    let crabConfig: CrabConfig | undefined
    if (wire.cr !== undefined) {
      if (!isValidCrabConfigWire(wire.cr)) return null
      crabConfig = wire.cr
    }

    return {
      ...baseData,
      skills,
      multiTarget: {
        startingPhaseIndex,
        phaseTransitions,
        phaseDefaultFocus,
        studentPhaseDefaultFocus,
        autoTargetSwitches,
        perCastOverrides,
        ...(crabConfig ? { crabConfig } : {}),
      },
    }
  } catch {
    return null
  }
}

/** 编码为 Base64 字符串。 */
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
  multiTarget?: MultiTargetSharePayload,
): string {
  return bytesToBase64(
    encodeBytes(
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
      multiTarget,
    ),
  )
}

/** 从 Base64 字符串解码 v8 分享码。 */
export function decode(base64: string): ImportDataV8 | null {
  const bytes = base64ToBytes(base64, MAX_V8_ENCODED_CHARS, MAX_V8_BYTES)
  if (!bytes) return null
  return decodeBytes(bytes)
}
