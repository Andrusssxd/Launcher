import { create } from 'zustand'

export type TabId = 'login' | 'play' | 'settings'

interface UiState {
  /** Currently active tab. */
  activeTab: TabId
  /** Whether the user is authenticated (controls tab availability). */
  isAuthenticated: boolean
  /** Whether the log console is expanded. */
  logExpanded: boolean

  // ─── Actions ─────────────────────────────────────────────
  setActiveTab: (tab: TabId) => void
  setIsAuthenticated: (auth: boolean) => void
  setLogExpanded: (expanded: boolean) => void
}

export const useUiStore = create<UiState>()((set) => ({
  activeTab: 'login',
  isAuthenticated: false,
  logExpanded: true,

  setActiveTab: (activeTab) => set({ activeTab }),
  setIsAuthenticated: (isAuthenticated) => set({ isAuthenticated }),
  setLogExpanded: (logExpanded) => set({ logExpanded })
}))
