import { ipcMain, dialog } from 'electron'
import { readFile } from 'fs/promises'
import {
  SKIN_SELECT_FILE,
  SKIN_READ_BASE64,
  SKIN_ELYBY_RESOLVE,
  SKIN_ELYBY_CLEAR_CACHE,
} from '../../shared/ipcChannels'
import { resolve, clearSkinCache } from '../services/SkinService'
import type { ElybyResolveResult } from '../../shared/types'

export function registerSkinIpc(): void {
  ipcMain.handle(SKIN_SELECT_FILE, async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Skin PNG', extensions: ['png'] }]
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle(SKIN_READ_BASE64, async (_event, filePath: string) => {
    const buffer = await readFile(filePath)
    return `data:image/png;base64,${buffer.toString('base64')}`
  })

  /**
   * skin:elyby-resolve — Resolve skin+cape for a username through the Ely.by
   * skin system (local PNG override, then Ely.by, then default).
   */
  ipcMain.handle(
    SKIN_ELYBY_RESOLVE,
    async (_event, payload: { username: string }): Promise<ElybyResolveResult> => {
      return resolve(payload.username)
    }
  )

  /**
   * skin:elyby-clear-cache — Delete the whole Ely.by skin cache directory.
   */
  ipcMain.handle(SKIN_ELYBY_CLEAR_CACHE, async (): Promise<void> => {
    clearSkinCache()
  })
}
