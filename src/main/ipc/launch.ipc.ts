import { ipcMain, BrowserWindow, dialog } from 'electron'
import { existsSync } from 'fs'
import { LAUNCH_PLAY, LAUNCH_CANCEL, LAUNCH_LOG, LAUNCH_STATUS } from '../../shared/ipcChannels'
import type { LaunchConfig, LaunchHandle, LaunchState } from '../../shared/types'
import { getModpack } from '../services/ModpackManager'
import { detectJavaVersions, downloadAndInstallTemurin21, getManagedJavaPath } from '../services/JavaManager'
import { getSession } from '../services/AuthService'
import { getConfig, getAllConfig } from '../store/configStore'
import { launchModpack } from '../services/LaunchPipeline'

// ─── Helpers ────────────────────────────────────────────

function emitToRenderers(channel: string, data: unknown): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  })
}

// ─── State ──────────────────────────────────────────────

let activeLaunchHandle: LaunchHandle | null = null

// ─── Java 21+ Check & Install ───────────────────────────

/**
 * Ensure a Java 21+ runtime is available.
 *
 * 1. Check config and system for Java 21+ installations
 * 2. Check managed Temurin 21 directory
 * 3. If none found, prompt user to install Temurin 21
 * 4. If user accepts, download and install
 *
 * Returns the java executable path, or throws if user declines.
 */
async function ensureJava21(configJavaPath?: string | null): Promise<string> {
  // 1. Config takes priority
  if (configJavaPath && existsSync(configJavaPath)) {
    return configJavaPath
  }

  const storedPath = getConfig('javaPath')
  if (storedPath && existsSync(storedPath)) {
    return storedPath
  }

  // 2. Check system for Java 21+
  const systemJava = await detectJavaVersions()
  const java21 = systemJava.find((j) => j.version >= 21)
  if (java21) return java21.path

  // 3. Check managed Temurin 21
  const managedJava = getManagedJavaPath()
  if (managedJava) return managedJava

  // 4. No Java 21+ found — prompt user
  const win = BrowserWindow.getFocusedWindow()
  if (!win) throw new Error('No window available for Java install dialog')

  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Java requerido',
    message: 'No se encontró Java 21 o superior en tu sistema.',
    detail: '¿Querés instalar Eclipse Temurin 21 automáticamente? Es necesario para ejecutar Minecraft 1.21+.',
    buttons: ['Permitir', 'Rechazar'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  })

  if (response !== 0) {
    throw new Error('Java 21 o superior es necesario. Instalalo manualmente desde https://adoptium.net/')
  }

  // 5. Download and install
  emitToRenderers(LAUNCH_STATUS, { status: 'launching', message: 'Instalando Java Temurin 21...' })
  const javaPath = await downloadAndInstallTemurin21()
  return javaPath
}

// ─── Handler Registration ───────────────────────────────

/**
 * Register launch IPC handlers.
 *
 * - `launch:play` — launches a modpack by ID using the simplified pipeline
 * - `launch:cancel` — cancels the active launch
 */
export function registerLaunchIpc(): void {
  ipcMain.handle(LAUNCH_PLAY, async (_event, config: LaunchConfig): Promise<{ pid: number }> => {
    try {
      // Get modpack from ModpackManager
      const modpack = getModpack(config.modpackId)
      if (!modpack) {
        throw new Error(`Modpack "${config.modpackId}" is not installed`)
      }

      // Get current auth session
      const session = getSession()
      if (!session) {
        throw new Error('Not authenticated')
      }

      // Get Java path (auto-detect or install Temurin 21 if missing)
      const javaPath = await ensureJava21(config.javaPath)

      // Determine game directory
      const settings = getAllConfig()
      const gameDir = config.gameDir || modpack.dir

      // Launch!
      const handle = await launchModpack(
        session,
        modpack.dir,
        modpack.manifest,
        {
          modpackId: config.modpackId,
          javaPath,
          memory: settings.memory,
          jvmArgs: config.jvmArgs || settings.jvmArgs,
          gameDir,
          useRamDisk: config.useRamDisk
        },
        (line: string, level: 'stdout' | 'stderr') => {
          emitToRenderers(LAUNCH_LOG, { line, level })
        },
        (state: LaunchState) => {
          emitToRenderers(LAUNCH_STATUS, state)
        }
      )

      activeLaunchHandle = handle
      return { pid: handle.pid }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      emitToRenderers(LAUNCH_STATUS, { status: 'error', error: { code: 'LAUNCH_FAILED', userMessage: msg, recoverable: true } })
      throw new Error(msg)
    }
  })

  ipcMain.handle(LAUNCH_CANCEL, (): void => {
    if (activeLaunchHandle) {
      activeLaunchHandle.cancel()
      activeLaunchHandle = null
    }
  })
}
