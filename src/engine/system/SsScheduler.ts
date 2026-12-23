import { allyExThreshold, ssSchedulingRule, type SsRule } from '../../domain/rules/ssSchedulingRules'
import type { CrabPart } from '../../domain/oilCrab'
import type { SkillEffect, Student } from '../../types/student'
import type { ActionEvent, ActionRecord, BattleEnv, Formation, Intent, StudentRuntimeState } from '../model/types'
import { resolveSkill, type ResolvedSkill } from './SkillResolver'
import type { AttackHit } from './normalAttackDamage'
import { crabActionForSkill, isOilCrabEnv, resolveOilCrabState, type CrabAction } from './oilCrabRuntime'
import type { StudentEffectSystem } from './studentEffectSystem'

interface Channel {
  rule: SsRule
  id: number
  slot: number
  skill: ResolvedSkill
  count: number
  until: number
  lastAttackActionId?: string
  formEffectId?: number
}

const attackRules = new Set<SsRule>([
  'attack_count', 'form_attack', 'during_form', 'after_reload', 'reload', 'during_reload', 'reload_enhanced_bullet',
  'attack', 'armor_attack', 'boss_attack',
  'debuff_attack', 'debuff_count_attack', 'cc_attack', 'poison_attack',
])
const nsDurationSeconds = [20, 20, 20, 25, 25, 25, 30, 30, 30, 40]

function sanitizeFollowUpEffect(effect: SkillEffect): SkillEffect {
  const copy = { ...effect } as SkillEffect & { Group?: number; RestrictSkillType?: string[] }
  delete copy.Group
  delete copy.RestrictSkillType
  return copy
}

/** Passive clauses never occupy the caster or interrupt the parent action. */
export class SsScheduler {
  private readonly channels = new Map<number, Channel>()
  private readonly records = new Map<string, ActionRecord>()
  private readonly students: Map<number, Student>
  private readonly formation: Formation
  private readonly effects: StudentEffectSystem
  private readonly runtimes: Map<number, StudentRuntimeState>
  private readonly env: BattleEnv
  private recordCursor = 0
  private eventCursor = 0
  private auditCursor = 0
  private sequence = 0

  constructor(formation: Formation, students: Map<number, Student>, intents: readonly Intent[],
    effects: StudentEffectSystem, runtimes: Map<number, StudentRuntimeState>, env: BattleEnv) {
    this.students = students
    this.formation = formation
    this.effects = effects
    this.runtimes = runtimes
    this.env = env
    for (const [slot, id] of formation.slots.entries()) {
      if (id == null) continue
      const rule = ssSchedulingRule(id)
      const student = students.get(id)
      if (!rule || !student || !student.Skills.EP?.Effects.length) continue
      if (intents.some(i => i.issuerId === id && (i.type === 'SS_TRIGGER' || i.skillRef?.kind === 'extra_passive'))) continue
      const skill = resolveSkill(student, { kind: 'extra_passive' }, {
        ex: formation.skillLevels?.[slot] ?? 5, ns: formation.publicSkillLevels?.[slot] ?? 10,
        ss: formation.passiveSkillLevels?.[slot] ?? 10,
      })
      if (!skill) continue
      const charged = rule === 'battery' && (formation.gearLevels?.[slot] ?? 1) > 0 && student.Skills.G
      this.channels.set(slot, { rule, id, slot, skill, count: charged ? 1 : 0, until: -1 })
    }
  }

  tracksAttacks(slot: number): boolean {
    const c = this.channels.get(slot)
    return !!c && attackRules.has(c.rule)
  }

  private apply(c: Channel, frame: number, effects = c.skill.effects, targetIds = [c.id],
    conditionEndFrame?: number, targetSummonIds?: string[], crabAction?: CrabAction, crabTarget?: CrabPart): void {
    if (!effects.length) return
    this.effects.schedule({
      id: `auto-ss-${c.slot}-${this.sequence++}`, frame, type: 'SS_TRIGGER', issuerId: c.id,
      priority: 2, skillRef: c.skill.ref, targetIds, targetSummonIds,
      ...(crabTarget !== undefined ? { crabTarget } : {}),
      triggerSource: 'automatic',
      trigger: { source: 'automatic', conditionEndFrame },
    }, { ...c.skill, effects }, frame, this.runtimes, undefined, crabAction)
  }

  private applyRow(c: Channel, frame: number, index: number): void {
    const effect = c.skill.effects[0]
    const row = effect.Value?.[index]
    if (row) this.apply(c, frame, [{ ...effect, Value: [row] }])
  }

  tick(frame: number): void {
    for (const c of this.channels.values()) {
      switch (c.rule) {
        case 'uncontrolled':
          if (frame === 0 && (this.runtimes.get(c.slot)?.controlledUntil ?? 0) <= frame) this.apply(c, frame)
          break
        case 'periodic':
          if (frame && frame % ((c.id === 10020 ? 30 : 50) * 30) === 0) this.apply(c, frame)
          break
        case 'charged_interval':
          if (frame && frame % 900 === 0) {
            c.count = Math.min(3, c.count + 1)
            this.apply(c, frame, [c.skill.effects[0]])
          }
          break
        case 'ex_gauge':
          if (frame && frame % 135 === 0 && c.count < 10 && ++c.count === 10) this.apply(c, frame)
          break
        case 'delayed_ex':
          if (frame === c.until) this.applyRow(c, frame, 1)
          break
      }
    }
  }

  onNormalAttackHit(hit: AttackHit, frame: number): void {
    const c = this.channels.get(hit.slot)
    if (!c) return
    const actionId = `aa-${hit.slot}-${hit.attackNumber}`
    if (c.lastAttackActionId === actionId) return
    const crab = isOilCrabEnv(this.env) ? resolveOilCrabState(this.env, frame, 'AA', c.id) : undefined
    if (crab?.blocked) {
      c.lastAttackActionId = actionId
      return
    }
    if (c.rule === 'form_attack') {
      c.lastAttackActionId = actionId
      if (hit.form) this.apply(c, frame, c.skill.effects.map(sanitizeFollowUpEffect), [-1], undefined, undefined, 'AA')
      return
    }
    if (c.rule === 'poison_attack') {
      c.lastAttackActionId = actionId
      if (this.effects.enemyHasDamageDebuff('Poison', crab?.part)) {
        this.apply(c, frame, c.skill.effects.map(sanitizeFollowUpEffect), [-1], undefined, undefined, 'AA')
      }
      return
    }
    this.onAttack(c, frame, actionId, 'AA')
  }

  onReload(slot: number, frame: number, duration: number): void {
    const c = this.channels.get(slot)
    if (!c) return
    if (c.rule === 'reload' || c.rule === 'after_reload') this.apply(c, frame)
    if (c.rule === 'during_reload' && duration > 0) {
      c.until = frame + duration
      this.apply(c, frame, c.skill.effects, [c.id], c.until)
    }
  }

  private gainCostLayers(c: Channel, count: number, frame: number): void {
    const before = Math.floor(c.count / 10)
    c.count = Math.min(c.id === 10081 ? 50 : 30, c.count + count)
    if (Math.floor(c.count / 10) > before) this.apply(c, frame)
  }

  onCostPaid(issuerId: number, cost: number, frame: number): void {
    if (!(cost > 0)) return
    for (const c of this.channels.values()) {
      if (c.rule === 'ally_cost' && c.id !== issuerId) this.gainCostLayers(c, cost, frame)
    }
  }

  observeActions(events: readonly ActionEvent[], records: readonly ActionRecord[], frame: number): void {
    if (!this.channels.size) return
    while (this.recordCursor < records.length) {
      const action = records[this.recordCursor++]
      this.records.set(action.recordId, action)
    }
    while (this.eventCursor < events.length) {
      const event = events[this.eventCursor++]
      const action = this.records.get(event.actionId)
      if (!action || event.frame !== frame || event.slotIndex !== action.slotIndex || event.studentId !== action.studentId) continue
      const start = event.type === 'started'
      const end = event.type === 'completed' && action.status === 'completed' && !action.wasInterrupted
      const c = this.channels.get(event.slotIndex)
      if (c?.rule === 'during_reload' && start && frame < c.until) {
        this.effects.endAutomaticSs(c.id, frame, this.runtimes)
        c.until = -1
      }
      if (action.actionType === 'EX') {
        if (action.ownerId !== action.studentId) continue
        if (start && action.skillRef?.kind === 'ex') this.onAllyEx(action.studentId, frame)
        if (!c || (action.skillRef?.kind !== 'ex' && c.rule !== 'summoned_allies')) continue
        if (start) this.startEx(c, action, frame)
        if (end) this.finishEx(c, frame)
        if (event.type === 'interrupted' && c.rule === 'during_ex') this.effects.endAutomaticSs(c.id, frame, this.runtimes)
      } else if (c && action.actionType === 'NS') {
        if (start) {
          if (c.rule === 'ex_or_ns') this.apply(c, frame)
          if (c.rule === 'start_ns') this.apply(c, frame, c.skill.effects.map(e =>
            ({ ...e, Duration: nsDurationSeconds[c.skill.level - 1] * 1000 })))
          if (c.rule === 'third_ns' && ++c.count % 3 === 0) this.apply(c, frame, c.skill.effects, [-1], undefined, undefined, 'NS', action.crabTarget)
          if (c.rule === 'ally_cost' && c.id === 16016) c.count %= 10
        }
        if (end && c.rule === 'after_ns') this.apply(c, frame)
      } else if (c && action.actionType === 'AA' && end && event.attackCountAfter === event.attackCountBefore + 1) {
        if (c.rule === 'after_reload') this.effects.endAutomaticSs(c.id, frame, this.runtimes)
        if (c.rule === 'attack_count') {
          const threshold = c.id === 10090 ? 55 : c.id === 10109 ? 10 : 12
          if (++c.count % threshold === 0) {
            const effects = c.id === 10090 ? [...c.skill.effects,
              { Type: 'CostChange', Target: 'Self', Uses: 1, ValueType: 'BaseAmount', Scale: [-3] }] : c.skill.effects
            this.apply(c, frame, effects)
          }
        }
      } else if (c && action.actionType === 'CC') {
        if (start && c.rule === 'controlled') this.apply(c, frame)
        if (c.rule === 'uncontrolled') {
          if (start) this.effects.endAutomaticSs(c.id, frame, this.runtimes)
          if (end && frame > 0) this.apply(c, frame)
        }
      }
    }
  }

  private onAllyEx(issuerId: number, frame: number): void {
    for (const c of this.channels.values()) {
      if (c.id === issuerId) continue
      if (c.rule === 'ally_ex' && ++c.count % allyExThreshold(c.id, c.skill.level) === 0) this.apply(c, frame)
      if (c.rule === 'dealer_ex') {
        const caster = this.students.get(issuerId)
        if (caster?.SquadType !== 'Main' || caster.TacticRole !== 'DamageDealer') continue
        this.apply(c, frame, c.skill.effects.map(e => ({ ...e, Target: 'Ally' })), [issuerId])
      }
    }
  }

  private startEx(c: Channel, action: ActionRecord, frame: number): void {
    const effects = c.skill.effects
    switch (c.rule) {
      case 'start_ex':
      case 'ex_or_ns':
        this.apply(c, frame)
        break
      case 'during_ex':
        // 10137's third clause belongs to a separate 25-hit condition.
        if (action.endFrame > frame) this.apply(c, frame, effects.filter(e => e.Type !== 'CostChange')
          .map(e => ({ ...e, Duration: undefined })), [c.id], action.endFrame)
        break
      case 'battery':
        this.applyRow(c, frame, c.count)
        break
      case 'aid':
        if (frame < c.until) this.apply(c, frame, [effects[1]])
        else {
          c.until = frame + 300
          this.apply(c, frame, [effects[0]])
        }
        break
      case 'third_ex':
      case 'ex_target': {
        if (c.rule === 'third_ex' && ++c.count % 3 !== 0) break
        if (c.id === 10078) {
          this.apply(c, frame, effects, [-1], undefined, undefined, 'EX', action.crabTarget)
          break
        }
        const targetIds = action.targetIds?.filter(id => id !== c.id && this.formation.slots.includes(id)
          && this.students.get(id)?.SquadType === 'Main') ?? []
        if (targetIds.length === 1) this.apply(c, frame, effects.map(e => ({
          ...e, Target: c.id === 10110 ? ['Self', 'Ally'] : 'Ally',
        })), targetIds)
        break
      }
      case 'ex_gauge':
        if (c.count === 10) {
          this.effects.changeAmmo(this.runtimes.get(c.slot)!, 'refill')
          c.count = 0
        }
        break
      case 'charged_interval':
        if (c.count === 3) {
          this.apply(c, frame, [effects[1]])
          c.count = 0
        }
        break
      case 'ally_cost':
        if (c.id === 10081) c.count %= 10
        break
    }
  }

  private finishEx(c: Channel, frame: number): void {
    if (c.rule === 'after_ex') this.apply(c, frame)
    if (c.rule === 'battery') c.count = 0
    if (c.rule === 'delayed_ex') {
      this.applyRow(c, frame, 0)
      c.until = frame + 600
    }
    if (c.rule === 'summoned_allies') {
      const ids = this.effects.snapshotSummons().filter(s => s.active && s.ownerId === c.id).map(s => s.instanceId)
      const row = Math.min(2, Math.max(0, ids.length - 1))
      const effects = c.skill.effects.slice(0, ids.length ? 2 : 1).map((e, index) => ({
        ...e, Value: e.Value?.slice(row, row + 1), Target: index === 0 ? 'Self' : 'Ally',
      }))
      this.apply(c, frame, effects, [], undefined, ids)
    }
  }

  private onAttack(c: Channel, frame: number, actionId: string, triggerAction: CrabAction = 'AA', crabTarget?: CrabPart): void {
    if (c.lastAttackActionId === actionId) return
    c.lastAttackActionId = actionId
    const crab = isOilCrabEnv(this.env) ? resolveOilCrabState(this.env, frame, triggerAction, c.id, crabTarget) : undefined
    if (crab?.blocked) return
    const effectiveArmor = crab ? crab.armor : this.env.armorType
    const part = crab?.part
    if (c.rule === 'attack' || (c.rule === 'boss_attack' && this.env.bossId > 0)
      || (c.rule === 'armor_attack' && effectiveArmor === (c.id === 10061 ? 'Unarmed' : 'HeavyArmor'))) {
      this.apply(c, frame, c.skill.effects, [-1], undefined, undefined, triggerAction, crabTarget)
      return
    }
    if (c.rule === 'debuff_attack') {
      if (this.effects.enemyDebuffCount(part) > 0) this.apply(c, frame, c.skill.effects, [-1], undefined, undefined, triggerAction, crabTarget)
      return
    }
    if (c.rule === 'debuff_count_attack') {
      const debuffs = this.effects.enemyDebuffCount(part)
      if (debuffs > 0) {
        const branch = c.skill.effects[Math.min(c.skill.effects.length, debuffs) - 1]
        if (branch) this.apply(c, frame, [sanitizeFollowUpEffect(branch)], [-1], undefined, undefined, triggerAction, crabTarget)
      }
      return
    }
    if (c.rule === 'cc_attack') {
      if (this.effects.enemyControlled(part)) this.apply(c, frame, c.skill.effects, [-1], undefined, undefined, triggerAction, crabTarget)
    }
  }

  /** Consume only applied effects. Never feed passive damage back into itself. */
  observeEffects(frame: number): void {
    const audit = this.effects.audit
    while (this.auditCursor < audit.length) {
      const item = audit[this.auditCursor++]
      if (item.skillRef.kind === 'ex' && item.effectType === 'Special'
        && item.detail?.split(/[= ]/, 1)[0] === 'Buff_FormConversion') {
        const slot = this.formation.slots.indexOf(item.issuerId)
        const c = slot >= 0 ? this.channels.get(slot) : undefined
        if (c?.rule === 'during_form' && item.targetIds.includes(c.id)) {
          if (item.action === 'applied') {
            const source = item.actionId ? this.records.get(item.actionId) : undefined
            if (source && source.ownerId === item.issuerId && source.studentId === item.issuerId) {
              c.formEffectId = item.effectId
              this.apply(c, frame, c.skill.effects, [c.id], item.expiresAt)
            }
          } else if (item.effectId != null && item.effectId === c.formEffectId
            && (item.action === 'expired' || item.action === 'dispelled' || item.action === 'replaced' || item.action === 'consumed')) {
            c.formEffectId = undefined
            this.effects.endAutomaticSs(c.id, frame, this.runtimes)
          }
        }
      }
      if (item.action !== 'applied' && item.action !== 'ticked') continue
      if (item.effectType === 'Heal' || item.effectType === 'Regen') {
        for (const c of this.channels.values()) {
          if (c.rule === 'healed' && item.targetIds.includes(c.id)) this.apply(c, frame)
        }
      }
      if (item.action !== 'applied' || !item.actionId || item.skillRef.kind === 'extra_passive') continue
      const source = this.records.get(item.actionId)
      if (!source || source.ownerId !== item.issuerId) continue
      const c = this.channels.get(source.slotIndex)
      if (!c) continue
      if (item.effectType === 'Damage' && item.targetIds.includes(-1)) {
        const triggerAction = crabActionForSkill(item.skillRef)
        this.onAttack(c, frame, source.recordId, triggerAction, source.crabTarget)
        if (c.rule === 'ex_hit' && item.skillRef.kind === 'ex' && c.until !== frame) {
          this.apply(c, frame, c.skill.effects, [-1], undefined, undefined, 'EX', source.crabTarget)
          c.until = frame
        }
      }
      if (item.skillRef.kind === 'ex') {
        if (c.rule === 'confusion' && item.effectType === 'CrowdControl' && item.targetIds.includes(-1)) this.apply(c, frame)
        if (c.rule === 'ally_cost' && c.id === 16016 && item.effectIndex === 0 && item.targetIds.includes(c.id))
          this.gainCostLayers(c, 5, frame)
      }
      if (item.skillRef.kind !== 'public' && item.skillRef.kind !== 'gear_public') continue
      if (c.rule === 'fury' && item.effectType === 'Special' && item.targetIds.includes(c.id)) this.apply(c, frame)
      if (item.effectType !== 'Buff') continue
      if (c.rule === 'ns_buff' && item.targetIds.some(id => typeof id === 'number' && id > 0)) this.apply(c, frame)
      if (c.rule === 'battery' && item.effectIndex === 0) c.count = Math.min(2, c.count + 1)
      if (c.rule === 'ally_cost' && c.id === 10081 && item.targetIds.includes(c.id)) {
        this.gainCostLayers(c, (this.formation.publicSkillLevels?.[c.slot] ?? 10) >= 7 ? 20 : 10, frame)
      }
    }
  }
}
