/**
 * EffectScheduler：负责“技能什么时候生效”——把技能效果转为 pending 队列 /
 * 召唤物分组，ApplyFrame=0 的立即交给 Executor 执行。
 */
import bossesJson from '../../data/bosses.min.json'
import type { BossData } from '../../types/boss'
import type { Student, SkillEffect } from '../../types/student'
import {
  createCastTargetLock,
  findTargetInPhase,
  getBossDifficultyCatalog,
  hasMomoiInFormation,
  inferSkillInteractions,
  isHarunaNewYearEx,
  isMidoriEx,
  listSelectableTargets,
  resolveAutoTarget,
  resolvePhaseAtFrame,
  resolveSkillMaxTotalHits,
  validateHarunaNySplashIndices,
  validateTargetGroups,
  type LockedHitTarget,
  type SkillActionKind,
  type TargetGroupEntry,
} from '../../domain/multiTarget'
import type { EffectAuditRecord, Formation, Intent, SchedulingDiagnostic, SkillRef, StudentRuntimeState } from '../model/types'
import { rules } from '../../domain/rules/GameRules'
import type { ValueRowRule } from '../../domain/rules/GameRules'
import { resolveSummonRefs } from './summonTargets'
import type { EffectExecutor } from './EffectExecutor'
import type { EffectRuntimeState, EffectTargetId, PendingEffect, PendingSummon } from './effectRuntime'
import type { CrabAction } from './oilCrabRuntime'
import type { ResolvedSkill } from './SkillResolver'

const SCHEDULER_BOSS_DB = bossesJson as unknown as Record<string, BossData>

export class EffectScheduler {
  static ruleBindings() { return { 'target.resolve': this.prototype.resolveTargets, 'action.pendingInterruption': this.prototype.interruptAction } }
  readonly actionDiagnostics: SchedulingDiagnostic[] = []
  private readonly interrupted = new Map<string, number>()
  private readonly diagnosed = new Set<string>()
  private readonly automaticActions = new Set<string>()
  protected readonly pending: PendingEffect[]
  protected readonly pendingSummons: PendingSummon[]
  protected readonly cycleCursor: Map<string, number>
  readonly audit: EffectAuditRecord[]
  protected readonly students: Map<number, Student>
  protected readonly formation: Formation
  protected readonly state: EffectRuntimeState
  private readonly executor: EffectExecutor

  constructor(
    state: EffectRuntimeState,
    students: Map<number, Student>,
    formation: Formation,
    executor: EffectExecutor,
  ) {
    this.state = state
    this.pending = state.pending
    this.pendingSummons = state.pendingSummons
    this.cycleCursor = state.cycleCursor
    this.audit = state.audit
    this.students = students
    this.formation = formation
    this.executor = executor
  }

  /** No unverified cancellation is guessed. Already applied effects/ticks stay independent. */
  interruptAction(actionId: string, frame: number): void {
    this.interrupted.set(actionId, frame)
    for (const pending of this.pending) if (pending.actionId === actionId && !pending.isTick) this.diagnoseInterruption(pending)
    for (const pending of this.pendingSummons) if (pending.actionId === actionId) this.diagnoseInterruption(pending)
  }

  markAutomaticAction(actionId: string): void { this.automaticActions.add(actionId) }

  beforeApply(pending: PendingEffect | PendingSummon): boolean {
    this.diagnoseInterruption(pending)
    if (pending.actionId == null || !this.automaticActions.has(pending.actionId)
      || !this.interrupted.has(pending.actionId) || 'isTick' in pending && pending.isTick) return true
    const indices = 'effectIndex' in pending ? [pending.effectIndex] : pending.effectIndexes
    for (const index of indices) this.audit.push({ frame: pending.frame, issuerId: pending.issuerId,
      targetIds: 'targetIds' in pending ? pending.targetIds : [pending.issuerId], skillRef: pending.skillRef,
      effectIndex: index, effectType: 'effect' in pending ? pending.effect.Type : 'Summon', actionId: pending.actionId,
      action: 'rejected', detail: '自动动作中断后，未到达生效帧的效果已取消' })
    return false
  }

  diagnoseInterruption(pending: PendingEffect | PendingSummon): void {
    const frame = pending.actionId == null ? undefined : this.interrupted.get(pending.actionId)
    if (frame == null || 'isTick' in pending && pending.isTick) return
    if ('effect' in pending) pending.damageTimingUnverified = true
    const indices = 'effectIndex' in pending ? [pending.effectIndex] : pending.effectIndexes
    for (const index of indices) {
      const key = `${pending.actionId}:${index}`
      if (this.diagnosed.has(key)) continue
      this.diagnosed.add(key)
      this.actionDiagnostics.push({ studentId: pending.issuerId, frame, actionId: pending.actionId,
        code: 'UNVERIFIED_PENDING_INTERRUPT', path: `${pending.issuerId}:${pending.skillRef.kind}.Effects[${index}]`,
        message: this.automaticActions.has(pending.actionId!)
          ? `自动 NS 已中断；F${pending.frame} 的后续效果已停止执行`
          : `动作已中断；F${pending.frame} 的待生效效果按手动事件保留` })
    }
  }

  schedule(intent: Intent, skill: ResolvedSkill, frame: number, runtimes: Map<number, StudentRuntimeState>, actionId?: string, crabAction?: CrabAction): void {
    // 释放帧锁定多目标：同帧转场先于新施放完成，跨阶段命中仍按锁定对象与序位结算。
    // 多目标阶段严禁静默回退到 -1 主 Boss：
    // - 显式 targetGroups 不合法或跨阶段时标 pending_selection
    // - 自动/手动 NS 缺省走 resolveAutoTarget
    // - EX/SS 缺省仅在当前阶段存在唯一合法敌方目标时自动解析，否则标 pending_selection
    const env = this.executor.getEnv()
    let lockedTargets: readonly LockedHitTarget[] | undefined
    let lockedPhaseIndex: number | undefined
    let lockedAllyDeviceTargets: readonly LockedHitTarget[] | undefined
    let lockedEnemyTargets: readonly LockedHitTarget[] | undefined
    let explicitGroupsInvalidReason: string | undefined
    let effectiveSelectionStatus = intent.targetSelectionStatus
    let effectiveSelectionReason: string | undefined
    const bossData =
      env && env.bossId > 0
        ? (SCHEDULER_BOSS_DB[String(env.bossId)] ??
          Object.values(SCHEDULER_BOSS_DB).find((b) => b.Id === env.bossId) ??
          null)
        : null
    const catalog = env && env.bossId > 0 ? getBossDifficultyCatalog(env.bossId, env.difficulty) : null
    let resolvedGroups: readonly TargetGroupEntry[] | undefined = intent.targetGroups

    const isAutomaticTrigger =
      intent.trigger?.source === 'automatic' || intent.triggerSource === 'automatic'
    const hasEnemySkillEffect = skill.effects.some(
      (e) =>
        e.Type === 'Damage' ||
        e.Type === 'DamageDebuff' ||
        rules.targeting.normalizedTargets(e).includes('Enemy'),
    )

    if (
      env &&
      catalog &&
      env.bossId !== 14 &&
      env.multiTarget &&
      (!resolvedGroups || resolvedGroups.length === 0) &&
      (intent.targetIds.includes(-1) || (isAutomaticTrigger && hasEnemySkillEffect))
    ) {
      const startPhase = env.multiTarget.startingPhaseIndex ?? env.damage?.bossPhaseIndex ?? 0
      const transitions = env.multiTarget.phaseTransitions ?? []
      const interaction = intent.targetInteraction ?? 'attack'
      if (skill.action === 'NS' || (skill.action === 'SS' && isAutomaticTrigger)) {
        const autoAction: 'NS' | 'SS' = skill.action === 'SS' ? 'SS' : 'NS'
        const override = env.multiTarget.perCastOverrides?.find(
          (o) =>
            o.castId === intent.id ||
            (o.studentId === intent.issuerId && o.action === autoAction && o.frame === frame),
        )
        const autoResolved = resolveAutoTarget({
          bossId: env.bossId,
          difficulty: catalog.difficulty,
          startingPhaseIndex: startPhase,
          phaseTransitions: transitions,
          frame,
          studentId: intent.issuerId,
          action: autoAction,
          interaction,
          condition: 'free',
          phaseDefaultFocus: env.multiTarget.phaseDefaultFocus,
          studentPhaseDefaultFocus: env.multiTarget.studentPhaseDefaultFocus,
          autoTargetSwitches: env.multiTarget.autoTargetSwitches,
          perCastOverride: override,
          castId: intent.id,
        })
        if (autoResolved.status === 'resolved') {
          resolvedGroups = [{ targetId: autoResolved.targetId }]
        } else {
          effectiveSelectionStatus = 'pending_selection'
          effectiveSelectionReason = autoResolved.reason
        }
      } else if (skill.action === 'EX' || skill.action === 'SS') {
        const activePhase = resolvePhaseAtFrame(startPhase, transitions, frame)
        const legalEnemies = listSelectableTargets(env.bossId, catalog.difficulty, activePhase, {
          action: skill.action,
          interaction,
          factions: ['enemy', 'device'],
          includeUnverifiedForManual: false,
          requireDirectSelectable: true,
        })
        if (legalEnemies.length === 1) {
          resolvedGroups = [{ targetId: legalEnemies[0].entry.id }]
        } else {
          effectiveSelectionStatus = 'pending_selection'
          effectiveSelectionReason =
            legalEnemies.length === 0
              ? 'no_legal_target'
              : '多目标阶段未指定目标，禁止静默代打主 Boss'
        }
      }
    }

    if (env && catalog && resolvedGroups && resolvedGroups.length > 0) {
      const startPhase = env.multiTarget?.startingPhaseIndex ?? env.damage?.bossPhaseIndex ?? 0
      const transitions = env.multiTarget?.phaseTransitions ?? []
      const activePhase = resolvePhaseAtFrame(startPhase, transitions, frame)
      const interaction = intent.targetInteraction ?? 'attack'
      const skillInteractions = inferSkillInteractions(skill.effects)
      const casterStudent = this.students.get(intent.issuerId)
      const maxTotalHits = resolveSkillMaxTotalHits(casterStudent, skill.ref)
      const validation = validateTargetGroups(
        env.bossId,
        catalog.difficulty,
        activePhase,
        resolvedGroups,
        {
          action: skill.action as SkillActionKind,
          interaction,
          interactions: skillInteractions,
          maxTotalHits,
        },
      )
      if (!validation.valid) {
        effectiveSelectionStatus = 'pending_selection'
        effectiveSelectionReason =
          validation.issues.find((i) => i.severity === 'error')?.message ??
          '目标不合法或已跨阶段，已标待指定'
        explicitGroupsInvalidReason = effectiveSelectionReason
      } else {
        try {
          const lock = createCastTargetLock({
            eventId: intent.id,
            bossId: env.bossId,
            difficulty: catalog.difficulty,
            bossData,
            startingPhaseIndex: startPhase,
            phaseTransitions: transitions,
            studentId: intent.issuerId,
            action: skill.action as SkillActionKind,
            interaction,
            castFrame: frame,
            groups: resolvedGroups,
          })
          lockedTargets = lock.targets
          lockedPhaseIndex = lock.lockedPhaseIndex
          const allyDevices: LockedHitTarget[] = []
          const enemies: LockedHitTarget[] = []
          for (const t of lock.targets) {
            const entry = findTargetInPhase(env.bossId, catalog.difficulty, lock.lockedPhaseIndex, t.targetId)
            if (!entry || entry.faction === 'enemy') {
              enemies.push(t)
            } else if (entry.faction === 'ally') {
              allyDevices.push(t)
            } else {
              const inter = entry.eligibility.interactions
              if (inter.heal !== 'forbidden' || inter.shield !== 'forbidden' || inter.buff !== 'forbidden') {
                allyDevices.push(t)
              }
              if (inter.attack !== 'forbidden' || inter.cc !== 'forbidden') {
                enemies.push(t)
              }
            }
          }
          if (allyDevices.length > 0) lockedAllyDeviceTargets = allyDevices
          if (enemies.length > 0) lockedEnemyTargets = enemies

          if (isHarunaNewYearEx(intent.issuerId, skill.ref) && intent.shotSplashIndices !== undefined) {
            const splashCheck = validateHarunaNySplashIndices(
              intent.shotSplashIndices,
              enemies.length,
            )
            if (!splashCheck.valid) {
              effectiveSelectionStatus = 'pending_selection'
              effectiveSelectionReason = splashCheck.reason ?? '晴奈（正月）EX 爆炸波及配置非法'
              explicitGroupsInvalidReason = effectiveSelectionReason
              lockedTargets = undefined
              lockedPhaseIndex = undefined
              lockedAllyDeviceTargets = undefined
              lockedEnemyTargets = undefined
            }
          }
        } catch {
          effectiveSelectionStatus = 'pending_selection'
          effectiveSelectionReason = '目标锁定失败，已标待指定'
          explicitGroupsInvalidReason = effectiveSelectionReason
        }
      }
    }

    // 按次数选行的规则：一次施放只递增一次计数，本施放内所有效果共用同一行。
    const castCountRow = this.nextCastCountRow(intent.issuerId, skill)
    const casterSlot = this.formation.slots.indexOf(intent.issuerId)
    const summonGroups = new Map<string, { effectIndexes: number[]; effects: SkillEffect[]; valueRows: number[] }>()
    for (const [effectIndex, effect] of skill.effects.entries()) {
      if (!this.matchesSkillLevelCondition(effect.Condition, casterSlot, skill.level)) continue
      if (rules.skill.effectPolicy(effect.Type)?.handler === 'effect.summon') {
        // 保持对旧数据/测试用占位 Summon 的兼容：只有带 SummonId 的效果
        // 才能建立可寻址的召唤物实例；其余仍作为普通效果进入审计。
        if (effect.SummonId == null) {
          const targetIds = this.resolveTargets(effect, intent)
          const pendingEffect: PendingEffect = { actionId, frame: frame + (effect.ApplyFrame ?? 0), issuerId: intent.issuerId, skillRef: skill.ref, effectIndex, effect, targetIds, conditionEndFrame: intent.trigger?.conditionEndFrame, skillLevel: skill.level, valueRow: 0, ...(crabAction ? { crabAction } : {}), ...(intent.crabTarget ? { crabPart: intent.crabTarget } : {}) }
          this.diagnoseInterruption(pendingEffect)
          if (pendingEffect.frame <= frame) this.executor.apply(pendingEffect, frame, runtimes)
          else this.pending.push(pendingEffect)
          this.audit.push({ frame, issuerId: intent.issuerId, targetIds, skillRef: skill.ref, effectIndex, effectType: effect.Type, action: 'scheduled', detail: 'legacy summon without SummonId' })
          continue
        }
        const valueRow = this.resolveValueRow(intent.issuerId, skill.ref, effect, runtimes, castCountRow)
        if (valueRow < 0) {
          this.audit.push({ frame, issuerId: intent.issuerId, targetIds: [], skillRef: skill.ref, effectIndex, effectType: effect.Type, action: 'rejected', detail: 'formation condition not met' })
          continue
        }
        const key = `${effect.SummonId ?? -1}:${effect.ApplyFrame ?? 0}`
        const group = summonGroups.get(key) ?? { effectIndexes: [], effects: [], valueRows: [] }
        group.effectIndexes.push(effectIndex)
        group.effects.push(effect)
        group.valueRows.push(valueRow)
        summonGroups.set(key, group)
        continue
      }
      const valueRow = this.resolveValueRow(intent.issuerId, skill.ref, effect, runtimes, castCountRow)
      if (valueRow < 0) {
        this.audit.push({ frame, issuerId: intent.issuerId, targetIds: [], skillRef: skill.ref, effectIndex, effectType: effect.Type, action: 'rejected', detail: 'formation condition not met' })
        continue
      }
      // 显式 targetGroups 校验失败（如护盾打供暖器、NS 打 L 红圣遗物/冰柱/便当无人机/炸弹等）：
      // 伤害类标 pending_selection 不计入总伤；非伤害类（治疗/护盾/增益/控制）直接拒绝，绝不误作用学生/自身/默认敌方。
      if (explicitGroupsInvalidReason && !['Damage', 'DamageDebuff'].includes(effect.Type)) {
        this.audit.push({
          frame,
          issuerId: intent.issuerId,
          targetIds: [],
          skillRef: skill.ref,
          effectIndex,
          effectType: effect.Type,
          action: 'rejected',
          detail: `multi_target_invalid:${explicitGroupsInvalidReason}`,
        })
        continue
      }
      if (isMidoriEx(intent.issuerId, skill.ref) && effect.Type === 'DamageDebuff' && !hasMomoiInFormation(this.formation.slots)) {
        this.audit.push({
          frame,
          issuerId: intent.issuerId,
          targetIds: [],
          skillRef: skill.ref,
          effectIndex,
          effectType: effect.Type,
          action: 'rejected',
          detail: 'midori_ex_requires_momoi',
        })
        continue
      }
      const targetIds = this.resolveTargets(effect, intent, effectIndex, lockedAllyDeviceTargets, lockedEnemyTargets)
      if (targetIds.length === 0) continue
      const isEnemyEffect =
        effect.Type === 'Damage' ||
        effect.Type === 'DamageDebuff' ||
        rules.targeting.normalizedTargets(effect).includes('Enemy')
      const effectLockedTargets = lockedTargets
        ? (isEnemyEffect
          ? lockedEnemyTargets
          : lockedAllyDeviceTargets ?? lockedTargets)
        : undefined
      if (lockedTargets && isEnemyEffect && (!lockedEnemyTargets || lockedEnemyTargets.length === 0)) {
        // 混合技能（如小春 EX）本次仅指定了友方装置（如绿圣遗物），敌方伤害块严禁误伤装置或主 Boss
        continue
      }
      const valueRowByTarget = this.resolveValueRowByTarget(intent.issuerId, skill.ref, effect, targetIds)
      const pendingEffect: PendingEffect = {
        actionId,
        castId: intent.id,
        frame: frame + (effect.ApplyFrame ?? 0),
        issuerId: intent.issuerId,
        skillRef: skill.ref,
        effectIndex,
        effect,
        targetIds,
        valueRowByTarget,
        conditionEndFrame: intent.trigger?.conditionEndFrame,
        skillLevel: skill.level,
        valueRow,
        ...(crabAction ? { crabAction } : {}),
        ...(intent.crabTarget ? { crabPart: intent.crabTarget } : {}),
        ...(effectLockedTargets && effectLockedTargets.length > 0 ? { lockedTargets: effectLockedTargets, lockedPhaseIndex } : {}),
        ...(effectiveSelectionStatus ? { targetSelectionStatus: effectiveSelectionStatus } : {}),
        ...(effectiveSelectionReason ? { targetSelectionReason: effectiveSelectionReason } : {}),
        ...(intent.shotSplashIndices && intent.shotSplashIndices.length > 0 ? { shotSplashIndices: intent.shotSplashIndices } : {}),
      }
      this.diagnoseInterruption(pendingEffect)
      if (pendingEffect.frame <= frame) this.executor.apply(pendingEffect, frame, runtimes)
      else this.pending.push(pendingEffect)
      const detail = `${intent.trigger?.source ?? intent.triggerSource ?? 'manual'}${intent.trigger?.reasons?.length ? `:${intent.trigger.reasons.join(',')}` : ''}`
      this.audit.push({ frame, issuerId: intent.issuerId, targetIds, skillRef: skill.ref, effectIndex, effectType: effect.Type, action: 'scheduled', detail })
    }
    const selectedCycles = new Map<string, number>()
    for (const group of summonGroups.values()) {
      const summonId = group.effects[0]?.SummonId
      if (summonId == null) continue
      const rule = rules.summon.rule(summonId)
      if (!rule.cycle) continue
      const cycleKey = `${intent.issuerId}:${rule.cycle.join(',')}`
      if (selectedCycles.has(cycleKey)) continue
      const cursor = this.cycleCursor.get(cycleKey) ?? 0
      selectedCycles.set(cycleKey, rule.cycle[cursor % rule.cycle.length] ?? summonId)
      this.cycleCursor.set(cycleKey, (cursor + 1) % rule.cycle.length)
    }
    for (const group of summonGroups.values()) {
      const effect = group.effects[0]
      const summonId = effect?.SummonId
      if (!effect || summonId == null) continue
      const rule = rules.summon.rule(summonId)
      if (rule.cycle) {
        const cycleKey = `${intent.issuerId}:${rule.cycle.join(',')}`
        if (selectedCycles.get(cycleKey) !== summonId) continue
      }
      const pendingSummon: PendingSummon = {
        actionId,
        frame: frame + (effect.ApplyFrame ?? 0),
        issuerId: intent.issuerId,
        sourceEventId: intent.id,
        skillRef: skill.ref,
        effectIndexes: group.effectIndexes,
        effects: group.effects,
        valueRows: group.valueRows,
        skillLevel: skill.level,
      }
      this.diagnoseInterruption(pendingSummon)
      if (pendingSummon.frame <= frame) this.executor.createSummon(pendingSummon, frame, runtimes)
      else this.pendingSummons.push(pendingSummon)
      for (const effectIndex of group.effectIndexes) {
        this.audit.push({ frame, issuerId: intent.issuerId, targetIds: [intent.issuerId], skillRef: skill.ref, effectIndex, effectType: 'Summon', action: 'scheduled', detail: `summon:${summonId}` })
      }
    }
  }

  private matchesSkillLevelCondition(condition: unknown, slotIndex: number, fallbackLevel: number): boolean {
    if (!condition || typeof condition !== 'object') return true
    const c = condition as { Type?: string; Parameter?: string; Value?: unknown }
    if (c.Type !== 'SkillLevel') return true
    const level = c.Parameter === 'Ex'
      ? (this.formation.skillLevels?.[slotIndex] ?? 5)
      : c.Parameter === 'Public'
        ? (this.formation.publicSkillLevels?.[slotIndex] ?? 10)
        : c.Parameter === 'ExtraPassive'
          ? (this.formation.passiveSkillLevels?.[slotIndex] ?? 10)
          : fallbackLevel
    const range = Array.isArray(c.Value) ? c.Value : [c.Value, c.Value]
    const min = Number(range[0] ?? 0)
    const max = Number(range[1] ?? range[0] ?? Number.POSITIVE_INFINITY)
    return level >= min && level <= max
  }

  private resolveValueRow(issuerId: number, skillRef: SkillRef, effect: SkillEffect, runtimes: Map<number, StudentRuntimeState>, castCountRow?: number): number {
    const rule = rules.mechanics.valueRowRule(issuerId)
    if (!rule || !this.ruleMatchesSkillRef(rule, skillRef) || (effect.Value?.length ?? 0) <= 1) return 0
    if (rule.stat != null && effect.Stat !== rule.stat) return 0
    const formationStudents = this.formation.slots.flatMap(id => {
      const student = id == null ? undefined : this.students.get(id)
      return student ? [student] : []
    })
    switch (rule.kind) {
      case 'name-prefix':
        return formationStudents.some(student => student.Name.startsWith(rule.prefix)) ? rule.matchRow : rule.otherRow
      case 'school-count': {
        const count = formationStudents.filter(student => student.School === rule.school).length
        if (rule.minCount != null && count < rule.minCount) return -1
        return Math.min(rule.cap, Math.max(0, count + rule.offset))
      }
      case 'name-pattern': {
        const count = formationStudents.filter(student =>
          (!rule.excludeSelf || student.Id !== issuerId)
          && new RegExp(rule.pattern).test(student.Name)).length
        return Math.min(rule.cap, Math.max(0, count + rule.offset))
      }
      case 'heavy-armor-main-count': {
        const count = formationStudents.filter(student => student.Id !== issuerId && student.SquadType === 'Main' && student.ArmorType === 'HeavyArmor').length
        return Math.min(rule.cap, count)
      }
      case 'cast-count':
        return castCountRow ?? 0
      case 'target-has-special':
        return rule.rows[0]
      case 'layer-index': {
        const runtime = [...runtimes.values()].find(value => value.studentId === issuerId)
        const stacks = runtime?.specialStacks[rule.key] ?? 0
        return Math.min(stacks, (effect.Value?.length ?? 1) - 1)
      }
    }
  }

  /** cast-count 规则：取当前施放次数作为行，并递增计数（仅成功进入调度的施放递增）。 */
  private nextCastCountRow(issuerId: number, skill: ResolvedSkill): number | undefined {
    const rule = rules.mechanics.valueRowRule(issuerId)
    if (rule?.kind !== 'cast-count' || !this.ruleMatchesSkillRef(rule, skill.ref)) return undefined
    if (!skill.effects.some(effect => (effect.Value?.length ?? 0) > 1)) return undefined
    const key = `${issuerId}:ns-family`
    const row = this.state.castCounts.get(key) ?? 0
    this.state.castCounts.set(key, row + 1)
    return row
  }

  /** target-has-special 规则：按每个目标是否持有指定状态生成行映射。 */
  private resolveValueRowByTarget(
    issuerId: number,
    skillRef: SkillRef,
    effect: SkillEffect,
    targetIds: EffectTargetId[],
  ): Map<EffectTargetId, number> | undefined {
    const rule = rules.mechanics.valueRowRule(issuerId)
    if (rule?.kind !== 'target-has-special' || !this.ruleMatchesSkillRef(rule, skillRef)) return undefined
    if (rule.stat != null && effect.Stat !== rule.stat) return undefined
    if ((effect.Value?.length ?? 0) <= 1) return undefined
    return new Map(targetIds.map(targetId => [
      targetId,
      this.activeHasSpecial(targetId, rule.key) ? rule.rows[1] : rule.rows[0],
    ]))
  }

  private ruleMatchesSkillRef(rule: ValueRowRule, skillRef: SkillRef): boolean {
    const refs = rule.skillRefs ?? (['extra_passive'] as const)
    return skillRef.kind === 'public' || skillRef.kind === 'gear_public' || skillRef.kind === 'extra_passive'
      ? refs.includes(skillRef.kind)
      : false
  }

  private activeHasSpecial(targetId: EffectTargetId, key: string): boolean {
    return this.state.active.some(active =>
      active.targetId === targetId && active.effect.Type === 'Special' && active.key === key)
  }

  private resolveTargets(
    effect: SkillEffect,
    intent: Intent,
    effectIndex = 0,
    lockedAllyDeviceTargets?: readonly LockedHitTarget[],
    lockedEnemyTargets?: readonly LockedHitTarget[],
  ): EffectTargetId[] {
    if (intent.trigger?.source === 'automatic' && intent.type === 'NS_TRIGGER') {
      if (intent.issuerId === 20060) {
        const role = effect.Type === 'Regen' ? 'Supporter'
          : effect.Stat === 'DefensePower_Coefficient' ? 'Tanker'
          : effect.Stat === 'HealPower_Coefficient' ? 'Healer' : 'DamageDealer'
        return intent.targetIds.filter(id => this.students.get(id)?.TacticRole === role)
      }
      if (intent.issuerId === 10016 && intent.skillRef?.kind === 'gear_public' && effectIndex > 0) {
        return this.formation.slots.filter((id): id is number => id === 13011 || id === 10094)
      }
    }
    const selected = new Set<EffectTargetId>(); const selectors = rules.targeting.normalizedTargets(effect)
    const hasAllyDeviceTargets = Boolean(lockedAllyDeviceTargets && lockedAllyDeviceTargets.length > 0)
    const hasEnemyCatalogTargets = Boolean(lockedEnemyTargets && lockedEnemyTargets.length > 0)
    const addAllyDevices = () => {
      if (!lockedAllyDeviceTargets) return
      for (const dev of lockedAllyDeviceTargets) {
        selected.add(`device:${dev.entityKey}`)
      }
    }
    if (!selectors.length) {
      if (hasAllyDeviceTargets) {
        addAllyDevices()
        intent.targetIds.forEach(id => { if (id !== -1) selected.add(id) })
      } else {
        intent.targetIds.forEach(id => selected.add(id))
      }
      intent.targetSummonIds?.forEach(id => selected.add(id))
      resolveSummonRefs(this.state.summons, intent.targetSummonRefs).forEach(id => selected.add(id))
    }
    const isAoEAllyWithSelf =
      hasAllyDeviceTargets &&
      selectors.includes('Self') &&
      selectors.some((s) => s === 'AllyMain' || s === 'AllySupport' || s === 'Ally' || s === 'Any')
    for (const selector of selectors) {
      if (selector === 'Self') {
        // 群体友方治疗/增益（如小春 EX Target: ["Self", "AllyMain"]）仅指定友方装置且未勾选自身时，不向自身回退
        if (isAoEAllyWithSelf && !intent.targetIds.includes(intent.issuerId)) continue
        selected.add(intent.issuerId)
      }
      else if (selector === 'Enemy') {
        // 若玩家明确仅选择了友方/装置目标而未选敌方，绝不误作用默认敌方 -1
        if (hasAllyDeviceTargets && !hasEnemyCatalogTargets) continue
        selected.add(-1)
      }
      else if (selector === 'Any' || selector === 'Ally') {
        if (hasAllyDeviceTargets) {
          addAllyDevices()
          // 仅追加玩家显式选中的学生（若未选学生则纯作用于装置，不误作用自身或全体）
          intent.targetIds.forEach(id => { if (id !== -1) selected.add(id) })
        } else {
          intent.targetIds.forEach(id => { if (selector === 'Any' || id !== -1) selected.add(id) })
        }
        intent.targetSummonIds?.forEach(id => selected.add(id))
        resolveSummonRefs(this.state.summons, intent.targetSummonRefs).forEach(id => selected.add(id))
      }
      else if (selector === 'AllyMain' || selector === 'AllySupport') {
        if (hasAllyDeviceTargets) {
          // 玩家显式指定了友方装置（如圣遗物、供暖器、拦截塔）：按组作用于对应装置，
          // 不自动扩散到全队前锋/支援学生；仅在玩家同时显式勾选了学生时附带这些学生。
          addAllyDevices()
          intent.targetIds.forEach(id => { if (id !== -1) selected.add(id) })
        } else {
          for (const id of this.formation.slots) {
            const student = id == null ? undefined : this.students.get(id)
            if (id != null && id !== intent.issuerId && student && (selector === 'AllyMain' ? student.SquadType === 'Main' : student.SquadType === 'Support')) selected.add(id)
          }
          if (rules.summon.allyBuffIncludesSummon.has(`${intent.issuerId}:${intent.skillRef?.kind ?? ''}`)) {
            for (const summon of this.state.summons) {
              if (summon.active) selected.add(summon.instanceId)
            }
          }
        }
      }
    }
    return [...selected]
  }
}
