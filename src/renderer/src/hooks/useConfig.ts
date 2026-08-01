import { useState, useEffect, useCallback } from 'react'
import type { AppSettings, JavaInstallation } from '../../../shared/types'

/**
 * Config management hook.
 *
 * Loads all settings on mount and provides setters that persist
 * changes immediately via IPC.
 */
export function useConfig() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<Record<string, boolean>>({})

  // ─── Load settings on mount ──────────────────────────────
  useEffect(() => {
    loadSettings()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadSettings = useCallback(async () => {
    setLoading(true)
    try {
      const all = await window.api.settings.get()
      setSettings(all)
    } catch {
      // If config load fails, keep null — UI shows loading state
    } finally {
      setLoading(false)
    }
  }, [])

  // ─── Generic setter ──────────────────────────────────────
  const updateSetting = useCallback(
    async <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      setSaving((prev) => ({ ...prev, [key]: true }))
      try {
        await window.api.settings.set({ [key]: value })
        setSettings((prev) => (prev ? { ...prev, [key]: value } : prev))
      } catch {
        // Revert on error — user can retry
      } finally {
        setSaving((prev) => ({ ...prev, [key]: false }))
      }
    },
    []
  )

  // ─── Convenience setters ─────────────────────────────────
  const setJavaPath = useCallback(
    (value: string | null) => updateSetting('javaPath', value),
    [updateSetting]
  )

  const setGameDir = useCallback(
    (value: string) => updateSetting('gameDir', value),
    [updateSetting]
  )

  const setMemory = useCallback(
    (value: number) => updateSetting('memory', value),
    [updateSetting]
  )

  const setJvmArgs = useCallback(
    (value: string[]) => updateSetting('jvmArgs', value),
    [updateSetting]
  )

  const setOfflineUsername = useCallback(
    (value: string) => updateSetting('offlineUsername', value),
    [updateSetting]
  )

  const setTheme = useCallback(
    (value: 'light' | 'dark' | 'system') => updateSetting('theme', value),
    [updateSetting]
  )

  // ─── Java detection ──────────────────────────────────────
  const [detectingJava, setDetectingJava] = useState(false)
  const [javaInstallations, setJavaInstallations] = useState<JavaInstallation[]>([])

  const detectJava = useCallback(async () => {
    setDetectingJava(true)
    try {
      const installations = await window.api.java.detect()
      setJavaInstallations(installations)
      if (installations.length > 0) {
        await setJavaPath(installations[0].path)
      }
    } catch {
      setJavaInstallations([])
    } finally {
      setDetectingJava(false)
    }
  }, [setJavaPath])

  return {
    // State
    settings,
    loading,
    saving,
    detectingJava,
    javaInstallations,

    // Setters
    setJavaPath,
    setGameDir,
    setMemory,
    setJvmArgs,
    setOfflineUsername,
    setTheme,
    detectJava,

    // Refresh
    reload: loadSettings
  }
}
