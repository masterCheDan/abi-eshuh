/**
 * NormalAttackDamageTracker：前锋普攻节奏与可选的伤害估算。
 *
 * 设计边界：
 * - 仅在 env.damage?.enabled 为 true 时输出独立的 normalAttackLedger。
 * - 普攻计数与伤害条目独立，多段伤害只消耗一次弹药。
 * - 实时读取引擎各帧的技能/受控忙碌态、AttackSpeed 攻速倍率、AmmoCount 弹匣上限、
 *   FormChange 形态切换普攻分支及 SkillLevel/Special 条件分支，在出伤帧快照当前存活 Buff 算伤。
 */
import bossesJson from '../../data/bosses.min.json'
import type { BossData } from '../../types/boss'
import type { NormalAttack, NormalAttackEffect, Student } from '../../types/student'
import type { PreBattleStudentStats } from '../../domain/characterStats'
import { OIL_CRAB_DRUM_ASPD_BUFF_COEFF } from '../../domain/oilCrab'
import {
  buildPhaseEntityKey,
  findTargetInPhase,
  getBossDifficultyCatalog,
  getPropagationRules,
  resolveAutoTarget,
  resolveTargetStats,
  type RaidDifficulty,
} from '../../domain/multiTarget'
import type { BattleEnv, EffectLedgerEntry, Formation, SchedulingDiagnostic, StudentRuntimeState } from '../model/types'
import { StudentState } from '../model/types'
import type { ActiveEffect, PendingEffect } from './effectRuntime'
import { estimateDamage, resolveCombatStat, snapshotDamageStats } from './damageEstimation'
import { isOilCrabEnv, resolveOilCrabState } from './oilCrabRuntime'

const AA_BOSS_DB = bossesJson as unknown as Record<string, BossData>

type AaPhase = 'enter' | 'attack_windup' | 'attack_follow' | 'delay' | 'reload'

interface AaSlotState {
  slotIndex: number
  studentId: number
  phase: AaPhase
  phaseEndFrame: number
  ammoRemaining: number
  shotIndex: number
  wasBusy: boolean
  shotFollowFrames: number
  shotDelayFrames: number
  shotStart: number
  shotHit: number
  shotForm: boolean
  shotAmmoBefore: number
  shotAmmoAfter: number
  ignoreDelayEffectId: number
  ignoreDelayUsed: number
  attackNumber: number
  reloadEnhancedReady: boolean
  lastBlockedKey?: string
}

export interface AttackCompletion {
  slot: number
  start: number
  hit: number
  ammoBefore: number
  ammoAfter: number
  form: boolean
}

export interface AttackHit {
  slot: number
  attackNumber: number
  form: boolean
}

function selectNormalBranch(student: Student, attackerBuffs: Record<string, number>): NormalAttack | null {
  const base = student.Skills?.N
  if (!base?.Frames) return null
  if (attackerBuffs.$FormChange && base.FormChange?.Frames) return base.FormChange
  return base
}

function scaleDuration(frames: number, speedMod: number): number {
  if (!(frames > 0)) return 0
  return Math.max(1, Math.ceil(frames * speedMod))
}

function matchesNormalCondition(
  condition: unknown,
  studentId: number,
  slotIndex: number,
  formation: Formation,
  active: readonly ActiveEffect[],
): boolean {
  if (!condition || typeof condition !== 'object') return true
  const cond = condition as Record<string, unknown>
  if (cond.Type === 'SkillLevel') {
    const param = String(cond.Parameter ?? '')
    const level = param === 'Ex'
      ? (formation.skillLevels?.[slotIndex] ?? 5)
      : param === 'Public'
        ? (formation.publicSkillLevels?.[slotIndex] ?? 10)
        : (formation.passiveSkillLevels?.[slotIndex] ?? 10)
    const range = Array.isArray(cond.Value) ? cond.Value : []
    const min = Number(range[0] ?? 1)
    const max = Number(range[1] ?? min)
    return level >= min && level <= max
  }
  if (cond.Type === 'Special') {
    const param = String(cond.Parameter ?? '')
    const operand = String(cond.Operand ?? 'Equal')
    const match = active.findLast(a => a.targetId === studentId && a.effect.Type === 'Special' && a.key === param)
    const hasValue = match != null && (match.effect.Value != null || match.effect.Scale != null)
    const exists = match != null && (!hasValue || match.amount > 0)
    const foundAmount = match?.amount
    if (operand === 'Exists') return exists === Boolean(cond.Value)
    if (operand === 'Equal') return (foundAmount ?? 0) === Number(cond.Value)
    if (operand === 'NotEqual') return (foundAmount ?? 0) !== Number(cond.Value)
  }
  return false
}

export class NormalAttackDamageTracker {
  readonly ledger: EffectLedgerEntry[] = []
  private readonly states: AaSlotState[] = []
  private readonly students: Map<number, Student>
  private readonly formation: Formation
  private readonly env: BattleEnv
  private readonly active: readonly ActiveEffect[]
  private readonly preBattleByStudent?: ReadonlyMap<number, PreBattleStudentStats>
  private readonly diagnostics?: SchedulingDiagnostic[]
  private enhancedBullet: boolean
  private reloadEnhanced: boolean

  constructor(input: {
    students: Map<number, Student>
    formation: Formation
    env: BattleEnv
    active: readonly ActiveEffect[]
    castCounts?: ReadonlyMap<string, number>
    preBattleByStudent?: ReadonlyMap<number, PreBattleStudentStats>
    diagnostics?: SchedulingDiagnostic[]
    enhancedBullet?: boolean
    reloadEnhanced?: boolean
  }) {
    this.students = input.students
    this.formation = input.formation
    this.env = input.env
    this.active = input.active
    this.preBattleByStudent = input.preBattleByStudent
    this.diagnostics = input.diagnostics
    this.enhancedBullet = input.enhancedBullet === true
    this.reloadEnhanced = input.reloadEnhanced === true

    for (let slotIndex = 0; slotIndex < input.formation.slots.length; slotIndex++) {
      const studentId = input.formation.slots[slotIndex]
      if (studentId == null) continue
      const student = input.students.get(studentId)
      if (!student || student.SquadType !== 'Main' || !student.Skills?.N?.Frames) continue
      const ammoCost = Math.max(1, student.AmmoCost || 1)
      const ammo = Math.max(ammoCost, student.Ammo || ammoCost)
      this.states.push({
        slotIndex,
        studentId,
        phase: 'enter',
        phaseEndFrame: -1,
        ammoRemaining: ammo,
        shotIndex: 0,
        wasBusy: true,
        shotFollowFrames: 0,
        shotDelayFrames: 0,
        shotStart: 0,
        shotHit: 0,
        shotForm: false,
        shotAmmoBefore: ammo,
        shotAmmoAfter: ammo,
        ignoreDelayEffectId: -1,
        ignoreDelayUsed: 0,
        attackNumber: 0,
        reloadEnhancedReady: false,
      })
    }
  }

  setEnhancedBullet(enabled: boolean): void {
    this.enhancedBullet = enabled
  }

  setReloadEnhanced(enabled: boolean): void {
    this.reloadEnhanced = enabled
    if (!enabled) {
      for (const aa of this.states) aa.reloadEnhancedReady = false
    }
  }

  // Complete an uninterrupted shot before same-frame casts. A windup or follow
  // interrupted on an earlier frame has already returned to the enter phase.
  complete(frame: number, emit: (shot: AttackCompletion) => void): void {
    for (const aa of this.states) {
      if (aa.phase !== 'attack_follow' || aa.phaseEndFrame !== frame) continue
      emit({ slot: aa.slotIndex, start: aa.shotStart, hit: aa.shotHit,
        ammoBefore: aa.shotAmmoBefore,
        ammoAfter: aa.shotAmmoAfter, form: aa.shotForm })
    }
  }

  changeAmmo(slot: number, amount: 'refill' | 'empty' | number): number | undefined {
    const aa = this.states.find(s => s.slotIndex === slot)
    if (!aa) return
    const student = this.students.get(aa.studentId)!
    if (amount === 'refill') {
      aa.ammoRemaining = Math.max(student.AmmoCost, resolveCombatStat([student.Ammo, 0, 1, 0], 'AmmoCount', snapshotDamageStats(this.active, student.Id)))
      aa.shotIndex = 0
      if (aa.studentId === 10099 && this.reloadEnhanced) aa.reloadEnhancedReady = true
    } else aa.ammoRemaining = amount === 'empty' ? 0 : Math.max(0, aa.ammoRemaining - amount)
    return aa.ammoRemaining
  }

  advance(
    frame: number,
    runtimes: Map<number, StudentRuntimeState>,
    onReload?: (slot: number, duration: number) => void,
    onHit?: (hit: AttackHit) => void,
  ): void {
    for (const aa of this.states) {
      const runtime = runtimes.get(aa.slotIndex)
      const student = this.students.get(aa.studentId)
      if (!runtime || !student) continue
      this.stepStudent(aa, student, runtime, frame, onReload, onHit)
    }
  }

  private stepStudent(
    aa: AaSlotState,
    student: Student,
    runtime: StudentRuntimeState,
    frame: number,
    onReload?: (slot: number, duration: number) => void,
    onHit?: (hit: AttackHit) => void,
  ): void {
    const isBusy = runtime.currentState !== StudentState.IDLE
    if (isBusy) {
      if (!aa.wasBusy) {
        aa.wasBusy = true
        aa.phase = 'enter'
        aa.phaseEndFrame = -1
      }
      return
    }

    let attackerBuffs: Record<string, number> | null = null
    const getAttackerBuffs = () => {
      if (!attackerBuffs) {
        attackerBuffs = snapshotDamageStats(this.active, student.Id)
        if ((runtime.specialStacks.Buff_FormConversion ?? 0) > 0) attackerBuffs.$FormChange = 1
      }
      return attackerBuffs
    }

    if (aa.wasBusy) {
      const branch = selectNormalBranch(student, getAttackerBuffs())
      if (!branch) return
      aa.wasBusy = false
      aa.phase = 'enter'
      aa.phaseEndFrame = frame + Math.max(0, branch.Frames.AttackEnterDuration || 0)
    }

    const ammoCost = Math.max(1, student.AmmoCost || 1)

    for (let guard = 0; guard < 8 && frame >= aa.phaseEndFrame; guard++) {
      const buffs = getAttackerBuffs()
      const branch = selectNormalBranch(student, buffs)
      if (!branch) break
      const frames = branch.Frames
      const drumSpeedBonus = isOilCrabEnv(this.env) && resolveOilCrabState(this.env, frame, 'AA', student.Id).drumBuff ? OIL_CRAB_DRUM_ASPD_BUFF_COEFF : 0
      const speedBuffs = drumSpeedBonus
        ? { ...buffs, AttackSpeed_Coefficient: (buffs.AttackSpeed_Coefficient ?? 0) + drumSpeedBonus }
        : buffs
      const attackSpeed = Math.min(30000, Math.max(2000, resolveCombatStat([10000, 0, 1, 0], 'AttackSpeed', speedBuffs)))
      const speedMod = branch.FixedFrameRate || (student.Id === 10136 && buffs.$FormChange) ? 1 : 10000 / attackSpeed
      const maxAmmo = Math.max(ammoCost, resolveCombatStat([Math.max(ammoCost, student.Ammo || ammoCost), 0, 1, 0], 'AmmoCount', buffs))

      if (aa.phase === 'reload') {
        const enterDur = Math.max(0, frames.AttackEnterDuration || 0)
        aa.phase = 'enter'
        aa.phaseEndFrame = frame + enterDur
        if (enterDur > 0) break
        continue
      }

      if (aa.phase !== 'attack_windup' && aa.ammoRemaining < ammoCost) {
        aa.ammoRemaining = maxAmmo
        aa.shotIndex = 0
        if (student.Id === 10099 && this.reloadEnhanced) aa.reloadEnhancedReady = true
        aa.phase = 'reload'
        aa.phaseEndFrame = frame + Math.max(1, scaleDuration(frames.AttackReloadDuration, speedMod))
        onReload?.(aa.slotIndex, aa.phaseEndFrame - frame)
        break
      }
      if (aa.phase === 'enter' || aa.phase === 'delay') {
        const startDur = scaleDuration(frames.AttackStartDuration, speedMod)
        const ingDur = scaleDuration(frames.AttackIngDuration, speedMod)
        const endDur = scaleDuration(frames.AttackEndDuration, speedMod)
        const delayDur = scaleDuration(frames.AttackBurstRoundOverDelay, speedMod)
        aa.shotFollowFrames = ingDur + endDur
        aa.shotDelayFrames = delayDur
        aa.phase = 'attack_windup'
        aa.shotStart = frame
        aa.phaseEndFrame = frame + startDur
        if (startDur > 0) break
        continue
      }

      if (aa.phase === 'attack_windup') {
        const ammoBefore = aa.ammoRemaining
        aa.ammoRemaining = Math.max(0, aa.ammoRemaining - ammoCost)
        if (student.Id === 10130 && buffs.$FormChange
          && this.active.some(a => a.targetId === student.Id && a.sourceId === student.Id && a.skillRef.kind === 'extra_passive')) {
          aa.ammoRemaining = Math.min(maxAmmo, aa.ammoRemaining + ammoCost)
        }
        aa.shotAmmoBefore = ammoBefore
        aa.shotAmmoAfter = aa.ammoRemaining
        aa.shotIndex++
        aa.attackNumber++
        const useReloadEnhanced = student.Id === 10099 && aa.reloadEnhancedReady && this.reloadEnhanced
        if (useReloadEnhanced) aa.reloadEnhancedReady = false
        this.recordNormalAttackHit(aa, student, branch, buffs, frame, useReloadEnhanced)
        aa.shotHit = frame
        aa.shotForm = !!buffs.$FormChange
        onHit?.({ slot: aa.slotIndex, attackNumber: aa.attackNumber, form: aa.shotForm })
        const followFrames = Math.max(1, aa.shotFollowFrames)
        if (!aa.shotFollowFrames) aa.shotDelayFrames = Math.max(0, aa.shotDelayFrames - 1)
        aa.phase = 'attack_follow'
        aa.phaseEndFrame = frame + followFrames
        if (followFrames > 0) break
        continue
      }

      if (aa.phase === 'attack_follow') {
        let delayFrames = aa.shotDelayFrames
        const ignoreEffect = this.active.findLast(a =>
          a.targetId === student.Id && a.effect.Type === 'Buff' && a.effect.Stat === 'IgnoreDelayCount_Base' && a.amount > 0)
        if (!ignoreEffect) {
          aa.ignoreDelayEffectId = -1
          aa.ignoreDelayUsed = 0
        } else {
          if (aa.ignoreDelayEffectId !== ignoreEffect.id) {
            aa.ignoreDelayEffectId = ignoreEffect.id
            aa.ignoreDelayUsed = 0
          }
          const limit = Math.floor(ignoreEffect.amount * ignoreEffect.stacks)
          if (aa.ignoreDelayUsed < limit) {
            aa.ignoreDelayUsed++
            delayFrames = 0
          }
        }
        aa.phase = 'delay'
        aa.phaseEndFrame = frame + delayFrames
        if (delayFrames > 0) break
      }
    }
  }

  private recordNormalAttackHit(
    aa: AaSlotState,
    student: Student,
    branch: NormalAttack,
    attackerBuffs: Record<string, number>,
    frame: number,
    useReloadEnhanced = false,
  ): void {
    const config = this.env.damage
    if (!config?.enabled) return
    const enhanced = (this.enhancedBullet && student.Id === 10075 && aa.attackNumber % 3 === 0)
      || useReloadEnhanced
    const effects = enhanced ? student.Skills.EP.Effects : branch.Effects ?? []
    if (effects.length === 0) return

    const crab = isOilCrabEnv(this.env) ? resolveOilCrabState(this.env, frame, 'AA', student.Id) : undefined
    if (crab?.blocked) {
      const blockedKey = `${crab.part}:${crab.blocked}`
      if (aa.lastBlockedKey !== blockedKey) {
        aa.lastBlockedKey = blockedKey
        this.diagnostics?.push({
          studentId: student.Id,
          frame,
          code: 'OIL_CRAB_TARGET_BLOCKED',
          path: `${student.Id}:normal_attack`,
          message: crab.blocked,
        })
      }
      this.ledger.push({
        frame,
        issuerId: student.Id,
        targetId: -1,
        crabPart: crab.part,
        skillRef: { kind: enhanced ? 'extra_passive' : 'public' },
        sourceKind: 'normal_attack',
        effectType: 'Damage',
        effectIndex: 0,
        value: 0,
        hits: 1,
        detail: `AA#${aa.shotIndex}:blocked:${crab.blocked}`,
        damage: { status: 'unsupported', reasons: [crab.blocked] },
      })
      return
    }
    aa.lastBlockedKey = undefined

    // 通用多目标普攻自动解析：待指定时仍推进普攻/弹药/换弹与次数型 NS，仅将伤害标为待核不入确定总伤
    let resolvedAaTargetId: string | undefined
    let resolvedAaTargetName: string | undefined
    let resolvedAaSharedPoolId: string | undefined
    let resolvedAaRole: EffectLedgerEntry['targetContributionRole'] | undefined
    let resolvedAaPhaseIndex: number | undefined
    let aaTargetStatsOverride: ReturnType<typeof resolveTargetStats>['stats'] | undefined
    let aaTransferTargetId: string | undefined
    let aaTransferRatio = 0
    let aaPendingReason: string | undefined
    let aaCastId: string | undefined

    if (
      !crab &&
      this.env.bossId > 0 &&
      getBossDifficultyCatalog(this.env.bossId, this.env.difficulty)
    ) {
      const mt = this.env.multiTarget
      const castId = `aa_${student.Id}_f${frame}`
      aaCastId = castId
      const perCastOverride = mt?.perCastOverrides.find((ov) => ov.castId === castId)
      const autoRes = resolveAutoTarget({
        bossId: this.env.bossId,
        difficulty: this.env.difficulty as RaidDifficulty,
        frame,
        startingPhaseIndex: mt?.startingPhaseIndex ?? this.env.damage?.bossPhaseIndex ?? 0,
        phaseTransitions: mt?.phaseTransitions ?? [],
        studentId: student.Id,
        action: 'AA',
        interaction: 'attack',
        condition: 'free',
        phaseDefaultFocus: mt?.phaseDefaultFocus,
        studentPhaseDefaultFocus: mt?.studentPhaseDefaultFocus,
        autoTargetSwitches: mt?.autoTargetSwitches,
        perCastOverride,
        castId,
      })
      resolvedAaPhaseIndex = autoRes.phaseIndex
      if (autoRes.status === 'pending_selection') {
        aaPendingReason = autoRes.reason
      } else {
        resolvedAaTargetId = autoRes.targetId
        const entry = findTargetInPhase(this.env.bossId, this.env.difficulty, autoRes.phaseIndex, autoRes.targetId)
        const bossData = AA_BOSS_DB[String(this.env.bossId)] ?? Object.values(AA_BOSS_DB).find((b) => b.Id === this.env.bossId) ?? null
        if (entry) {
          resolvedAaTargetName = entry.name
          resolvedAaSharedPoolId = entry.sharedHpPoolId
          resolvedAaRole = entry.sharedHpPoolId
            ? 'shared_hp_pool'
            : entry.isPrimary
              ? 'boss_body'
              : 'non_body'
          const statRes = resolveTargetStats(entry, bossData, this.env.difficulty)
          if (statRes.status === 'complete') {
            aaTargetStatsOverride = statRes.stats
          } else {
            aaPendingReason = `缺少目标面板字段：${statRes.missingFields.join('、')}`
          }
          const transfer = getPropagationRules(this.env.bossId, this.env.difficulty, autoRes.phaseIndex).find(
            (r) => r.category === 'damage_transfer' && r.status === 'confirmed' && r.sourceTargetId === entry.id,
          )
          if (transfer) {
            aaTransferTargetId = transfer.receiverTargetId
            aaTransferRatio = transfer.ratio ?? 1
          }
        }
      }
    }

    const aaEntityKey =
      resolvedAaTargetId && resolvedAaPhaseIndex !== undefined
        ? buildPhaseEntityKey(this.env.bossId, resolvedAaPhaseIndex, resolvedAaTargetId)
        : undefined
    const enemyBuffs = snapshotDamageStats(this.active, -1, crab?.part, aaEntityKey)
    const preBattle = this.preBattleByStudent?.get(student.Id)
    const level = enhanced ? this.formation.passiveSkillLevels?.[aa.slotIndex] ?? 10
      : this.formation.skillLevels?.[aa.slotIndex] ?? 5

    for (let effectIndex = 0; effectIndex < effects.length; effectIndex++) {
      const effect: NormalAttackEffect = effects[effectIndex]
      if (!effect || effect.Type !== 'Damage') continue
      if (!matchesNormalCondition(effect.Condition, student.Id, aa.slotIndex, this.formation, this.active)) {
        continue
      }
      const scaleRow = effect.Scale
      const scale = Array.isArray(scaleRow) && scaleRow.length > 0
        ? scaleRow[Math.min(Math.max(level - 1, 0), scaleRow.length - 1)]
        : 10000
      const pending: PendingEffect = {
        frame,
        issuerId: student.Id,
        skillRef: { kind: enhanced ? 'extra_passive' : 'public' },
        effectIndex,
        targetIds: [-1],
        skillLevel: level,
        valueRow: 0,
        effect: { ...effect, ApplyFrame: 0, Condition: undefined },
      }
      const damage = aaPendingReason
        ? { status: 'unsupported' as const, reasons: [aaPendingReason] }
        : estimateDamage({
            student,
            env: this.env,
            config,
            pending,
            scale,
            attackerBuffs,
            enemyBuffs,
            preBattle,
            isNormalAttack: true,
            crab,
            ...(aaTargetStatsOverride ? { targetStatsOverride: aaTargetStatsOverride } : {}),
          })
      const transferredExpected =
        aaTransferTargetId && damage.status === 'estimated'
          ? damage.expected * aaTransferRatio
          : undefined
      this.ledger.push({
        ...(aaCastId ? { castId: aaCastId } : {}),
        frame,
        issuerId: student.Id,
        targetId: -1,
        ...(crab ? { crabPart: crab.part } : {}),
        ...(resolvedAaTargetId ? { targetCatalogId: resolvedAaTargetId } : {}),
        ...(resolvedAaTargetName ? { targetCatalogName: resolvedAaTargetName } : {}),
        ...(resolvedAaSharedPoolId ? { sharedHpPoolId: resolvedAaSharedPoolId } : {}),
        ...(resolvedAaRole ? { targetContributionRole: resolvedAaRole } : {}),
        ...(resolvedAaPhaseIndex !== undefined ? { lockedPhaseIndex: resolvedAaPhaseIndex } : {}),
        ...(aaTransferTargetId ? { transferredToTargetId: aaTransferTargetId } : {}),
        ...(transferredExpected !== undefined ? { transferredExpected } : {}),
        ...(aaPendingReason ? { damageIncompleteReason: aaPendingReason } : {}),
        skillRef: pending.skillRef,
        sourceKind: 'normal_attack',
        effectType: 'Damage',
        effectIndex,
        value: scale,
        hits: effect.Hits?.length ?? 1,
        detail: `AA#${aa.shotIndex}`,
        damage,
      })
    }
  }
}
