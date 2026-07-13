import { ipcMain } from 'electron'
import { JAVA_DETECT } from '../../shared/ipcChannels'
import { detectJavaVersions } from '../services/JavaManager'
import type { JavaInstallation } from '../../shared/types'

/**
 * Register Java IPC handlers.
 */
export function registerJavaIpc(): void {
  ipcMain.handle(JAVA_DETECT, async (): Promise<JavaInstallation[]> => {
    return detectJavaVersions()
  })
}