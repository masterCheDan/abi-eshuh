/**
 * EffectExecutor：负责“生效以后改变什么”——到期、应用、召唤物生命周期、
 * Buff 覆盖/叠层、Cost 相关查询等全部运行期效果操作。
 */
import type { Student, SkillEffect } from '../../types/student'
import type { CrabPart } from '../../domain/oilCrab'
import {
  buildFiveShotCycle,
  buildPhaseEntityKey,
  defaultHarunaNySplashIndices,
  filterLockedTargetsByRule,
  findTargetInPhase,
  getPropagationRules,
  HARUNA_NY_CYCLE_ESTIMATE_WARNING,
  isHarunaNewYearEx,
  isMidoriEx,
  resolveOrderedHitEffectRule,
  type LockedHitTarget,
} from '../../domain/multiTarget'
import type { BattleEnv, EffectAuditRecord, EffectLedgerEntry, Formation, SkillRef, StudentRuntimeState, SummonInstance } from '../model/types'
import { estimateDamage, snapshotDamageStats } from './damageEstimation'
import { crabActionForSkill, isOilCrabEnv, resolveOilCrabState, type CrabState } from './oilCrabRuntime'
import { computeSquadPreBattleStats, type PreBattleStudentStats, type SlotRankInput } from '../../domain/characterStats'
import { rules } from '../../domain/rules/GameRules'
import type { DynamicDamageRule } from '../../domain/rules/GameRules'
import { applyCostModifier, normalizeCostChangeValueType } from './costModifier'
import {
  configuredDuration,
  durationToFrames,
  effectAmount,
  effectKey,
  type ActiveEffect,
  type EffectRuntimeState,
  type EffectTargetId,
  type PendingEffect,
  type PendingSummon,
} from './effectRuntime'

export class EffectExecutor {
  /** Actual runtime functions, checked against the shared policy catalog. */
  static ruleBindings() {
    return {
      'effect.active': this.prototype.apply,
      'effect.ledger': this.prototype.recordLedger,
      'effect.dispel': this.prototype.dispel,
      'effect.summon': this.prototype.createSummon,
      'special.state': this.prototype.applyRuntimeEffect,
      'special.costDebt': this.prototype.getCostBorrowLimit,
      'special.layers': this.prototype.onLayersGained,
      'stat.active': this.prototype.apply,
      'stat.costRegen': this.prototype.getRegenDelta,
      'trigger.linked': this.prototype.maybeApplySelfExBuffSs,
    }
  }
  protected readonly active: ActiveEffect[]
  protected readonly pending: PendingEffect[]
  protected readonly pendingSummons: PendingSummon[]
  protected readonly summons: SummonInstance[]
  protected readonly cycleCursor: Map<string, number>
  readonly audit: EffectAuditRecord[]
  readonly ledger: EffectLedgerEntry[]
  protected readonly students: Map<number, Student>
  protected readonly formation: Formation
  protected readonly state: EffectRuntimeState
  private readonly env?: BattleEnv
  private readonly preBattleByStudent?: ReadonlyMap<number, PreBattleStudentStats>
  private lastCrabPhase?: 1 | 2

  constructor(
    state: EffectRuntimeState,
    students: Map<number, Student>,
    formation: Formation,
    env?: BattleEnv,
  ) {
    this.state = state
    this.active = state.active
    this.pending = state.pending
    this.pendingSummons = state.pendingSummons
    this.summons = state.summons
    this.cycleCursor = state.cycleCursor
    this.audit = state.audit
    this.ledger = state.ledger
    this.students = students
    this.formation = formation
    this.env = env
    if (env?.damage?.enabled) {
      const mainLimit = formation.mode === 'total_assault' ? 6 : 4
      const slots: SlotRankInput[] = []
      for (let i = 0; i < formation.slots.length; i++) {
        const sid = formation.slots[i]
        if (sid == null) continue
        const student = students.get(sid)
        slots.push({
          studentId: sid,
          slotType: student?.SquadType === 'Support' ? 'Support' : student?.SquadType === 'Main' ? 'Main' : i < mainLimit ? 'Main' : 'Support',
          starLevel: formation.starLevels?.[i] ?? student?.StarGrade ?? 3,
          uniqueWeaponLevel: formation.uniqueWeaponLevels?.[i] ?? 0,
          gearLevel: formation.gearLevels?.[i] ?? (student?.HasGear ? 1 : 0),
        })
      }
      this.preBattleByStudent = computeSquadPreBattleStats({
        mode: formation.mode,
        slots,
        students,
        config: env.damage,
      }).byStudent
    }
  }

  getPreBattleStats(): ReadonlyMap<number, PreBattleStudentStats> | undefined {
    return this.preBattleByStudent
  }

  getEnv(): BattleEnv | undefined {
    return this.env
  }

  advance(frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    if (isOilCrabEnv(this.env)) {
      const phase = resolveOilCrabState(this.env, frame, 'AA', 0).phase
      if (this.lastCrabPhase != null && phase !== this.lastCrabPhase) {
        this.clearEnemyDebuffs(frame, runtimes)
      }
      this.lastCrabPhase = phase
    }
    this.advanceLayerDecay(frame, runtimes)
    for (let i = this.active.length - 1; i >= 0; i--) {
      const active = this.active[i]
      if (active?.expiresAt != null && active.expiresAt <= frame) this.removeActive(i, frame, runtimes, 'expired')
    }
    for (let i = this.state.activeDamageDebuffs.length - 1; i >= 0; i--) {
      const debuff = this.state.activeDamageDebuffs[i]
      if (debuff?.expiresAt != null && debuff.expiresAt <= frame) this.state.activeDamageDebuffs.splice(i, 1)
    }
    for (const summon of this.summons) {
      if (summon.active && summon.expiresAt != null && summon.expiresAt <= frame) this.removeSummon(summon, frame, runtimes, 'expired')
    }
    const due = this.pending.filter(item => item.frame <= frame)
    this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.frame > frame))
    for (const item of due) this.apply(item, frame, runtimes)
    const dueSummons = this.pendingSummons.filter(item => item.frame <= frame)
    this.pendingSummons.splice(0, this.pendingSummons.length, ...this.pendingSummons.filter(item => item.frame > frame))
    for (const item of dueSummons) this.createSummon(item, frame, runtimes)
  }

  snapshotSummons(): SummonInstance[] {
    return this.summons.filter(summon => summon.active).map(summon => ({ ...summon, stats: { ...summon.stats } }))
  }

  getEffectiveCost(studentId: number, baseCost: number): number {
    const active = this.active.findLast(a => a.targetId === studentId && a.effect.Type === 'CostChange')
    return applyCostModifier(baseCost, active ? {
      amount: active.amount,
      valueType: normalizeCostChangeValueType(active.effect.ValueType),
    } : null)
  }

  getCostBorrowLimit(studentId: number): number {
    return this.active
      .filter(active => active.targetId === studentId && active.effect.Type === 'Special' && active.key === 'CostOverload')
      .reduce((limit, active) => Math.max(limit, active.amount), 0)
  }

  recordCostDebt(studentId: number, skillRef: SkillRef, frame: number, balance: number): void {
    this.audit.push({
      frame,
      issuerId: studentId,
      targetIds: [studentId],
      skillRef,
      effectIndex: -1,
      effectType: 'CostDebt',
      action: 'applied',
      detail: `balance:${balance}`,
      value: Math.round(Math.max(0, -balance) * 1_000) / 1_000,
    })
  }

  recordCostDebtRepaid(studentId: number, skillRef: SkillRef, frame: number): void {
    this.audit.push({
      frame,
      issuerId: studentId,
      targetIds: [studentId],
      skillRef,
      effectIndex: -1,
      effectType: 'CostDebt',
      action: 'consumed',
      detail: 'repaid',
      value: 0,
    })
  }

  consumeCostModifiers(studentId: number, frame: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const active = this.active[i]
      if (!active || active.targetId !== studentId || active.effect.Type !== 'CostChange') continue
      active.uses--
      if (active.uses <= 0) {
        this.removeActive(i, frame, new Map(), 'consumed')
      } else {
        this.audit.push({
          frame,
          issuerId: active.sourceId,
          targetIds: [active.targetId],
          skillRef: active.skillRef,
          effectIndex: -1,
          effectType: active.effect.Type,
          action: 'used',
          detail: active.key,
          effectId: active.id,
          value: active.amount,
          valueType: normalizeCostChangeValueType(active.effect.ValueType),
          uses: active.uses,
          expiresAt: active.expiresAt,
        })
      }
    }
  }

  getRegenDelta(baseRegen: number, frame?: number): number {
    let flat = 0
    let coefficient = 0
    const seen = new Set<string>()
    for (const a of this.active) {
      if (a.effect.Type !== 'Buff') continue
      const stat = a.effect.Stat
      if (stat === 'RegenCost_Base') {
        flat += a.amount * a.stacks
      } else if (stat === 'RegenCost_Coefficient') {
        const key = `${a.sourceId}:${a.key}`
        if (seen.has(key)) continue
        seen.add(key)
        coefficient += a.amount * a.stacks
      }
    }
    if (isOilCrabEnv(this.env) && frame != null && resolveOilCrabState(this.env, frame, 'AA', 0).groggy) {
      coefficient += 10000
    }
    return flat + (baseRegen + flat) * coefficient / 10000
  }

  createSummon(pending: PendingSummon, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    if (this.state.onBeforeApply?.(pending) === false) return
    const offset = this.audit.length
    this.applySummon(pending, frame, runtimes)
    this.notifyApplied(pending, offset)
  }

  private applySummon(pending: PendingSummon, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    const first = pending.effects[0]
    const summonId = first?.SummonId
    if (first == null || summonId == null) return
    const rule = rules.summon.rule(summonId)
    const affected = this.summons.filter(instance => instance.active)
    const replacement = rule.replaceScope === 'vehicle'
      ? affected.filter(instance => instance.kind === 'vehicle')
      : rule.replaceScope === 'owner'
        ? affected.filter(instance => instance.ownerId === pending.issuerId && instance.summonId === summonId)
        : []
    for (const instance of replacement) this.removeSummon(instance, frame, runtimes, 'replaced')

    const groupIds = rule.cycle ?? [summonId]
    const concurrent = this.summons.filter(instance => instance.active && instance.ownerId === pending.issuerId && groupIds.includes(instance.summonId))
    const requested = Math.max(1, rule.spawnCount?.(pending.skillRef) ?? 1)
    const capacity = rule.maxCount == null ? requested : Math.max(0, rule.maxCount - concurrent.length)
    if (capacity <= 0) {
      this.audit.push({
        frame,
        issuerId: pending.issuerId,
        targetIds: [pending.issuerId],
        skillRef: pending.skillRef,
        effectIndex: pending.effectIndexes[0] ?? -1,
        effectType: 'Summon',
        action: 'rejected',
        detail: `summon:${summonId}:max_count:${rule.maxCount}`,
      })
      return
    }
    const count = Math.min(requested, capacity)
    const stats = Object.fromEntries(pending.effects.map((effect, index) => [
      effect.Stat ?? `Summon:${summonId}`,
      effectAmount(effect, pending.skillLevel, pending.valueRows[index] ?? 0),
    ]))
    const duration = rules.summon.durationMs(summonId, first.Duration)
    const expiresAt = duration == null ? undefined : frame + durationToFrames(duration, undefined, frame)!
    for (let index = 0; index < count; index++) {
      const spawnIndex = index
      const instanceId = `summon-${pending.sourceEventId}-${summonId}-${spawnIndex}`
      const instance: SummonInstance = {
        instanceId,
        summonId,
        kind: rule.kind,
        ownerId: pending.issuerId,
        sourceEventId: pending.sourceEventId,
        sourceSkillRef: pending.skillRef,
        spawnFrame: frame,
        spawnIndex,
        expiresAt,
        stats: { ...stats },
        active: true,
      }
      this.summons.push(instance)
      const runtime = [...runtimes.values()].find(value => value.studentId === pending.issuerId)
      if (runtime) runtime.summons[String(summonId)] = (runtime.summons[String(summonId)] ?? 0) + 1
      this.audit.push({
        frame,
        issuerId: pending.issuerId,
        targetIds: [pending.issuerId],
        skillRef: pending.skillRef,
        effectIndex: pending.effectIndexes[0] ?? -1,
        effectType: 'Summon',
        action: 'applied',
        detail: `${rule.kind}:${summonId}:${instance.instanceId}`,
        effectId: this.state.nextId++,
        value: count,
        expiresAt,
        summon: { instanceId: instance.instanceId, summonId, kind: instance.kind, ownerId: instance.ownerId, spawnFrame: instance.spawnFrame, spawnIndex, expiresAt: instance.expiresAt },
      })
    }
  }

  private removeSummon(instance: SummonInstance, frame: number, runtimes: Map<number, StudentRuntimeState>, action: 'expired' | 'replaced'): void {
    if (!instance.active) return
    instance.active = false
    const runtime = [...runtimes.values()].find(value => value.studentId === instance.ownerId)
    if (runtime) {
      const key = String(instance.summonId)
      const next = Math.max(0, (runtime.summons[key] ?? 1) - 1)
      if (next === 0) delete runtime.summons[key]
      else runtime.summons[key] = next
    }
    this.audit.push({
      frame,
      issuerId: instance.ownerId,
      targetIds: [instance.ownerId],
      skillRef: instance.sourceSkillRef,
      effectIndex: -1,
      effectType: 'Summon',
      action,
      detail: `${instance.kind}:${instance.summonId}:${instance.instanceId}`,
      expiresAt: instance.expiresAt,
      summon: { instanceId: instance.instanceId, summonId: instance.summonId, kind: instance.kind, ownerId: instance.ownerId, spawnFrame: instance.spawnFrame, spawnIndex: instance.spawnIndex, expiresAt: instance.expiresAt },
    })
  }

  apply(pending: PendingEffect, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    if (this.state.onBeforeApply?.(pending) === false) return
    const offset = this.audit.length
    this.applyEffect(pending, frame, runtimes)
    this.notifyApplied(pending, offset)
    this.state.onControlChanged?.(frame)
  }

  private notifyApplied(pending: PendingEffect | PendingSummon, offset: number): void {
    for (let index = offset; index < this.audit.length; index++) {
      const audit = this.audit[index]
      if (audit.issuerId !== pending.issuerId || audit.skillRef !== pending.skillRef) continue
      if (pending.actionId != null) audit.actionId = pending.actionId
      if (audit.action === 'applied' || audit.action === 'ticked') this.state.onApplied?.(audit)
    }
  }

  private applyEffect(pending: PendingEffect, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    for (const targetId of pending.targetIds) {
      const effect = pending.effect
      const handler = rules.skill.effectPolicy(effect.Type)?.handler
      const runtime = [...runtimes.values()].find(r => r.studentId === targetId)
      const key = effectKey(effect)
      const valueRow = pending.valueRowByTarget?.get(targetId) ?? pending.valueRow
      const crabAction = pending.crabAction ?? crabActionForSkill(pending.skillRef)
      const crab = targetId === -1 && isOilCrabEnv(this.env)
        ? resolveOilCrabState(this.env, frame, crabAction, pending.issuerId, pending.crabPart)
        : undefined
      if (crab?.blocked) {
        this.state.diagnostics.push({
          studentId: pending.issuerId,
          frame,
          actionId: pending.actionId,
          code: 'OIL_CRAB_TARGET_BLOCKED',
          path: `${pending.issuerId}:${pending.skillRef.kind}.Effects[${pending.effectIndex}]`,
          message: crab.blocked,
        })
        if (handler === 'effect.ledger') {
          const value = this.damageValue(pending, targetId, runtimes)
          this.recordLedger(frame, pending, targetId, effect, value, `blocked:${crab.blocked}`, crab)
        }
        this.audit.push({
          frame,
          issuerId: pending.issuerId,
          targetIds: [targetId],
          skillRef: pending.skillRef,
          effectIndex: pending.effectIndex,
          effectType: effect.Type,
          action: 'rejected',
          detail: `oil_crab_blocked:${crab.part}:${crab.blocked}`,
        })
        continue
      }
      if (handler === 'effect.dispel') { this.dispel(targetId, frame, runtimes, pending, crab?.part); continue }
      if (effect.Type === 'Special' && key === 'CostOverload' && !this.isFormationFull()) {
        this.audit.push({
          frame,
          issuerId: pending.issuerId,
          targetIds: [targetId],
          skillRef: pending.skillRef,
          effectIndex: pending.effectIndex,
          effectType: effect.Type,
          action: 'rejected',
          detail: 'CostOverload:requires_full_formation',
        })
        continue
      }
      if (handler === 'effect.ledger') {
        const value = this.damageValue(pending, targetId, runtimes)
        const hasLockedTargets = targetId === -1 && !crab && pending.lockedTargets && pending.lockedTargets.length > 0
        let effectivePending = pending
        if (hasLockedTargets && pending.lockedTargets) {
          const orderedRule = resolveOrderedHitEffectRule(pending.issuerId, pending.skillRef, pending.effectIndex, effect)
          const matchedTargets = filterLockedTargetsByRule(pending.lockedTargets, orderedRule.filter)
          if (matchedTargets.length === 0) continue
          effectivePending = matchedTargets.length === pending.lockedTargets.length
            ? pending
            : { ...pending, lockedTargets: matchedTargets }
        }
        this.recordLedger(frame, effectivePending, targetId, effect, value, effect.Type === 'DamageDebuff' || effect.Type === 'Regen' ? 'tick' : undefined, crab)
        const duration = durationToFrames(configuredDuration(effect, key), pending.conditionEndFrame, frame)
        if ((effect.Type === 'Regen' || effect.Type === 'DamageDebuff') && effect.Period && duration && duration > 0) {
          for (let tick = frame + Math.ceil(effect.Period * 30 / 1000); tick <= frame + duration; tick += Math.ceil(effect.Period * 30 / 1000)) {
            this.pending.push({
              ...effectivePending,
              frame: tick,
              targetIds: [targetId],
              valueRowByTarget: pending.valueRowByTarget ? new Map([[targetId, valueRow]]) : undefined,
              isTick: true,
              ...(crab ? { crabAction, crabPart: crab.part } : {}),
              effect: { ...effect, Type: effect.Type === 'Regen' ? 'Regen' : 'DamageDebuff', Period: undefined, Duration: undefined },
            })
          }
        }
        const expiresAt = duration == null ? pending.conditionEndFrame : frame + duration
        if (effect.Type === 'DamageDebuff' && !pending.isTick && (expiresAt == null || expiresAt > frame)) {
          const debuffEntityKeys: Array<string | undefined> =
            hasLockedTargets && effectivePending.lockedTargets
              ? [...new Set(effectivePending.lockedTargets.map((t) => t.entityKey))]
              : [undefined]
          for (const targetEntityKey of debuffEntityKeys) {
            const entry = {
              targetId,
              ...(crab ? { part: crab.part } : {}),
              ...(targetEntityKey ? { targetEntityKey } : {}),
              sourceId: pending.issuerId,
              skillRef: pending.skillRef,
              key,
              icon: effect.Icon,
              expiresAt,
            }
            const existing = this.state.activeDamageDebuffs.findIndex(item =>
              item.targetId === targetId
              && item.part === crab?.part
              && item.targetEntityKey === targetEntityKey
              && item.sourceId === pending.issuerId
              && item.skillRef.kind === pending.skillRef.kind
              && item.key === key
              && item.icon === effect.Icon)
            if (existing >= 0) this.state.activeDamageDebuffs[existing] = entry
            else this.state.activeDamageDebuffs.push(entry)
          }
        }
        this.audit.push({
          frame,
          issuerId: pending.issuerId,
          targetIds: [targetId],
          skillRef: pending.skillRef,
          effectIndex: pending.effectIndex,
          effectType: effect.Type,
          action: pending.isTick ? 'ticked' : 'applied',
          detail: key,
          stat: effect.Stat,
          value,
          expiresAt: duration == null ? undefined : frame + duration,
        })
        continue
      }
      const amount = effectAmount(effect, pending.skillLevel, valueRow)
      if (effect.Type === 'CrowdControl' && effect.Duration == null && effect.Scale?.length && amount <= 0) continue
      // 无固定 Duration 但用户确认了条件失效帧（如“持续至条件失效”的 SS 事实）：
      // 直接以 conditionEndFrame 作为自然结束帧，避免 Buff 永久残留。
      // 真实数据中的 CrowdControl / ConcentratedTarget 将持续时间（毫秒）存于 Scale。
      const expiresAt = (() => {
        const configured = configuredDuration(effect, key)
          ?? ((effect.Type === 'CrowdControl' || effect.Type === 'ConcentratedTarget') && effect.Scale?.length && amount > 0
            ? amount : undefined)
        const duration = durationToFrames(configured, pending.conditionEndFrame, frame)
        if (duration != null) return frame + duration
        return pending.conditionEndFrame
      })()
      // 油桶蟹多部位规则：属性减益（Buff）在各部位间共享不重复；其他（如 CC、集中炮火、特殊标记）按部位隔离。
      const effectPart: CrabPart | undefined = crab && effect.Type !== 'Buff' ? crab.part : undefined
      // 通用多目标实体隔离与已确认状态传播：禁止所有目标共用全局 -1 减防/状态；
      // 仅按 catalog 中 status === 'confirmed' 的 stat_debuff_copy 规则单向/双向复制属性减益（如额我略本体 → 唱诗班，不含管风琴/反向/DoT）。
      const destinationEntityKeys: Array<string | undefined> = (() => {
        if (targetId !== -1 || crab || !pending.lockedTargets || pending.lockedTargets.length === 0) {
          return [undefined]
        }
        const orderedRule = resolveOrderedHitEffectRule(pending.issuerId, pending.skillRef, pending.effectIndex, effect)
        const matched = filterLockedTargetsByRule(pending.lockedTargets, orderedRule.filter)
        if (matched.length === 0) return []
        const keys = new Set<string>()
        const propRules =
          effect.Type === 'Buff' && this.env && pending.lockedPhaseIndex !== undefined
            ? getPropagationRules(this.env.bossId, this.env.difficulty, pending.lockedPhaseIndex).filter(
                (r) => r.category === 'stat_debuff_copy' && r.status === 'confirmed',
              )
            : []
        for (const locked of matched) {
          keys.add(locked.entityKey)
          if (this.env && pending.lockedPhaseIndex !== undefined) {
            for (const rule of propRules) {
              if (rule.sourceTargetId === locked.targetId) {
                keys.add(buildPhaseEntityKey(this.env.bossId, pending.lockedPhaseIndex, rule.receiverTargetId))
              } else if (rule.direction === 'bidirectional' && rule.receiverTargetId === locked.targetId) {
                keys.add(buildPhaseEntityKey(this.env.bossId, pending.lockedPhaseIndex, rule.sourceTargetId))
              }
            }
          }
        }
        return [...keys]
      })()
      if (destinationEntityKeys.length === 0) continue

      for (const targetEntityKey of destinationEntityKeys) {
        // All EX Cost reductions share one non-stacking channel in game data.
        const sameChannel = effect.Type === 'CostChange'
          ? this.active.find(a => a.targetId === targetId && a.effect.Type === 'CostChange')
          : effect.Channel == null
            ? undefined
            : this.active.find(a => a.targetId === targetId && a.part === effectPart && a.targetEntityKey === targetEntityKey && a.effect.Channel === effect.Channel)
        // A stackable passive refreshes its own channel. An unrelated source on
        // that channel is still replaced and must never inherit its stack count.
        const isSs = pending.skillRef.kind === 'extra_passive'
        const sameStack = effect.StackSame ? this.active.find(a => a.targetId === targetId && a.part === effectPart && a.targetEntityKey === targetEntityKey && a.key === key && a.effect.Type === effect.Type
          && (isSs ? a.sourceId === pending.issuerId && a.skillRef.kind === 'extra_passive' && a.effect.Channel === effect.Channel
            : a !== sameChannel && a.skillRef.kind !== 'extra_passive')) : undefined
        if (sameChannel && sameChannel !== sameStack) this.removeActive(this.active.indexOf(sameChannel), frame, runtimes, 'replaced')
        if (sameStack) {
          const limit = typeof effect.StackSame === 'number' ? effect.StackSame : Infinity
          const grew = sameStack.stacks < limit
          if (grew) sameStack.stacks++
          sameStack.expiresAt = expiresAt ?? sameStack.expiresAt
          const runtime = [...runtimes.values()].find(r => r.studentId === targetId)
          if (grew && runtime && ['Special', 'Accumulation', 'ConcentratedTarget'].includes(effect.Type)) {
            const layers = this.layerGain(sameStack)
            runtime.specialStacks[key] = this.applyLayerCap(sameStack.sourceId, key, (runtime.specialStacks[key] ?? 0) + layers)
            this.onLayersGained(sameStack.sourceId, key, layers, frame, runtimes)
          }
          this.audit.push({ frame, issuerId: pending.issuerId, targetIds: [targetId], skillRef: pending.skillRef, effectIndex: pending.effectIndex, effectType: effect.Type, action: 'applied', detail: `${key} x${sameStack.stacks}`, effectId: sameStack.id, stat: effect.Stat, value: sameStack.amount * sameStack.stacks, valueType: effect.Type === 'CostChange' ? normalizeCostChangeValueType(effect.ValueType) : undefined, uses: effect.Type === 'CostChange' ? sameStack.uses : undefined, expiresAt: sameStack.expiresAt })
          continue
        }
        const active: ActiveEffect = {
          id: this.state.nextId++,
          targetId,
          ...(effectPart ? { part: effectPart } : {}),
          ...(targetEntityKey ? { targetEntityKey } : {}),
          sourceId: pending.issuerId,
          skillRef: pending.skillRef,
          effect,
          key,
          expiresAt,
          uses: effect.Uses ?? (effect.Type === 'CostChange' ? 1 : Number.POSITIVE_INFINITY),
          stacks: 1,
          amount,
        }
        this.active.push(active)
        if (runtime) this.applyRuntimeEffect(runtime, active, frame, runtimes)
        this.audit.push({ frame, issuerId: pending.issuerId, targetIds: [targetId], skillRef: pending.skillRef, effectIndex: pending.effectIndex, effectType: effect.Type, action: 'applied', detail: targetEntityKey ? `${key}=${active.amount}@${targetEntityKey}` : `${key}=${active.amount}`, effectId: active.id, stat: effect.Stat, value: active.amount, valueType: effect.Type === 'CostChange' ? normalizeCostChangeValueType(effect.ValueType) : undefined, uses: effect.Type === 'CostChange' ? active.uses : undefined, expiresAt })
      }
      if (effect.Type === 'Buff' && pending.skillRef.kind === 'ex' && targetId === pending.issuerId && expiresAt != null) {
        this.maybeApplySelfExBuffSs(pending.issuerId, frame, expiresAt, runtimes)
      }
      if (pending.issuerId === 10130 && pending.skillRef.kind === 'ex' && targetId === 10130
        && effect.Type === 'Special' && key === 'Buff_FormConversion') {
        this.maybeEnhance10130Form(frame, expiresAt, pending, runtimes)
      }
    }
  }

  /** 自身 EX Buff 生效时，为清单内学生同步施加对应 EP 增益（同帧失效）。 */
  private maybeApplySelfExBuffSs(issuerId: number, frame: number, expiresAt: number, runtimes: Map<number, StudentRuntimeState>): void {
    if (!rules.skill.selfExBuffEpIds.has(issuerId)) return
    const ep = this.students.get(issuerId)?.Skills.EP
    if (!ep) return
    const already = this.active.some(active =>
      active.targetId === issuerId
      && active.sourceId === issuerId
      && active.skillRef.kind === 'extra_passive'
      && active.expiresAt === expiresAt)
    if (already) return
    const slot = this.formation.slots.indexOf(issuerId)
    const ssLevel = this.formation.passiveSkillLevels?.[slot] ?? 10
    for (const effect of ep.Effects) {
      const key = effectKey(effect)
      const amount = effectAmount(effect, ssLevel, 0)
      const sameChannel = effect.Channel == null ? undefined : this.active.find(active => active.targetId === issuerId && active.effect.Channel === effect.Channel)
      if (sameChannel) this.removeActive(this.active.indexOf(sameChannel), frame, runtimes, 'replaced')
      const sameStack = effect.StackSame ? this.active.find(active => active.targetId === issuerId && active.key === key && active.effect.Type === effect.Type) : undefined
      if (sameStack) {
        sameStack.stacks++
        sameStack.expiresAt = expiresAt
        this.audit.push({ frame, issuerId, targetIds: [issuerId], skillRef: { kind: 'extra_passive' }, effectIndex: -1, effectType: effect.Type, action: 'applied', detail: `auto:self_ex_ss:${key} x${sameStack.stacks}`, effectId: sameStack.id, stat: effect.Stat, value: sameStack.amount * sameStack.stacks, expiresAt })
        continue
      }
      const active: ActiveEffect = { id: this.state.nextId++, targetId: issuerId, sourceId: issuerId, skillRef: { kind: 'extra_passive' }, effect, key, expiresAt, uses: Number.POSITIVE_INFINITY, stacks: 1, amount }
      this.active.push(active)
      const runtime = [...runtimes.values()].find(runtime => runtime.studentId === issuerId)
      if (runtime) this.applyRuntimeEffect(runtime, active, frame, runtimes)
      this.audit.push({ frame, issuerId, targetIds: [issuerId], skillRef: { kind: 'extra_passive' }, effectIndex: -1, effectType: effect.Type, action: 'applied', detail: `auto:self_ex_ss:${key}=${amount}`, effectId: active.id, stat: effect.Stat, value: amount, expiresAt })
    }
  }

  /** 10130 昴：全自动射击形态实际生效时，若持有 3 层弹壳则消耗并开启强化普攻与 10 秒暴伤。 */
  private maybeEnhance10130Form(frame: number, expiresAt: number | undefined, pending: PendingEffect, runtimes: Map<number, StudentRuntimeState>): void {
    const stackIndex = this.active.findIndex(a => a.targetId === 10130 && a.effect.Type === 'Special' && a.key === 'CH0309_Public')
    if (stackIndex < 0 || this.active[stackIndex].stacks < 3) return
    this.removeActive(stackIndex, frame, runtimes, 'consumed')
    const runtime = [...runtimes.values()].find(r => r.studentId === 10130)
    const enhancedEffect: SkillEffect = {
      Type: 'Special', Target: ['Self'], Key: 'Dummy_CH0309_FragmentAmmo',
      Icon: 'Special_CH0309_Ex', Channel: 90163, Value: [[1]],
    }
    const existingEnhanced = this.active.findIndex(a => a.targetId === 10130 && a.effect.Channel === 90163)
    if (existingEnhanced >= 0) this.removeActive(existingEnhanced, frame, runtimes, 'replaced')
    const enhancedActive: ActiveEffect = {
      id: this.state.nextId++, targetId: 10130, sourceId: 10130, skillRef: pending.skillRef,
      effect: enhancedEffect, key: 'Dummy_CH0309_FragmentAmmo', expiresAt,
      uses: Number.POSITIVE_INFINITY, stacks: 1, amount: 1,
    }
    this.active.push(enhancedActive)
    if (runtime) this.applyRuntimeEffect(runtime, enhancedActive, frame, runtimes)
    this.audit.push({
      frame, issuerId: 10130, targetIds: [10130], skillRef: pending.skillRef, effectIndex: -1,
      effectType: 'Special', action: 'applied', detail: 'Dummy_CH0309_FragmentAmmo=1',
      effectId: enhancedActive.id, value: 1, expiresAt,
    })
    const critEffect = this.students.get(10130)?.Skills.P?.Effects[0]
    if (!critEffect || critEffect.Type !== 'Buff') return
    const slot = this.formation.slots.indexOf(10130)
    const nsLevel = this.formation.publicSkillLevels?.[slot] ?? 10
    const critAmount = effectAmount(critEffect, nsLevel, 0)
    const critDuration = durationToFrames(critEffect.Duration, undefined, frame)
    const critExpiresAt = critDuration == null ? undefined : frame + critDuration
    const sameChannel = critEffect.Channel == null ? undefined
      : this.active.find(a => a.targetId === 10130 && a.effect.Channel === critEffect.Channel)
    if (sameChannel) this.removeActive(this.active.indexOf(sameChannel), frame, runtimes, 'replaced')
    const critActive: ActiveEffect = {
      id: this.state.nextId++, targetId: 10130, sourceId: 10130, skillRef: { kind: 'public' },
      effect: critEffect, key: effectKey(critEffect), expiresAt: critExpiresAt,
      uses: Number.POSITIVE_INFINITY, stacks: 1, amount: critAmount,
    }
    this.active.push(critActive)
    if (runtime) this.applyRuntimeEffect(runtime, critActive, frame, runtimes)
    this.audit.push({
      frame, issuerId: 10130, targetIds: [10130], skillRef: { kind: 'public' }, effectIndex: 0,
      effectType: 'Buff', action: 'applied', detail: `${critActive.key}=${critAmount}`,
      effectId: critActive.id, stat: critEffect.Stat, value: critAmount, expiresAt: critExpiresAt,
    })
  }

  endForm(issuerId: number, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    const index = this.active.findIndex(a => a.targetId === issuerId && a.sourceId === issuerId && a.key === 'Buff_FormConversion')
    if (index >= 0) this.removeActive(index, frame, runtimes, 'consumed')
  }

  endAutomaticSs(issuerId: number, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const item = this.active[i]
      if (item.sourceId === issuerId && item.skillRef.kind === 'extra_passive') {
        this.removeActive(i, frame, runtimes, 'expired')
      }
    }
  }

  private applyRuntimeEffect(runtime: StudentRuntimeState, active: ActiveEffect, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    const { effect, key } = active
    if (effect.Type === 'CrowdControl' || effect.Type === 'Knockback') runtime.controlledUntil = Math.max(runtime.controlledUntil, active.expiresAt ?? Infinity)
    if (effect.Type === 'Shield') runtime.shield += Math.max(0, active.amount)
    if (effect.Type === 'Summon') runtime.summons[String(effect.SummonId ?? key)] = (runtime.summons[String(effect.SummonId ?? key)] ?? 0) + 1
    if (['Special', 'Accumulation', 'ConcentratedTarget'].includes(effect.Type)) {
      const layers = this.layerGain(active)
      runtime.specialStacks[key] = this.applyLayerCap(active.sourceId, key, (runtime.specialStacks[key] ?? 0) + layers)
      this.onLayersGained(active.sourceId, key, layers, frame, runtimes)
    }
  }

  private removeActive(index: number, frame: number, runtimes: Map<number, StudentRuntimeState>, action: 'expired' | 'consumed' | 'replaced' | 'dispelled'): void {
    const active = this.active[index]
    if (!active) return
    const runtime = [...runtimes.values()].find(r => r.studentId === active.targetId)
    if (runtime) {
      if (active.effect.Type === 'Shield') runtime.shield = Math.max(0, runtime.shield - Math.max(0, active.amount))
      if (active.effect.Type === 'Summon') { const key = String(active.effect.SummonId ?? active.key); runtime.summons[key] = Math.max(0, (runtime.summons[key] ?? 1) - 1) }
      if (['Special', 'Accumulation', 'ConcentratedTarget'].includes(active.effect.Type)) {
        const layers = this.layerGain(active)
        runtime.specialStacks[active.key] = Math.max(0, (runtime.specialStacks[active.key] ?? 0) - layers * active.stacks)
      }
    }
    this.active.splice(index, 1)
    if (runtime && (active.effect.Type === 'CrowdControl' || active.effect.Type === 'Knockback')) {
      runtime.controlledUntil = this.active.reduce((until, item) => item.targetId === runtime.studentId && ['CrowdControl', 'Knockback'].includes(item.effect.Type)
        ? Math.max(until, item.expiresAt ?? Infinity) : until, 0)
    }
    this.audit.push({ frame, issuerId: active.sourceId, targetIds: [active.targetId], skillRef: active.skillRef, effectIndex: -1, effectType: active.effect.Type, action, detail: active.key, effectId: active.id, stat: active.effect.Stat, value: active.amount, valueType: active.effect.Type === 'CostChange' ? normalizeCostChangeValueType(active.effect.ValueType) : undefined, uses: active.effect.Type === 'CostChange' ? active.uses : undefined, expiresAt: active.expiresAt })
    // 自身 EX Buff 被移除（过期/替换/驱散）时，同步移除同失效帧的自动 SS Buff。
    if (active.effect.Type === 'Buff' && active.skillRef.kind === 'ex' && active.targetId === active.sourceId && rules.skill.selfExBuffEpIds.has(active.sourceId)) {
      for (let i = this.active.length - 1; i >= 0; i--) {
        const linked = this.active[i]
        if (linked && linked.targetId === active.targetId && linked.sourceId === active.sourceId && linked.skillRef.kind === 'extra_passive' && linked.expiresAt === active.expiresAt) {
          this.removeActive(i, frame, runtimes, action)
        }
      }
    }
    if (active.effect.Type === 'Special' && active.key === 'Buff_FormConversion' && active.sourceId === 10130 && active.targetId === 10130) {
      for (let i = this.active.length - 1; i >= 0; i--) {
        const linked = this.active[i]
        if (linked && linked.targetId === 10130 && linked.sourceId === 10130 && linked.effect.Type === 'Special'
          && linked.key === 'Dummy_CH0309_FragmentAmmo' && linked.expiresAt === active.expiresAt) {
          this.removeActive(i, frame, runtimes, action)
        }
      }
    }
  }

  private clearEnemyDebuffs(frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i]?.targetId === -1) this.removeActive(i, frame, runtimes, 'dispelled')
    }
    for (let i = this.state.activeDamageDebuffs.length - 1; i >= 0; i--) {
      if (this.state.activeDamageDebuffs[i]?.targetId === -1) this.state.activeDamageDebuffs.splice(i, 1)
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const item = this.pending[i]
      if (!item?.isTick) continue
      const remaining = item.targetIds.filter(id => id !== -1)
      if (remaining.length === 0) this.pending.splice(i, 1)
      else if (remaining.length !== item.targetIds.length) item.targetIds = remaining
    }
  }

  private dispel(targetId: EffectTargetId, frame: number, runtimes: Map<number, StudentRuntimeState>, pending: PendingEffect, part?: CrabPart): void {
    const removable = new Set(rules.mechanics.dispelDefault)
    const cap = pending.issuerId === 20058 && pending.skillRef.kind === 'ex' ? Math.ceil(pending.skillLevel / 2) : Infinity
    let removed = 0
    for (let i = this.active.length - 1; i >= 0 && removed < cap; i--) {
      const active = this.active[i]
      if (active?.targetId !== targetId || !removable.has(active.effect.Type)) continue
      if (part != null && active.part != null && active.part !== part) continue
      if (cap !== Infinity && active.effect.Type === 'Buff' && active.amount >= 0) continue
      this.removeActive(i, frame, runtimes, 'dispelled')
      removed++
    }
    this.audit.push({ frame, issuerId: pending.issuerId, targetIds: [targetId], skillRef: pending.skillRef, effectIndex: pending.effectIndex, effectType: 'Dispel', action: 'applied', value: removed })
  }

  private isFormationFull(): boolean {
    const required = this.formation.mode === 'normal' ? 6 : 10
    return this.formation.slots.length >= required
      && this.formation.slots.slice(0, required).every(studentId => studentId != null)
  }

  private recordLedger(frame: number, pending: PendingEffect, targetId: EffectTargetId, effect: SkillEffect, value: number, detail?: string, crab?: CrabState): void {
    const type = effect.Type as EffectLedgerEntry['effectType']
    const isDamageType = type === 'Damage' || type === 'DamageDebuff'

    // 1. 待指定目标：保留记录但不计入确定总伤
    if (this.env?.damage?.enabled && isDamageType && targetId === -1 && pending.targetSelectionStatus === 'pending_selection') {
      const reason = pending.targetSelectionReason ?? '目标待指定，暂不计入确定总伤'
      const detailSuffix = pending.targetSelectionReason
        ? `pending_selection:${pending.targetSelectionReason}`
        : 'pending_selection'
      this.ledger.push({
        ...(pending.actionId != null ? { actionId: pending.actionId } : {}),
        ...(pending.castId != null ? { castId: pending.castId } : {}),
        effectIndex: pending.effectIndex,
        frame,
        issuerId: pending.issuerId,
        targetId,
        ...(pending.lockedPhaseIndex !== undefined ? { lockedPhaseIndex: pending.lockedPhaseIndex } : {}),
        skillRef: pending.skillRef,
        effectType: type,
        value,
        hits: effect.Hits?.length ?? 1,
        detail: detail ? `${detail}:${detailSuffix}` : detailSuffix,
        damageIncompleteReason: 'pending_selection',
        damage: { status: 'unsupported', reasons: [reason] },
      })
      return
    }

    // 2. 释放帧锁定的多目标有序命中：逐目标使用真实面板与独立减益，按整次施放命中序号应用衰减/主次倍率，分列直伤与传伤，缺失面板不补零
    if (
      this.env?.damage?.enabled &&
      isDamageType &&
      targetId === -1 &&
      !crab &&
      pending.lockedTargets &&
      pending.lockedTargets.length > 0
    ) {
      const student = this.students.get(pending.issuerId)
      const attackerBuffs = snapshotDamageStats(this.active, pending.issuerId)
      const preBattle = this.preBattleByStudent?.get(pending.issuerId)
      const orderedRule = resolveOrderedHitEffectRule(pending.issuerId, pending.skillRef, pending.effectIndex, effect)
      const matchedTargets = filterLockedTargetsByRule(pending.lockedTargets, orderedRule.filter)

      const pushLockedHit = (opts: {
        locked: LockedHitTarget
        hitPending: PendingEffect
        hitEffect: SkillEffect
        effectiveScale: number
        hitOrder: number
        hitDetail?: string
        damageSubKind?: 'direct' | 'splash'
        extraWarning?: string
      }) => {
        const { locked, hitPending, hitEffect, effectiveScale, hitOrder, hitDetail, damageSubKind, extraWarning } = opts
        const enemyBuffs = snapshotDamageStats(this.active, -1, undefined, locked.entityKey)
        const incompleteReason =
          locked.statResolution.status !== 'complete'
            ? `缺少目标面板字段：${locked.statResolution.missingFields.join('、')}`
            : locked.eligibilityStatus !== 'allowed'
              ? `目标 ${locked.targetId} 技能资格待核`
              : undefined

        const rawDamage = !student
          ? { status: 'unsupported' as const, reasons: ['仅统计出战角色对敌方目标的伤害'] }
          : incompleteReason
            ? { status: 'unsupported' as const, reasons: [incompleteReason] }
            : estimateDamage({
                student,
                env: this.env!,
                config: this.env!.damage!,
                pending: hitPending,
                scale: effectiveScale,
                attackerBuffs,
                enemyBuffs,
                preBattle,
                targetStatsOverride: locked.statResolution.stats,
                targetCatalogId: locked.targetId,
              })
        const damage =
          rawDamage.status === 'estimated' && extraWarning
            ? { ...rawDamage, warnings: [...rawDamage.warnings, extraWarning] }
            : rawDamage

        const primaryTransfer = locked.transfers[0]
        const transferredExpected =
          primaryTransfer && damage.status === 'estimated'
            ? damage.expected * primaryTransfer.ratio
            : undefined

        const catalogEntry =
          pending.lockedPhaseIndex !== undefined
            ? findTargetInPhase(this.env!.bossId, this.env!.difficulty, pending.lockedPhaseIndex, locked.targetId)
            : undefined
        const sharedPoolId = locked.sharedHpPoolId ?? catalogEntry?.sharedHpPoolId
        const targetContributionRole: EffectLedgerEntry['targetContributionRole'] = sharedPoolId
          ? 'shared_hp_pool'
          : catalogEntry?.isPrimary
            ? 'boss_body'
            : 'non_body'

        this.ledger.push({
          ...(pending.actionId != null ? { actionId: pending.actionId } : {}),
          ...(pending.castId != null ? { castId: pending.castId } : {}),
          effectIndex: pending.effectIndex,
          frame,
          issuerId: pending.issuerId,
          targetId,
          targetCatalogId: locked.targetId,
          ...(catalogEntry ? { targetCatalogName: catalogEntry.name } : {}),
          ...(sharedPoolId ? { sharedHpPoolId: sharedPoolId } : {}),
          targetContributionRole,
          lockedPhaseIndex: pending.lockedPhaseIndex,
          hitOrder,
          ...(damageSubKind ? { damageSubKind } : {}),
          ...(primaryTransfer ? { transferredToTargetId: primaryTransfer.receiverTargetId } : {}),
          ...(transferredExpected !== undefined ? { transferredExpected } : {}),
          ...(incompleteReason ? { damageIncompleteReason: incompleteReason } : {}),
          skillRef: pending.skillRef,
          effectType: type,
          value,
          hits: hitEffect.Hits?.length ?? 1,
          detail: hitDetail,
          damage,
        })
      }

      // 晴奈（正月）10057 EX：5 发独立直击（Effects[0]）+ 5 段独立圆形爆炸（Effects[1]），
      // 严禁重复乘以原始 Hits 数组的 5 倍权重。
      if (isHarunaNewYearEx(pending.issuerId, pending.skillRef) && type === 'Damage') {
        const cycle = buildFiveShotCycle(matchedTargets.length)
        const singleHitEffect: SkillEffect = { ...effect, Hits: [10000] }
        const singleHitPending: PendingEffect = { ...pending, effect: singleHitEffect }
        const cycleWarning = matchedTargets.length < 5 ? HARUNA_NY_CYCLE_ESTIMATE_WARNING : undefined

        if (pending.effectIndex === 0) {
          for (let shotIdx = 0; shotIdx < cycle.length; shotIdx++) {
            const locked = matchedTargets[cycle[shotIdx]]
            if (!locked) continue
            pushLockedHit({
              locked,
              hitPending: singleHitPending,
              hitEffect: singleHitEffect,
              effectiveScale: value,
              hitOrder: shotIdx,
              hitDetail: detail ? `${detail}:direct#${shotIdx + 1}` : `direct#${shotIdx + 1}`,
              damageSubKind: 'direct',
              extraWarning: cycleWarning,
            })
          }
          return
        }

        if (pending.effectIndex === 1) {
          const splashPlan =
            pending.shotSplashIndices && pending.shotSplashIndices.length === cycle.length
              ? pending.shotSplashIndices
              : defaultHarunaNySplashIndices(matchedTargets.length)
          for (let shotIdx = 0; shotIdx < splashPlan.length; shotIdx++) {
            const covered = splashPlan[shotIdx] ?? []
            for (const targetIdx of covered) {
              const locked = matchedTargets[targetIdx]
              if (!locked) continue
              pushLockedHit({
                locked,
                hitPending: singleHitPending,
                hitEffect: singleHitEffect,
                effectiveScale: value,
                hitOrder: shotIdx,
                hitDetail: detail ? `${detail}:splash#${shotIdx + 1}` : `splash#${shotIdx + 1}`,
                damageSubKind: 'splash',
                extraWarning: cycleWarning,
              })
            }
          }
          return
        }
      }

      // 绿 10016 EX：5 发独立直击按输入顺序循环（Effects[0]），不乘以原始 Hits 的 5 倍；
      // 附加中毒（Effects[1] DamageDebuff）走下方普通分支按去重后的展开个体各自施加 1 份，不因单人 5 发叠 5 层。
      if (isMidoriEx(pending.issuerId, pending.skillRef) && type === 'Damage' && pending.effectIndex === 0) {
        const cycle = buildFiveShotCycle(matchedTargets.length)
        const singleHitEffect: SkillEffect = { ...effect, Hits: [10000] }
        const singleHitPending: PendingEffect = { ...pending, effect: singleHitEffect }
        for (let shotIdx = 0; shotIdx < cycle.length; shotIdx++) {
          const locked = matchedTargets[cycle[shotIdx]]
          if (!locked) continue
          pushLockedHit({
            locked,
            hitPending: singleHitPending,
            hitEffect: singleHitEffect,
            effectiveScale: value,
            hitOrder: shotIdx,
            hitDetail: detail ? `${detail}:shot#${shotIdx + 1}` : `shot#${shotIdx + 1}`,
            damageSubKind: 'direct',
          })
        }
        return
      }

      for (const locked of matchedTargets) {
        const effectiveScale = orderedRule.scaleMultiplier
          ? value * orderedRule.scaleMultiplier(locked.hitOrder)
          : value
        pushLockedHit({
          locked,
          hitPending: pending,
          hitEffect: effect,
          effectiveScale,
          hitOrder: locked.hitOrder,
          hitDetail: detail,
          extraWarning: orderedRule.warning && locked.hitOrder >= 1 ? orderedRule.warning : undefined,
        })
      }
      return
    }

    const deviceMatch =
      typeof targetId === 'string' && targetId.startsWith('device:') && pending.lockedTargets
        ? pending.lockedTargets.find((t) => `device:${t.entityKey}` === targetId)
        : undefined
    const deviceCatalogEntry =
      deviceMatch && this.env && pending.lockedPhaseIndex !== undefined
        ? findTargetInPhase(this.env.bossId, this.env.difficulty, pending.lockedPhaseIndex, deviceMatch.targetId)
        : undefined

    const entry: EffectLedgerEntry = {
      ...(pending.actionId != null ? { actionId: pending.actionId } : {}),
      effectIndex: pending.effectIndex,
      ...(crab ? { crabPart: crab.part } : {}),
      ...(deviceMatch ? { targetCatalogId: deviceMatch.targetId, hitOrder: deviceMatch.hitOrder } : {}),
      ...(deviceCatalogEntry ? { targetCatalogName: deviceCatalogEntry.name } : {}),
      ...(deviceMatch && pending.lockedPhaseIndex !== undefined ? { lockedPhaseIndex: pending.lockedPhaseIndex } : {}),
      frame,
      issuerId: pending.issuerId,
      targetId,
      skillRef: pending.skillRef,
      effectType: type,
      value,
      hits: effect.Hits?.length ?? 1,
      detail,
    }
    if (this.env?.damage?.enabled && isDamageType) {
      const student = this.students.get(pending.issuerId)
      entry.damage = targetId !== -1 || !student ? { status: 'unsupported', reasons: ['仅统计出战角色对敌方目标的伤害'] }
        : estimateDamage({
          student,
          env: this.env,
          config: this.env.damage,
          pending,
          scale: value,
          attackerBuffs: snapshotDamageStats(this.active, pending.issuerId),
          enemyBuffs: snapshotDamageStats(this.active, -1, crab?.part),
          preBattle: this.preBattleByStudent?.get(pending.issuerId),
          crab,
        })
    }
    this.ledger.push(entry)
  }

  /** Special 状态一次施加/移除的层数：有效果数值按数值取整，否则按 1 层（历史语义）。 */
  private layerGain(active: ActiveEffect): number {
    const key = active.key
    const isLayerKey = rules.mechanics.layerCaps[`${active.sourceId}:${key}`] != null
      || rules.mechanics.layerDecays.some(decay => decay.issuerId === active.sourceId && decay.key === key)
      || rules.mechanics.layerGrants.some(grant => grant.sourceKey === key)
    return isLayerKey ? Math.max(1, Math.round(active.amount || 0)) : 1
  }

  private applyLayerCap(sourceId: number, key: string, value: number): number {
    const cap = rules.mechanics.layerCaps[`${sourceId}:${key}`]
    return cap == null ? value : Math.min(cap, value)
  }

  /** 层数增加后的副作用：重置时间衰减、推进全队阈值授予。 */
  private onLayersGained(sourceId: number, key: string, layers: number, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    for (const decay of rules.mechanics.layerDecays) {
      if (decay.issuerId === sourceId && decay.key === key) {
        this.state.decayNext.set(`${sourceId}:${key}`, frame + Math.ceil(decay.everyMs * 30 / 1000))
      }
    }
    for (const grant of rules.mechanics.layerGrants) {
      if (grant.sourceKey !== key) continue
      const progressKey = `grant:${grant.sourceKey}`
      const before = this.state.layerGrantProgress.get(progressKey) ?? 0
      const after = before + layers
      this.state.layerGrantProgress.set(progressKey, after)
      const granted = Math.floor(after / grant.perLayers) - Math.floor(before / grant.perLayers)
      if (granted <= 0) continue
      const target = [...runtimes.values()].find(runtime => runtime.studentId === grant.issuerId)
      if (!target) continue
      target.specialStacks[grant.targetKey] = Math.min(grant.cap, (target.specialStacks[grant.targetKey] ?? 0) + granted)
    }
  }

  private advanceLayerDecay(frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    for (const decay of rules.mechanics.layerDecays) {
      const mapKey = `${decay.issuerId}:${decay.key}`
      const next = this.state.decayNext.get(mapKey)
      if (next == null || frame < next) continue
      const runtime = [...runtimes.values()].find(value => value.studentId === decay.issuerId)
      if (!runtime) continue
      const current = runtime.specialStacks[decay.key] ?? 0
      if (current <= 0) {
        this.state.decayNext.delete(mapKey)
        continue
      }
      runtime.specialStacks[decay.key] = Math.max(0, current - decay.remove)
      this.state.decayNext.set(mapKey, frame + Math.ceil(decay.everyMs * 30 / 1000))
    }
  }

  /** 动态伤害：Damage 执行时按层数规则放大数值。 */
  private damageValue(pending: PendingEffect, targetId: EffectTargetId, runtimes: Map<number, StudentRuntimeState>): number {
    const rule = rules.mechanics.dynamicDamageRules[pending.issuerId]
    if (!rule) return this.baseDamageValue(pending, targetId)
    const kind = pending.skillRef.kind
    if (kind !== 'public' && kind !== 'gear_public' && kind !== 'extra_passive') return this.baseDamageValue(pending, targetId)
    if (!rule.skillRefs.includes(kind)) return this.baseDamageValue(pending, targetId)
    const base = this.baseDamageValue(pending, targetId)
    return this.scaleDamageValue(base, rule, runtimes, pending.issuerId)
  }

  private baseDamageValue(pending: PendingEffect, targetId: EffectTargetId): number {
    return effectAmount(pending.effect, pending.skillLevel, pending.valueRowByTarget?.get(targetId) ?? pending.valueRow)
  }

  private scaleDamageValue(base: number, rule: DynamicDamageRule, runtimes: Map<number, StudentRuntimeState>, issuerId: number): number {
    if (rule.kind === 'team-layer-multiplier') {
      const total = [...runtimes.values()].reduce((sum, runtime) => sum + (runtime.specialStacks[rule.key] ?? 0), 0)
      const layers = Math.min(total, rule.maxLayers ?? 0)
      return base * (1 + layers * (rule.perLayer ?? 0))
    }
    const runtime = [...runtimes.values()].find(value => value.studentId === issuerId)
    const layers = runtime?.specialStacks[rule.key] ?? 0
    return base * layers
  }
}
