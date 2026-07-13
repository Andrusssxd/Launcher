import { ipcMain } from 'electron'
import { CONFIG_GET, CONFIG_SET, CONFIG_GET_ALL } from '../../shared/ipcChannels'
import { getConfig, setConfig, getAllConfig } from '../store/configStore'
import type { AppSettings } from '../../shared/types'

/**
 * Register config IPC handlers.
 *
 * Handlers run in the main process and perform Zod validation
 * before persisting values.
 */
export function registerConfigIpc(): void {
  ipcMain.handle(CONFIG_GET, (_event, payload: { key: string }) => {
    const { key } = payload
    return getConfig(key as any)
  })

  ipcMain.handle(CONFIG_SET, (_event, payload: { key: string; value: unknown }) => {
    const { key, value } = payload
    setConfig(key as any, value as any)
  })

  ipcMain.handle(CONFIG_GET_ALL, () => {
    return getAllConfig()
  })

  // Convenience handlers matching preload API
  ipcMain.handle('settings:get', (): AppSettings => {
    return getAllConfig()
  })

  ipcMain.handle('settings:set', (_event, settings: Partial<AppSettings>): void => {
    const current = getAllConfig()
    const updated = { ...current, ...settings }
    // Save each key individually through the schema-validated setter
    for (const [key, value] of Object.entries(updated)) {
      setConfig(key as any, value as any)
    }
  })
}
