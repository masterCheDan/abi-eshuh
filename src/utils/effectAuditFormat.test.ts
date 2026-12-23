import { describe, expect, it } from 'vitest'
import { formatAuditFrame, formatAuditSummary, formatStatChange, resolveAuditTargets } from './effectAuditFormat'
import type { Student } from '../types/student'

describe('effectAuditFormat', () => {
  it('formats coefficient and flat stats into readable localized text', () => {
    expect(formatStatChange('AttackPower_Coefficient', 2318, 'zh')).toBe('攻击力 +23.18%')
    expect(formatStatChange('DefensePower_Coefficient', -2033, 'zh')).toBe('防御力 -20.33%')
    expect(formatStatChange('EnhanceExplosionRate_Base', 2954, 'zh')).toBe('爆发克制加成 +29.54%')
    expect(formatStatChange('RegenCost_Base', 684, 'zh')).toBe('回费速度 +684')
    expect(formatStatChange('CriticalDamageRate_Coefficient', 7286.4, 'en')).toBe('Crit DMG +72.86%')
  })

  it('summarizes buff, cost modifier, and damage audit records cleanly', () => {
    expect(formatAuditSummary({
      frame: 95,
      issuerId: 10045,
      targetIds: [10045],
      skillRef: { kind: 'ex' },
      effectIndex: 0,
      effectType: 'Buff',
      action: 'applied',
      stat: 'AttackPower_Coefficient',
      value: 3800,
    }, 'zh')).toBe('攻击力 +38%')

    expect(formatAuditSummary({
      frame: 0,
      issuerId: 20027,
      targetIds: [10000],
      skillRef: { kind: 'public' },
      effectIndex: 1,
      effectType: 'CostChange',
      action: 'applied',
      value: -1,
      valueType: 'BaseAmount',
      uses: 1,
    }, 'zh')).toBe('EX -1 Cost (1次)')

    expect(formatAuditFrame(95)).toBe('0:03 F05')
  })

  it('resolves student, boss, and summon targets without exposing raw IDs', () => {
    const mockGet = (id: number) => (id === 10045 ? ({ Id: 10045, Name: '星野（泳装）', Icon: '10045' } as Student) : undefined)
    expect(resolveAuditTargets([10045, -1, 'summon-spawn-40015-0'], mockGet, 'Boss', '召唤物')).toEqual([
      { key: '10045', label: '星野（泳装）', icon: '10045' },
      { key: 'boss', label: 'Boss', isBoss: true },
      { key: 'summon-spawn-40015-0', label: '召唤物 #40015-0' },
    ])
  })
})
