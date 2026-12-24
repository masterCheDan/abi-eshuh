import { create } from 'zustand'

export type AppStage = 'start' | 'wizard' | 'workbench'
export type LeftSidebarTab = 'setup' | 'skills'
export type RightSidebarTab = 'log' | 'audit'
export interface TrackLayerVisibility {
  attack: boolean
  buff: boolean
  trigger: boolean
}

interface PersistedUiState {
  leftOpen: boolean
  leftTab: LeftSidebarTab
  rightOpen: boolean
  rightTab: RightSidebarTab
  showAutoNsInLog: boolean
  trackLayers: TrackLayerVisibility
}

export interface UiStore extends PersistedUiState {
  appStage: AppStage
  focusedStudentId: number | null
  cardsCollapsedVersion: number
  cardsCollapsedTarget: boolean
  setAppStage: (stage: AppStage) => void
  toggleLeft: () => void
  setLeftOpen: (open: boolean) => void
  setLeftTab: (tab: LeftSidebarTab) => void
  focusStudentSkill: (studentId: number | null) => void
  setAllCardsCollapsed: (collapsed: boolean) => void
  toggleRight: () => void
  setRightTab: (tab: RightSidebarTab) => void
  setShowAutoNsInLog: (show: boolean) => void
  toggleTrackLayer: (layer: keyof TrackLayerVisibility) => void
}

const LS_KEY = 'abi-ui-layout'

const DEFAULT_PERSISTED: PersistedUiState = {
  leftOpen: true,
  leftTab: 'setup',
  rightOpen: true,
  rightTab: 'log',
  showAutoNsInLog: false,
  trackLayers: {
    attack: false,
    buff: true,
    trigger: true,
  },
}

function loadUiState(): PersistedUiState {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (!raw) return DEFAULT_PERSISTED
    const parsed = JSON.parse(raw) as Partial<PersistedUiState>
    return {
      leftOpen: typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : DEFAULT_PERSISTED.leftOpen,
      leftTab: parsed.leftTab === 'skills' ? 'skills' : 'setup',
      rightOpen: typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : DEFAULT_PERSISTED.rightOpen,
      rightTab: parsed.rightTab === 'audit' ? 'audit' : 'log',
      showAutoNsInLog: typeof parsed.showAutoNsInLog === 'boolean' ? parsed.showAutoNsInLog : false,
      trackLayers: {
        attack: typeof parsed.trackLayers?.attack === 'boolean' ? parsed.trackLayers.attack : DEFAULT_PERSISTED.trackLayers.attack,
        buff: typeof parsed.trackLayers?.buff === 'boolean' ? parsed.trackLayers.buff : DEFAULT_PERSISTED.trackLayers.buff,
        trigger: typeof parsed.trackLayers?.trigger === 'boolean' ? parsed.trackLayers.trigger : DEFAULT_PERSISTED.trackLayers.trigger,
      },
    }
  } catch {
    return DEFAULT_PERSISTED
  }
}

export const useUiStore = create<UiStore>((set) => ({
  ...loadUiState(),
  appStage: 'start',
  focusedStudentId: null,
  cardsCollapsedVersion: 0,
  cardsCollapsedTarget: false,
  setAppStage: stage => set({ appStage: stage }),
  toggleLeft: () => set(state => ({ leftOpen: !state.leftOpen })),
  setLeftOpen: open => set({ leftOpen: open }),
  setLeftTab: tab => set({ leftTab: tab }),
  focusStudentSkill: studentId => set({ leftOpen: true, leftTab: 'skills', focusedStudentId: studentId }),
  setAllCardsCollapsed: collapsed => set(state => ({
    cardsCollapsedVersion: state.cardsCollapsedVersion + 1,
    cardsCollapsedTarget: collapsed,
  })),
  toggleRight: () => set(state => ({ rightOpen: !state.rightOpen })),
  setRightTab: tab => set({ rightTab: tab }),
  setShowAutoNsInLog: show => set({ showAutoNsInLog: show }),
  toggleTrackLayer: layer => set(state => ({
    trackLayers: { ...state.trackLayers, [layer]: !state.trackLayers[layer] },
  })),
}))

useUiStore.subscribe((state) => {
  try {
    const payload: PersistedUiState = {
      leftOpen: state.leftOpen,
      leftTab: state.leftTab,
      rightOpen: state.rightOpen,
      rightTab: state.rightTab,
      showAutoNsInLog: state.showAutoNsInLog,
      trackLayers: state.trackLayers,
    }
    localStorage.setItem(LS_KEY, JSON.stringify(payload))
  } catch {
    /* ignore storage errors */
  }
})
