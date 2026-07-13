import { ipcMain } from 'electron'
import { UPDATER_CHECK, UPDATER_INSTALL } from '../../shared/ipcChannels'
import { checkForUpdates, installUpdate } from '../services/UpdaterService'

/**
 * Register updater IPC handlers.
 *
 * - `updater:check` — triggers an update check and returns current status
 * - `updater:install` — quits and installs the downloaded update
 */
export function registerUpdaterIpc(): void {
  ipcMain.handle(UPDATER_CHECK, async (): Promise<ReturnType<typeof checkForUpdates>> => {
    try {
      return await checkForUpdates()
    } catch (err) {
      console.error('[updater.ipc] check failed:', err)
      return {
        currentVersion: '0.0.0',
        update: null
      }
    }
  })

  ipcMain.handle(UPDATER_INSTALL, (): void => {
    try {
      installUpdate()
    } catch (err) {
      console.error('[updater.ipc] install failed:', err)
    }
  })
}
