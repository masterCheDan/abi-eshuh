/**
 * 油桶蟹（Boss 14）时间轴可视化与按部位伤害/无效目标汇总（纯 TS，零 React 依赖）
 */

import { crabState, OIL_CRAB_PART_ARMOR, type CrabConfig, type CrabPart } from '../../domain/oilCrab'
import type { SupportedLocale } from '../../i18n'
import type { EffectLedgerEntry } from '../../engine/model/types'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { formatFramesToTime, type RenderedSpecialState } from './bossMechanicsModel'

export type OilCrabStateResult = ReturnType<typeof crabState>
export type OilCrabStateEvaluator = typeof crabState

export interface OilCrabTimelineMarker {
  id: string
  frame: number
  kind: 'break' | 'target' | 'drum'
  shortLabel: string
  tooltip: string
  accentColor: string
}

export interface OilCrabTimelineVisuals {
  windowStates: RenderedSpecialState[]
  markers: OilCrabTimelineMarker[]
}

const CRAB_PART_ORDER: ReadonlyArray<CrabPart> = ['belly', 'left', 'right', 'ship', 'steel']

export function buildOilCrabTimelineVisuals(
  config: CrabConfig | null | undefined,
  totalFrames: number,
  locale: SupportedLocale,
  studentNames?: ReadonlyMap<number, string>,
): OilCrabTimelineVisuals {
  if (!config || totalFrames <= 0) {
    return { windowStates: [], markers: [] }
  }

  const copy = getOilCrabI18n(locale)
  const windowStates: RenderedSpecialState[] = []
  const markers: OilCrabTimelineMarker[] = []

  // 1) 左螯 / 右螯 / 钢铁蟹螯 / 起重机虚弱窗口 → 机制条纹带
  ;(config.windows ?? []).forEach((win, idx) => {
    if (win.end <= 0 || win.start >= totalFrames || win.end <= win.start) return
    const startFrame = Math.max(0, Math.round(win.start))
    const endFrame = Math.min(totalFrames, Math.round(win.end))
    if (endFrame <= startFrame) return

    const stateKind = win.kind === 'groggy' ? 'groggy' : 'vulnerable'
    windowStates.push({
      id: `oilcrab-win-${win.kind}-${idx}-${win.start}`,
      kind: stateKind,
      label: copy.windowKinds[win.kind],
      startFrame,
      endFrame,
      originalStartFrame: win.start,
      originalEndFrame: win.end,
      clippedLeft: startFrame > win.start,
      clippedRight: endFrame < win.end,
      source: 'manual',
    })
  })

  // 2) 左螯 / 右螯 / 损坏的船体破坏时刻
  const breakParts: ReadonlyArray<'left' | 'right' | 'ship'> = ['left', 'right', 'ship']
  for (const part of breakParts) {
    const frame = config.broken?.[part]
    if (frame == null || frame < 0 || frame > totalFrames) continue
    const partColor = OIL_CRAB_PART_ARMOR[part] === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
    markers.push({
      id: `oilcrab-break-${part}-${frame}`,
      frame,
      kind: 'break',
      shortLabel: `${copy.timeline.breakPrefix}:${copy.partsShort[part]}`,
      tooltip: `${copy.breakParts[part]} @ ${formatFramesToTime(frame)} (${frame}F)`,
      accentColor: partColor,
    })
  }

  // 3) 目标切换点
  ;(config.targets ?? []).forEach((rule, idx) => {
    if (rule.frame < 0 || rule.frame > totalFrames) return
    const studentLabel = rule.studentId ? (studentNames?.get(rule.studentId) ?? `#${rule.studentId}`) : copy.targetsSection.allStudents
    const actionLabel = copy.actions[rule.action]
    const partArmor = OIL_CRAB_PART_ARMOR[rule.part] === 'Unarmed' ? 'var(--type-blue)' : 'var(--type-red)'
    markers.push({
      id: `oilcrab-target-${idx}-${rule.frame}`,
      frame: rule.frame,
      kind: 'target',
      shortLabel: `${copy.timeline.targetPrefix}${copy.partsShort[rule.part]}${rule.action === 'all' ? '' : `(${rule.action})`}`,
      tooltip: `${copy.parts[rule.part]} · ${actionLabel} · ${studentLabel} @ ${formatFramesToTime(rule.frame)} (${rule.frame}F)`,
      accentColor: partArmor,
    })
  })

  // 4) 油桶移除层数变更点
  ;(config.drums ?? []).forEach((entry, idx) => {
    if (entry.frame < 0 || entry.frame > totalFrames) return
    markers.push({
      id: `oilcrab-drum-${idx}-${entry.frame}`,
      frame: entry.frame,
      kind: 'drum',
      shortLabel: `${copy.timeline.drumPrefix}×${entry.stacks}`,
      tooltip: `${copy.drumsSection.stackBadge(entry.stacks)} @ ${formatFramesToTime(entry.frame)} (${entry.frame}F)`,
      accentColor: 'var(--warn)',
    })
  })

  markers.sort((a, b) => a.frame - b.frame || a.kind.localeCompare(b.kind))
  return { windowStates, markers }
}

export function ledgerEntryToCrabAction(entry: EffectLedgerEntry): 'EX' | 'NS' | 'AA' {
  if (entry.sourceKind === 'normal_attack') return 'AA'
  if (entry.skillRef.kind === 'ex' || entry.skillRef.kind === 'extra_ex') return 'EX'
  return 'NS'
}

export interface OilCrabPartDamageSummary {
  part: CrabPart
  armor: 'Unarmed' | 'LightArmor'
  expected: number
  normal: number
  critical: number
  count: number
  share: number
}

export interface OilCrabBlockedEntry {
  entry: EffectLedgerEntry
  action: 'EX' | 'NS' | 'AA'
  part: CrabPart
  phase: 1 | 2
  reason: string
}

export interface OilCrabDamageSummary {
  byPart: OilCrabPartDamageSummary[]
  totalExpected: number
  blockedEntries: OilCrabBlockedEntry[]
  entryStates: Map<EffectLedgerEntry, OilCrabStateResult>
}

export function summarizeOilCrabDamage(
  entries: readonly EffectLedgerEntry[],
  config: CrabConfig,
  difficulty: number,
  stateEvaluator: OilCrabStateEvaluator = crabState,
): OilCrabDamageSummary {
  const partMap = new Map<CrabPart, OilCrabPartDamageSummary>()
  for (const part of CRAB_PART_ORDER) {
    partMap.set(part, {
      part,
      armor: OIL_CRAB_PART_ARMOR[part],
      expected: 0,
      normal: 0,
      critical: 0,
      count: 0,
      share: 0,
    })
  }

  const blockedEntries: OilCrabBlockedEntry[] = []
  const entryStates = new Map<EffectLedgerEntry, OilCrabStateResult>()
  let totalExpected = 0

  for (const entry of entries) {
    if (entry.targetId !== -1 || !['Damage', 'DamageDebuff'].includes(entry.effectType)) continue
    const action = ledgerEntryToCrabAction(entry)
    const explicitPart = (entry as EffectLedgerEntry & { crabPart?: CrabPart }).crabPart
    const effectiveConfig: CrabConfig = explicitPart !== undefined
      ? { ...config, targets: [{ frame: entry.frame, part: explicitPart, action: 'all' }] }
      : config
    const state = stateEvaluator(effectiveConfig, difficulty, entry.frame, action, entry.issuerId)
    entryStates.set(entry, state)

    const resolvedPart = explicitPart ?? state.part
    if (state.blocked) {
      blockedEntries.push({
        entry,
        action,
        part: resolvedPart,
        phase: state.phase,
        reason: state.blocked,
      })
      continue
    }

    if (entry.damage?.status === 'estimated') {
      const bucket = partMap.get(resolvedPart)!
      bucket.armor = OIL_CRAB_PART_ARMOR[resolvedPart]
      bucket.expected += entry.damage.expected
      bucket.normal += entry.damage.normal
      bucket.critical += entry.damage.critical
      bucket.count += 1
      totalExpected += entry.damage.expected
    }
  }

  const byPart = CRAB_PART_ORDER
    .map((part) => {
      const bucket = partMap.get(part)!
      return {
        ...bucket,
        share: totalExpected > 0 ? (bucket.expected / totalExpected) * 100 : 0,
      }
    })
    .filter((item) => item.count > 0)

  return {
    byPart,
    totalExpected,
    blockedEntries,
    entryStates,
  }
}
