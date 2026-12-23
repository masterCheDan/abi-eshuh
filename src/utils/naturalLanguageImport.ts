/**
 * 自然语言排轴解析与原子导入预览构建。
 *
 * 兼容：
 * - `src/utils/planExport.ts` 导出的 `[编队]` / `[轴]` 中文文本
 * - 常见手写格式：`700帧 学生名 EX 目标`、`700f ...`、`m:ss` / `m:ss.ms`、`23.5s` 等
 *
 * 所有歧义、越界、无效行都会保留行号与结构化诊断，预览无误后才允许原子应用。
 */

import type { Student, SquadType } from '../types/student'
import type { SquadMode, SquadSlot } from '../types/squad'
import type { SkillBlock, StudentLane } from '../types/timeline'
import type { SkillRef } from '../domain/types'
import type { CrabPart } from '../domain/oilCrab'
import type { NsSchedulingConfig } from '../engine/model/types'
import { resolveSkill } from '../engine/system/SkillResolver'
import { rules } from '../domain/rules/GameRules'
import { defaultStudentRank } from './studentRank'

export type NaturalLanguageIssueSeverity = 'error' | 'warning'

export type NaturalLanguageIssueCode =
  | 'empty_input'
  | 'invalid_line'
  | 'cost_only_unsupported'
  | 'invalid_time'
  | 'frame_out_of_range'
  | 'unknown_student'
  | 'ambiguous_student'
  | 'squad_type_mismatch'
  | 'duplicate_student'
  | 'slot_overflow'
  | 'caster_not_in_formation'
  | 'missing_skill'
  | 'unknown_skill'
  | 'ambiguous_skill'
  | 'missing_target'
  | 'unknown_target'
  | 'ambiguous_target'
  | 'target_not_in_formation'
  | 'no_events'

export interface NaturalLanguageImportIssue {
  /** 1-based line number; 0 means document-level issue. */
  lineNumber: number
  rawLine: string
  severity: NaturalLanguageIssueSeverity
  code: NaturalLanguageIssueCode
  token?: string
  candidates?: string[]
  frame?: number
  maxFrame?: number
  /** Fallback Chinese summary for logs/tests. */
  message: string
}

export interface ParsedNaturalLanguageEvent {
  lineNumber: number
  frame: number
  caster: Student
  skillRef: SkillRef
  skillName: string
  skillType: 'ex' | 'ns' | 'ss'
  targetIds: number[]
  targetLabels: string[]
  crabTarget?: CrabPart
}

export interface NaturalLanguagePlan {
  mode: SquadMode
  slots: SquadSlot[]
  lanes: StudentLane[]
  nsScheduling: NsSchedulingConfig
  events: ParsedNaturalLanguageEvent[]
}

export interface NaturalLanguageImportPreview {
  mode: SquadMode
  strikers: Student[]
  specials: Student[]
  events: ParsedNaturalLanguageEvent[]
  formationExplicit: boolean
  maxFrame: number
}

export interface NaturalLanguageImportResult {
  plan: NaturalLanguagePlan | null
  preview: NaturalLanguageImportPreview
  issues: NaturalLanguageImportIssue[]
  errorCount: number
  warningCount: number
  canApply: boolean
}

export interface NaturalLanguageImportOptions {
  /** 允许的最大帧数（默认 5400 = 3:00.000） */
  maxFrame?: number
}

const DEFAULT_MAX_FRAME = 5400

const BOSS_TOKENS = new Set(['boss', '敌方', '敌人', 'enemy', 'ボス', '首领'])
const SELF_TOKENS = new Set(['自身', '自己', 'self', '自分'])

const CRAB_PART_LABELS: Readonly<Record<CrabPart, string>> = {
  belly: '蟹腹',
  left: '左螯',
  right: '右螯',
  ship: '损坏的船体',
  steel: '钢铁蟹螯',
}

const CRAB_PART_ALIASES: Readonly<Record<string, CrabPart>> = {
  belly: 'belly',
  '蟹腹': 'belly',
  '腹': 'belly',
  left: 'left',
  'left claw': 'left',
  'l-claw': 'left',
  '左螯': 'left',
  '左爪': 'left',
  '左ハサミ': 'left',
  right: 'right',
  'right claw': 'right',
  'r-claw': 'right',
  '右螯': 'right',
  '右爪': 'right',
  '右ハサミ': 'right',
  ship: 'ship',
  hull: 'ship',
  'damaged hull': 'ship',
  '损坏的船体': 'ship',
  '船体': 'ship',
  '船': 'ship',
  '破損した船体': 'ship',
  steel: 'steel',
  'steel claw': 'steel',
  '钢铁蟹螯': 'steel',
  '钢螯': 'steel',
  '鋼鉄ハサミ': 'steel',
  '鋼爪': 'steel',
}

const BOSS_PART_PAREN_RE = /^(?:boss|敌方|敌人|enemy|ボス|首领)\s*\(([^)]*)\)$/i
const BOSS_PART_SEP_RE = /^(?:boss|敌方|敌人|enemy|ボス|首领)\s*[:：.]\s*(.+)$/i
const TRAILING_CRAB_PART_TAG_RE = /\s*\[\s*(?:部位|part)\s*[:：]\s*([^\]]*)\s*\]\s*$/i

function parseCrabPartAlias(raw: string): CrabPart | null {
  const norm = normalizeText(raw)
  return CRAB_PART_ALIASES[norm] ?? null
}

function parseBossCrabTargetToken(rawToken: string):
  | { kind: 'boss_part'; part: CrabPart }
  | { kind: 'invalid_part' }
  | { kind: 'none' } {
  const norm = normalizeText(rawToken)
  const parenMatch = BOSS_PART_PAREN_RE.exec(norm)
  if (parenMatch) {
    const part = parseCrabPartAlias(parenMatch[1]!)
    return part ? { kind: 'boss_part', part } : { kind: 'invalid_part' }
  }
  const sepMatch = BOSS_PART_SEP_RE.exec(norm)
  if (sepMatch) {
    const part = parseCrabPartAlias(sepMatch[1]!)
    return part ? { kind: 'boss_part', part } : { kind: 'invalid_part' }
  }
  const standalone = CRAB_PART_ALIASES[norm]
  if (standalone) {
    return { kind: 'boss_part', part: standalone }
  }
  return { kind: 'none' }
}

const SECTION_FORMATION_RE = /^\[\s*(?:编队|編隊|編成|formation|squad)\s*\]$/i
const SECTION_TIMELINE_RE = /^\[\s*(?:轴|軸|技能轴|时间轴|timeline|タイムライン)\s*\]$/i
const FORMATION_LINE_RE = /^(striker|main|前排|突击|special|support|后排|支援)\s*[:：]\s*(.*)$/i
const COST_LINE_RE = /^\[[^\]]*cost[^\]]*\]/i
const ARROW_RE = /\s*(?:->|→|=>)\s*/

/** 与 planExport.ts 一致的 帧 → m:ss.ms 格式化 */
export function formatFrameTime(totalFrames: number): string {
  const clamped = Math.max(0, Math.round(totalFrames))
  const totalSeconds = Math.floor(clamped / 30)
  const ms = Math.round((clamped / 30 - totalSeconds) * 1000)
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

/** 轻量判断文本是否更像自然语言排轴（用于分享码标签页的切换提示） */
export function looksLikeNaturalLanguagePlan(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (trimmed.includes('\n')) return true
  if (SECTION_FORMATION_RE.test(trimmed) || SECTION_TIMELINE_RE.test(trimmed)) return true
  if (FORMATION_LINE_RE.test(trimmed) || COST_LINE_RE.test(trimmed)) return true
  if (/^\d+\s*(?:帧|f|s|秒)/i.test(trimmed) || /^\d+\s*[:：]\s*\d{2}/.test(trimmed)) return true
  return trimmed.includes('->') || trimmed.includes('→')
}

function normalizeText(input: string): string {
  return input
    .replace(/\u3000/g, ' ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildNamePrefixRegExp(name: string): RegExp {
  const parts = name
    .replace(/\u3000/g, ' ')
    .trim()
    .split(/\s+/)
    .map(part =>
      escapeRegExp(part)
        .replace(/\\\(|（/g, '[(（]')
        .replace(/\\\)|）/g, '[)）]'),
    )
  return new RegExp(`^(${parts.join('\\s+')})(?:\\s+|$)`, 'i')
}

type TimeParseResult =
  | { kind: 'ok'; frame: number; rest: string }
  | { kind: 'cost_only' }
  | { kind: 'invalid_time'; token: string }
  | { kind: 'out_of_range'; frame: number; token: string }
  | { kind: 'none' }

function parseTimePrefix(line: string, maxFrame: number): TimeParseResult {
  if (COST_LINE_RE.test(line)) return { kind: 'cost_only' }

  // 1. 700帧 / 第700帧 / 700 帧
  const zhFrame = /^第?\s*(-?\d+(?:\.\d+)?)\s*帧(?:\s*[:：]\s*|\s+|$)(.*)$/.exec(line)
  if (zhFrame) {
    const rawNum = zhFrame[1]!
    const value = Number(rawNum)
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      return { kind: 'invalid_time', token: `${rawNum}帧` }
    }
    if (value < 0 || value > maxFrame) {
      return { kind: 'out_of_range', frame: value, token: `${rawNum}帧` }
    }
    return { kind: 'ok', frame: value, rest: zhFrame[2]!.trim() }
  }

  // 2. 700f / 700F / 700frame / 700frames
  const enFrame = /^(-?\d+(?:\.\d+)?)\s*(?:frames?|f)(?:\s*[:：]\s*|\s+|$)(.*)$/i.exec(line)
  if (enFrame) {
    const rawNum = enFrame[1]!
    const value = Number(rawNum)
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      return { kind: 'invalid_time', token: `${rawNum}f` }
    }
    if (value < 0 || value > maxFrame) {
      return { kind: 'out_of_range', frame: value, token: `${rawNum}f` }
    }
    return { kind: 'ok', frame: value, rest: enFrame[2]!.trim() }
  }

  // 3. F700 / f700
  const prefixFrame = /^f\s*(-?\d+(?:\.\d+)?)(?:\s*[:：]\s*|\s+|$)(.*)$/i.exec(line)
  if (prefixFrame) {
    const rawNum = prefixFrame[1]!
    const value = Number(rawNum)
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      return { kind: 'invalid_time', token: `F${rawNum}` }
    }
    if (value < 0 || value > maxFrame) {
      return { kind: 'out_of_range', frame: value, token: `F${rawNum}` }
    }
    return { kind: 'ok', frame: value, rest: prefixFrame[2]!.trim() }
  }

  // 4. m:ss / m:ss.ms / m：ss.ms
  const clock = /^(-?\d+)\s*[:：]\s*(\d+(?:\.\d+)?)(?:\s*[:：]\s*|\s+|$)(.*)$/.exec(line)
  if (clock) {
    const rawMin = clock[1]!
    const rawSec = clock[2]!
    const token = `${rawMin}:${rawSec}`
    const minutes = Number(rawMin)
    const seconds = Number(rawSec)
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
      return { kind: 'invalid_time', token }
    }
    const frame = minutes < 0
      ? -Math.round((Math.abs(minutes) * 60 + seconds) * 30)
      : Math.round((minutes * 60 + seconds) * 30)
    if (frame < 0 || frame > maxFrame) {
      return { kind: 'out_of_range', frame, token }
    }
    return { kind: 'ok', frame, rest: clock[3]!.trim() }
  }

  // 5. 23.5s / 23秒
  const secMatch = /^(-?\d+(?:\.\d+)?)\s*(?:秒|sec(?:onds?)?|s)(?:\s*[:：]\s*|\s+|$)(.*)$/i.exec(line)
  if (secMatch) {
    const rawSec = secMatch[1]!
    const value = Number(rawSec)
    if (!Number.isFinite(value)) {
      return { kind: 'invalid_time', token: `${rawSec}s` }
    }
    const frame = Math.round(value * 30)
    if (frame < 0 || frame > maxFrame) {
      return { kind: 'out_of_range', frame, token: `${rawSec}s` }
    }
    return { kind: 'ok', frame, rest: secMatch[2]!.trim() }
  }

  return { kind: 'none' }
}

type StudentMatchResult =
  | { kind: 'found'; student: Student }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'not_in_formation'; student: Student }
  | { kind: 'not_found' }

function matchStudentInPool(queryNorm: string, pool: readonly Student[]): { kind: 'found'; student: Student } | { kind: 'ambiguous'; candidates: string[] } | { kind: 'not_found' } {
  const exact = pool.filter(s => normalizeText(s.Name) === queryNorm)
  if (exact.length === 1) return { kind: 'found', student: exact[0]! }
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact.map(s => s.Name) }

  const sub = pool.filter(s => normalizeText(s.Name).includes(queryNorm))
  if (sub.length === 1) return { kind: 'found', student: sub[0]! }
  if (sub.length > 1) return { kind: 'ambiguous', candidates: sub.map(s => s.Name) }

  return { kind: 'not_found' }
}

function resolveStudent(
  rawQuery: string,
  allStudents: readonly Student[],
  formationStudents?: readonly Student[],
): StudentMatchResult {
  const q = normalizeText(rawQuery)
  if (!q) return { kind: 'not_found' }

  if (formationStudents) {
    const exactForm = formationStudents.filter(s => normalizeText(s.Name) === q)
    if (exactForm.length === 1) return { kind: 'found', student: exactForm[0]! }
    if (exactForm.length > 1) return { kind: 'ambiguous', candidates: exactForm.map(s => s.Name) }

    const exactAll = allStudents.filter(s => normalizeText(s.Name) === q)
    if (exactAll.length === 1) return { kind: 'not_in_formation', student: exactAll[0]! }
    if (exactAll.length > 1) return { kind: 'ambiguous', candidates: exactAll.map(s => s.Name) }

    const subForm = formationStudents.filter(s => normalizeText(s.Name).includes(q))
    if (subForm.length === 1) return { kind: 'found', student: subForm[0]! }
    if (subForm.length > 1) return { kind: 'ambiguous', candidates: subForm.map(s => s.Name) }

    const subAll = allStudents.filter(s => normalizeText(s.Name).includes(q))
    if (subAll.length === 1) return { kind: 'not_in_formation', student: subAll[0]! }
    if (subAll.length > 1) return { kind: 'ambiguous', candidates: subAll.map(s => s.Name) }
    return { kind: 'not_found' }
  }

  return matchStudentInPool(q, allStudents)
}

interface CompiledPrefix {
  student: Student
  re: RegExp
  length: number
}

function extractCasterPrefix(
  body: string,
  compiledPrefixes: readonly CompiledPrefix[],
): { casterToken: string; rest: string } {
  for (const entry of compiledPrefixes) {
    const match = entry.re.exec(body)
    if (match) {
      return {
        casterToken: match[1]!.trim(),
        rest: body.slice(match[0].length).trim(),
      }
    }
  }
  const ws = body.search(/\s/)
  if (ws === -1) return { casterToken: body.trim(), rest: '' }
  return {
    casterToken: body.slice(0, ws).trim(),
    rest: body.slice(ws).trim(),
  }
}

interface StudentSkillEntry {
  ref: SkillRef
  name: string
  normName: string
}

function collectStudentSkills(student: Student): StudentSkillEntry[] {
  const entries: StudentSkillEntry[] = []
  const pushIfNamed = (ref: SkillRef, name: string | undefined) => {
    if (!name) return
    entries.push({ ref, name, normName: normalizeText(name) })
  }

  pushIfNamed({ kind: 'ex' }, student.Skills.E?.Name)

  const extras = student.Skills.E?.ExtraSkills ?? []
  extras.forEach((extra, index) => {
    const ref: SkillRef = extra.Id
      ? { kind: 'extra_ex', extraSkillId: extra.Id }
      : { kind: 'extra_ex', extraSkillIndex: index }
    pushIfNamed(ref, extra.Name)
  })

  if (student.Skills.G) {
    pushIfNamed({ kind: 'gear_public' }, student.Skills.G.Name)
  }
  if (student.Skills.P) {
    const pNorm = normalizeText(student.Skills.P.Name)
    const gNorm = student.Skills.G ? normalizeText(student.Skills.G.Name) : ''
    if (!student.Skills.G || pNorm !== gNorm) {
      pushIfNamed({ kind: 'public' }, student.Skills.P.Name)
    }
  }

  pushIfNamed({ kind: 'extra_passive' }, student.Skills.EP?.Name)
  pushIfNamed({ kind: 'passive' }, student.Skills.PS?.Name)
  pushIfNamed({ kind: 'weapon_passive' }, student.Skills.WP?.Name)

  return entries
}

type SkillMatchResult =
  | { kind: 'found'; ref: SkillRef }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'not_found' }

function resolveSkillKeyword(student: Student, normToken: string): SkillMatchResult | null {
  if (normToken === 'ex' || normToken === 'ex技能') {
    return { kind: 'found', ref: { kind: 'ex' } }
  }
  if (normToken === 'ns' || normToken === 'public' || normToken === '普通技能' || normToken === '基础技能') {
    return { kind: 'found', ref: student.Skills.G ? { kind: 'gear_public' } : { kind: 'public' } }
  }
  if (normToken === 'ss' || normToken === 'sub' || normToken === '辅助技能' || normToken === '子技能') {
    return { kind: 'found', ref: { kind: 'extra_passive' } }
  }

  const extras = student.Skills.E?.ExtraSkills ?? []
  const numberedEx = /^ex-?([2-9])$/.exec(normToken)
  if (numberedEx) {
    const idx = Number(numberedEx[1]) - 2
    const extra = extras[idx]
    if (!extra) return { kind: 'not_found' }
    return {
      kind: 'found',
      ref: extra.Id ? { kind: 'extra_ex', extraSkillId: extra.Id } : { kind: 'extra_ex', extraSkillIndex: idx },
    }
  }
  if (normToken === 'extra' || normToken === 'extraex' || normToken === '派生ex' || normToken === '变身ex') {
    if (extras.length === 0) return { kind: 'not_found' }
    if (extras.length === 1) {
      const extra = extras[0]!
      return {
        kind: 'found',
        ref: extra.Id ? { kind: 'extra_ex', extraSkillId: extra.Id } : { kind: 'extra_ex', extraSkillIndex: 0 },
      }
    }
    return { kind: 'ambiguous', candidates: extras.map(e => e.Name) }
  }
  return null
}

function resolveSkillToken(student: Student, rawToken: string): SkillMatchResult {
  const norm = normalizeText(rawToken)
  if (!norm) return { kind: 'not_found' }

  const keyword = resolveSkillKeyword(student, norm)
  if (keyword) return keyword

  const entries = collectStudentSkills(student)
  const exact = entries.filter(e => e.normName === norm)
  if (exact.length === 1) return { kind: 'found', ref: exact[0]!.ref }
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact.map(e => e.name) }

  const sub = entries.filter(e => e.normName.includes(norm))
  if (sub.length === 1) return { kind: 'found', ref: sub[0]!.ref }
  if (sub.length > 1) return { kind: 'ambiguous', candidates: sub.map(e => e.name) }

  return { kind: 'not_found' }
}

function extractSkillAndTarget(
  student: Student,
  afterCaster: string,
  explicitTargetPart: string | null,
): { skillToken: string; skillResult: SkillMatchResult; targetPart: string } {
  if (explicitTargetPart !== null) {
    return {
      skillToken: afterCaster,
      skillResult: resolveSkillToken(student, afterCaster),
      targetPart: explicitTargetPart,
    }
  }

  // 无箭头：优先匹配学生已知技能名的最长前缀（支持带空格的技能名）
  const entries = collectStudentSkills(student).sort((a, b) => b.name.length - a.name.length)
  for (const entry of entries) {
    const re = buildNamePrefixRegExp(entry.name)
    const match = re.exec(afterCaster)
    if (match) {
      const matchedName = match[1]!.trim()
      const targetPart = afterCaster.slice(match[0].length).trim()
      return {
        skillToken: matchedName,
        skillResult: resolveSkillToken(student, matchedName),
        targetPart,
      }
    }
  }

  const ws = afterCaster.search(/\s/)
  const skillToken = ws === -1 ? afterCaster.trim() : afterCaster.slice(0, ws).trim()
  const targetPart = ws === -1 ? '' : afterCaster.slice(ws).trim()
  return {
    skillToken,
    skillResult: resolveSkillToken(student, skillToken),
    targetPart,
  }
}

function buildPlan(
  strikers: readonly Student[],
  specials: readonly Student[],
  events: readonly ParsedNaturalLanguageEvent[],
): NaturalLanguagePlan {
  const mode: SquadMode = strikers.length > 4 || specials.length > 2 ? 'total_assault' : 'normal'
  const mainCount = mode === 'total_assault' ? 6 : 4
  const supportCount = mode === 'total_assault' ? 4 : 2

  const slots: SquadSlot[] = []
  for (let i = 0; i < mainCount; i++) {
    const student = strikers[i] ?? null
    const rank = student ? defaultStudentRank(student.StarGrade) : { starLevel: 0, uniqueWeaponLevel: 0 }
    slots.push({
      index: i,
      slotType: 'Main',
      label: `STRIKER ${i + 1}`,
      student,
      locked: !!student,
      exLevel: 5,
      nsLevel: 10,
      ssLevel: 10,
      ...rank,
      gearLevel: 1,
    })
  }
  for (let i = 0; i < supportCount; i++) {
    const student = specials[i] ?? null
    const rank = student ? defaultStudentRank(student.StarGrade) : { starLevel: 0, uniqueWeaponLevel: 0 }
    slots.push({
      index: mainCount + i,
      slotType: 'Support',
      label: `SPECIAL ${i + 1}`,
      student,
      locked: !!student,
      exLevel: 5,
      nsLevel: 10,
      ssLevel: 10,
      ...rank,
      gearLevel: 1,
    })
  }

  const lanes: StudentLane[] = slots.map(slot => ({
    slotIndex: slot.index,
    label: slot.label,
    student: slot.student,
    studentId: slot.student?.Id ?? null,
    skills: [],
  }))

  const laneByStudentId = new Map<number, StudentLane>()
  for (const lane of lanes) {
    if (lane.student) laneByStudentId.set(lane.student.Id, lane)
  }

  const sortedEvents = [...events].sort((a, b) => a.frame - b.frame || a.lineNumber - b.lineNumber)
  const ordinals = new Map<number, number>()
  for (const ev of sortedEvents) {
    const lane = laneByStudentId.get(ev.caster.Id)
    if (!lane) continue
    const resolved = resolveSkill(ev.caster, ev.skillRef, { ex: 5, ns: 10, ss: 10 })
    if (!resolved) continue
    const ordinal = ordinals.get(lane.slotIndex) ?? 0
    ordinals.set(lane.slotIndex, ordinal + 1)
    const block: SkillBlock & { crabTarget?: CrabPart } = {
      eventId: `nl-${lane.slotIndex}-${ev.frame}-${ordinal}`,
      type: ev.skillType,
      name: ev.skillName,
      startFrame: ev.frame,
      studentId: ev.caster.Id,
      targetIds: [...ev.targetIds],
      targetId: ev.targetIds[0] ?? ev.caster.Id,
      ...(ev.crabTarget !== undefined ? { crabTarget: ev.crabTarget } : {}),
      skillRef: ev.skillRef,
      triggerSource: 'manual',
      trigger: { source: 'manual' },
      ...(ev.skillRef.kind === 'extra_ex'
        ? { skillCost: resolved.cost, skillDuration: resolved.duration }
        : {}),
    }
    lane.skills.push(block)
  }

  const nsScheduling: NsSchedulingConfig = {
    enabled: false,
    ruleVersion: rules.nsScheduling.version,
    nsModes: slots.map(() => 'manual' as const),
  }

  return { mode, slots, lanes, nsScheduling, events: sortedEvents }
}

/**
 * 解析自然语言排轴文本，返回完整预览与逐行诊断。
 * 不修改任何 store；仅当 `canApply === true` 时 `plan` 非空，可供调用方原子应用。
 */
export function parseNaturalLanguageImport(
  rawText: string,
  students: ReadonlyMap<number, Student>,
  options: NaturalLanguageImportOptions = {},
): NaturalLanguageImportResult {
  const maxFrame = options.maxFrame ?? DEFAULT_MAX_FRAME
  const cleaned = rawText.replace(/^\uFEFF/, '')
  const rawLines = cleaned.split(/\r?\n/)
  const allStudents = [...students.values()]

  const issues: NaturalLanguageImportIssue[] = []
  const addIssue = (issue: NaturalLanguageImportIssue) => {
    issues.push(issue)
  }

  const explicitStrikers: Student[] = []
  const explicitSpecials: Student[] = []
  const explicitIds = new Set<number>()
  let formationExplicit = false

  interface PendingEventLine {
    lineNumber: number
    rawLine: string
    trimmed: string
  }
  const eventLines: PendingEventLine[] = []
  let section: 'none' | 'formation' | 'timeline' = 'none'

  // Pass 1: 分类段落、解析显式编队、收集时间轴行
  for (let i = 0; i < rawLines.length; i++) {
    const lineNumber = i + 1
    const rawLine = rawLines[i]!
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) continue

    if (SECTION_FORMATION_RE.test(trimmed)) {
      section = 'formation'
      continue
    }
    if (SECTION_TIMELINE_RE.test(trimmed)) {
      section = 'timeline'
      continue
    }

    const formMatch = FORMATION_LINE_RE.exec(trimmed)
    if (formMatch) {
      formationExplicit = true
      const roleKey = formMatch[1]!.toLowerCase()
      const expectedSquadType: SquadType =
        roleKey === 'striker' || roleKey === 'main' || roleKey === '前排' || roleKey === '突击'
          ? 'Main'
          : 'Support'
      const rhs = formMatch[2]!.trim()
      if (!rhs) continue

      const names = rhs.split(/[,，、]+/).map(s => s.trim()).filter(Boolean)
      for (const token of names) {
        const matched = resolveStudent(token, allStudents)
        if (matched.kind === 'not_found') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'unknown_student',
            token,
            message: `第 ${lineNumber} 行：未识别的学生「${token}」`,
          })
          continue
        }
        if (matched.kind === 'ambiguous') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'ambiguous_student',
            token,
            candidates: matched.candidates,
            message: `第 ${lineNumber} 行：学生「${token}」存在歧义（候选：${matched.candidates.join('、')}）`,
          })
          continue
        }
        if (matched.kind !== 'found') continue

        const student = matched.student
        if (student.SquadType !== expectedSquadType) {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'squad_type_mismatch',
            token: student.Name,
            message: `第 ${lineNumber} 行：学生「${student.Name}」站位类型与 ${formMatch[1]} 不匹配`,
          })
          continue
        }
        if (explicitIds.has(student.Id)) {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'warning',
            code: 'duplicate_student',
            token: student.Name,
            message: `第 ${lineNumber} 行：编队中重复出现学生「${student.Name}」，已自动去重`,
          })
          continue
        }
        explicitIds.add(student.Id)
        if (expectedSquadType === 'Main') explicitStrikers.push(student)
        else explicitSpecials.push(student)
      }
      continue
    }

    if (section === 'formation') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'invalid_line',
        message: `第 ${lineNumber} 行：无法识别的编队行「${trimmed}」`,
      })
      continue
    }

    eventLines.push({ lineNumber, rawLine, trimmed })
  }

  const explicitFormationStudents = formationExplicit
    ? [...explicitStrikers, ...explicitSpecials]
    : undefined

  // 预编译前缀匹配器（显式编队优先，其次全量学生，按名称长度降序）
  const prefixPool = explicitFormationStudents
    ? [
        ...explicitFormationStudents,
        ...allStudents.filter(s => !explicitIds.has(s.Id)),
      ]
    : allStudents
  const compiledPrefixes: CompiledPrefix[] = [...prefixPool]
    .sort((a, b) => b.Name.length - a.Name.length)
    .map(student => ({
      student,
      re: buildNamePrefixRegExp(student.Name),
      length: student.Name.length,
    }))

  const inferredStrikers: Student[] = []
  const inferredSpecials: Student[] = []
  const inferredIds = new Set<number>()
  const registerInferred = (student: Student) => {
    if (formationExplicit || inferredIds.has(student.Id)) return
    inferredIds.add(student.Id)
    if (student.SquadType === 'Main') inferredStrikers.push(student)
    else inferredSpecials.push(student)
  }

  const parsedEvents: ParsedNaturalLanguageEvent[] = []

  // Pass 2: 解析时间轴事件行
  for (const { lineNumber, rawLine, trimmed } of eventLines) {
    const timeResult = parseTimePrefix(trimmed, maxFrame)
    if (timeResult.kind === 'cost_only') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'cost_only_unsupported',
        message: `第 ${lineNumber} 行：基于 Cost 的导出不含帧/时间信息，暂不支持直接导入`,
      })
      continue
    }
    if (timeResult.kind === 'invalid_time') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'invalid_time',
        token: timeResult.token,
        message: `第 ${lineNumber} 行：时间/帧格式无效「${timeResult.token}」`,
      })
      continue
    }
    if (timeResult.kind === 'out_of_range') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'frame_out_of_range',
        token: timeResult.token,
        frame: timeResult.frame,
        maxFrame,
        message: `第 ${lineNumber} 行：帧数 ${timeResult.frame} 越界（有效范围 0..${maxFrame}）`,
      })
      continue
    }
    if (timeResult.kind === 'none') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'invalid_line',
        message: `第 ${lineNumber} 行：无法识别的行格式「${trimmed}」`,
      })
      continue
    }

    const { frame, rest } = timeResult
    if (!rest) {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'invalid_line',
        message: `第 ${lineNumber} 行：缺少施放学生与技能内容`,
      })
      continue
    }

    // 拆分箭头（如有）
    const arrowMatch = ARROW_RE.exec(rest)
    const leftPart = arrowMatch ? rest.slice(0, arrowMatch.index).trim() : rest
    const explicitTargetPart = arrowMatch ? rest.slice(arrowMatch.index + arrowMatch[0].length).trim() : null

    if (!leftPart) {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'invalid_line',
        message: `第 ${lineNumber} 行：缺少施放学生与技能`,
      })
      continue
    }

    // 解析施放者
    const { casterToken, rest: afterCaster } = extractCasterPrefix(leftPart, compiledPrefixes)
    const casterMatch = resolveStudent(casterToken, allStudents, explicitFormationStudents)
    if (casterMatch.kind === 'not_found') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'unknown_student',
        token: casterToken,
        message: `第 ${lineNumber} 行：未识别的施放学生「${casterToken}」`,
      })
      continue
    }
    if (casterMatch.kind === 'ambiguous') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'ambiguous_student',
        token: casterToken,
        candidates: casterMatch.candidates,
        message: `第 ${lineNumber} 行：施放学生「${casterToken}」存在歧义（候选：${casterMatch.candidates.join('、')}）`,
      })
      continue
    }
    if (casterMatch.kind === 'not_in_formation') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'caster_not_in_formation',
        token: casterMatch.student.Name,
        message: `第 ${lineNumber} 行：施放学生「${casterMatch.student.Name}」不在 [编队] 中`,
      })
      continue
    }

    const caster = casterMatch.student
    if (!afterCaster) {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'missing_skill',
        token: caster.Name,
        message: `第 ${lineNumber} 行：学生「${caster.Name}」缺少技能标识（如 EX / NS / 技能名）`,
      })
      continue
    }

    // 解析技能与目标段
    const { skillToken, skillResult, targetPart } = extractSkillAndTarget(caster, afterCaster, explicitTargetPart)
    if (skillResult.kind === 'not_found') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'unknown_skill',
        token: skillToken,
        message: `第 ${lineNumber} 行：学生「${caster.Name}」未匹配到技能「${skillToken}」`,
      })
      continue
    }
    if (skillResult.kind === 'ambiguous') {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'ambiguous_skill',
        token: skillToken,
        candidates: skillResult.candidates,
        message: `第 ${lineNumber} 行：技能「${skillToken}」存在歧义（候选：${skillResult.candidates.join('、')}）`,
      })
      continue
    }

    const resolvedSkill = resolveSkill(caster, skillResult.ref, { ex: 5, ns: 10, ss: 10 })
    if (!resolvedSkill) {
      addIssue({
        lineNumber,
        rawLine,
        severity: 'error',
        code: 'unknown_skill',
        token: skillToken,
        message: `第 ${lineNumber} 行：学生「${caster.Name}」的技能「${skillToken}」不可解析`,
      })
      continue
    }

    // 解析目标
    const targetIds: number[] = []
    const targetLabels: string[] = []
    let crabTarget: CrabPart | undefined
    let targetHasError = false

    let effectiveTargetPart = targetPart
    const trailingTagMatch = TRAILING_CRAB_PART_TAG_RE.exec(effectiveTargetPart)
    if (trailingTagMatch) {
      const parsedTagPart = parseCrabPartAlias(trailingTagMatch[1]!)
      if (!parsedTagPart) {
        addIssue({
          lineNumber,
          rawLine,
          severity: 'error',
          code: 'unknown_target',
          token: trailingTagMatch[0].trim(),
          message: `第 ${lineNumber} 行：未识别的目标部位「${trailingTagMatch[0].trim()}」`,
        })
        continue
      }
      crabTarget = parsedTagPart
      effectiveTargetPart = effectiveTargetPart.slice(0, trailingTagMatch.index).trim()
    }

    if (!effectiveTargetPart) {
      const policy = rules.targeting.policy(resolvedSkill.effects)
      if (policy === 'select-ally' || policy === 'select-any') {
        addIssue({
          lineNumber,
          rawLine,
          severity: 'error',
          code: 'missing_target',
          token: `${caster.Name} ${resolvedSkill.name}`,
          message: `第 ${lineNumber} 行：技能「${resolvedSkill.name}」需要明确指定目标`,
        })
        continue
      }
      const fixed = rules.targeting.fixedTargetIds(policy, caster.Id)
      for (const id of fixed) {
        targetIds.push(id)
        if (id === -1 && crabTarget) {
          targetLabels.push(`Boss(${CRAB_PART_LABELS[crabTarget]})`)
        } else {
          targetLabels.push(id === -1 ? 'Boss' : id === caster.Id ? '自身' : (students.get(id)?.Name ?? `ID:${id}`))
        }
      }
    } else {
      const targetTokens = effectiveTargetPart.split(/[,，、/]+/).map(s => s.trim()).filter(Boolean)
      for (const token of targetTokens) {
        const crabToken = parseBossCrabTargetToken(token)
        if (crabToken.kind === 'invalid_part') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'unknown_target',
            token,
            message: `第 ${lineNumber} 行：未识别的目标部位「${token}」`,
          })
          targetHasError = true
          continue
        }
        if (crabToken.kind === 'boss_part') {
          if (crabTarget !== undefined && crabTarget !== crabToken.part) {
            addIssue({
              lineNumber,
              rawLine,
              severity: 'error',
              code: 'unknown_target',
              token,
              message: `第 ${lineNumber} 行：同一技能不能同时指定多个不同的油桶蟹部位`,
            })
            targetHasError = true
            continue
          }
          crabTarget = crabToken.part
          targetIds.push(-1)
          targetLabels.push(`Boss(${CRAB_PART_LABELS[crabToken.part]})`)
          continue
        }

        const norm = normalizeText(token)
        if (BOSS_TOKENS.has(norm)) {
          targetIds.push(-1)
          targetLabels.push('Boss')
          continue
        }
        if (SELF_TOKENS.has(norm)) {
          targetIds.push(caster.Id)
          targetLabels.push('自身')
          continue
        }
        const idMatch = /^id\s*[:：]\s*(\d+)$/i.exec(token)
        if (idMatch) {
          const targetId = Number(idMatch[1])
          const targetStudent = students.get(targetId)
          if (!targetStudent) {
            addIssue({
              lineNumber,
              rawLine,
              severity: 'error',
              code: 'unknown_target',
              token,
              message: `第 ${lineNumber} 行：未识别的目标「${token}」`,
            })
            targetHasError = true
            continue
          }
          if (formationExplicit && !explicitIds.has(targetStudent.Id)) {
            addIssue({
              lineNumber,
              rawLine,
              severity: 'error',
              code: 'target_not_in_formation',
              token: targetStudent.Name,
              message: `第 ${lineNumber} 行：目标学生「${targetStudent.Name}」不在 [编队] 中`,
            })
            targetHasError = true
            continue
          }
          registerInferred(targetStudent)
          targetIds.push(targetStudent.Id)
          targetLabels.push(targetStudent.Name)
          continue
        }

        const targetMatch = resolveStudent(token, allStudents, explicitFormationStudents)
        if (targetMatch.kind === 'not_found') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'unknown_target',
            token,
            message: `第 ${lineNumber} 行：未识别的目标「${token}」`,
          })
          targetHasError = true
          continue
        }
        if (targetMatch.kind === 'ambiguous') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'ambiguous_target',
            token,
            candidates: targetMatch.candidates,
            message: `第 ${lineNumber} 行：目标「${token}」存在歧义（候选：${targetMatch.candidates.join('、')}）`,
          })
          targetHasError = true
          continue
        }
        if (targetMatch.kind === 'not_in_formation') {
          addIssue({
            lineNumber,
            rawLine,
            severity: 'error',
            code: 'target_not_in_formation',
            token: targetMatch.student.Name,
            message: `第 ${lineNumber} 行：目标学生「${targetMatch.student.Name}」不在 [编队] 中`,
          })
          targetHasError = true
          continue
        }

        registerInferred(targetMatch.student)
        targetIds.push(targetMatch.student.Id)
        targetLabels.push(targetMatch.student.Name)
      }
    }

    if (targetHasError) continue

    registerInferred(caster)
    parsedEvents.push({
      lineNumber,
      frame,
      caster,
      skillRef: skillResult.ref,
      skillName: resolvedSkill.name,
      skillType: resolvedSkill.action.toLowerCase() as 'ex' | 'ns' | 'ss',
      targetIds,
      targetLabels,
      ...(crabTarget !== undefined ? { crabTarget } : {}),
    })
  }

  const strikers = formationExplicit ? explicitStrikers : inferredStrikers
  const specials = formationExplicit ? explicitSpecials : inferredSpecials

  if (strikers.length > 6 || specials.length > 4) {
    addIssue({
      lineNumber: 0,
      rawLine: '',
      severity: 'error',
      code: 'slot_overflow',
      message: `编队人数超出上限（最多 6 名 STRIKER 与 4 名 SPECIAL，当前 ${strikers.length} / ${specials.length}）`,
    })
  }

  const hasContent = strikers.length > 0 || specials.length > 0 || parsedEvents.length > 0 || issues.length > 0
  const hasErrors = issues.some(i => i.severity === 'error')
  if (!hasContent) {
    addIssue({
      lineNumber: 0,
      rawLine: '',
      severity: 'error',
      code: 'empty_input',
      message: '未检测到可导入的编队或时间轴内容',
    })
  } else if (!hasErrors && parsedEvents.length === 0 && (strikers.length > 0 || specials.length > 0)) {
    addIssue({
      lineNumber: 0,
      rawLine: '',
      severity: 'warning',
      code: 'no_events',
      message: '未包含技能事件，仅导入编队配置',
    })
  }

  const errorCount = issues.filter(i => i.severity === 'error').length
  const warningCount = issues.filter(i => i.severity === 'warning').length
  const mode: SquadMode = strikers.length > 4 || specials.length > 2 ? 'total_assault' : 'normal'
  const sortedPreviewEvents = [...parsedEvents].sort((a, b) => a.frame - b.frame || a.lineNumber - b.lineNumber)

  const plan = errorCount === 0 ? buildPlan(strikers, specials, sortedPreviewEvents) : null

  return {
    plan,
    preview: {
      mode,
      strikers,
      specials,
      events: sortedPreviewEvents,
      formationExplicit,
      maxFrame,
    },
    issues,
    errorCount,
    warningCount,
    canApply: errorCount === 0 && plan !== null,
  }
}
