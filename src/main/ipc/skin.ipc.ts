import { ipcMain, dialog } from 'electron'
import { readFile } from 'fs/promises'
import { SKIN_SELECT_FILE, SKIN_READ_BASE64 } from '../../shared/ipcChannels'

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
}
