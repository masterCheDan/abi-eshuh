/**
 * 分享码编/解码主入口
 *
 * 版本路由策略：
 * - 未指定单技能油桶蟹部位时保持 v6 紧凑二进制格式；存在显式 crabTarget 时自动升级为 v7 紧凑扩展
 * - 解码时自动检测魔数/格式/版本号，路由到对应 codec
 * - v6/v7 使用紧凑二进制 (魔数 0xAE + 版本 0x06/0x07 + varint + 帧差分 + CRC-32)
 * - v1–v5 使用 JSON 格式，v001 使用管道分隔格式
 */

import type { StudentLane } from '../types/timeline'
import type { SquadMode, SquadSlot } from '../types/squad'
import * as v001 from './shareCode/v001'
import * as v1 from './shareCode/v1'
import * as v2 from './shareCode/v2'
import * as v3 from './shareCode/v3'
import * as v4 from './shareCode/v4'
import * as v5 from './shareCode/v5'
import * as v6 from './shareCode/v6'
import * as v7 from './shareCode/v7'
import * as v8 from './shareCode/v8'
import { base64ToBytes } from './shareCode/binary'
import type { NsSchedulingConfig } from '../domain/rules/nsSchedulingRules'
import type { DamageConfig } from '../domain/damage'
import type { MultiTargetSharePayload } from './shareCode/v8'

/* ══════════════════════════════════════════════════════
   版本注册表与安全限制
   ══════════════════════════════════════════════════════ */

export interface ShareCodeResult {
  version: string
  code: string
}

/** v0.0.1 导入数据结构 */
export type { ImportData, ImportEvent } from './shareCode/v001'
/** v1.0.0 导入数据结构 */
export type { ImportDataV1 } from './shareCode/v1'
export type { ImportDataV2, ImportEventV2 } from './shareCode/v2'
export type { ImportDataV3, ImportEventV3 } from './shareCode/v3'
export type { ImportDataV4, ImportEventV4 } from './shareCode/v4'
export type { ImportDataV5 } from './shareCode/v5'
export type { ImportDataV6 } from './shareCode/v6'
export type { ImportDataV7, ImportEventV7 } from './shareCode/v7'
export type { ImportDataV8, ImportEventV8, MultiTargetSharePayload } from './shareCode/v8'

export const MAX_SHARE_CODE_LENGTH = 65_536
const MAX_DECODED_BYTES = 49_152

interface TextCodecEntry {
  version: string
  decode: (raw: string) => unknown
  isJson: boolean
}

const TEXT_CODECS: Record<string, TextCodecEntry> = {
  [v001.VERSION]: { version: v001.VERSION, decode: v001.decode as (raw: string) => unknown, isJson: false },
  [v1.VERSION]: { version: v1.VERSION, decode: v1.decode as (raw: string) => unknown, isJson: true },
  [v2.VERSION]: { version: v2.VERSION, decode: v2.decode as (raw: string) => unknown, isJson: true },
  [v3.VERSION]: { version: v3.VERSION, decode: v3.decode as (raw: string) => unknown, isJson: true },
  [v4.VERSION]: { version: v4.VERSION, decode: v4.decode as (raw: string) => unknown, isJson: true },
  [v5.VERSION]: { version: v5.VERSION, decode: v5.decode as (raw: string) => unknown, isJson: true },
}

const CURRENT_VERSION = v6.VERSION
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

function hasAnyMultiTargetData(lanes: StudentLane[], multiTarget?: MultiTargetSharePayload): boolean {
  if (multiTarget) {
    if (
      multiTarget.startingPhaseIndex > 0 ||
      multiTarget.phaseTransitions.length > 0 ||
      Object.keys(multiTarget.phaseDefaultFocus).length > 0 ||
      Object.values(multiTarget.studentPhaseDefaultFocus ?? {}).some((m) => Object.keys(m).length > 0) ||
      (multiTarget.autoTargetSwitches?.length ?? 0) > 0 ||
      multiTarget.perCastOverrides.length > 0 ||
      (multiTarget.crabConfig && Object.keys(multiTarget.crabConfig).length > 0)
    ) {
      return true
    }
  }
  for (const lane of lanes) {
    for (const skill of lane.skills) {
      if (
        (skill.targetGroups && skill.targetGroups.length > 0) ||
        skill.targetInteraction !== undefined ||
        skill.targetSelectionStatus !== undefined
      ) {
        return true
      }
    }
  }
  return false
}

function hasAnyCrabTarget(lanes: StudentLane[]): boolean {
  let found = false
  for (const lane of lanes) {
    for (const skill of lane.skills) {
      const crabTarget = (skill as StudentLane['skills'][number] & { crabTarget?: unknown }).crabTarget
      if (crabTarget !== undefined) {
        if (!v7.isCrabPart(crabTarget)) {
          throw new Error(`Invalid crabTarget: ${String(crabTarget)}`)
        }
        found = true
      }
    }
  }
  return found
}

/* ══════════════════════════════════════════════════════
   公开 API
   ══════════════════════════════════════════════════════ */

/**
 * 编码 → Base64 分享码 (v6 紧凑二进制)
 * @param lanes 学生轨道
 * @param bossId Boss ID (v1+)
 * @param difficulty 难度 (v1+)
 * @param armorType Boss 护甲 (v1+)
 * @param terrain 地形 (v1+)
 * @param deckOrder 初始发牌顺序
 * @param squadSlots 槽位养成配置
 * @param maxFrame 最大帧数 (默认 5400)
 * @param nsScheduling 自动 NS 调度配置 (v5+)
 * @param damage 伤害估算配置 (v5+)
 * @param squadMode 编队模式 (v6+, 缺省按槽位数/前排数推导)
 * @param raidId RaidId (v6+, 缺省与 bossId 一致)
 */
export function encodeShareCode(
  lanes: StudentLane[],
  bossId = 0,
  difficulty = 5,
  armorType = 'LightArmor',
  terrain = 0,
  deckOrder?: number[],
  squadSlots?: SquadSlot[],
  maxFrame = 5400,
  nsScheduling?: NsSchedulingConfig,
  damage?: DamageConfig,
  squadMode?: SquadMode,
  raidId?: number,
  multiTarget?: MultiTargetSharePayload,
): ShareCodeResult {
  if (hasAnyMultiTargetData(lanes, multiTarget)) {
    const code = v8.encode(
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
    )
    return { version: v8.VERSION, code }
  }
  if (hasAnyCrabTarget(lanes)) {
    const code = v7.encode(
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
    return { version: v7.VERSION, code }
  }
  const code = v6.encode(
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
  return { version: CURRENT_VERSION, code }
}

/** 解码 Base64 → 版本号 + 对应版本的 ImportData（支持 v0.0.1–v7.0.0，防御超长/截断/损坏） */
export function decodeShareCode(base64: string): { version: string; data: unknown } | null {
  try {
    const bytes = base64ToBytes(base64, MAX_SHARE_CODE_LENGTH, MAX_DECODED_BYTES)
    if (!bytes || bytes.length === 0) return null

    // 1. 检测紧凑二进制格式（魔数 0xAE，不会与 JSON '{' 或管道文本 '0.0.1|' 冲突）
    if (bytes[0] === v6.MAGIC) {
      if (bytes.length < 2) return null
      if (bytes[1] === v6.FORMAT_VERSION) {
        const data = v6.decodeBytes(bytes)
        return data ? { version: v6.VERSION, data } : null
      }
      if (bytes[1] === v7.FORMAT_VERSION) {
        const data = v7.decodeBytes(bytes)
        return data ? { version: v7.VERSION, data } : null
      }
      if (bytes[1] === v8.FORMAT_VERSION) {
        const data = v8.decodeBytes(bytes)
        return data ? { version: v8.VERSION, data } : null
      }
      return null
    }

    // 2. 旧版文本格式（严格 UTF-8 解码）
    const raw = utf8Decoder.decode(bytes)

    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      const version = (parsed as { ver?: unknown }).ver
      if (typeof version !== 'string') return null
      const codec = TEXT_CODECS[version]
      if (!codec || !codec.isJson) return null
      const data = codec.decode(raw)
      return data ? { version: codec.version, data } : null
    }

    if (raw.startsWith(`${v001.VERSION}|`)) {
      const data = v001.decode(raw)
      return data ? { version: v001.VERSION, data } : null
    }

    return null
  } catch {
    return null
  }
}
