import { useCallback } from 'react'
import { useAuthStore } from '../store/authStore'
import type { AuthSession } from '../../../shared/types'

declare global {
  interface Window {
    api: {
      auth: {
        login: (username?: string) => Promise<AuthSession | null>
        logout: () => Promise<void>
        getSession: () => Promise<AuthSession | null>
        refresh: () => Promise<AuthSession | null>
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
        onWindowError: (cb: (data: import('../../../shared/types').WindowErrorPayload) => void) => () => void
      }
      libraries: {
        verifyFiles: () => Promise<import('../../../shared/types').LibraryVerifyResult>
      }
    }
  }
}

/**
 * Auth state management hook.
 *
 * Bridges renderer auth state to the main process via IPC.
 * Simplified for MSMC — no more push event subscriptions.
 */
export function useAuth() {
  const store = useAuthStore()

  const loginMicrosoft = useCallback(async () => {
    store.setUiState('authenticating')
    store.setError(null)
    try {
      const session = await window.api.auth.login()
      if (session) {
        store.setSession(session)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error de autenticación'
      // Silent return to idle when user cancels (closes BrowserWindow)
      if (/cancel|close|cerr|abort|closed/i.test(message)) {
        store.setUiState('unauthenticated')
        return
      }
      store.setError(message)
    }
  }, [store])

  const loginOffline = useCallback(
    async (username: string) => {
      store.setUiState('authenticating')
      store.setError(null)
      try {
        const session = await window.api.auth.login(username)
        if (session) store.setSession(session)
      } catch (err: unknown) {
        store.setError(err instanceof Error ? err.message : 'Failed to create offline session')
      }
    },
    [store]
  )

  const logout = useCallback(async () => {
    await window.api.auth.logout()
    store.setSession(null)
  }, [store])

  const dismissError = useCallback(() => {
    store.setError(null)
  }, [store])

  return {
    // State
    uiState: store.uiState,
    session: store.session,
    error: store.error,

    // Actions
    loginMicrosoft,
    loginOffline,
    logout,
    dismissError
  }
}
