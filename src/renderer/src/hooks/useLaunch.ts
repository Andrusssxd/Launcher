import { useEffect, useCallback } from 'react'
import { useLaunchStore } from '../store/launchStore'
import type { LogLine } from '../store/launchStore'
import type { LaunchState, LaunchConfig } from '../../../shared/types'
import { useUiStore } from '../store/uiStore'

// Window.api declarations live in useAuth.ts (interface merging).
// No duplicate declaration needed here.

/**
 * Launch management hook.
 *
 * Bridges renderer launch state to the main process via IPC.
 * Manages version listing, launch execution, and event subscriptions.
 */
export function useLaunch() {
  const store = useLaunchStore()
  const uiStore = useUiStore()

  // ─── Subscribe to IPC events ─────────────────────────────
  useEffect(() => {
    const unsubStatus = window.api.launch.onStatus((state: LaunchState) => {
      store.setLaunchState(state)
    })

    const unsubProgress = window.api.launch.onProgress((data) => {
      store.setProgress(data)
    })

    const unsubLog = window.api.launch.onLog((data) => {
      const logLine: LogLine = {
        line: data.line,
        level: data.level,
        timestamp: Date.now()
      }
      store.addLogLine(logLine)
    })

    const unsubError = window.api.launch.onError((error) => {
      store.setLaunchState({
        status: 'error',
        error
      })
    })

    return () => {
      unsubStatus()
      unsubProgress()
      unsubLog()
      unsubError()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ─── Load versions on mount ──────────────────────────────
  useEffect(() => {
    loadVersions()
    loadSettings()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadSettings = useCallback(async () => {
    try {
      const settings = await window.api.config.getAll()
      if (settings.memory) store.setMemory(settings.memory)
      if (settings.lastVersion) store.setSelectedVersion(settings.lastVersion)
      if (settings.fabricEnabled !== undefined) store.setFabricEnabled(settings.fabricEnabled)
    } catch {
      // Use defaults
    }
  }, [store])

  const loadVersions = useCallback(async () => {
    store.setVersionsLoading(true)
    try {
      const versions = await window.api.versions.list({ type: 'release' })
      store.setVersions(versions)
      if (versions.length > 0 && !store.selectedVersion) {
        store.setSelectedVersion(versions[0])
      }
    } catch {
      store.setVersions([])
    }
  }, [store])

  // ─── Play action ─────────────────────────────────────────
  const play = useCallback(async () => {
    try {
      const settings = await window.api.config.getAll()

      const config: LaunchConfig = {
        version: store.selectedVersion,
        loaderType: store.fabricEnabled ? 'fabric' : 'vanilla',
        memory: store.memory,
        jvmArgs: settings.jvmArgs || [],
        gameDir: settings.gameDir,
        javaPath: settings.javaPath || undefined
      }

      // Save preferences
      await window.api.config.set({ key: 'lastVersion', value: store.selectedVersion })
      await window.api.config.set({ key: 'fabricEnabled', value: store.fabricEnabled })
      await window.api.config.set({ key: 'memory', value: store.memory })

      await window.api.launch.play(config)
    } catch (err: any) {
      store.setLaunchState({
        status: 'error',
        error: {
          code: 'LAUNCH_SPAWN_FAILED',
          userMessage: err.message || 'Failed to launch Minecraft',
          recoverable: true
        }
      })
    }
  }, [store])

  // ─── Cancel action ───────────────────────────────────────
  const cancel = useCallback(async () => {
    await window.api.launch.cancel()
    store.resetLaunch()
  }, [store])

  // ─── Auto-navigate to play tab on launch ────────────────
  const handlePlay = useCallback(async () => {
    uiStore.setActiveTab('play')
    await play()
  }, [play, uiStore])

  return {
    // State
    selectedVersion: store.selectedVersion,
    fabricEnabled: store.fabricEnabled,
    memory: store.memory,
    versions: store.versions,
    versionsLoading: store.versionsLoading,
    launchState: store.launchState,
    progress: store.progress,
    logLines: store.logLines,
    playButtonState: store.playButtonState,
    launchError: store.launchError,

    // Actions
    setSelectedVersion: store.setSelectedVersion,
    setFabricEnabled: store.setFabricEnabled,
    setMemory: store.setMemory,
    loadVersions,
    play: handlePlay,
    cancel,
    clearLog: store.clearLog,
    resetLaunch: store.resetLaunch
  }
}
