/**
 * 排轴方案导入/导出
 */

import type { SkillBlock, StudentLane } from '../types/timeline'
import type { Student } from '../types/student'
import type { SlotLevels } from '../types/squad'
import type { CrabPart } from '../domain/oilCrab'
import { runSimulation, COST_SCALE } from '../engine'
import { isCrabPart } from './shareCode/v4'

const CRAB_PART_ZH_LABELS: Readonly<Record<CrabPart, string>> = {
    belly: '蟹腹',
    left: '左螯',
    right: '右螯',
    ship: '损坏的船体',
    steel: '钢铁蟹螯',
}

function formatEventTarget(skill: SkillBlock, names: ReadonlyMap<number, string>): string {
    const rawCrabTarget = (skill as SkillBlock & { crabTarget?: unknown }).crabTarget
    if (rawCrabTarget !== undefined && !isCrabPart(rawCrabTarget)) {
        throw new Error(`无效的油桶蟹目标部位：${String(rawCrabTarget)}`)
    }
    const crabTarget: CrabPart | undefined = rawCrabTarget
    const targetIds = skill.targetIds ?? [skill.targetId ?? skill.studentId]
    const hasBossTarget = targetIds.includes(-1)
    const targetName = targetIds.map(targetId => {
        if (targetId === -1) return crabTarget ? `Boss(${CRAB_PART_ZH_LABELS[crabTarget]})` : 'Boss'
        if (targetId === skill.studentId) return '自身'
        return names.get(targetId) ?? `ID:${targetId}`
    }).join(', ')
    if (crabTarget && !hasBossTarget) {
        return targetName ? `${targetName} [部位:${CRAB_PART_ZH_LABELS[crabTarget]}]` : `[部位:${CRAB_PART_ZH_LABELS[crabTarget]}]`
    }
    return targetName
}

/* ── 帧 → m:ss.ms ── */
function formatTime(totalFrames: number): string {
    const totalSeconds = Math.floor(totalFrames / 30)
    const ms = Math.round((totalFrames / 30 - totalSeconds) * 1000)
    const m = Math.floor(totalSeconds / 60)
    const s = totalSeconds % 60
    return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

/* ══════════════════════════════════════════════════════
   自然语言导出
   ══════════════════════════════════════════════════════ */

function collectSkillEvents(lanes: StudentLane[]) {
    const events: { frame: number; skill: SkillBlock; caster: Student }[] = []
    // ID→名称 映射
    const names = new Map<number, string>()
    for (const l of lanes) {
        if (l.student) names.set(l.student.Id, l.student.Name)
    }

    for (const l of lanes) {
        if (!l.student) continue
        for (const s of l.skills) events.push({ frame: s.startFrame, skill: s, caster: l.student })
    }
    events.sort((a, b) => a.frame - b.frame)
    return { events, names }
}

export function exportNaturalLanguage(lanes: StudentLane[]): string {
    const lines: string[] = []

    // 编队
    lines.push('[编队]')
    const strikers: string[] = []
    const specials: string[] = []
    for (const l of lanes) {
        if (!l.student) continue
        if (l.student.SquadType === 'Main') strikers.push(l.student.Name)
        else specials.push(l.student.Name)
    }
    if (strikers.length) lines.push(`striker:${strikers.join(',')}`)
    if (specials.length) lines.push(`special:${specials.join(',')}`)

    // 轴
    lines.push('')
    lines.push('[轴]')
    const { events, names } = collectSkillEvents(lanes)
    for (const ev of events) {
        const time = formatTime(ev.frame)
        const targetName = formatEventTarget(ev.skill, names)
        lines.push(`${time} ${ev.caster.Name} ${ev.skill.name} -> ${targetName}`)
    }

    return lines.join('\n')
}

/* ══════════════════════════════════════════════════════
   自然语言导出 Mode B（基于费用）
   ══════════════════════════════════════════════════════ */

/** 计算 Cost 时间线并导出基于费用的文本 */
export function exportCostBased(lanes: StudentLane[], _mode: 'normal' | 'total_assault' = 'normal', slotLevels: ReadonlyArray<SlotLevels>): string {
    // 队伍模式由 Engine 从 formation 推导；保留参数以兼容既有调用。
    void _mode
    const students = new Map(lanes.flatMap(lane => lane.student ? [[lane.student.Id, lane.student] as const] : []))
    const timeline = runSimulation({ lanes, students, slotLevels }).costHistory

    const lines: string[] = []

    // 编队
    lines.push('[编队]')
    const strikers: string[] = []
    const specials: string[] = []
    for (const l of lanes) {
        if (!l.student) continue
        if (l.student.SquadType === 'Main') strikers.push(l.student.Name)
        else specials.push(l.student.Name)
    }
    if (strikers.length) lines.push(`striker:${strikers.join(',')}`)
    if (specials.length) lines.push(`special:${specials.join(',')}`)

    // 轴
    lines.push('')
    lines.push('[轴]')
    const { events, names } = collectSkillEvents(lanes)

    // 查 Cost 工具
    const costAt = (frame: number): number => {
        return timeline[Math.max(0, Math.min(frame, timeline.length - 1))] ?? 0
    }

    for (const ev of events) {
        const cost = costAt(ev.frame)
        const targetName = formatEventTarget(ev.skill, names)
        lines.push(`[${(cost / COST_SCALE).toFixed(2)} Cost] ${ev.caster.Name} ${ev.skill.name} -> ${targetName}`)
    }

    return lines.join('\n')
}

/* ══════════════════════════════════════════════════════
   分享码 — 委托给 shareCode.ts
   ══════════════════════════════════════════════════════ */
export { encodeShareCode, decodeShareCode } from './shareCode'
export type { ShareCodeResult, ImportData, ImportEvent } from './shareCode'
