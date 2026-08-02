import { ipcMain } from 'electron'
import { AUTH_LOGIN, AUTH_LOGOUT, AUTH_REFRESH, AUTH_GET_SESSION } from '../../shared/ipcChannels'
import type { PremiumSession } from '../../shared/types'
import {
  startMicrosoftLogin,
  logout,
  refreshMicrosoftToken,
  getSession,
  setSession,
  createOfflineSession,
  initializeAuth
} from '../services/AuthService'
import type { AuthSession } from '../../shared/types'

/**
 * Register auth IPC handlers.
 */
export function registerAuthIpc(): void {
  ipcMain.handle(
    AUTH_LOGIN,
    async (_event, payload?: { provider?: string; offlineUsername?: string }): Promise<AuthSession | null> => {
      if (payload?.provider === 'offline' && payload.offlineUsername) {
        const session = createOfflineSession(payload.offlineUsername)
        setSession(session)
        return session
      }

      // Microsoft OAuth via MSMC — synchronous invoke, returns session directly
      const session = await startMicrosoftLogin()
      return session
    }
  )

  ipcMain.handle(AUTH_LOGOUT, (): void => {
    logout()
  })

  ipcMain.handle(AUTH_REFRESH, async (): Promise<PremiumSession | null> => {
    return refreshMicrosoftToken()
  })

  ipcMain.handle(AUTH_GET_SESSION, async (): Promise<AuthSession | null> => {
    let session = getSession()
    if (!session) {
      await initializeAuth()
      session = getSession()
    }
    return session
  })
}
