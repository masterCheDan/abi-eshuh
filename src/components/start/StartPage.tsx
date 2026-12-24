import { useEffect, useMemo, useState } from 'react'
import { useI18n, type SupportedLocale } from '../../i18n'
import {
  enterBlankWorkspace,
  enterGuidedSetup,
  hasResumableSavedPlan,
  resumeSavedWorkspace,
} from '../../stores/startPageFlow'
import { usePlansStore } from '../../stores/usePlansStore'
import { useStudentStore } from '../../stores/useStudentStore'
import { useThemeStore, type ThemeMode } from '../../stores/useThemeStore'
import {
  IconArrowRight,
  IconAutoTheme,
  IconCompass,
  IconGithub,
  IconMoon,
  IconSun,
  IconTimelineGrid,
} from '../common/Icons'

const GITHUB_REPO_URL = 'https://github.com/masterCheDan/abi-eshuh'

const LOCALE_SHORT: Record<SupportedLocale, string> = {
  zh: '中',
  en: 'EN',
  ja: '日',
}

interface StartPageCopy {
  welcome: string
  guidedTitle: string
  guidedDesc: string
  directTitle: string
  directDesc: string
  loadingHint: string
  resumeLabel: (name: string, totalCount: number) => string
  copyright: string
  githubLabel: string
}

const START_COPY: Record<SupportedLocale, StartPageCopy> = {
  zh: {
    welcome: '欢迎使用 Abi-Eshuh ——《蔚蓝档案》战术排轴推演与伤害计算工具。',
    guidedTitle: '引导配置并开始',
    guidedDesc: '在系统引导下完成战斗环境与出战编队配置',
    directTitle: '直接进入排轴工作台',
    directDesc: '不预设初始配置，直接以空白状态进入工作页面',
    loadingHint: '正在加载基础数据…',
    resumeLabel: (name, total) =>
      total > 1
        ? `继续上次方案：「${name}」（本地共 ${total} 份方案）`
        : `继续上次方案：「${name}」`,
    copyright: '© 2026 Abi-Eshuh (MIT) · 游戏数据与美术素材版权归 NEXON Games & Yostar 所有',
    githubLabel: 'GitHub 项目主页',
  },
  en: {
    welcome: 'Welcome to Abi-Eshuh — Tactical timeline simulator and damage calculator for Blue Archive.',
    guidedTitle: 'Guided Setup',
    guidedDesc: 'Configure battle environment and squad step by step before starting',
    directTitle: 'Enter Empty Workspace',
    directDesc: 'Open the timeline editor directly without initial configuration',
    loadingHint: 'Loading game data…',
    resumeLabel: (name, total) =>
      total > 1
        ? `Resume last plan: "${name}" (${total} saved plans)`
        : `Resume last plan: "${name}"`,
    copyright: '© 2026 Abi-Eshuh (MIT) · Game data & assets © NEXON Games & Yostar',
    githubLabel: 'GitHub Repository',
  },
  ja: {
    welcome: 'Abi-Eshuh へようこそ ——『ブルーアーカイブ』戦術タイムライン検証・ダメージ計算ツール。',
    guidedTitle: 'ガイド付きで設定して開始',
    guidedDesc: '案内に従って戦闘環境と出撃部隊を設定してから開始します',
    directTitle: '未設定のままワークスペースへ',
    directDesc: '初期設定を行わず、空の状態でタイムライン編集画面を開きます',
    loadingHint: '基礎データを読み込み中…',
    resumeLabel: (name, total) =>
      total > 1
        ? `前回の編成を続ける：「${name}」（保存済み ${total} 件）`
        : `前回の編成を続ける：「${name}」`,
    copyright: '© 2026 Abi-Eshuh (MIT) · ゲームデータ・素材の著作権は NEXON Games & Yostar に帰属します',
    githubLabel: 'GitHub リポジトリ',
  },
}

export function StartTopBarControls() {
  const { locale, setLocale, t } = useI18n()
  const { mode, setMode } = useThemeStore()

  return (
    <div className="flex items-center gap-2">
      <div className="ba-segmented" role="group" aria-label="Theme">
        {([
          ['light', t.workspace.theme_light, <IconSun key="sun" size={14} />],
          ['dark', t.workspace.theme_dark, <IconMoon key="moon" size={14} />],
          ['auto', t.workspace.theme_auto, <IconAutoTheme key="auto" size={14} />],
        ] as const).map(([key, title, icon]) => (
          <button
            key={key}
            type="button"
            title={title}
            aria-label={title}
            data-active={mode === key}
            onClick={() => setMode(key as ThemeMode)}
            className="ba-segmented-item h-[28px] w-[32px] p-0"
          >
            {icon}
          </button>
        ))}
      </div>

      <div className="ba-segmented" role="group" aria-label="Language">
        {(Object.keys(LOCALE_SHORT) as SupportedLocale[]).map((loc) => (
          <button
            key={loc}
            type="button"
            data-active={locale === loc}
            onClick={() => setLocale(loc)}
            className="ba-segmented-item h-[28px] min-w-[32px] px-2.5 py-0 text-[11px] leading-none"
          >
            {LOCALE_SHORT[loc]}
          </button>
        ))}
      </div>
    </div>
  )
}

export function StartPage() {
  const { locale } = useI18n()
  const copy = START_COPY[locale]

  const students = useStudentStore((s) => s.students)
  const hydrated = usePlansStore((s) => s.hydrated)
  const plans = usePlansStore((s) => s.plans)
  const activePlanId = usePlansStore((s) => s.activePlanId)

  const [waitingForBlankEntry, setWaitingForBlankEntry] = useState(false)

  const studentMap = useMemo(
    () => (students ? new Map(Object.values(students).map((s) => [s.Id, s])) : null),
    [students],
  )

  const activePlan = useMemo(
    () => plans.find((p) => p.id === activePlanId) ?? plans[0] ?? null,
    [plans, activePlanId],
  )

  const hasResumable = useMemo(
    () => (hydrated ? hasResumableSavedPlan(plans) : false),
    [hydrated, plans],
  )

  useEffect(() => {
    if (!waitingForBlankEntry || !hydrated || !studentMap) return
    enterBlankWorkspace(studentMap, locale)
  }, [waitingForBlankEntry, hydrated, studentMap, locale])

  const handleDirectEnter = () => {
    if (hydrated && studentMap) {
      enterBlankWorkspace(studentMap, locale)
      return
    }
    setWaitingForBlankEntry(true)
  }

  return (
    <div
      className="relative min-h-screen flex flex-col justify-between overflow-hidden text-[color:var(--text-primary)]"
      style={{ background: 'var(--bg-app)' }}
    >
      {/* 低调战术网格与柔光背景 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 900px 480px at 50% 42%, color-mix(in srgb, var(--accent) 11%, transparent), transparent 72%), linear-gradient(to right, var(--grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px)',
          backgroundSize: '100% 100%, 56px 56px, 56px 56px',
        }}
      />

      {/* 右上角轻量主题与语言切换胶囊 */}
      <header className="relative z-10 flex items-center justify-end px-6 sm:px-8 pt-5 sm:pt-6">
        <StartTopBarControls />
      </header>

      {/* 中央主视觉与双入口按钮区 */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-10 pb-16 sm:pb-20">
        <div className="w-full max-w-[780px] flex flex-col items-center text-center">
          {/* Logo */}
          <div className="select-none text-[#E6F1FA] [.light_&]:text-[#2b2b2b]">
            <h1 className="sr-only">Abi-Eshuh</h1>
            <svg
              viewBox="20 13 492 180"
              className="w-[clamp(280px,30vw,460px)] h-auto mx-auto drop-shadow-sm"
              aria-hidden="true"
            >
              <use href={`${import.meta.env.BASE_URL}logos/abi-eshuh.svg#wordmark`} />
            </svg>
          </div>

          {/* 一句话简介与欢迎语 */}
          <p
            className="mt-7 sm:mt-8 2xl:mt-10 text-[15px] sm:text-base 2xl:text-[17px] leading-relaxed tracking-[0.02em] text-balance max-w-[700px]"
            style={{ color: 'var(--text-secondary)' }}
          >
            {copy.welcome}
          </p>

          {/* 纵向主操作按钮组 */}
          <div className="mt-12 sm:mt-14 2xl:mt-16 w-full max-w-[clamp(360px,34vw,500px)] flex flex-col gap-5 sm:gap-6">
            {/* 按钮 1：进入下一级引导配置 */}
            <button
              type="button"
              onClick={enterGuidedSetup}
              className="group relative w-full text-left rounded-2xl border px-5 py-4 sm:px-6 sm:py-[18px] 2xl:py-5 transition-all cursor-pointer flex items-center gap-4 sm:gap-5 hover:border-[var(--accent)]"
              style={{
                background: 'color-mix(in srgb, var(--accent) 9%, var(--bg-surface))',
                borderColor: 'color-mix(in srgb, var(--accent) 45%, var(--border))',
                boxShadow: 'inset 0 1px 0 var(--panel-highlight), 0 6px 22px rgb(0 0 0 / 10%)',
              }}
            >
              <span
                className="w-11 h-11 2xl:w-12 2xl:h-12 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105"
                style={{
                  background: 'var(--accent)',
                  color: '#fff',
                }}
              >
                <IconCompass size={20} />
              </span>
              <span className="flex-1 min-w-0">
                <span
                  className="block text-[15px] sm:text-base font-semibold tracking-[0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {copy.guidedTitle}
                </span>
                <span
                  className="block mt-1.5 text-[13px] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {copy.guidedDesc}
                </span>
              </span>
              <IconArrowRight
                size={18}
                className="shrink-0 transition-transform group-hover:translate-x-0.5"
                style={{ color: 'var(--accent)' }}
              />
            </button>

            {/* 按钮 2：无配置直接进入排轴工作台 */}
            <button
              type="button"
              disabled={waitingForBlankEntry}
              onClick={handleDirectEnter}
              className="group relative w-full text-left rounded-2xl border px-5 py-4 sm:px-6 sm:py-[18px] 2xl:py-5 transition-all cursor-pointer flex items-center gap-4 sm:gap-5 hover:border-[var(--accent)] disabled:opacity-60 disabled:cursor-wait"
              style={{
                background: 'var(--bg-surface)',
                borderColor: 'var(--border)',
                boxShadow: 'inset 0 1px 0 var(--panel-highlight), 0 4px 16px rgb(0 0 0 / 8%)',
              }}
            >
              <span
                className="w-11 h-11 2xl:w-12 2xl:h-12 rounded-xl border flex items-center justify-center shrink-0 transition-colors group-hover:border-[var(--accent)]"
                style={{
                  background: 'var(--bg-control)',
                  borderColor: 'var(--border)',
                  color: 'var(--accent)',
                }}
              >
                <IconTimelineGrid size={19} />
              </span>
              <span className="flex-1 min-w-0">
                <span
                  className="block text-[15px] sm:text-base font-semibold tracking-[0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {waitingForBlankEntry ? copy.loadingHint : copy.directTitle}
                </span>
                <span
                  className="block mt-1.5 text-[13px] leading-relaxed"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {copy.directDesc}
                </span>
              </span>
              <IconArrowRight
                size={18}
                className="shrink-0 transition-transform group-hover:translate-x-0.5"
                style={{ color: 'var(--text-muted)' }}
              />
            </button>
          </div>

          {/* 已有本地方案时显示的「继续上次方案」快捷入口 */}
          {hasResumable && activePlan && (
            <button
              type="button"
              onClick={resumeSavedWorkspace}
              className="mt-8 sm:mt-9 inline-flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 rounded-full border text-[13px] font-medium transition-colors cursor-pointer hover:border-[var(--accent)]"
              style={{
                background: 'var(--bg-control)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <span className="truncate max-w-[440px]">
                {copy.resumeLabel(activePlan.name, plans.length)}
              </span>
              <IconArrowRight size={13} style={{ color: 'var(--accent)' }} />
            </button>
          )}
        </div>
      </main>

      {/* 底部版权声明与 GitHub 项目链接 */}
      <footer
        className="relative z-10 px-6 py-6 sm:py-7 flex flex-wrap items-center justify-center gap-x-8 gap-y-2.5 text-[13px] text-center"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>{copy.copyright}</span>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-[color:var(--accent)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <IconGithub size={15} />
          <span>{copy.githubLabel}</span>
        </a>
      </footer>
    </div>
  )
}
