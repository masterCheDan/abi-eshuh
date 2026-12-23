/**
 * StudentEffectSystem：效果系统门面（Facade）。
 *
 * 职责已拆分：
 * - SkillResolver：技能是什么
 * - SkillValidator：技能能否执行
 * - EffectScheduler：何时生效（入队）
 * - EffectExecutor：生效后改变什么（应用/到期/召唤/Cost 查询）
 *
 * 本类只负责组装与暴露统一入口，所有状态存放在共享的 EffectRuntimeState。
 */
import type { Student } from '../../types/student'
import type { BattleEnv, EffectAuditRecord, EffectLedgerEntry, Formation, Intent, SchedulingDiagnostic, SkillRef, StudentRuntimeState, SummonInstance } from '../model/types'
import { EffectExecutor } from './EffectExecutor'
import { EffectScheduler } from './EffectScheduler'
import { NormalAttackDamageTracker, type AttackCompletion, type AttackHit } from './normalAttackDamage'
import { SkillValidator } from './SkillValidator'
import type { EffectRuntimeState } from './effectRuntime'
import type { ResolvedSkill } from './SkillResolver'

export class StudentEffectSystem {
  private readonly state: EffectRuntimeState = {
    active: [],
    activeDamageDebuffs: [],
    pending: [],
    pendingSummons: [],
    summons: [],
    cycleCursor: new Map(),
    castCounts: new Map(),
    decayNext: new Map(),
    layerGrantProgress: new Map(),
    nextId: 1,
    audit: [],
    ledger: [],
  }
  readonly audit: EffectAuditRecord[] = this.state.audit
  readonly ledger: EffectLedgerEntry[] = this.state.ledger
  readonly normalAttackLedger?: EffectLedgerEntry[]
  get actionDiagnostics(): SchedulingDiagnostic[] { return this.scheduler.actionDiagnostics }
  private readonly validator: SkillValidator
  private readonly scheduler: EffectScheduler
  private readonly executor: EffectExecutor
  private normalAttacks?: NormalAttackDamageTracker

  private enhancedBullet: boolean
  private reloadEnhanced: boolean

  constructor(students: Map<number, Student>, formation: Formation, env: BattleEnv, enhancedBullet = true, reloadEnhanced = true) {
    this.enhancedBullet = enhancedBullet
    this.reloadEnhanced = reloadEnhanced
    this.executor = new EffectExecutor(this.state, students, formation, env)
    this.scheduler = new EffectScheduler(this.state, students, formation, this.executor)
    this.state.onBeforeApply = pending => this.scheduler.beforeApply(pending)
    this.validator = new SkillValidator(students, formation, env, () => ({
      active: this.state.active,
      summons: this.state.summons,
      castCounts: this.state.castCounts,
    }))
    if (env.damage?.enabled) {
      this.normalAttackLedger = this.enableAttackTracking(students, formation, env).ledger
    }
  }

  enableAttackTracking(students: Map<number, Student>, formation: Formation, env: BattleEnv): NormalAttackDamageTracker {
    return this.normalAttacks ??= new NormalAttackDamageTracker({
      students, formation, env, enhancedBullet: this.enhancedBullet, reloadEnhanced: this.reloadEnhanced, active: this.state.active, castCounts: this.state.castCounts,
      preBattleByStudent: this.executor.getPreBattleStats(),
    })
  }

  setEnhancedBullet(enabled: boolean): void {
    this.enhancedBullet = enabled
    this.normalAttacks?.setEnhancedBullet(enabled)
  }

  setReloadEnhanced(enabled: boolean): void {
    this.reloadEnhanced = enabled
    this.normalAttacks?.setReloadEnhanced(enabled)
  }

  observeActions(onApplied: (audit: EffectAuditRecord) => void, onControlChanged: (frame: number) => void): void {
    this.state.onApplied = onApplied
    this.state.onControlChanged = onControlChanged
  }

  interruptAction(actionId: string, frame: number): void {
    this.scheduler.interruptAction(actionId, frame)
  }

  markAutomaticAction(actionId: string): void { this.scheduler.markAutomaticAction(actionId) }

  schedule(intent: Intent, skill: ResolvedSkill, frame: number, runtimes: Map<number, StudentRuntimeState>, actionId?: string): void {
    this.scheduler.schedule(intent, skill, frame, runtimes, actionId)
  }

  advance(frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    this.executor.advance(frame, runtimes)
  }

  completeNormalAttacks(frame: number, emit: (shot: AttackCompletion) => void): void {
    this.normalAttacks?.complete(frame, emit)
  }

  advanceNormalAttacks(
    frame: number,
    runtimes: Map<number, StudentRuntimeState>,
    onReload?: (slot: number, duration: number) => void,
    onHit?: (hit: AttackHit) => void,
  ): void {
    this.normalAttacks?.advance(frame, runtimes, onReload, onHit)
  }

  changeAmmo(runtime: StudentRuntimeState, amount: 'refill' | 'empty' | number): void {
    const remaining = this.normalAttacks?.changeAmmo(runtime.slotIndex, amount)
    if (remaining !== undefined) runtime.ammoRemaining = remaining
  }

  endAutomaticSs(issuerId: number, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    this.executor.endAutomaticSs(issuerId, frame, runtimes)
  }

  endForm(issuerId: number, frame: number, runtimes: Map<number, StudentRuntimeState>): void {
    this.executor.endForm(issuerId, frame, runtimes)
  }

  activeSummonId(ownerId: number, summonId: number): string | undefined {
    return this.state.summons.find(s => s.active && s.ownerId === ownerId && s.summonId === summonId)?.instanceId
  }

  enemyControlled(): boolean {
    return this.state.active.some(a => a.targetId === -1 && a.effect.Type === 'CrowdControl')
  }

  enemyDebuffCount(): number {
    const activeCount = this.state.active.filter(item => item.targetId === -1 && (
      (item.effect.Type === 'Buff' && (item.amount < 0 || (item.effect.Stat === 'ChillDamagedIncrease_Coefficient' && item.amount > 0)))
      || item.effect.Type === 'CrowdControl'
      || item.effect.Type === 'ConcentratedTarget'
    )).length
    const dotCount = this.state.activeDamageDebuffs.filter(item => item.targetId === -1).length
    return activeCount + dotCount
  }

  enemyHasDamageDebuff(icon: string): boolean {
    return this.state.activeDamageDebuffs.some(item => item.targetId === -1 && item.icon === icon)
  }

  validate(intent: Intent, skill: ResolvedSkill, runtimes: Map<number, StudentRuntimeState>, allowExtraEx = false, isCopied = false): string | null {
    return this.validator.validate(intent, skill, runtimes, allowExtraEx, isCopied)
  }

  snapshotSummons(): SummonInstance[] {
    return this.executor.snapshotSummons()
  }

  getEffectiveCost(studentId: number, baseCost: number): number {
    return this.executor.getEffectiveCost(studentId, baseCost)
  }

  getCostBorrowLimit(studentId: number): number {
    return this.executor.getCostBorrowLimit(studentId)
  }

  recordCostDebt(studentId: number, skillRef: SkillRef, frame: number, balance: number): void {
    this.executor.recordCostDebt(studentId, skillRef, frame, balance)
  }

  recordCostDebtRepaid(studentId: number, skillRef: SkillRef, frame: number): void {
    this.executor.recordCostDebtRepaid(studentId, skillRef, frame)
  }

  consumeCostModifiers(studentId: number, frame: number): void {
    this.executor.consumeCostModifiers(studentId, frame)
  }

  getRegenDelta(baseRegen: number): number {
    return this.executor.getRegenDelta(baseRegen)
  }
}
