import type { TriggerEvidence, TriggerSource, ManualTriggerReason, SkillRef } from './types'
import type { SkillEffect, Student } from '../types/student'
import { rules } from './rules/GameRules'

const sources = new Set(['manual', 'automatic'])
const reasons = new Set(['chance', 'random_target', 'hp_threshold', 'external_state', 'action_event', 'interval'])
export function normalizeTrigger(input: { trigger?: unknown; triggerSource?: unknown }): { trigger: TriggerEvidence; triggerSource: TriggerSource } | { error: string } {
  const raw = input.trigger
  if (raw !== undefined && (raw === null || typeof raw !== 'object' || Array.isArray(raw))) return { error: '触发参数格式无效' }
  const evidence = raw as Partial<TriggerEvidence> | undefined
  if (input.triggerSource !== undefined && !sources.has(String(input.triggerSource))) return { error: '触发来源无效' }
  if (evidence && !sources.has(String(evidence.source))) return { error: '触发参数缺少有效来源' }
  if (evidence && input.triggerSource != null && input.triggerSource !== evidence.source) return { error: '触发来源字段不一致' }
  if (evidence?.reasons != null && (!Array.isArray(evidence.reasons) || evidence.reasons.some(r => !reasons.has(r)))) return { error: '触发前提标识无效' }
  if (evidence?.conditionEndFrame != null && (!Number.isInteger(evidence.conditionEndFrame) || evidence.conditionEndFrame < 0)) return { error: '效果失效帧必须为非负整数' }
  const source = (evidence?.source ?? input.triggerSource ?? 'manual') as TriggerSource
  return { triggerSource: source, trigger: { ...evidence, source } }
}

export function requiredTriggerReasons(effects: readonly SkillEffect[], studentId?: number, ref?: SkillRef): ManualTriggerReason[] {
  const required: ManualTriggerReason[] = []
  if (studentId != null && (ref?.kind === 'public' || ref?.kind === 'gear_public') && rules.nsTrigger.rule(studentId)?.kind === 'attack_count') required.push('action_event')
  if (effects.some(e => e.Chance != null && e.Chance < 10000)) required.push('chance')
  if (effects.some(e => {
    const c = e.Condition as { Type?: string; Parameter?: string } | undefined
    return c?.Type === 'TargetProp' && c.Parameter === 'Size'
  })) required.push('external_state')
  return required
}

/** Eligibility only; does not infer attacks, external HP or delayed retries. */
export function automaticNsError(student: Student, ref: SkillRef, effects: readonly SkillEffect[], gearLevel: number, frame: number): string | null {
  const expected = gearLevel > 0 && student.Skills.G ? 'gear_public' : 'public'
  if (ref.kind !== expected) return '自动触发仅支持与当前爱用品状态一致的周期型 NS'
  const rule = rules.nsTrigger.rule(student.Id)
  if (!rule) return '该技能未配置自动触发规则'
  if (rule.kind !== 'interval') return '普攻计数型 NS 需通过手动事件确认施放帧'
  if (rules.targeting.requiresManualTarget([...effects]) || requiredTriggerReasons(effects).length || effects.some(e => e.Duration != null && e.Duration < 0)) return '该技能需手动指定目标或确认外部状态前提'
  const period = rule.seconds * 30
  if (!Number.isInteger(frame) || frame <= 0 || frame % period !== 0) return `周期型自动 NS 须在 ${period} 帧的整数倍时刻触发`
  return null
}
