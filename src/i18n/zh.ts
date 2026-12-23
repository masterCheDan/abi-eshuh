import type { School } from '../types/student'

export interface LanguagePack {
  app: {
    title: string
  }
  boss: {
    title: string
    boss_label: string
    terrain: string
    difficulty: string
    armor: string
    grand_assault_hint: string
    default_armor: string
    duration: string
    none: string
  }
  boss_track: {
    label: string
  }
  squad: {
    title: string
    normal: string
    total_assault: string
    front: string
    back: string
    front_label: string
    back_label: string
    select_front: string
    select_back: string
    search_placeholder_front: string
    search_placeholder_back: string
    search_placeholder: string
    no_results: string
    added: string
  }
  skill: {
    title: string
    empty: string
    cost: string
    anim_frames: string
    apply_frames: string
    permanent: string
    add: string
    no_skill: string
    collapse: string
    expand: string
    start_frame: string
    frame: string
    target: string
    target_self: string
    target_none: string
    extra_skills: string
    ns_auto: string
    ns_manual: string
    ns_mode: string
    ns_mode_manual: string
    ns_mode_auto: string
    ns_after_ex: string
    ns_ex_action: string
    ns_select_target_hint: string
    ns_max_casts: string
    ns_upgrade: string
    ns_interval: string
    ns_unavailable: string
    ns_paused: string
    ns_existing_events: string
    ns_manual_help: string
    ss_passive: string
    drag: string
    terrain_adapt: string
    time_conflict: string
    cost_insufficient: string
    cost_overload: string
    form_change: string
    parent_triggered: string
    gear_title: string
    gear_none: string
  }
  timeline: {
    zoom_in: string
    zoom_out: string
    student_legend: string
    students_count: string
    events_count: string
    phase_legend: string
    title: string
    empty_hint: string
    zoom_hint: string
    scroll_zoom_hint: string
    scroll_pan_hint: string
    problems: string
    valid: string
    export: string
    export_natural: string
    export_cost: string
    export_share: string
    export_copy: string
    export_download: string
    export_copied: string
    import_title: string
    import_placeholder: string
    import_btn: string
  }
  event_log: {
    title: string
    empty: string
    col_time: string
    col_frame: string
    col_sec_frame: string
    col_caster: string
    col_target: string
    target_boss: string
    self: string
    time_frame_tpl: string
  }
  sim_error: {
    panel_title: string
    cost_exceeded: string
    out_of_window: string
    cooldown: string
    invalid_target: string
    cost_exceeded_msg: string
    out_of_window_msg: string
  }
  search: {
    found: string
    list_all: string
    available: string
    showing: string
    filter_school: string
    filter_bullet: string
    filter_armor: string
    filter_weapon: string
  }
  card_order: {
    title: string
    enabled: string
    disabled: string
    empty_hint: string
    free: string
    result: string
    hand: string
    draw_pile: string
    pinned: string
    copied: string
  }
  terrain: {
    Street: string
    Outdoor: string
    Indoor: string
  }
  armor: {
    LightArmor: string
    HeavyArmor: string
    Unarmed: string
    ElasticArmor: string
    CompositeArmor: string
  }
  role: {
    DamageDealer: string
    Healer: string
    Supporter: string
    Tanker: string
    Vehicle: string
  }
  bullet: {
    Explosion: string
    Pierce: string
    Mystic: string
    Sonic: string
  }
  school: Record<School, string>
  /** 难度名（索引 0-7），各语言相同 */
  difficulty: readonly string[]
  workspace: {
    tab_setup: string
    tab_skills: string
    tab_log: string
    tab_audit: string
    toggle_left: string
    toggle_right: string
    clear_timeline: string
    clear_confirm: string
    filter_all: string
    expand_all: string
    collapse_all: string
    layer_attack: string
    layer_buff: string
    layer_trigger: string
    collapse_lanes: string
    expand_lanes: string
    include_auto_ns: string
    theme_light: string
    theme_dark: string
    theme_auto: string
    imported_duration: string
    restore_duration: string
  }
  audit: {
    title: string
    empty: string
    filter_all: string
    filter_buff: string
    filter_cost: string
    filter_auto_ns: string
    action_applied: string
    action_expired: string
    action_replaced: string
    action_consumed: string
    action_dispelled: string
    action_rejected: string
    action_scheduled: string
    action_used: string
    auto_ns_due: string
    auto_ns_cast: string
    auto_ns_waiting: string
    auto_ns_rejected: string
    wait_control: string
    wait_action: string
    summon_prefix: string
  }
}

export const zh: LanguagePack = {
  app: {
    title: 'Abi-Eshuh — 碧蓝档案战术排轴工具',
  },
  boss: {
    title: '目标配置',
    boss_label: '目标敌人',
    terrain: '战场地形',
    difficulty: '难度等级',
    armor: '防御装甲',
    grand_assault_hint: '（可手动覆盖）',
    default_armor: '默认装甲',
    duration: '战斗时长',
    none: '未指定 Boss',
  },
  boss_track: {
    label: '敌方状态',
  },
  squad: {
    title: '编队配置',
    normal: '4 + 2',
    total_assault: '6 + 4',
    front: 'STRIKER',
    back: 'SPECIAL',
    front_label: 'STRIKER {n}',
    back_label: 'SPECIAL {n}',
    select_front: '选择 STRIKER — {label}',
    select_back: '选择 SPECIAL — {label}',
    search_placeholder_front: '按名称或学院检索 STRIKER',
    search_placeholder_back: '按名称或学院检索 SPECIAL',
    search_placeholder: '按学生名称、学院或定位检索',
    no_results: '无匹配结果',
    added: '已编入',
  },
  skill: {
    title: '技能录入',
    empty: '未配置出战学生，请先在「编队与环境」中添加角色',
    cost: 'COST {cost}',
    anim_frames: '动作 {n} 帧',
    apply_frames: '生效延迟 {n} 帧',
    permanent: '常驻',
    add: '+ 添加',
    no_skill: '无',
    collapse: '收起',
    expand: '全部',
    start_frame: '起始帧',
    frame: '帧',
    target: '作用目标',
    target_self: '自身',
    target_none: '未指定',
    extra_skills: '派生 / 形态切换技能',
    ns_auto: '{n} 帧 · 自动调度',
    ns_manual: '{n} 帧 · 手动录入',
    ns_mode: '调度模式',
    ns_mode_manual: '手动',
    ns_mode_auto: '自动',
    ns_after_ex: '常规 EX 施放后自动触发（继承单体前锋目标，空闲时执行）',
    ns_ex_action: '满足 EX 触发条件时自动执行',
    ns_select_target_hint: '需指定自动 NS 作用目标；未指定前不触发',
    ns_max_casts: '上限 {n} 次',
    ns_upgrade: '当前方案沿用旧版调度规则；重新选择「自动」即可启用新版规则',
    ns_interval: '每 {n} 秒自动执行',
    ns_unavailable: '自动调度限制说明',
    ns_paused: '自动调度未就绪 · 查看说明',
    ns_existing_events: '时间轴中存在该角色的手动 NS 事件，移除后方可切换至自动调度。',
    ns_manual_help: '该技能依赖未确定的外部条件或攻击计数，请手动录入触发帧。',
    ss_passive: '被动生效 · 常驻',
    drag: '⠿ 拖入时间轴',
    terrain_adapt: '{terrain}适性',
    time_conflict: '动作冲突',
    cost_insufficient: 'COST 不足',
    cost_overload: '透支施放',
    form_change: '形态切换',
    parent_triggered: '由前置技能联动触发，无需手动添加',
    gear_title: '爱用品档位',
    gear_none: '未装备',
  },
  timeline: {
    zoom_in: '放大',
    zoom_out: '缩小',
    student_legend: '角色图例',
    students_count: '名出战角色',
    events_count: '项手动事件',
    phase_legend: '色块：动作持续区间 · 竖线：效果生效帧',
    title: '时间轴',
    empty_hint: '从左侧技能面板添加或拖入事件',
    zoom_hint: 'Ctrl + 滚轮缩放',
    scroll_zoom_hint: '滚轮模式：缩放（点击切换为平移）',
    scroll_pan_hint: '滚轮模式：平移（点击切换为缩放）',
    problems: '{n} 项冲突',
    valid: '校验通过',
    export: '导出方案',
    export_natural: '文本轴（按时间）',
    export_cost: '文本轴（按费用）',
    export_share: '方案分享码',
    export_copy: '复制',
    export_download: '下载文本',
    export_copied: '已复制',
    import_title: '导入方案',
    import_placeholder: '粘贴方案分享码',
    import_btn: '确认导入',
  },
  event_log: {
    title: '序列概览',
    empty: '当前时间轴无技能事件',
    col_time: '时间',
    col_frame: '总帧',
    col_sec_frame: '秒内帧',
    col_caster: '施放角色',
    col_target: '目标',
    target_boss: '敌方目标',
    self: '自身',
    time_frame_tpl: '{m}:{ss} ({f}F)',
  },
  sim_error: {
    panel_title: '校验诊断',
    cost_exceeded: 'COST 不足',
    out_of_window: '牌序冲突',
    cooldown: '冷却冲突',
    invalid_target: '目标无效',
    cost_exceeded_msg: 'F{frame}：可用 COST 不足',
    out_of_window_msg: '当前技能不在手牌窗口内，请调整施放顺序或起始牌序',
  },
  search: {
    found: '匹配 {n} 名学生',
    list_all: '全部学生',
    available: '可编入 ({n})',
    showing: '显示 {shown} / {total}',
    filter_school: '所属学院',
    filter_bullet: '攻击属性',
    filter_armor: '防御装甲',
    filter_weapon: '武器类型',
  },
  card_order: {
    title: '起始牌序',
    enabled: '指定起始牌序',
    disabled: '自动推断牌序',
    empty_hint: '未设置起始牌序，点击下方待分配角色按顺序加入牌库。',
    free: '待分配',
    result: '终态牌面快照',
    hand: '当前手牌',
    draw_pile: '抽牌队列',
    pinned: '固定',
    copied: '复制',
  },
  terrain: {
    Street: '市街战',
    Outdoor: '户外战',
    Indoor: '室内战',
  },
  armor: {
    LightArmor: '轻装甲',
    HeavyArmor: '重装甲',
    Unarmed: '特殊装甲',
    ElasticArmor: '弹力装甲',
    CompositeArmor: '复合装甲',
  },
  role: {
    DamageDealer: '输出',
    Healer: '治疗',
    Supporter: '辅助',
    Tanker: '坦克',
    Vehicle: '载具',
  },
  bullet: {
    Explosion: '爆发',
    Pierce: '贯穿',
    Mystic: '神秘',
    Sonic: '振动',
  },
  school: {
    Abydos: '阿拜多斯',
    Arius: '阿里乌斯',
    ETC: '其他',
    Gehenna: '格黑娜',
    Highlander: '海兰德',
    Hyakkiyako: '百鬼夜行',
    Millennium: '千年',
    RedWinter: '红冬',
    SRT: 'SRT',
    Sakugawa: '其他',
    Shanhaijing: '山海经',
    Tokiwadai: '其他',
    Trinity: '三一',
    Valkyrie: '瓦尔基里',
    WildHunt: '狂猎',
  },
  difficulty: ['Normal', 'Hard', 'VeryHard', 'Hardcore', 'Extreme', 'Insane', 'Torment', 'Lunatic'],
  workspace: {
    tab_setup: '编队与环境',
    tab_skills: '技能录入',
    tab_log: '序列概览',
    tab_audit: '效果明细',
    toggle_left: '显示/隐藏配置栏',
    toggle_right: '显示/隐藏检查栏',
    clear_timeline: '清空事件',
    clear_confirm: '确认清空时间轴上的全部手动录入事件？',
    filter_all: '全部',
    expand_all: '展开全部',
    collapse_all: '折叠全部',
    layer_attack: '动作轨',
    layer_buff: '增益轨',
    layer_trigger: '触发轨',
    collapse_lanes: '折叠子轨',
    expand_lanes: '展开子轨',
    include_auto_ns: '含自动 NS',
    theme_light: '浅色模式',
    theme_dark: '深色模式',
    theme_auto: '跟随系统',
    imported_duration: '当前使用导入方案时长：{frames} 帧',
    restore_duration: '恢复默认战斗时长',
  },
  audit: {
    title: '效果明细',
    empty: '当前无已生效的技能效果记录',
    filter_all: '全部',
    filter_buff: '属性修正',
    filter_cost: '费用/牌序',
    filter_auto_ns: '自动 NS',
    action_applied: '生效',
    action_expired: '结束',
    action_replaced: '覆盖',
    action_consumed: '消耗',
    action_dispelled: '驱散',
    action_rejected: '未生效',
    action_scheduled: '排入',
    action_used: '扣次',
    auto_ns_due: '就绪',
    auto_ns_cast: '施放',
    auto_ns_waiting: '等待空闲',
    auto_ns_rejected: '未通过',
    wait_control: '受控等待',
    wait_action: '动作占用',
    summon_prefix: '召唤物',
  },
} as const
