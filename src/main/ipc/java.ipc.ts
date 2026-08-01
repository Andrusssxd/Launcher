import { ipcMain, dialog } from 'electron'
import {
  JAVA_DETECT,
  JAVA_SELECT_PATH,
  JAVA_CLEAR_CACHE,
  JAVA_RESCAN,
} from '../../shared/ipcChannels'
import {
  detectJavaVersions,
  clearJavaCache,
} from '../services/JavaManager'
import type { JavaInstallation } from '../../shared/types'

/**
 * Register Java IPC handlers.
 */
export function registerJavaIpc(): void {
  ipcMain.handle(JAVA_DETECT, async (): Promise<JavaInstallation[]> => {
    return detectJavaVersions()
  })

  /**
   * java:select-path — Opens a native file dialog for Java executable selection.
   * Returns the selected path, or null if cancelled.
   */
  ipcMain.handle(JAVA_SELECT_PATH, async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Seleccionar ejecutable de Java',
      properties: ['openFile'],
      filters: [{ name: 'Ejecutable de Java', extensions: ['exe'] }],
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  })

  /**
   * java:clear-cache — Clears the detected Java path cache.
   */
  ipcMain.handle(JAVA_CLEAR_CACHE, async (): Promise<void> => {
    clearJavaCache()
  })

  /**
   * java:rescan — Forces full Java detection, updates cache, returns result.
   */
  ipcMain.handle(JAVA_RESCAN, async (): Promise<{
    path: string
    version: number
    vendor: string
  } | null> => {
    const installations = await detectJavaVersions()
    if (installations.length === 0) return null

    const best = installations[0]
    return {
      path: best.path,
      version: best.version,
      vendor: best.vendor,
    }
  })

}
