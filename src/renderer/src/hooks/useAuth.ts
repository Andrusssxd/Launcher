import { useEffect, useCallback } from 'react'
import { useAuthStore } from '../store/authStore'
import type { AuthSession } from '../../../shared/types'

declare global {
  interface Window {
    api: {
      auth: {
        login: (username?: string) => Promise<AuthSession | null>
        logout: () => Promise<void>
        getSession: () => Promise<AuthSession | null>
        cancelLogin: () => Promise<void>
        onDeviceCode: (cb: (data: { userCode: string; verificationUri: string; expiresIn: number }) => void) => () => void
        onPolling: (cb: (data: { status: string }) => void) => () => void
        onProgress: (cb: (data: { step: string }) => void) => () => void
        onComplete: (cb: (data: AuthSession) => void) => () => void
        onError: (cb: (data: { code: string; userMessage: string; recoverable: boolean }) => void) => () => void
      }
      modpack: {
        list: () => Promise<import('../../../shared/types').ModpackEntry[]>
        install: (meta: import('../../../shared/types').ModpackMeta) => Promise<string>
        launch: (config: import('../../../shared/types').LaunchConfig) => Promise<import('../../../shared/types').LaunchHandle>
        delete: (id: string) => Promise<void>
        unlink: (id: string) => Promise<void>
        installByCode: (code: string, repoOwner: string, repoName: string) => Promise<void>
        fetchManifest: (code: string, repoOwner: string, repoName: string) => Promise<import('../../../shared/types').ModpackMeta>
        saveLocalManifest: (id: string, updates: Partial<import('../../../shared/types').ModpackMeta>) => Promise<void>
        checkUpdates: () => Promise<import('../../../shared/types').ModpackUpdateInfo[]>
        updateByCode: (id: string) => Promise<void>
        onProgress: (cb: (progress: import('../../../shared/types').ObfuscationProgress) => void) => () => void
        cancel: () => Promise<void>
        onStatus: (cb: (state: import('../../../shared/types').LaunchState) => void) => () => void
      }
      launch: {
        play: (config: import('../../../shared/types').LaunchConfig) => Promise<import('../../../shared/types').LaunchHandle>
        cancel: () => Promise<void>
        onStatus: (cb: (state: import('../../../shared/types').LaunchState) => void) => () => void
        onProgress: (cb: (data: { stage: string; progress: import('../../../shared/types').DownloadProgress }) => void) => () => void
        onLog: (cb: (data: { line: string; level: 'stdout' | 'stderr' }) => void) => () => void
        onError: (cb: (data: { code: string; userMessage: string; recoverable: boolean }) => void) => void
      }
      versions: {
        list: (payload?: { type?: 'release' | 'snapshot' }) => Promise<string[]>
        resolve: (payload: { id: string }) => Promise<import('../../../shared/types').ResolvedVersion>
        onDownloadProgress: (cb: (data: import('../../../shared/types').DownloadProgress) => void) => () => void
      }
      java: {
        detect: () => Promise<import('../../../shared/types').JavaInstallation[]>
        selectJavaPath: () => Promise<string | null>
        clearJavaCache: () => Promise<void>
        rescanJava: () => Promise<{ path: string; version: number; vendor: string } | null>
        onShowWarning: (cb: (data: import('../../../shared/types').JavaWarningDialogResult['source']) => void) => () => void
        respondWarning: (result: import('../../../shared/types').JavaWarningDialogResult) => Promise<void>
      }
      skin: {
        selectFile: () => Promise<string | null>
        readBase64: (path: string) => Promise<string>
      }
      settings: {
        get: () => Promise<import('../../../shared/types').AppSettings>
        set: (settings: Partial<import('../../../shared/types').AppSettings>) => Promise<void>
      }
      updater: {
        check: () => Promise<import('../../../shared/types').UpdateCheckResponse>
        install: () => Promise<void>
        onProgress: (cb: (progress: import('../../../shared/types').DownloadProgress) => void) => () => void
        onReady: (cb: (data: { version: string }) => void) => () => void
      }
      app: {
        version: () => Promise<string>
        platform: () => NodeJS.Platform
      }
    }
  }
}

/**
 * Auth state management hook.
 *
 * Bridges renderer auth state to the main process via IPC.
 * Handles event subscriptions for device code, progress, completion, and errors.
 */
export function useAuth() {
  const store = useAuthStore()

  useEffect(() => {
    // Subscribe to auth events from main process
    const unsubDeviceCode = window.api.auth.onDeviceCode((data) => {
      store.setDeviceCode(data)
    })

    const unsubPolling = window.api.auth.onPolling((data) => {
      if (data.status === 'waiting') {
        store.setUiState('polling')
      } else if (data.status === 'authenticated') {
        store.setUiState('authenticated')
      } else if (data.status === 'expired') {
        store.setError({
          code: 'AUTH_POLL_EXPIRED',
          userMessage: 'Login session expired. Please try again.',
          recoverable: true
        })
      }
    })

    const unsubProgress = window.api.auth.onProgress((data) => {
      store.setAuthStep(data.step as 'xbl' | 'xsts' | 'mc' | 'profile')
    })

    const unsubComplete = window.api.auth.onComplete((session) => {
      store.setSession(session)
    })

    const unsubError = window.api.auth.onError((error) => {
      store.setError(error)
    })

    return () => {
      unsubDeviceCode()
      unsubPolling()
      unsubProgress()
      unsubComplete()
      unsubError()
    }
  }, [store])

  const loginMicrosoft = useCallback(async () => {
    store.setUiState('authenticating')
    await window.api.auth.login()
  }, [store])

  const loginOffline = useCallback(async () => {
    store.setUiState('authenticating')
    try {
      const session = await window.api.auth.login(store.offlineUsername)
      if (session) store.setSession(session)
    } catch (err: unknown) {
      store.setError({
        code: 'AUTH_OFFLINE_FAILED',
        userMessage: err instanceof Error ? err.message : 'Failed to create offline session',
        recoverable: true
      })
    }
  }, [store])

  const logout = useCallback(async () => {
    await window.api.auth.logout()
    store.setSession(null)
  }, [store])

  const toggleOfflineMode = useCallback(
    (enabled: boolean) => {
      store.setOfflineMode(enabled)
    },
    [store]
  )

  const setOfflineUsername = useCallback(
    (username: string) => {
      // Alphanumeric + underscores + hyphens, max 16 chars
      const sanitized = username.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)
      store.setOfflineUsername(sanitized)
    },
    [store]
  )

  const dismissError = useCallback(() => {
    store.setError(null)
  }, [store])

  return {
    // State
    uiState: store.uiState,
    session: store.session,
    deviceCode: store.deviceCode,
    authStep: store.authStep,
    error: store.error,
    offlineMode: store.offlineMode,
    offlineUsername: store.offlineUsername,

    // Actions
    loginMicrosoft,
    loginOffline,
    logout,
    toggleOfflineMode,
    setOfflineUsername,
    dismissError
  }
}
