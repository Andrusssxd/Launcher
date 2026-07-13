import { create } from 'zustand'
import type { LaunchState, DownloadProgress } from '../../../shared/types'

export interface LogLine {
  line: string
  level: 'stdout' | 'stderr'
  timestamp: number
}

export type PlayButtonState = 'play' | 'preparing' | 'downloading' | 'playing' | 'error'

interface LaunchStoreState {
  // ─── UI State ────────────────────────────────────────────
  selectedVersion: string
  fabricEnabled: boolean
  memory: number
  versions: string[]
  versionsLoading: boolean

  // ─── Launch State (from main process) ────────────────────
  launchState: LaunchState | null

  // ─── Progress ────────────────────────────────────────────
  progress: { stage: string; progress: DownloadProgress } | null

  // ─── Log ─────────────────────────────────────────────────
  logLines: LogLine[]

  // ─── Derived ─────────────────────────────────────────────
  /** Computed play button state from the launch state machine. */
  playButtonState: PlayButtonState
  /** Error message when in error state. */
  launchError: string | null

  // ─── Actions ─────────────────────────────────────────────
  setSelectedVersion: (version: string) => void
  setFabricEnabled: (enabled: boolean) => void
  setMemory: (memory: number) => void
  setVersions: (versions: string[]) => void
  setVersionsLoading: (loading: boolean) => void
  setLaunchState: (state: LaunchState | null) => void
  setProgress: (progress: { stage: string; progress: DownloadProgress } | null) => void
  addLogLine: (line: LogLine) => void
  clearLog: () => void
  resetLaunch: () => void
}

function computePlayButtonState(state: LaunchState | null): PlayButtonState {
  if (!state) return 'play'

  switch (state.status) {
    case 'idle':
      return 'play'
    case 'preparing':
    case 'checking_java':
    case 'building_classpath':
    case 'launching':
      return 'preparing'
    case 'downloading_version':
    case 'downloading_assets':
    case 'installing_libraries':
    case 'downloading_java':
      return 'downloading'
    case 'playing':
      return 'playing'
    case 'cleanup':
      return 'play'
    case 'error':
      return 'error'
    default:
      return 'play'
  }
}

const MAX_LOG_LINES = 500

export const useLaunchStore = create<LaunchStoreState>()((set, _get) => ({
  selectedVersion: '',
  fabricEnabled: false,
  memory: 2048,
  versions: [],
  versionsLoading: false,
  launchState: null,
  progress: null,
  logLines: [],
  playButtonState: 'play',
  launchError: null,

  setSelectedVersion: (selectedVersion) => set({ selectedVersion }),
  setFabricEnabled: (fabricEnabled) => set({ fabricEnabled }),
  setMemory: (memory) => set({ memory }),
  setVersions: (versions) => set({ versions, versionsLoading: false }),
  setVersionsLoading: (versionsLoading) => set({ versionsLoading }),

  setLaunchState: (launchState) => {
    const playButtonState = computePlayButtonState(launchState)
    const launchError =
      launchState?.status === 'error' ? launchState.error?.userMessage || 'Launch failed' : null
    set({ launchState, playButtonState, launchError })
  },

  setProgress: (progress) => set({ progress }),

  addLogLine: (line) => {
    set((state) => {
      const logLines = [...state.logLines, line]
      if (logLines.length > MAX_LOG_LINES) {
        return { logLines: logLines.slice(logLines.length - MAX_LOG_LINES) }
      }
      return { logLines }
    })
  },

  clearLog: () => set({ logLines: [] }),

  resetLaunch: () =>
    set({
      launchState: null,
      progress: null,
      playButtonState: 'play',
      launchError: null
    })
}))
