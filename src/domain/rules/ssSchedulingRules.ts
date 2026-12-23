/**
 * Only clauses with a corresponding simulation event belong here. Battle-start
 * rules, linked EX effects and card gauges have their own execution paths.
 */
const ssRules = {
  10000: 'during_ex', 10005: 'during_ex', 10037: 'during_ex', 10119: 'during_ex', 10144: 'during_ex',
  10003: 'after_ex', 10014: 'after_ex', 10022: 'after_ex', 10028: 'after_ex', 10029: 'after_ex',
  10030: 'after_ex', 10035: 'after_ex', 10038: 'after_ex', 10104: 'after_ex', 10127: 'after_ex',
  10129: 'after_ex', 13008: 'after_ex', 16001: 'after_ex',
  10025: 'delayed_ex', 16018: 'summoned_allies',
  10027: 'start_ex', 10067: 'start_ex', 10070: 'start_ex', 10095: 'start_ex',
  10107: 'start_ex', 10123: 'start_ex', 13014: 'start_ex',
  10058: 'aid', 10069: 'ex_target', 10078: 'third_ex', 10110: 'third_ex',
  10018: 'ex_or_ns', 16012: 'ex_or_ns', 10079: 'start_ns', 10092: 'third_ns',
  10052: 'after_ns', 16005: 'after_ns',
  10073: 'ally_ex', 10117: 'ally_ex', 16008: 'ally_ex', 10153: 'dealer_ex',
  10020: 'periodic', 10151: 'periodic', 10083: 'charged_interval', 10102: 'ex_gauge',
  10039: 'reload', 10049: 'reload', 10056: 'reload', 13009: 'during_reload', 13003: 'after_reload',
  10090: 'attack_count', 10109: 'attack_count', 16017: 'attack_count', 10044: 'form_attack',
  10033: 'boss_attack', 10061: 'armor_attack', 16019: 'armor_attack', 10084: 'attack',
  10019: 'debuff_attack', 10024: 'debuff_attack', 10051: 'debuff_attack', 10128: 'debuff_attack',
  10041: 'debuff_count_attack', 13005: 'cc_attack', 16003: 'cc_attack', 10103: 'poison_attack',
  10040: 'controlled', 10114: 'controlled', 10012: 'uncontrolled',
  10108: 'healed', 10076: 'ns_buff', 10080: 'confusion', 10008: 'fury', 10047: 'ex_hit',
  10015: 'battery', 10081: 'ally_cost', 16016: 'ally_cost', 10075: 'enhanced_bullet',
  10099: 'reload_enhanced_bullet',
  10137: 'during_ex',
  10130: 'during_form',
} as const

export type SsRule = typeof ssRules[keyof typeof ssRules]

export function ssSchedulingRule(studentId: number): SsRule | undefined {
  return ssRules[studentId as keyof typeof ssRules]
}

/** Shared with the NS scheduler so both skills count the same teammate EXs. */
export function allyExThreshold(studentId: number, level: number): number {
  if (studentId === 10073) return 2
  if (studentId === 10117) return level >= 10 ? 2 : level >= 7 ? 3 : 4
  return 1
}
