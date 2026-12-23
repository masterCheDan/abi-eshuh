/** Shared runtime/coverage gate for NS automation. No description parsing. */
const GROUP_TARGETS = {
  self_buff: 'Self',
  enemy_debuff: 'Enemy',
  ex_target_buff: 'AllyMain',
  staged_self_buff: 'Self',
  ex_action: 'Any',
}
const object = value => value != null && typeof value === 'object' && !Array.isArray(value)
const positiveInteger = value => Number.isInteger(value) && value > 0

// These rules depend on battle events outside the interval/attack-count catalog.
const eventTriggers = {
  10004: { kind: 'ammo', threshold: 0 },
  10134: { kind: 'ammo', threshold: 0 },
  10154: { kind: 'ammo', threshold: 0 },
  16008: { kind: 'ammo', threshold: 3 },
  16020: { kind: 'ammo', threshold: 0, formOnly: true },
  10136: { kind: 'attack_count', count: 4, formOnly: true },
  10073: { kind: 'ex_count', scope: 'other_allies', count: 6, phase: 'started', regularOnly: true },
  10117: { kind: 'ex_count', scope: 'other_allies', count: 6, phase: 'started', regularOnly: true, cooldownSeconds: 20 },
  20047: { kind: 'summon_age', frames: 720 },
  10058: { kind: 'effect_event', effect: 'regen_end' },
  10140: { kind: 'effect_event', effect: 'shield_end' },
  10135: { kind: 'effect_event', effect: 'amplifier_end' },
  10130: { kind: 'effect_event', effect: 'form_end' },
  20052: { kind: 'effect_event', effect: 'slow_applied' },
  20058: { kind: 'effect_event', effect: 'dispel', cooldownSeconds: 8 },
}

function groupIsValid(group) {
  return object(group) && ['scheduler.interval', 'scheduler.action'].includes(group.handler) && group.status === 'partial'
    && ['id', 'strategy', 'limitations'].every(key => typeof group[key] === 'string' && group[key].trim())
}

function durationsAreValid(rule, effects) {
  if (rule.durationByLevel === undefined) return true
  if (!object(rule.durationByLevel) || !Object.keys(rule.durationByLevel).length) return false
  return Object.entries(rule.durationByLevel).every(([index, values]) =>
    /^(0|[1-9]\d*)$/.test(index) && effects?.[Number(index)]?.Type === 'Buff'
    && Array.isArray(values) && values.length === 10 && values.every(positiveInteger)
    && values[9] === effects[Number(index)].Duration)
}

export function inspectNsScheduling(student, gearLevel, catalog, version = catalog.nsScheduling.version) {
  const path = gearLevel > 0 && student.Skills.G ? 'G' : 'P'
  const skillRef = { kind: path === 'G' ? 'gear_public' : 'public' }
  const skill = student.Skills[path]
  const reasons = []
  const manualReason = catalog.nsScheduling?.manualOnly?.[student.Id]?.[path]
  const reviewed = catalog.nsScheduling?.skills?.[student.Id]?.[path]
  const trigger = reviewed?.trigger ?? catalog.ns?.[student.Id] ?? (version >= 2 ? eventTriggers[student.Id] : undefined)

  if ((reviewed?.minVersion ?? 1) > version) reasons.push('该技能需要调度规则 v2；请重新选择自动模式升级方案')
  if (trigger?.kind === 'attack_count' || trigger?.kind === 'ammo') {
    const frames = student.Skills.N?.Frames
    if (version < 2 || student.SquadType !== 'Main' || !positiveInteger(student.Ammo)
      || !positiveInteger(student.AmmoCost) || student.AmmoCost > student.Ammo
      || !frames || !catalog.actions?.requiredFrames?.every(key => Number.isInteger(frames[key]) && frames[key] >= 0)
      || frames.AttackStartDuration + frames.AttackIngDuration + frames.AttackEndDuration <= 0) {
      reasons.push('缺少可执行的前锋普攻帧数、弹药或调度版本')
    }
    if (trigger.kind === 'attack_count' && !positiveInteger(trigger.count)) reasons.push('普攻次数必须为正整数')
    if (student.Id === 10056) reasons.push('随机礼物分支需要手动确认')
  }
  if (!skill || !trigger) reasons.push('缺少匹配的触发规则')
  if (trigger?.kind === 'interval' && !catalog.skills?.[student.Id]?.[path]?.includes('ns.interval')) reasons.push('缺少匹配的周期触发规则')

  if (trigger?.kind === 'ex_count') {
    const validCooldown = trigger.cooldownSeconds === undefined || (Number.isFinite(trigger.cooldownSeconds) && trigger.cooldownSeconds > 0)
    if (!positiveInteger(trigger.count) || !['started', 'completed'].includes(trigger.phase)
      || !['self', 'other_allies'].includes(trigger.scope) || typeof trigger.regularOnly !== 'boolean' || !validCooldown
      || Object.keys(trigger).some(key => !['kind', 'count', 'phase', 'scope', 'regularOnly', 'cooldownSeconds'].includes(key))) {
      reasons.push('EX 次数触发配置无效')
    }
  }
  if (trigger && !['interval', 'attack_count', 'ex_count', 'ammo', 'summon_age', 'effect_event'].includes(trigger.kind)) reasons.push('未支持的触发类型')

  const periodFrames = (trigger?.seconds ?? 0) * 30
  if (trigger?.kind === 'interval' && (!Number.isInteger(periodFrames) || periodFrames <= 0)) reasons.push('周期帧数必须为正整数')
  const cooldownFrames = trigger?.cooldownSeconds ? Math.round(trigger.cooldownSeconds * 30) : undefined

  if (skill && !Number.isInteger(skill.Duration) || (skill && skill.Duration <= 0)) {
    reasons.push('技能动作时长缺少明确正整数帧数据')
  }

  // v1 preserves strict legacy whitelist; v2 opens all valid interval, ex_count and event-triggered NS.
  if (version < 2) {
    if (manualReason) reasons.push(manualReason)
    if (!reviewed) reasons.push('该学生当前 NS 尚无经过逐技能审查的自动执行登记')
  }

  if (skill && reviewed) {
    const group = catalog.nsScheduling?.groups?.[reviewed.group]
    const target = GROUP_TARGETS[reviewed.group]
    if (!target || !groupIsValid(group)) reasons.push('缺少有效的通用技能分类规则')
    if (typeof reviewed.scope !== 'string' || !reviewed.scope.trim()) reasons.push('缺少该技能的执行范围说明')
    if (Object.keys(reviewed).some(key => !['group', 'stats', 'scope', 'durationByLevel', 'trigger', 'minVersion', 'maxCasts'].includes(key))) reasons.push('技能登记包含未支持的配置')
    if (reviewed.minVersion !== undefined && reviewed.minVersion !== 2) reasons.push('技能登记的最低版本无效')
    const staged = reviewed.group === 'staged_self_buff'
    const linked = reviewed.group === 'ex_target_buff' || reviewed.group === 'ex_action'
    if ((staged || linked) && reviewed.minVersion !== 2) reasons.push('新增触发规则必须声明最低版本 v2')
    if (group?.handler !== (linked ? 'scheduler.action' : 'scheduler.interval')) reasons.push('触发类型与执行处理器不匹配')
    if (!linked && trigger?.kind !== 'interval') reasons.push('当前分类只接受已审查的周期触发')
    if (staged && (student.Id !== 10043 || !['P', 'G'].includes(path) || reviewed.maxCasts !== 3 || trigger?.kind !== 'interval')) reasons.push('次数递进规则必须与已实现的三次生命周期匹配')
    if (!staged && reviewed.maxCasts !== undefined) reasons.push('未审查的次数上限')
    if (reviewed.group === 'ex_target_buff' && (trigger?.kind !== 'ex_count' || trigger.scope !== 'self' || trigger.count !== 1 || trigger.phase !== 'started' || !trigger.regularOnly)) reasons.push('EX 目标继承规则不匹配')
    if (!durationsAreValid(reviewed, skill.Effects)) reasons.push('按等级持续时间配置无效')
    if (version < 2) {
      const allowedSkillFields = ['Name', 'Desc', 'Parameters', 'Duration', 'Range', 'Radius', 'Icon', 'TargetCount', 'Effects']
      if (Object.keys(skill).some(key => !allowedSkillFields.includes(key))) reasons.push('技能包含未审查的分支或额外字段，需要重新登记')
      const allowedFields = ['Type', 'Stat', 'Target', 'TargetCount', 'Value', 'Channel', 'Duration', 'ApplyFrame', ...(staged ? ['StackLabel'] : [])]
      if (!Array.isArray(reviewed.stats) || !reviewed.stats.length
        || !Array.isArray(skill.Effects) || skill.Effects.length !== reviewed.stats.length || skill.Effects.some((effect, index) => {
          if (!effect || typeof effect !== 'object') return true
          const targets = Array.isArray(effect.Target) ? effect.Target : [effect.Target]
          return effect.Type !== 'Buff' || effect.Stat !== reviewed.stats[index]
            || !catalog.policies?.stats?.[effect.Stat] || Object.keys(effect).some(key => !allowedFields.includes(key))
            || targets.length !== 1 || targets[0] !== target
            || !Number.isInteger(effect.ApplyFrame) || effect.ApplyFrame < 0 || effect.ApplyFrame > skill.Duration
            || (staged ? effect.Duration !== undefined : !positiveInteger(effect.Duration))
            || !Number.isInteger(effect.Channel) || effect.Channel < 0 || !Array.isArray(effect.Value) || effect.Value.length !== (staged ? 3 : 1)
            || effect.Value.some(row => !Array.isArray(row) || row.length !== 10
              || row.some(value => !Number.isFinite(value) || (!staged && (target === 'Enemy' ? value > 0 : value < 0))))
        })) reasons.push('效果结构超出该技能分类的执行范围，需要重新登记')
    }
  }

  return {
    eligible: reasons.length === 0,
    skillRef,
    periodFrames: periodFrames > 0 ? periodFrames : undefined,
    cooldownFrames,
    trigger,
    maxCasts: reviewed?.maxCasts,
    inheritExTarget: reviewed?.group === 'ex_target_buff',
    firstFrame: version >= 2 && [10146, 13014, 26017].includes(student.Id) ? 0 : undefined,
    friendMarker: version >= 2 && student.Id === 20060,
    allMain: [10073, 10117, 20058].includes(student.Id),
    selfOnly: student.Id === 10090,
    reasons,
  }
}

export function checkNsSchedulingRegistration(data, catalog) {
  const errors = [], entries = []
  const config = catalog.nsScheduling
  const issue = (path, message) => errors.push({ path: 'nsScheduling.' + path, message })
  if (config?.version !== 2) issue('version', 'Unsupported NS scheduler version')
  const policy = config?.policies?.cast_reset
  const expected = { clock: 'cast_start', busy: 'wait_idle', controlled: 'wait_clear', overdue: 'coalesce', failure: 'reject_cycle' }
  if (Object.keys(config?.policies ?? {}).some(key => key !== 'cast_reset')) issue('policies', 'Unknown scheduler policy')
  for (const [key, value] of Object.entries(expected)) if (policy?.[key] !== value) issue('policies.cast_reset.' + key, 'Unsupported scheduling behavior')
  for (const [key, group] of Object.entries(config?.groups ?? {})) {
    if (!Object.hasOwn(GROUP_TARGETS, key) || !groupIsValid(group)) issue('groups.' + key, 'Invalid group policy or missing limitations')
  }
  for (const key of Object.keys(GROUP_TARGETS)) if (!config?.groups?.[key]) issue('groups.' + key, 'Missing group policy')
  for (const [id, paths] of Object.entries(config?.skills ?? {})) {
    for (const [path, rule] of Object.entries(paths)) {
      const location = 'skills.' + id + '.' + path
      if (!['P', 'G'].includes(path) || !data[id]?.Skills?.[path]) { issue(location, 'Invalid student/skill reference'); continue }
      if (config.manualOnly?.[id]?.[path]) issue(location, 'Automatic/manual registration conflict')
      if (typeof rule?.scope !== 'string' || !rule.scope.trim()) issue(location, 'Missing reviewed scope')
      const result = inspectNsScheduling(data[id], path === 'G' ? 1 : 0, catalog)
      if (!result.eligible) issue(location, result.reasons.join('; '))
      else {
        entries.push({ path: id + ':' + path + '.scheduler', ruleId: policy?.id, status: policy?.status, strategy: rule.scope, limitations: policy?.limitations })
        const group = config.groups[rule.group]
        entries.push({ path: id + ':' + path + '.scheduler.group', ruleId: group.id, status: group.status, strategy: group.strategy, limitations: group.limitations })
      }
    }
  }
  for (const [id, paths] of Object.entries(config?.manualOnly ?? {})) {
    for (const [path, reason] of Object.entries(paths)) {
      if (!['P', 'G'].includes(path) || !data[id]?.Skills?.[path]) issue('manualOnly.' + id + '.' + path, 'Invalid student/skill reference')
      if (typeof reason !== 'string' || !reason.trim()) issue('manualOnly.' + id + '.' + path, 'Missing manual limitation')
    }
  }
  return { errors, entries }
}
