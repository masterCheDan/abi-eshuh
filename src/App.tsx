import { useEffect, useRef, useState } from 'react'
import { useStudentStore } from './stores/useStudentStore'
import { restoreFromStorage } from './stores/squadTimeline'
import { useSimulationStore } from './stores/useSimulationStore'
import { useThemeStore, type ThemeMode } from './stores/useThemeStore'
import { useSquadStore } from './stores/useSquadStore'
import { useBossStore } from './stores/useBossStore'
import { useTimelineStore } from './stores/useTimelineStore'
import { useUiStore } from './stores/useUiStore'
import { defaultPlanNameForLocale, usePlansStore } from './stores/usePlansStore'
import { withHistorySuspended } from './stores/usePlanHistoryStore'
import { PlanToolbar } from './components/workspace/PlanToolbar'
import { GuidedSetupStage } from './components/start/GuidedSetupStage'
import { StartPage } from './components/start/StartPage'
import { Timeline } from './components/timeline/Timeline'
import { EventLog } from './components/timeline/EventLog'
import { EffectAuditPanel } from './components/timeline/EffectAuditPanel'
import { DamagePanel } from './components/timeline/DamagePanel'
import { ExportDialog } from './components/timeline/ExportDialog'
import { ImportDialog } from './components/timeline/ImportDialog'
import { SquadPanel } from './components/squad/SquadPanel'
import { CardOrderEditor } from './components/squad/CardOrderEditor'
import { SkillPanel } from './components/skill-panel/SkillPanel'
import { BossPanel } from './components/boss-panel/BossPanel'
import { getOilCrabI18n } from './components/boss-panel/oilCrabI18n'
import { OIL_CRAB_BOSS_ID } from './domain/oilCrab'
import { I18nProvider, useI18n, type SupportedLocale } from './i18n'
import {
  IconAutoTheme,
  IconExport,
  IconImport,
  IconMoon,
  IconSidebarLeft,
  IconSidebarRight,
  IconSun,
  IconTrash,
} from './components/common/Icons'

const LOCALE_SHORT: Record<SupportedLocale, string> = {
  zh: '中',
  en: 'EN',
  ja: '日',
}

function AppContent() {
  const { loadStudents, getStudent } = useStudentStore()
  const { locale, setLocale, t } = useI18n()
  const oilCrabCopy = getOilCrabI18n(locale)
  const { mode, setMode } = useThemeStore()

  const appStage = useUiStore((s) => s.appStage)
  const leftOpen = useUiStore((s) => s.leftOpen)
  const leftTab = useUiStore((s) => s.leftTab)
  const toggleLeft = useUiStore((s) => s.toggleLeft)
  const setLeftOpen = useUiStore((s) => s.setLeftOpen)
  const setLeftTab = useUiStore((s) => s.setLeftTab)
  const rightOpen = useUiStore((s) => s.rightOpen)
  const rightTab = useUiStore((s) => s.rightTab)
  const toggleRight = useUiStore((s) => s.toggleRight)
  const setRightTab = useUiStore((s) => s.setRightTab)

  const squadMode = useSquadStore((s) => s.config.mode)
  const assignedCount = useSquadStore((s) => s.config.slots.filter((slot) => slot.student).length)
  const loadBosses = useBossStore((s) => s.loadBosses)
  const selectedBoss = useBossStore((s) => s.getSelectedBoss())
  const selectedTerrain = useBossStore((s) => s.selectedTerrain)
  const selectedArmorType = useBossStore((s) => s.selectedArmorType)
  const manualEventsCount = useTimelineStore((s) => s.lanes.reduce((acc, l) => acc + l.skills.length, 0))
  const clearTimeline = useTimelineStore((s) => s.clearTimeline)
  const auditCount = useSimulationStore((s) => s.result?.effectAudit.length ?? 0)

  const [showExport, setShowExport] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const initialLocaleRef = useRef(locale)

  useEffect(() => {
    let cancelled = false
    Promise.all([loadStudents(), loadBosses()]).then(() => {
      if (cancelled) return
      const studentDb = useStudentStore.getState().students
      const studentMap = new Map(Object.values(studentDb ?? {}).map((s) => [s.Id, s]))
      withHistorySuspended(() => {
        restoreFromStorage(getStudent)
      })
      usePlansStore.getState().hydrate(studentMap, defaultPlanNameForLocale(initialLocaleRef.current, 1))
      useSimulationStore.getState().tick()
    })
    return () => {
      cancelled = true
    }
  }, [loadStudents, loadBosses, getStudent])

  const handleClearTimeline = () => {
    if (manualEventsCount === 0) return
    if (window.confirm(t.workspace.clear_confirm)) {
      clearTimeline()
    }
  }

  if (appStage === 'start') {
    return <StartPage />
  }

  if (appStage === 'wizard') {
    return <GuidedSetupStage />
  }

  return (
    <div className="h-screen flex flex-col text-[color:var(--text-primary)]" style={{ background: 'var(--bg-app)' }}>
      {/* ═══ 顶部全局工作台 Header（双行对称布局） ═══ */}
      <header className="ba-header shrink-0 flex flex-col">
        {/* 第一行：品牌 Logo + 战场概览 | 主题与语言切换 */}
        <div className="px-3.5 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="shrink-0 select-none text-white [.light_&]:text-[#2b2b2b] flex items-center">
              <span className="sr-only">Abi-Eshuh</span>
              <svg width="118" height="43" viewBox="20 13 492 180" className="block -my-1" aria-hidden="true">
                <use href={`${import.meta.env.BASE_URL}logos/abi-eshuh.svg#wordmark`} />
              </svg>
            </h1>

            <button
              type="button"
              onClick={() => {
                setLeftOpen(true)
                setLeftTab('setup')
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] truncate transition-colors hover:border-[var(--accent)]"
              style={{ background: 'var(--bg-control)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              title={t.workspace.tab_setup}
            >
              <span className="font-game text-[10px]" style={{ color: 'var(--accent)' }}>
                {squadMode === 'normal' ? t.squad.normal : t.squad.total_assault}
              </span>
              <span style={{ color: 'var(--border)' }}>|</span>
              <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                {selectedBoss ? selectedBoss.Name : t.boss.none}
              </span>
              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                · {t.terrain[selectedTerrain]} ·{' '}
                {selectedBoss?.Id === OIL_CRAB_BOSS_ID
                  ? oilCrabCopy.dualArmorShort
                  : (t.armor[selectedArmorType] ?? selectedArmorType)}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 主题胶囊 */}
            <div className="ba-segmented" role="group" aria-label="Theme">
              {([
                ['light', t.workspace.theme_light, <IconSun key="sun" size={13} />],
                ['dark', t.workspace.theme_dark, <IconMoon key="moon" size={13} />],
                ['auto', t.workspace.theme_auto, <IconAutoTheme key="auto" size={13} />],
              ] as const).map(([key, title, icon]) => (
                <button
                  key={key}
                  type="button"
                  title={title}
                  aria-label={title}
                  data-active={mode === key}
                  onClick={() => setMode(key as ThemeMode)}
                  className="ba-segmented-item h-[26px] w-[30px] p-0"
                >
                  {icon}
                </button>
              ))}
            </div>

            {/* 语言胶囊 */}
            <div className="ba-segmented" role="group" aria-label="Language">
              {(Object.keys(LOCALE_SHORT) as SupportedLocale[]).map((loc) => (
                <button
                  key={loc}
                  type="button"
                  data-active={locale === loc}
                  onClick={() => setLocale(loc)}
                  className="ba-segmented-item h-[26px] min-w-[30px] px-2 py-0 text-[10px] leading-none"
                >
                  {LOCALE_SHORT[loc]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 第二行：左右侧边栏开关对称置于两端，工作按钮居中独占一行 */}
        <div
          className="px-3.5 py-1.5 border-t flex items-center justify-between gap-3"
          style={{
            borderColor: 'var(--border-light)',
            background: 'color-mix(in srgb, var(--bg-surface-alt) 45%, var(--bg-surface))',
          }}
        >
          <button
            type="button"
            onClick={toggleLeft}
            data-active={leftOpen}
            aria-label={t.workspace.toggle_left}
            title={t.workspace.toggle_left}
            className="ba-icon-btn px-2 shrink-0"
          >
            <IconSidebarLeft size={15} />
          </button>

          <div className="flex items-center gap-2 flex-wrap justify-center min-w-0">
            <PlanToolbar />

            <span className="h-4 w-px mx-0.5 hidden sm:inline-block" style={{ background: 'var(--border)' }} />

            <button type="button" onClick={() => setShowImport(true)} className="ba-icon-btn">
              <IconImport size={13} />
              <span>{t.timeline.import_title}</span>
            </button>
            <button type="button" onClick={() => setShowExport(true)} className="ba-icon-btn">
              <IconExport size={13} />
              <span>{t.timeline.export}</span>
            </button>
            <button
              type="button"
              onClick={handleClearTimeline}
              disabled={manualEventsCount === 0}
              title={t.workspace.clear_timeline}
              className="ba-icon-btn"
            >
              <IconTrash size={13} />
              <span className="hidden md:inline">{t.workspace.clear_timeline}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleRight}
            data-active={rightOpen}
            aria-label={t.workspace.toggle_right}
            title={t.workspace.toggle_right}
            className="ba-icon-btn px-2 shrink-0"
          >
            <IconSidebarRight size={15} />
          </button>
        </div>
      </header>

      {/* ═══ 主工作台三栏区 ═══ */}
      <div className="app-workspace flex-1 flex gap-3 p-3 overflow-hidden">
        {/* 左侧栏：可折叠 + 双 Tab（编队与环境 | 学生技能） */}
        {leftOpen && (
          <aside
            className="app-sidebar shrink-0 flex flex-col gap-2.5 min-h-0"
            style={{ width: 'clamp(330px, 24vw, 430px)' }}
          >
            <div className="ba-segmented w-full shrink-0">
              <button
                type="button"
                data-active={leftTab === 'setup'}
                onClick={() => setLeftTab('setup')}
                className="ba-segmented-item flex-1 py-1.5"
              >
                {t.workspace.tab_setup}
              </button>
              <button
                type="button"
                data-active={leftTab === 'skills'}
                onClick={() => setLeftTab('skills')}
                className="ba-segmented-item flex-1 py-1.5"
              >
                <span>{t.workspace.tab_skills}</span>
                {assignedCount > 0 && (
                  <span
                    className="text-[10px] px-1.5 py-px rounded-full font-mono"
                    style={{
                      background: leftTab === 'skills' ? 'var(--bg-surface)' : 'var(--bg-surface-alt)',
                      color: leftTab === 'skills' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {assignedCount}
                  </span>
                )}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto min-h-0 flex flex-col gap-2.5 pr-0.5">
              {leftTab === 'setup' ? (
                <>
                  <BossPanel />
                  <SquadPanel />
                  <CardOrderEditor />
                </>
              ) : (
                <SkillPanel />
              )}
            </div>
          </aside>
        )}

        {/* 中央时间轴 + 右侧可折叠检查栏 */}
        <main className="flex-1 min-w-0 flex gap-3">
          <div className="flex-1 min-w-0">
            <Timeline />
          </div>

          {rightOpen && (
            <aside
              className="shrink-0 flex flex-col gap-2.5 min-h-0"
              style={{ width: 'clamp(250px, 18vw, 330px)' }}
            >
              <div className="ba-segmented w-full shrink-0">
                <button
                  type="button"
                  data-active={rightTab === 'log'}
                  onClick={() => setRightTab('log')}
                  className="ba-segmented-item flex-1 py-1.5"
                >
                  {t.workspace.tab_log}
                </button>
                <button
                  type="button"
                  data-active={rightTab === 'audit'}
                  onClick={() => setRightTab('audit')}
                  className="ba-segmented-item flex-1 py-1.5"
                >
                  <span>{t.workspace.tab_audit}</span>
                  {auditCount > 0 && (
                    <span
                      className="text-[10px] px-1.5 py-px rounded-full font-mono"
                      style={{
                        background: rightTab === 'audit' ? 'var(--bg-surface)' : 'var(--bg-surface-alt)',
                        color: rightTab === 'audit' ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {auditCount}
                    </span>
                  )}
                </button>
              </div>

              <div className="flex-1 min-h-0">
                {rightTab === 'log' ? <EventLog /> : <EffectAuditPanel />}
              </div>

              <DamagePanel />
            </aside>
          )}
        </main>
      </div>

      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
      {showImport && <ImportDialog onClose={() => setShowImport(false)} />}
    </div>
  )
}

function App() {
  return (
    <I18nProvider>
      <AppContent />
    </I18nProvider>
  )
}

export default App
