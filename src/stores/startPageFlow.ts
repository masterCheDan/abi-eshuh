import type { SupportedLocale } from '../i18n'
import type { Student } from '../types/student'
import {
  captureCurrentPlanRecord,
  createEmptyPlanRecord,
  isSamePlanRecord,
} from './currentPlan'
import {
  defaultPlanNameForLocale,
  usePlansStore,
  type SavedPlan,
} from './usePlansStore'
import { useUiStore } from './useUiStore'

const EMPTY_PLAN_RECORD = createEmptyPlanRecord()
const DEFAULT_FIRST_PLAN_NAMES = new Set([
  defaultPlanNameForLocale('zh', 1),
  defaultPlanNameForLocale('en', 1),
  defaultPlanNameForLocale('ja', 1),
])

export function isPlanBlank(plan: SavedPlan): boolean {
  return isSamePlanRecord(plan.snapshot, EMPTY_PLAN_RECORD)
}

/**
 * 判断本地是否存在可供「继续上次方案」的非默认空白排轴方案。
 * 首次访问自动生成的单一空白默认方案不视为历史方案。
 */
export function hasResumableSavedPlan(plans: readonly SavedPlan[]): boolean {
  if (plans.length === 0) return false
  if (plans.length > 1) return true
  const only = plans[0]
  return !isPlanBlank(only) || !DEFAULT_FIRST_PLAN_NAMES.has(only.name)
}

export function nextLocalizedPlanName(
  plans: readonly SavedPlan[],
  locale: SupportedLocale,
): string {
  const existingNames = new Set(plans.map((p) => p.name))
  let index = plans.length + 1
  while (existingNames.has(defaultPlanNameForLocale(locale, index))) {
    index++
  }
  return defaultPlanNameForLocale(locale, index)
}

/**
 * 开始页按钮 2：直接在无配置空白状态下进入排轴工作台。
 * - 若当前激活方案已是空白方案，则直接复用，避免堆积多余空方案；
 * - 若当前激活方案已有配置内容，则自动新建一份空白方案并保留历史方案。
 */
export function enterBlankWorkspace(
  students: ReadonlyMap<number, Student>,
  locale: SupportedLocale,
): boolean {
  const plansStore = usePlansStore.getState()
  const activePlan = plansStore.plans.find((p) => p.id === plansStore.activePlanId) ?? null
  const captured = captureCurrentPlanRecord()
  const liveIsBlank = captured.ok && isSamePlanRecord(captured.record, EMPTY_PLAN_RECORD)

  if (!activePlan || !isPlanBlank(activePlan) || !liveIsBlank) {
    const created = plansStore.createPlan(
      students,
      nextLocalizedPlanName(plansStore.plans, locale),
    )
    if (!created) return false
  }

  const ui = useUiStore.getState()
  ui.setLeftOpen(true)
  ui.setLeftTab('setup')
  ui.setAppStage('workbench')
  return true
}

/** 开始页按钮 1：进入下一级引导配置流程。 */
export function enterGuidedSetup(): void {
  useUiStore.getState().setAppStage('wizard')
}

/** 开始页「继续上次方案」：保留当前已恢复的本地方案直接进入工作台。 */
export function resumeSavedWorkspace(): void {
  useUiStore.getState().setAppStage('workbench')
}

/**
 * 工作台顶栏「+ 新建方案」：先校验并同步当前方案，再跳转至开始页面让用户选择引导或空白创建。
 */
export function requestNewPlanFromToolbar(): boolean {
  const captured = captureCurrentPlanRecord()
  if (!captured.ok) {
    usePlansStore.getState().reportSaveBlocked(captured.error)
    return false
  }
  usePlansStore.getState().syncActivePlan(captured.record)
  useUiStore.getState().setAppStage('start')
  return true
}
