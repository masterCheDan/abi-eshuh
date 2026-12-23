# NS / SS 确定性自动触发说明（调度规则 v2）

本文档说明当前引擎中 **自动 NS（`NsScheduler`）** 与 **确定性自动 SS（`SsScheduler` 及 `10075` / `10099` 普攻替换）** 的实际覆盖范围、不变量与边界限制。

## 一、自动 NS 执行路径（`NsScheduler`）

- **周期触发（`interval`）**：按实际施放开始帧重置周期；忙碌或受控时等待，等待期间合并为单个待施放触发，不积累补发。部分开场立即施放的周期技能（如 `10146`、`13014`、`26017`）在 `v2` 支持 `F0` 首放。
- **EX 次数／阶段触发（`ex_count`）**：只消费 `ActionSystem` 已接受的动作证据；失败输入、复制卡执行、特殊 EX 不计入常规 EX 计数，严格区分 `started` 与 `completed` 阶段，并支持可选冷却与单目标继承（如 `20054` 日鞠（临战））。
- **普攻次数与弹药阈值触发（`attack_count` / `ammo`）**：由 `NormalAttackDamageTracker` 按前锋真实 `Skills.N.Frames`、`AttackSpeed`、`Ammo` 与 `AmmoCost` 推进，并在未中断完成帧通过 `ActionSystem.completeAttack` 产出完成事件，支持普攻计数（含 `10136` 形态内计数）与余弹阈值（`10004`、`10134`、`10154`、`16008`、`16020`）。
- **其他确定性事件触发**：支持召唤物存续帧（`20047` `summon_age`）、效果事件（`10058` 急救持续回复结束、`10140` 战术盾结束、`10135` 增幅装置结束、`10130` 未强化全自动射击结束、`20052` 减速累计、`20058` 驱散累计）以及 `20060` 好友标记周期；施放时按当前实时状态选择已验证的分支（如 `10043:P` / `10043:G` 三阶段递增且第 3 次后停止、`10070` 按敌方减益数选分支、`10059` 每第 3 次追加段等）。其中 `10130`（昴）在 EX 实际进入全自动射击 10 秒后，未强化结束触发 NS 获得 1 层 `CH0309_Public`；满 3 层后下次 EX 形态实际生效时自动消耗 3 层、施加 10 秒暴伤与强化必暴状态，且该强化轮结束不再触发 NS 给层，重施刷新形态不触发旧形态结束 NS。

自动 NS 记录来源动作 ID、触发帧、目标快照、等待区间与实际施放帧，并走与手动技能一致的原子校验和效果生命周期。若槽位已存在手动 NS 事实，自动 NS 不会覆盖；自动 NS 被中断后暂停该学生后续自动编排，已生效效果保持独立。

## 二、确定性自动 SS 覆盖范围（`SsScheduler` & `enhanced_bullet` / `reload_enhanced_bullet`）

除开场被动（`PS` / `WP` 专二起 / 开场 `EP`）、EX 联动自身 Buff（`selfExBuffEpIds`）与牌库计数槽（如 `10074` 水位计）走独立路径外，`src/domain/rules/ssSchedulingRules.ts` 与 `src/engine/system/SsScheduler.ts` 自动结算以下确定性 SS（被动效果不占用施法者动作状态，也不在 `actionLogs` 中生成 `SS` 动作）：

- **EX / NS 动作联动**：`start_ex`、`during_ex`、`during_form`（`10130` 昴全自动射击形态期间提升攻击、按 `IgnoreDelayCount_Base` 忽略普攻间隔并返还普攻弹药，随形态实际生效／结束或重施替换同步起止）、`after_ex`、`delayed_ex`、`third_ex`、`ex_target`、`ex_hit`、`aid`、`battery`、`summoned_allies`、`ex_or_ns`、`start_ns`、`after_ns`、`third_ns`、`ally_ex`、`dealer_ex`、`ally_cost`、`ns_buff`、`fury`、`confusion`。
- **周期与充能**：`periodic`（`10020`、`10151`）、`charged_interval`（`10083`）、`ex_gauge`（`10102`）。
- **普攻与换弹**：`attack_count`（`10090`、`10109`、`16017`）与 `after_reload`（`13003`）按普攻未中断完成帧（`endFrame`）结算；`reload` / `during_reload` 按换弹开始与持续期结算；`form_attack`（`10044`）、`attack`（`10084`）、`boss_attack`（`10033`）、`armor_attack`（`10061`、`16019`）在普攻命中帧（`attack_windup` 扣弹出伤帧）或技能命中时结算。
- **受控与受治疗反应**：`controlled`（`10040`、`10114`）、`uncontrolled`（`10012`）、`healed`（`10108`）。
- **敌方减益／群控状态条件追击**：
  - `debuff_attack`（`10019` 梓、`10024` 白子（骑行）、`10051` 歌原（应援团）、`10128` 冬）：自身普通攻击**命中帧**（`attack_windup` 扣弹出伤帧，后摇被打断不漏追击）或攻击技能对敌方（`-1`）造成 `Damage` 时，若该帧敌方存在任意有效减益状态，则追加 1 次 `EP` 伤害；减益过期后停止触发。
  - `debuff_count_attack`（`10041` 美咲）：自身普通攻击**命中帧**或攻击技能对敌方造成 `Damage` 时，按该帧敌方有效减益数量（1／2／3／4／≥5）选择唯一对应分支（`Group 0..4`）施加 1 次 `EP` 追加伤害；0 减益不触发，随减益到期自动降档或失效。
  - `cc_attack`（`13005` 佳代子、`16003` 铃美）：自身普通攻击**命中帧**或攻击技能对敌方造成 `Damage` 时，仅当该帧敌方存在有效 `CrowdControl` 状态时追加 1 次 `EP` 伤害；普通减益不触发，群控按真实持续时间（含 `students.min.json` 中存放在 `Scale` 的毫秒时长，如 `13005` EX 5.1s、`16003` EX 3–5 级 3.6s/4.1s 与 1–2 级 0ms 不施加）到期后失效。
  - `poison_attack`（`10103` 玛利娜（旗袍））：遵循 `RestrictSkillType: ["Normal"]`，仅在自身普通攻击**命中帧**且该帧敌方持有有效 `<d:Poison>` 持续伤害状态时追加 1 次 `EP` 伤害，EX/NS 伤害或非中毒减益不触发，中毒过期失效。
- **每第 3 次普攻替换（`enhanced_bullet`）**：`10075` 芽瑠在 `NormalAttackDamageTracker` 中将每第 3 次普通攻击原地替换为 `EP` 强化子弹（按实际 SS 等级倍率、单条 `normalAttackLedger` 条目且 `skillRef.kind === 'extra_passive'`，不重复出伤，也不改变 `actionLogs`）。
- **换弹后下一次普攻替换（`reload_enhanced_bullet`）**：`10099` 星野（临战）开场 `F0` 仅施加 `EP.Effects[0]` 攻击增益与防御无视（`[1,9]` 级 60% / `10` 级 85%），不触发开场追击伤害，也不预装填强化弹；仅在实际自然换弹或 EX／NS 即时换弹后，在 `NormalAttackDamageTracker` 中将下一次普通攻击原地唯一替换为 `EP.Effects[1]`（按实际 SS 等级倍率与防御无视、单条 `normalAttackLedger` 条目且 `skillRef.kind === 'extra_passive'`，不重复出伤，也不改变 `actionLogs`）。同时 `SkillValidator` 与 `EffectScheduler` 对 `SkillLevel` 的 `Parameter: "ExtraPassive"` 按真实 SS 等级求值，确保 `10099` 的 EX／NS／N 仅执行当前 SS 等级对应的唯一分支。

### 敌方有效状态判定与过期规则

- **敌方减益计数（`enemyDebuffCount`）** 统计目标为 `-1` 的当前存活状态：负向属性 `Buff`（含寒冷增伤 `ChillDamagedIncrease_Coefficient > 0`）、`CrowdControl`、`ConcentratedTarget`（读取真实 `Scale` 毫秒时长）以及存活中的 `DamageDebuff`（如中毒／烧伤／寒冷／感电等）。
- **敌方群控判定（`enemyControlled`）** 仅检查目标为 `-1` 的存活 `CrowdControl`。
- 每帧 `EffectExecutor.advance(frame)` 在同帧意图结算、普攻命中回调与被动效果观测之前清理 `expiresAt <= frame` 的状态，确保到期帧不会再触发条件追击；普攻次数型 NS / SS 仍按未中断完成帧（`endFrame`）计数，条件／中毒／形态／攻击追击型 SS 按 `attack_windup` 命中帧判定且每发至多触发一次。

### 核心不变量

- **防递归与防重复追击**：`SsScheduler.observeEffects` 忽略 `extra_passive` 产生的审计且自动 SS 不绑定 `actionId`，被动追加伤害不会自我递归；`onAttack` 按来源动作 `actionId` 去重，同一技能动作内含多段或多条 `Damage` 效果时不会重复追击；多分支技能（如 `10041`）单次只派发唯一分支。
- **尊重手动覆盖**：若已接受的意图列表包含该学生的手动 `SS_TRIGGER`（或 `skillRef.kind === 'extra_passive'`），系统跳过该学生的自动 SS（包括 `10075` 的第 3 次普攻替换与 `10099` 的换弹后普攻替换），且不影响其他槽位；被校验拒绝的非法意图不会关闭自动 SS。
- **伤害开关不影响排轴**：无论 `env.damage?.enabled` 开启或关闭，依赖普攻／换弹的自动 NS 与自动 SS 均独立启用攻击推进，输出的 `actionLogs`、`actionEvents`、`effectAudit` 与 `effectLedger`（不含可选 `damage` 估算字段）完全一致；`10075` 与 `10099` 仅在开启伤害估算时向 `normalAttackLedger` 输出替换后的普攻伤害。

## 三、版本、回放与边界限制

- **版本与回放**：分享码 v5 保存 `ruleVersion` 和逐槽位 NS 模式，不把派生 NS/SS 保存为手动输入。v1 导入保留旧版严格白名单；v2 默认关闭自动 NS，仅在用户显式启用时按规则生效。
- **明确不自动化的边界**：
  - 含随机概率的触发与分支（如 `10021`、`10023`、`10057`、`10089`、`10101`、`10133`、`13000`、`13001`、`13002`、`16006` 的概率被动，以及 `10009`、`10056`、`13002` 的概率／随机 NS）不自动触发，仍需手动确认。
  - 依赖外部或未建模战场状态的条款不猜测触发，包括：敌方体型（`Size`）、掩体状态（`Cover`）、敌方护盾（`<b:Shield>`）、敌我当前血量比例／损血倍率（含 `10005`、`10020`、`10037`、`10131`、`10132`、`13007`、`13009`、`16004` 的血量阈值 NS）、击杀敌方事件（`10013`、`10115`、`10116`、`10151`、`13003`）、站位距离、暴击次数累计（`10050`、`20044`、`20050`），以及缺少可靠标记或结构化资源依据的技能（如 `10007` 漆弹标记、`10099` 星野（临战）NS「自身快速装填弹药耗尽时」在 `students.min.json` 中无快速装填弹药容量／消耗／与 EX·NS 即时换弹交互的结构化字段、`20051` 召唤物 `CH0326_Public` 5 层叠层来源未结构化）。
  - 敌方按单一目标占位（`-1`）建模，不模拟多敌方目标、范围几何命中或走位位移耗时。
