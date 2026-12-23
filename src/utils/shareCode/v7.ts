/**
 * 分享码 v7：在 v6 紧凑二进制格式基础上追加紧凑扩展区（当前仅包含单技能油桶蟹部位 crabTarget），
 * 未指定部位时由主入口保持 v6；仅在存在显式 crabTarget 时使用 v7。
 * 保持 LEB128 varint + 稀疏索引差分 + CRC-32 完整性校验。
 */
import type { NsSchedulingConfig } from '../../domain/rules/nsSchedulingRules'
import type { DamageConfig } from '../../domain/damage'
import type { StudentLane } from '../../types/timeline'
import type { SquadMode, SquadSlot } from '../../types/squad'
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

export { CRAB_PARTS, isCrabPart, MAGIC }
export const VERSION = '7.0.0' as const
export const FORMAT_VERSION = 7 as const

export const MAX_V7_ENCODED_CHARS = MAX_V6_ENCODED_CHARS
export const MAX_V7_BYTES = MAX_V6_BYTES
const MIN_V7_BYTES = 15
const DEFAULT_MAX_FRAME = 5400

export type ImportEventV7 = ImportEventV4
export type ImportDataV7 = ImportDataV6

/** 编码为紧凑二进制 Uint8Array（含魔数 0xAE、版本 0x07、v6 负载、v7 扩展区与尾部 CRC-32）。 */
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

  const crabTargets: Array<{ index: number; partCode: number }> = []
  for (let i = 0; i < events.length; i++) {
    const part = events[i].crabTarget
    if (part === undefined) continue
    const partCode = CRAB_PARTS.indexOf(part)
    if (partCode < 0) {
      throw new Error(`Invalid crabTarget: ${String(part)}`)
    }
    crabTargets.push({ index: i, partCode })
  }

  // v7 Extension Section: extFlags (bit 0 = hasCrabTargets) + sparse (indexDelta * 8 + partCode)
  const extFlags = crabTargets.length > 0 ? 1 : 0
  w.writeUvarint(extFlags)
  if (crabTargets.length > 0) {
    w.writeUvarint(crabTargets.length)
    let prevIndex = -1
    for (const entry of crabTargets) {
      const indexDelta = prevIndex === -1 ? entry.index : entry.index - prevIndex - 1
      w.writeUvarint(indexDelta * 8 + entry.partCode)
      prevIndex = entry.index
    }
  }

  const body = w.toUint8Array()
  const checksum = crc32(body)
  const full = new Uint8Array(body.length + 4)
  full.set(body, 0)
  full[body.length] = (checksum >>> 24) & 0xff
  full[body.length + 1] = (checksum >>> 16) & 0xff
  full[body.length + 2] = (checksum >>> 8) & 0xff
  full[body.length + 3] = checksum & 0xff

  if (full.length > MAX_V7_BYTES || !decodeBytes(full)) {
    throw new Error('分享配置含非法槽位、等级、帧数或事件字段')
  }
  return full
}

/** 解码紧凑二进制 Uint8Array → ImportDataV7（任何损坏、截断、超长或语义非法均返回 null）。 */
export function decodeBytes(bytes: Uint8Array): ImportDataV7 | null {
  try {
    if (!(bytes instanceof Uint8Array)) return null
    if (bytes.length < MIN_V7_BYTES || bytes.length > MAX_V7_BYTES) return null
    if (bytes[0] !== MAGIC || bytes[1] !== FORMAT_VERSION) return null

    const payloadEnd = bytes.length - 4
    const expectedCrc = (
      ((bytes[payloadEnd] << 24) | (bytes[payloadEnd + 1] << 16) | (bytes[payloadEnd + 2] << 8) | bytes[payloadEnd + 3]) >>> 0
    )
    const actualCrc = crc32(bytes.subarray(0, payloadEnd))
    if (expectedCrc !== actualCrc) return null

    const r = new ByteReader(bytes, 2, payloadEnd)
    const data = readV6Payload(r)
    if (!data) return null

    const extFlags = r.readUvarint()
    if ((extFlags & ~0x01) !== 0) return null

    if ((extFlags & 0x01) !== 0) {
      const count = r.readUvarint()
      if (count < 1 || count > data.skills.length) return null
      let prevIndex = -1
      for (let i = 0; i < count; i++) {
        const packed = r.readUvarint()
        const partCode = packed % 8
        if (partCode >= CRAB_PARTS.length) return null
        const indexDelta = (packed - partCode) / 8
        const eventIndex = prevIndex === -1 ? indexDelta : prevIndex + 1 + indexDelta
        if (!Number.isSafeInteger(eventIndex) || eventIndex < 0 || eventIndex >= data.skills.length) return null
        data.skills[eventIndex].crabTarget = CRAB_PARTS[partCode]
        prevIndex = eventIndex
      }
    }

    r.assertEof()
    return data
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
): string {
  return bytesToBase64(
    encodeBytes(lanes, bossId, difficulty, armorType, terrain, deckOrder, squadSlots, maxFrame, nsScheduling, damage, squadMode, raidId),
  )
}

/** 从 Base64 字符串解码 v7 分享码。 */
export function decode(base64: string): ImportDataV7 | null {
  const bytes = base64ToBytes(base64, MAX_V7_ENCODED_CHARS, MAX_V7_BYTES)
  if (!bytes) return null
  return decodeBytes(bytes)
}
