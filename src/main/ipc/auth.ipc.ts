import { ipcMain } from 'electron'
import { AUTH_LOGIN, AUTH_LOGOUT, AUTH_REFRESH, AUTH_GET_SESSION } from '../../shared/ipcChannels'
import {
  startMicrosoftLogin,
  cancelMicrosoftLogin,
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

      // Microsoft OAuth — async, emits events for device code, progress, complete, error
      // Return null so the renderer knows to wait for events
      startMicrosoftLogin().catch(console.error)
      return null
    }
  )

  ipcMain.handle('auth:cancel', (): void => {
    cancelMicrosoftLogin()
  })

  ipcMain.handle(AUTH_LOGOUT, (): void => {
    logout()
  })

  ipcMain.handle(AUTH_REFRESH, async (): Promise<boolean> => {
    return refreshMicrosoftToken()
  })

  ipcMain.handle(AUTH_GET_SESSION, async (): Promise<AuthSession | null> => {
    let session = getSession()
    if (!session) {
      // No in-memory session — try to restore from stored refresh token
      await initializeAuth()
      session = getSession()
    }
    return session
  })
}
