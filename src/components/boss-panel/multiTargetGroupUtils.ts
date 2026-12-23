import type { SkillEffect } from '../../types/student'
import type { CrabPart } from '../../domain/oilCrab'
import {
  findTargetInPhase,
  type SkillInteractionKind,
  type TargetFaction,
  type TargetGroupEntry,
} from '../../domain/multiTarget'

export function inferSkillInteraction(effects: readonly SkillEffect[] | undefined): SkillInteractionKind {
  if (!effects || effects.length === 0) return 'attack'
  const types = new Set(effects.map((e) => e.Type))
  if (types.has('Damage') || types.has('DamageDebuff')) return 'attack'
  if (types.has('Heal') || types.has('Regen')) return 'heal'
  if (types.has('Shield')) return 'shield'
  if (types.has('CrowdControl') || types.has('Knockback')) return 'cc'
  if (types.has('Buff')) {
    const hasEnemyDebuff = effects.some((e) => {
      if (e.Type !== 'Buff') return false
      const t = e.Target
      return typeof t === 'string' ? t === 'Enemy' : Array.isArray(t) && t.includes('Enemy')
    })
    return hasEnemyDebuff ? 'attack' : 'buff'
  }
  return 'attack'
}

export function factionsForInteraction(interaction: SkillInteractionKind): readonly TargetFaction[] {
  if (interaction === 'heal' || interaction === 'shield' || interaction === 'buff') {
    return ['ally', 'device']
  }
  return ['enemy', 'device']
}

export function oilCrabTargetIdToPart(targetId: string): CrabPart | undefined {
  if (targetId === 'oilcrab_belly_p1' || targetId === 'oilcrab_belly_p2') return 'belly'
  if (targetId === 'oilcrab_left_claw') return 'left'
  if (targetId === 'oilcrab_right_claw') return 'right'
  if (targetId === 'oilcrab_ship') return 'ship'
  if (targetId === 'oilcrab_steel_claw') return 'steel'
  return undefined
}

export function formatTargetGroupsSummary(
  bossId: number,
  difficulty: number,
  phaseIndex: number,
  groups: readonly TargetGroupEntry[] | undefined,
): string {
  if (!groups || groups.length === 0) return ''
  return groups
    .map((g) => {
      const entry = findTargetInPhase(bossId, difficulty, phaseIndex, g.targetId)
      const label = entry?.name ?? g.targetId
      return g.count !== undefined ? `${label}×${g.count}` : label
    })
    .join(' → ')
}
