import { useEffect, useMemo, useState } from 'react'
import { useI18n, type SupportedLocale } from '../../i18n'
import { OIL_CRAB_BOSS_ID } from '../../domain/oilCrab'
import {
  ALL_GUIDED_ARMOR_TYPES,
  GUIDED_RANK_TIERS,
  commitGuidedSetup,
  countAssignedGuidedSlots,
  createInitialGuidedDraft,
  defaultGuidedRankTier,
  findBossById,
  isGuidedStep1Valid,
  isGuidedStep2Valid,
  isGuidedStep3Valid,
  isRankTierAllowed,
  type GuidedDraftSlot,
  type GuidedRankTierId,
  type GuidedSetupDraft,
} from '../../stores/guidedSetupFlow'
import { useBossStore } from '../../stores/useBossStore'
import { useStudentStore } from '../../stores/useStudentStore'
import { useUiStore } from '../../stores/useUiStore'
import type { BossArmorType, BossTerrain } from '../../types/boss'
import type { Student } from '../../types/student'
import { getOilCrabI18n } from '../boss-panel/oilCrabI18n'
import { IconArrowLeft, IconArrowRight, IconCheck } from '../common/Icons'
import { StudentAvatar } from '../student-panel/StudentAvatar'
import { StudentSelectDialog } from '../student-panel/StudentSelectDialog'
import { StartTopBarControls } from './StartPage'

type WizardStep = 1 | 2 | 3

const ARMOR_COLORS: Record<BossArmorType, string> = {
  LightArmor: 'var(--type-red)',
  HeavyArmor: 'var(--type-gold)',
  Unarmed: 'var(--type-blue)',
  ElasticArmor: 'var(--type-purple)',
  CompositeArmor: 'var(--type-green)',
}

const BULLET_COLORS: Record<string, string> = {
  Explosion: 'var(--type-red)',
  Pierce: 'var(--type-gold)',
  Mystic: 'var(--type-blue)',
  Sonic: 'var(--type-purple)',
}

interface WizardCopy {
  backToStart: string
  eyebrow: string
  steps: readonly [string, string, string]
  prevStep: string
  nextStep: string
  finish: string
  step1Title: string
  step1Desc: string
  normalTitle: string
  normalBadge: string
  normalDesc: string
  restrictionTitle: string
  restrictionBadge: string
  restrictionDesc: string
  step2Title: string
  step2Desc: string
  bossSection: string
  bossLoading: string
  terrainSection: string
  terrainPlaceholder: string
  armorSection: string
  armorPlaceholder: string
  step3Title: string
  step3Desc: string
  strikerGroup: string
  specialGroup: string
  pickStudent: string
  changeStudent: string
  removeStudent: string
  rankLabel: string
  gearLabel: string
  gearOptions: Record<0 | 1 | 2, string>
  noGearTooltip: string
  baseStarTooltip: (base: number) => string
  progressSummary: (main: number, support: number, remaining: number) => string
  readyHint: string
  commitFailed: string
  rankLabels: Record<GuidedRankTierId, string>
}

const WIZARD_COPY: Record<SupportedLocale, WizardCopy> = {
  zh: {
    backToStart: '返回开始页',
    eyebrow: 'GUIDED SETUP',
    steps: ['战斗类型', '战斗目标', '编队配置'],
    prevStep: '上一步',
    nextStep: '下一步',
    finish: '完成并进入工作台',
    step1Title: '选择战斗类型',
    step1Desc: '请选择本次排轴的编队规模。',
    normalTitle: '常规战斗（4 + 2）',
    normalBadge: '当前可用',
    normalDesc: '4 名 STRIKER（前锋）与 2 名 SPECIAL（支援），适用于总力战与大决战。',
    restrictionTitle: '限制解除决战（6 + 4）',
    restrictionBadge: '暂不可用',
    restrictionDesc: '6 名 STRIKER 与 4 名 SPECIAL 的大型编队模式，当前引导暂未开放。',
    step2Title: '选择战斗目标',
    step2Desc: '依次指定具体 Boss、战场场地与防御装甲类型。',
    bossSection: '目标 Boss',
    bossLoading: '正在加载 Boss 数据…',
    terrainSection: '战斗场地',
    terrainPlaceholder: '请先选择目标 Boss',
    armorSection: '护甲类型',
    armorPlaceholder: '请先选择目标 Boss',
    step3Title: '配置出战编队',
    step3Desc: '编入全部 4 名 STRIKER 与 2 名 SPECIAL，并为每名角色指定星级与爱用品档位。',
    strikerGroup: 'STRIKER · 前锋（4 人）',
    specialGroup: 'SPECIAL · 支援（2 人）',
    pickStudent: '点击选择角色',
    changeStudent: '更换',
    removeStudent: '移除',
    rankLabel: '星级',
    gearLabel: '爱用品',
    gearOptions: { 0: '无', 1: 'T1', 2: 'T2' },
    noGearTooltip: '该角色暂无爱用品',
    baseStarTooltip: (base) => `初始星级为 ${base}★，不可低于初始星级`,
    progressSummary: (main, support, remaining) =>
      remaining > 0
        ? `前锋 ${main}/4 · 支援 ${support}/2 · 还需编入 ${remaining} 名角色`
        : `前锋 ${main}/4 · 支援 ${support}/2 · 编队已就绪`,
    readyHint: '点击「完成并进入工作台」创建方案并开始排轴。',
    commitFailed: '保存方案失败，请检查当前配置后重试。',
    rankLabels: {
      star1: '1星',
      star2: '2星',
      star3: '3星',
      uw2: '专二',
      uw3: '专三',
      uw4: '专四',
    },
  },
  en: {
    backToStart: 'Back to Start',
    eyebrow: 'GUIDED SETUP',
    steps: ['Battle Mode', 'Target Boss', 'Squad Setup'],
    prevStep: 'Previous',
    nextStep: 'Next',
    finish: 'Finish & Open Workbench',
    step1Title: 'Choose Battle Mode',
    step1Desc: 'Select the squad format for this timeline plan.',
    normalTitle: 'Standard Battle (4 + 2)',
    normalBadge: 'Available',
    normalDesc: '4 Strikers and 2 Specials for Total Assault and Grand Assault.',
    restrictionTitle: 'Final Restriction (6 + 4)',
    restrictionBadge: 'Unavailable',
    restrictionDesc: '6 Strikers and 4 Specials format is not available in guided setup yet.',
    step2Title: 'Choose Battle Target',
    step2Desc: 'Select the Boss, terrain, and armor type.',
    bossSection: 'Target Boss',
    bossLoading: 'Loading Boss data…',
    terrainSection: 'Terrain',
    terrainPlaceholder: 'Select a Boss first',
    armorSection: 'Armor Type',
    armorPlaceholder: 'Select a Boss first',
    step3Title: 'Assemble Squad',
    step3Desc: 'Assign all 4 Strikers and 2 Specials, and set rank and bond gear for each.',
    strikerGroup: 'STRIKER (4)',
    specialGroup: 'SPECIAL (2)',
    pickStudent: 'Select student',
    changeStudent: 'Change',
    removeStudent: 'Remove',
    rankLabel: 'Rank',
    gearLabel: 'Gear',
    gearOptions: { 0: 'None', 1: 'T1', 2: 'T2' },
    noGearTooltip: 'No bond gear available for this student',
    baseStarTooltip: (base) => `Base rarity is ${base}★; lower tiers are unavailable`,
    progressSummary: (main, support, remaining) =>
      remaining > 0
        ? `Striker ${main}/4 · Special ${support}/2 · ${remaining} slot(s) remaining`
        : `Striker ${main}/4 · Special ${support}/2 · Squad ready`,
    readyHint: 'Click "Finish & Open Workbench" to create the plan and start editing.',
    commitFailed: 'Failed to save the plan. Please review your selections and try again.',
    rankLabels: {
      star1: '1★',
      star2: '2★',
      star3: '3★',
      uw2: 'UE2',
      uw3: 'UE3',
      uw4: 'UE4',
    },
  },
  ja: {
    backToStart: 'スタート画面へ戻る',
    eyebrow: 'GUIDED SETUP',
    steps: ['戦闘タイプ', '戦闘目標', '編成設定'],
    prevStep: '戻る',
    nextStep: '次へ',
    finish: '完了してワークスペースへ',
    step1Title: '戦闘タイプを選択',
    step1Desc: '編成規模を選択してください。',
    normalTitle: '通常戦闘（4 + 2）',
    normalBadge: '利用可能',
    normalDesc: 'STRIKER 4 名・SPECIAL 2 名の通常編成（総力戦・大決戦対応）。',
    restrictionTitle: '制約解除決戦（6 + 4）',
    restrictionBadge: '利用不可',
    restrictionDesc: 'STRIKER 6 名・SPECIAL 4 名の大型編成は現在ガイド非対応です。',
    step2Title: '戦闘目標を選択',
    step2Desc: '対象ボス・地形・装甲タイプを指定してください。',
    bossSection: '対象ボス',
    bossLoading: 'ボスデータを読み込み中…',
    terrainSection: '地形',
    terrainPlaceholder: '先に対象ボスを選択してください',
    armorSection: '装甲タイプ',
    armorPlaceholder: '先に対象ボスを選択してください',
    step3Title: '出撃部隊を編成',
    step3Desc: 'STRIKER 4 名と SPECIAL 2 名を編成し、星ランクと愛用品を指定してください。',
    strikerGroup: 'STRIKER（前衛 4 名）',
    specialGroup: 'SPECIAL（後衛 2 名）',
    pickStudent: '生徒を選択',
    changeStudent: '変更',
    removeStudent: '解除',
    rankLabel: '星・固有',
    gearLabel: '愛用品',
    gearOptions: { 0: 'なし', 1: 'T1', 2: 'T2' },
    noGearTooltip: 'この生徒には愛用品がありません',
    baseStarTooltip: (base) => `初期星は ${base}★ のため、それ以下は選択できません`,
    progressSummary: (main, support, remaining) =>
      remaining > 0
        ? `前衛 ${main}/4 · 後衛 ${support}/2 · あと ${remaining} 名必要`
        : `前衛 ${main}/4 · 後衛 ${support}/2 · 編成完了`,
    readyHint: '「完了してワークスペースへ」をクリックすると編成を作成して開始します。',
    commitFailed: '編成の保存に失敗しました。設定を確認して再試行してください。',
    rankLabels: {
      star1: '★1',
      star2: '★2',
      star3: '★3',
      uw2: '固有2',
      uw3: '固有3',
      uw4: '固有4',
    },
  },
}

export function GuidedSetupStage() {
  const { locale, t } = useI18n()
  const copy = WIZARD_COPY[locale]
  const oilCrabCopy = useMemo(() => getOilCrabI18n(locale), [locale])

  const setAppStage = useUiStore((s) => s.setAppStage)
  const bosses = useBossStore((s) => s.bosses)
  const loadBosses = useBossStore((s) => s.loadBosses)
  const students = useStudentStore((s) => s.students)

  const [step, setStep] = useState<WizardStep>(1)
  const [draft, setDraft] = useState<GuidedSetupDraft>(() => createInitialGuidedDraft())
  const [selectingSlotIndex, setSelectingSlotIndex] = useState<number | null>(null)
  const [commitError, setCommitError] = useState('')

  useEffect(() => {
    loadBosses()
  }, [loadBosses])

  const studentMap = useMemo(
    () => (students ? new Map(Object.values(students).map((s) => [s.Id, s])) : null),
    [students],
  )

  const bossList = useMemo(
    () => (bosses ? Object.values(bosses).sort((a, b) => a.Id - b.Id) : []),
    [bosses],
  )

  const selectedBoss = useMemo(
    () => findBossById(bosses, draft.bossId),
    [bosses, draft.bossId],
  )

  const isOilCrab = selectedBoss?.Id === OIL_CRAB_BOSS_ID
  const step1Valid = isGuidedStep1Valid(draft)
  const step2Valid = isGuidedStep2Valid(draft, bosses)
  const step3Valid = isGuidedStep3Valid(draft)
  const slotCounts = useMemo(() => countAssignedGuidedSlots(draft), [draft])

  const selectingSlot = selectingSlotIndex == null ? null : draft.slots[selectingSlotIndex] ?? null
  const excludedIdsForDialog = useMemo(() => {
    if (selectingSlotIndex == null) return []
    return draft.slots
      .filter((s) => s.index !== selectingSlotIndex && s.student)
      .map((s) => s.student!.Id)
  }, [draft.slots, selectingSlotIndex])

  const handleSelectBoss = (bossId: number) => {
    const boss = findBossById(bosses, bossId)
    if (!boss) return
    setCommitError('')
    setDraft((prev) => ({
      ...prev,
      bossId: boss.Id,
      terrain: boss.Terrain[0] ?? 'Street',
      armorType: boss.ArmorType,
    }))
  }

  const handleAssignStudent = (slotIndex: number, student: Student) => {
    setCommitError('')
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) => {
        if (slot.index !== slotIndex) return slot
        const keepCurrent = slot.student?.Id === student.Id
        return {
          ...slot,
          student,
          rankTier: keepCurrent && isRankTierAllowed(student.StarGrade, slot.rankTier)
            ? slot.rankTier
            : defaultGuidedRankTier(student.StarGrade),
          gearLevel: !student.HasGear ? 0 : keepCurrent ? slot.gearLevel : 0,
        }
      }),
    }))
  }

  const handleRemoveStudent = (slotIndex: number) => {
    setCommitError('')
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) =>
        slot.index === slotIndex
          ? { ...slot, student: null, rankTier: 'star3', gearLevel: 0 }
          : slot,
      ),
    }))
  }

  const handleChangeRankTier = (slotIndex: number, tierId: GuidedRankTierId) => {
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) => {
        if (slot.index !== slotIndex || !slot.student) return slot
        if (!isRankTierAllowed(slot.student.StarGrade, tierId)) return slot
        return { ...slot, rankTier: tierId }
      }),
    }))
  }

  const handleChangeGear = (slotIndex: number, gearLevel: 0 | 1 | 2) => {
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) => {
        if (slot.index !== slotIndex || !slot.student) return slot
        if (!slot.student.HasGear && gearLevel !== 0) return slot
        return { ...slot, gearLevel }
      }),
    }))
  }

  const canGoNext = step === 1 ? step1Valid : step === 2 ? step2Valid : step3Valid

  const handleNextOrFinish = () => {
    setCommitError('')
    if (step === 1 && step1Valid) {
      setStep(2)
      return
    }
    if (step === 2 && step2Valid) {
      setStep(3)
      return
    }
    if (step === 3 && step3Valid && studentMap) {
      const ok = commitGuidedSetup(draft, studentMap, bosses, locale)
      if (!ok) setCommitError(copy.commitFailed)
    }
  }

  const canJumpToStep = (target: WizardStep) => {
    if (target === 1) return true
    if (target === 2) return step1Valid
    return step1Valid && step2Valid
  }

  const renderSlotCard = (slot: GuidedDraftSlot) => {
    const student = slot.student
    if (!student) {
      return (
        <button
          key={slot.index}
          type="button"
          onClick={() => setSelectingSlotIndex(slot.index)}
          className="h-full min-h-[148px] rounded-xl border border-dashed px-4 py-5 flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
          style={{
            background: 'var(--bg-surface-alt)',
            borderColor: 'var(--border)',
            color: 'var(--text-muted)',
          }}
        >
          <span
            className="text-[11px] font-game tracking-wider"
            style={{ color: slot.slotType === 'Main' ? 'var(--type-red)' : 'var(--type-blue)' }}
          >
            {slot.label}
          </span>
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            + {copy.pickStudent}
          </span>
        </button>
      )
    }

    return (
      <div
        key={slot.index}
        className="rounded-xl border p-3.5 sm:p-4 flex flex-col gap-3 transition-colors"
        style={{
          background: 'var(--bg-surface-alt)',
          borderColor: 'var(--border)',
        }}
      >
        {/* 头部：头像 + 名称属性 + 更换/移除 */}
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => setSelectingSlotIndex(slot.index)}
            className="shrink-0 rounded-lg cursor-pointer transition-transform hover:scale-105"
            title={copy.changeStudent}
          >
            <StudentAvatar student={student} size={44} />
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {student.Name}
              </span>
              <span
                className="text-[10px] font-game shrink-0"
                style={{ color: slot.slotType === 'Main' ? 'var(--type-red)' : 'var(--type-blue)' }}
              >
                {slot.label}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[11px]">
              <span
                className="px-1.5 py-0.5 rounded font-medium"
                style={{
                  color: BULLET_COLORS[student.BulletType] ?? 'var(--text-secondary)',
                  background: `color-mix(in srgb, ${BULLET_COLORS[student.BulletType] ?? '#64748b'} 12%, transparent)`,
                }}
              >
                {t.bullet[student.BulletType] ?? student.BulletType}
              </span>
              <span
                className="px-1.5 py-0.5 rounded font-medium"
                style={{
                  color: ARMOR_COLORS[student.ArmorType as BossArmorType] ?? 'var(--text-secondary)',
                  background: `color-mix(in srgb, ${ARMOR_COLORS[student.ArmorType as BossArmorType] ?? '#64748b'} 12%, transparent)`,
                }}
              >
                {t.armor[student.ArmorType] ?? student.ArmorType}
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                · {t.role[student.TacticRole] ?? student.TacticRole}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSelectingSlotIndex(slot.index)}
              className="px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer hover:border-[var(--accent)]"
              style={{
                background: 'var(--bg-control)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              {copy.changeStudent}
            </button>
            <button
              type="button"
              onClick={() => handleRemoveStudent(slot.index)}
              aria-label={copy.removeStudent}
              title={copy.removeStudent}
              className="w-6 h-6 rounded-md border flex items-center justify-center text-xs transition-colors cursor-pointer hover:border-[var(--danger)] hover:text-[color:var(--danger)]"
              style={{
                background: 'var(--bg-control)',
                borderColor: 'var(--border)',
                color: 'var(--text-muted)',
              }}
            >
              ×
            </button>
          </div>
        </div>

        {/* 六档星级选择 */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>{copy.rankLabel}</span>
            <span className="font-mono text-[10px]">
              {student.StarGrade}★+
            </span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {GUIDED_RANK_TIERS.map((tier) => {
              const allowed = isRankTierAllowed(student.StarGrade, tier.id)
              const active = slot.rankTier === tier.id
              return (
                <button
                  key={tier.id}
                  type="button"
                  disabled={!allowed}
                  aria-pressed={active}
                  title={allowed ? copy.rankLabels[tier.id] : copy.baseStarTooltip(student.StarGrade)}
                  onClick={() => handleChangeRankTier(slot.index, tier.id)}
                  className="py-1.5 rounded-md border text-[11px] font-medium transition-colors enabled:cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'var(--bg-control)',
                    borderColor: active ? 'var(--accent)' : 'var(--border)',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {copy.rankLabels[tier.id]}
                </button>
              )
            })}
          </div>
        </div>

        {/* 爱用品选择（无 / T1 / T2） */}
        <div className="flex items-center justify-between gap-3 pt-1 border-t" style={{ borderColor: 'var(--border-light)' }}>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {copy.gearLabel}
          </span>
          <div
            className="inline-flex items-center rounded-lg border p-0.5 gap-0.5"
            style={{ background: 'var(--bg-control)', borderColor: 'var(--border)' }}
            role="group"
            aria-label={`${student.Name} ${copy.gearLabel}`}
          >
            {([0, 1, 2] as const).map((level) => {
              const disabled = level > 0 && !student.HasGear
              const active = slot.gearLevel === level
              return (
                <button
                  key={level}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  title={disabled ? copy.noGearTooltip : copy.gearOptions[level]}
                  onClick={() => handleChangeGear(slot.index, level)}
                  className="px-3 py-1 rounded-md text-[11px] font-medium transition-colors enabled:cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {copy.gearOptions[level]}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  const mainSlots = draft.slots.filter((s) => s.slotType === 'Main')
  const supportSlots = draft.slots.filter((s) => s.slotType === 'Support')

  return (
    <div
      className="relative min-h-screen flex flex-col justify-between text-[color:var(--text-primary)]"
      style={{ background: 'var(--bg-app)' }}
    >
      {/* 柔和网格背景 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 900px 480px at 50% 24%, color-mix(in srgb, var(--accent) 8%, transparent), transparent 72%), linear-gradient(to right, var(--grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px)',
          backgroundSize: '100% 100%, 56px 56px, 56px 56px',
        }}
      />

      <header className="relative z-10 px-6 sm:px-8 pt-5 sm:pt-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setAppStage('start')}
          className="ba-icon-btn"
        >
          <IconArrowLeft size={13} />
          <span>{copy.backToStart}</span>
        </button>

        <StartTopBarControls />
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 py-8">
        <div
          className="ba-panel ba-cut-panel w-full p-6 sm:p-8 flex flex-col gap-6"
          style={{ maxWidth: step === 3 ? '1020px' : '820px' }}
        >
          {/* 顶部步骤指示器 */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b" style={{ borderColor: 'var(--border)' }}>
            <div className="ba-eyebrow">{copy.eyebrow}</div>

            <nav aria-label="Setup steps" className="flex items-center gap-2 sm:gap-3 flex-wrap">
              {([1, 2, 3] as const).map((idx) => {
                const current = step === idx
                const done = idx < step || (idx === 1 && step1Valid && step > 1) || (idx === 2 && step2Valid && step > 2)
                const allowed = canJumpToStep(idx)
                return (
                  <div key={idx} className="flex items-center gap-2 sm:gap-3">
                    <button
                      type="button"
                      disabled={!allowed}
                      onClick={() => allowed && setStep(idx)}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors enabled:cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      style={{
                        background: current ? 'var(--accent-soft)' : done ? 'var(--ok-soft)' : 'var(--bg-control)',
                        borderColor: current ? 'var(--accent)' : done ? 'var(--ok)' : 'var(--border)',
                        color: current ? 'var(--accent)' : done ? 'var(--ok)' : 'var(--text-secondary)',
                      }}
                    >
                      <span
                        className="w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{
                          background: current ? 'var(--accent)' : done ? 'var(--ok)' : 'var(--border)',
                          color: current || done ? '#fff' : 'var(--text-primary)',
                        }}
                      >
                        {done && !current ? <IconCheck size={10} /> : idx}
                      </span>
                      <span>{copy.steps[idx - 1]}</span>
                    </button>
                    {idx < 3 && (
                      <span className="text-xs select-none" style={{ color: 'var(--border)' }}>
                        —
                      </span>
                    )}
                  </div>
                )
              })}
            </nav>
          </div>

          {/* 步骤 1：选择战斗类型 */}
          {step === 1 && (
            <section className="flex flex-col gap-5 py-2">
              <div>
                <h1 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {copy.step1Title}
                </h1>
                <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
                  {copy.step1Desc}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <button
                  type="button"
                  aria-pressed={draft.mode === 'normal'}
                  onClick={() => setDraft((prev) => ({ ...prev, mode: 'normal' }))}
                  className="text-left rounded-2xl border p-5 sm:p-6 flex flex-col gap-3 transition-all cursor-pointer"
                  style={{
                    background: draft.mode === 'normal'
                      ? 'color-mix(in srgb, var(--accent) 10%, var(--bg-surface-alt))'
                      : 'var(--bg-surface-alt)',
                    borderColor: draft.mode === 'normal' ? 'var(--accent)' : 'var(--border)',
                    boxShadow: draft.mode === 'normal'
                      ? '0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent)'
                      : undefined,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {copy.normalTitle}
                    </span>
                    <span
                      className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {copy.normalBadge}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {copy.normalDesc}
                  </p>
                </button>

                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="text-left rounded-2xl border p-5 sm:p-6 flex flex-col gap-3 opacity-55 cursor-not-allowed"
                  style={{
                    background: 'var(--bg-surface-alt)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {copy.restrictionTitle}
                    </span>
                    <span
                      className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                      style={{ background: 'var(--bg-control)', color: 'var(--text-muted)' }}
                    >
                      {copy.restrictionBadge}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {copy.restrictionDesc}
                  </p>
                </button>
              </div>
            </section>
          )}

          {/* 步骤 2：选择战斗目标（Boss + 场地 + 护甲） */}
          {step === 2 && (
            <section className="flex flex-col gap-6 py-2">
              <div>
                <h1 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {copy.step2Title}
                </h1>
                <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
                  {copy.step2Desc}
                </p>
              </div>

              {/* Boss 选择 */}
              <div className="flex flex-col gap-2.5">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {copy.bossSection}
                </div>
                {bossList.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {copy.bossLoading}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {bossList.map((boss) => {
                      const active = draft.bossId === boss.Id
                      const crab = boss.Id === OIL_CRAB_BOSS_ID
                      return (
                        <button
                          key={boss.Id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSelectBoss(boss.Id)}
                          className="text-left rounded-xl border px-3 py-2.5 flex flex-col gap-1 transition-all cursor-pointer hover:border-[var(--accent)]"
                          style={{
                            background: active ? 'var(--accent-soft)' : 'var(--bg-surface-alt)',
                            borderColor: active ? 'var(--accent)' : 'var(--border)',
                          }}
                        >
                          <span
                            className="text-xs sm:text-[13px] font-semibold truncate"
                            style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                          >
                            {boss.Name}
                          </span>
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {crab ? oilCrabCopy.dualArmorShort : (t.armor[boss.ArmorType] ?? boss.ArmorType)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* 场地与护甲 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2 border-t" style={{ borderColor: 'var(--border-light)' }}>
                {/* 场地 */}
                <div className="flex flex-col gap-2.5">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {copy.terrainSection}
                  </div>
                  {!selectedBoss ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {copy.terrainPlaceholder}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {selectedBoss.Terrain.map((terrain) => {
                        const active = draft.terrain === terrain
                        return (
                          <button
                            key={terrain}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setDraft((prev) => ({ ...prev, terrain: terrain as BossTerrain }))}
                            className="inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer hover:border-[var(--accent)]"
                            style={{
                              background: active ? 'var(--accent-soft)' : 'var(--bg-surface-alt)',
                              borderColor: active ? 'var(--accent)' : 'var(--border)',
                              color: active ? 'var(--accent)' : 'var(--text-secondary)',
                            }}
                          >
                            <img
                              src={`${import.meta.env.BASE_URL}ui/Terrain_${terrain}.png`}
                              alt=""
                              className="theme-symbol w-4 h-4 object-contain"
                              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                            />
                            <span>{t.terrain[terrain] ?? terrain}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* 护甲（油桶蟹不可指定护甲类型，显示只读双甲提示） */}
                <div className="flex flex-col gap-2.5">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {copy.armorSection}
                  </div>
                  {!selectedBoss ? (
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {copy.armorPlaceholder}
                    </p>
                  ) : isOilCrab ? (
                    <div
                      className="rounded-xl border px-3.5 py-3 flex flex-col gap-1.5"
                      style={{
                        background: 'var(--bg-surface-alt)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          {oilCrabCopy.dualArmorLabel} · {oilCrabCopy.dualArmorShort}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        {oilCrabCopy.globalArmorIgnored}
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {ALL_GUIDED_ARMOR_TYPES.map((armor) => {
                        const active = draft.armorType === armor
                        return (
                          <button
                            key={armor}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setDraft((prev) => ({ ...prev, armorType: armor }))}
                            className="rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer"
                            style={{
                              background: active
                                ? ARMOR_COLORS[armor]
                                : `color-mix(in srgb, ${ARMOR_COLORS[armor]} 10%, transparent)`,
                              borderColor: active
                                ? ARMOR_COLORS[armor]
                                : `color-mix(in srgb, ${ARMOR_COLORS[armor]} 32%, transparent)`,
                              color: active ? '#fff' : ARMOR_COLORS[armor],
                            }}
                          >
                            {t.armor[armor]}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 步骤 3：编队配置（含六档星级与爱用品 无 / T1 / T2） */}
          {step === 3 && (
            <section className="flex flex-col gap-5 py-1">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {copy.step3Title}
                  </h1>
                  <p className="mt-1.5 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    {copy.step3Desc}
                  </p>
                </div>
                <div
                  className="px-3 py-1.5 rounded-full border text-xs font-medium"
                  style={{
                    background: step3Valid ? 'var(--ok-soft)' : 'var(--bg-control)',
                    borderColor: step3Valid ? 'var(--ok)' : 'var(--border)',
                    color: step3Valid ? 'var(--ok)' : 'var(--text-secondary)',
                  }}
                >
                  {copy.progressSummary(slotCounts.main, slotCounts.support, slotCounts.remaining)}
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <div className="text-xs font-game tracking-widest" style={{ color: 'var(--accent-2)' }}>
                  {copy.strikerGroup}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {mainSlots.map(renderSlotCard)}
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <div className="text-xs font-game tracking-widest" style={{ color: 'var(--accent)' }}>
                  {copy.specialGroup}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {supportSlots.map(renderSlotCard)}
                </div>
              </div>

              {step3Valid && (
                <p className="text-xs" style={{ color: 'var(--ok)' }}>
                  {copy.readyHint}
                </p>
              )}
              {commitError && (
                <p role="alert" className="text-xs" style={{ color: 'var(--danger)' }}>
                  {commitError}
                </p>
              )}
            </section>
          )}

          {/* 底部导航按钮 */}
          <div className="pt-5 flex items-center justify-between gap-3 border-t" style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={() => (step === 1 ? setAppStage('start') : setStep((s) => (s - 1) as WizardStep))}
              className="ba-icon-btn h-9 px-4 text-xs"
            >
              <IconArrowLeft size={14} />
              <span>{step === 1 ? copy.backToStart : copy.prevStep}</span>
            </button>

            <button
              type="button"
              disabled={!canGoNext || (step === 3 && !studentMap)}
              onClick={handleNextOrFinish}
              className="inline-flex items-center justify-center gap-2 h-9 px-5 rounded-lg text-xs sm:text-[13px] font-semibold transition-all enabled:cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                background: canGoNext ? 'var(--accent)' : 'var(--bg-control)',
                color: canGoNext ? '#fff' : 'var(--text-muted)',
                border: canGoNext ? '1px solid var(--accent)' : '1px solid var(--border)',
              }}
            >
              <span>{step === 3 ? copy.finish : copy.nextStep}</span>
              <IconArrowRight size={14} />
            </button>
          </div>
        </div>
      </main>

      <div className="h-6" />

      {selectingSlot && (
        <StudentSelectDialog
          title={selectingSlot.slotType === 'Main'
            ? t.squad.select_front.replace('{label}', selectingSlot.label)
            : t.squad.select_back.replace('{label}', selectingSlot.label)}
          squadType={selectingSlot.slotType}
          excludeIds={excludedIdsForDialog}
          onSelect={(student) => handleAssignStudent(selectingSlot.index, student)}
          onClose={() => setSelectingSlotIndex(null)}
        />
      )}
    </div>
  )
}
