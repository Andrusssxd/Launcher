import { ipcMain, app } from 'electron'
import { APP_VERSION } from '../../shared/ipcChannels'
import { registerConfigIpc } from './config.ipc'
import { registerAuthIpc } from './auth.ipc'
import { registerJavaIpc } from './java.ipc'
import { registerLaunchIpc } from './launch.ipc'
import { registerUpdaterIpc } from './updater.ipc'
import { registerModpackIpc } from './modpack.ipc'
import { registerSkinIpc } from './skin.ipc'
import { registerLibrariesIpc } from './libraries.ipc'

/**
 * Register all IPC handlers.
 *
 * Call this during app startup before creating the BrowserWindow
 * (or immediately after — handlers can be registered any time).
 */
export function registerAllIpcHandlers(): void {
  ipcMain.handle(APP_VERSION, () => app.getVersion())

  registerConfigIpc()
  registerAuthIpc()
  registerJavaIpc()
  registerLaunchIpc()
  registerUpdaterIpc()
  registerModpackIpc()
  registerSkinIpc()
  registerLibrariesIpc()
}
