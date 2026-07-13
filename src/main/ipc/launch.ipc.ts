import { ipcMain, BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import {
  LAUNCH_PLAY,
  LAUNCH_CANCEL,
  LAUNCH_LOG,
  LAUNCH_STATUS,
  JAVA_WARNING_RESPONSE,
  JAVA_SHOW_WARNING,
} from '../../shared/ipcChannels'
import type {
  LaunchConfig,
  LaunchHandle,
  LaunchState,
  DetectionSource,
  JavaWarningDialogResult,
} from '../../shared/types'
import { getModpack } from '../services/ModpackManager'
import { ensureJava, detectJavaVersions } from '../services/JavaManager'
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

// ─── Java Resolution with Warning Dialog ────────────────

/**
 * Resolve a Java path for launching a modpack.
 *
 * 1. Calls `ensureJava(requiredVersion)` to find a suitable Java installation
 * 2. If found, returns the path immediately
 * 3. If not found, detects available Java installations and shows a warning dialog
 * 4. Handles user choices: Continue Anyway, Browse..., Cancel
 *
 * @param requiredVersion - Java version required by the modpack (from ModpackMeta.javaVersion)
 * @param configJavaPath - Optional manual javaPath from LaunchConfig
 * @param showWarning - Function to show the warning dialog and return user's choice
 * @returns The Java path to use, or null if launch should be cancelled
 */
export async function resolveJavaForLaunch(
  requiredVersion: number,
  configJavaPath: string | null | undefined,
  showWarning: (source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>
): Promise<string | null> {
  // Step 1: Try to find Java meeting the required version
  const javaPath = await ensureJava(requiredVersion)
  if (javaPath) return javaPath

  // Step 2: No suitable Java found — detect what's available
  const allJava = await detectJavaVersions()
  const bestMatch = allJava[0] ?? null

  const detectionSource: DetectionSource = bestMatch
    ? (bestMatch.isDefault ? 'path' : 'well-known')
    : 'none'

  const warningSource: JavaWarningDialogResult['source'] = {
    requiredVersion,
    foundVersion: bestMatch?.version ?? null,
    vendor: bestMatch?.vendor ?? null,
    detectionSource,
    path: bestMatch?.path ?? null,
  }

  // Step 3: Show warning dialog and wait for user response
  const result = await showWarning(warningSource)

  if (result.action === 'cancel') return null
  if (result.manualSelection) return result.manualSelection
  // Continue Anyway — use the best match despite version mismatch
  return bestMatch?.path ?? null
}

/**
 * Show a Java warning dialog via the renderer and wait for the response.
 *
 * Sends the warning data via IPC event and awaits the user's choice
 * through the java:warning-response channel.
 */
export function showJavaWarningDialog(
  source: JavaWarningDialogResult['source']
): Promise<JavaWarningDialogResult> {
  return new Promise((resolve) => {
    const handler = (_event: Electron.IpcMainInvokeEvent, result: JavaWarningDialogResult): void => {
      try {
        ipcMain.removeHandler(JAVA_WARNING_RESPONSE)
      } catch {
        // May already be removed
      }
      resolve(result)
    }

    ipcMain.handle(JAVA_WARNING_RESPONSE, handler)

    const win = BrowserWindow.getFocusedWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(JAVA_SHOW_WARNING, source)
    } else {
      try {
        ipcMain.removeHandler(JAVA_WARNING_RESPONSE)
      } catch {
        // ignore
      }
      resolve({ action: 'cancel', source })
    }
  })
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

      // Resolve Java path using version from ModpackMeta
      const javaPath = await resolveJavaForLaunch(
        modpack.manifest.javaVersion,
        config.javaPath,
        showJavaWarningDialog
      )

      if (!javaPath) {
        // User cancelled the warning dialog — abort launch
        emitToRenderers(LAUNCH_STATUS, { status: 'idle' })
        throw new Error('Launch cancelled by user')
      }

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
          useRamDisk: config.useRamDisk,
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
      emitToRenderers(LAUNCH_STATUS, {
        status: 'error',
        error: { code: 'LAUNCH_FAILED', userMessage: msg, recoverable: true },
      })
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
