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
import { ensureJava, detectJavaVersions, getManagedJavaPath, downloadAndInstallTemurin } from '../services/JavaManager'
import { getSession } from '../services/AuthService'
import { getConfig, getAllConfig } from '../store/configStore'
import { launchModpack, cancelLaunch } from '../services/LaunchPipeline'
import { AppError, ErrorCode } from '../../shared/errors'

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

// ─── Constants ──────────────────────────────────────────

const JAVA_WARNING_TIMEOUT_MS = 15000

// ─── Java Resolution with Warning Dialog ────────────────

/**
 * Resolve a Java path for launching a modpack.
 *
 * 1. Calls `ensureJava(requiredVersion)` to find a suitable Java installation
 * 2. If found, returns the path immediately
 * 3. If not found, auto-installs a managed Temurin runtime for the required
 *    version (reusing an existing install when present)
 * 4. If auto-install fails or is not applicable, detects available Java
 *    installations and shows a warning dialog
 * 5. Handles user choices: Continue Anyway, Browse..., Cancel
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
  // Step 0: Explicitly configured Java path wins — validate it exists, use it as-is.
  // The user deliberately selected it in Settings, so we honor it even if it does not
  // match the required version (a mismatch warning would be redundant here).
  if (configJavaPath && existsSync(configJavaPath)) {
    return configJavaPath
  }

  // Step 1: Try to find Java meeting the required version
  const javaPath = await ensureJava(requiredVersion)
  if (javaPath) return javaPath

  // Step 2: No suitable Java found — auto-install a managed Temurin runtime for
  // the required version (TLauncher-style: downloaded once, reused forever).
  // A specific version is required for this; version 0 (unspecified) falls
  // through to the warning dialog.
  if (requiredVersion > 0) {
    try {
      const existingManaged = getManagedJavaPath(requiredVersion)
      if (existingManaged) return existingManaged

      const managedPath = await downloadAndInstallTemurin(requiredVersion, (pct: number) => {
        emitToRenderers(LAUNCH_STATUS, {
          status: 'checking_java',
          progress: {
            layer: 'download',
            progress: pct,
            message: `Descargando Java ${requiredVersion} (Temurin)...`,
          },
        })
      })
      return managedPath
    } catch (err) {
      // Download failed — log and fall through to the existing warning dialog.
      console.error(`Failed to auto-install Temurin ${requiredVersion}:`, err)
    }
  }

  // Step 3: No suitable Java found — detect what's available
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

  // Step 4: Show warning dialog and wait for user response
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
 * through the java:warning-response channel. Bounded by a hard timeout so a
 * missing/broken renderer listener can never deadlock the launch flow.
 */
export function showJavaWarningDialog(
  source: JavaWarningDialogResult['source']
): Promise<JavaWarningDialogResult> {
  return new Promise((resolve) => {
    let settled = false
    let timer: NodeJS.Timeout | undefined

    const settle = (result: JavaWarningDialogResult): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        ipcMain.removeHandler(JAVA_WARNING_RESPONSE)
      } catch {
        // Handler already removed — nothing to clean up
      }
      resolve(result)
    }

    // Hard timeout — treat a silent renderer as an implicit cancel.
    timer = setTimeout(() => {
      settle({ action: 'cancel', source })
    }, JAVA_WARNING_TIMEOUT_MS)

    const handler = (_event: Electron.IpcMainInvokeEvent, result: JavaWarningDialogResult): void => {
      settle(result)
    }

    try {
      ipcMain.handle(JAVA_WARNING_RESPONSE, handler)
    } catch {
      // A previous dialog never settled and still owns the channel — do not
      // override it; resolve this one as cancel instead of leaking a handler.
      settle({ action: 'cancel', source })
      return
    }

    emitToRenderers(JAVA_SHOW_WARNING, source)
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

      // Signal the renderer that Java resolution is starting, BEFORE any
      // ensureJava/detectJavaVersions work runs (D4).
      emitToRenderers(LAUNCH_STATUS, { status: 'checking_java' })

      // Resolve Java path using version from ModpackMeta
      const javaPath = await resolveJavaForLaunch(
        modpack.manifest.javaVersion,
        config.javaPath,
        showJavaWarningDialog
      )

      if (!javaPath) {
        // User cancelled the warning dialog — abort launch
        emitToRenderers(LAUNCH_STATUS, { status: 'idle' })
        throw new AppError(ErrorCode.LAUNCH_CANCELED, 'Launch cancelled by user', false)
      }

      // Register a provisional handle BEFORE the (potentially slow) launch
      // pipeline runs, so a cancel arriving mid-build/mid-download is honored.
      // It forwards to cancelLaunch() until the real handle is available.
      const handle: LaunchHandle = {
        pid: 0,
        exitCode: new Promise<number | null>(() => {}),
        cancel: () => cancelLaunch(),
      }
      activeLaunchHandle = handle

      // Determine game directory
      const settings = getAllConfig()
      const gameDir = config.gameDir || modpack.dir

      // Launch!
      const realHandle = await launchModpack(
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

      // Swap the provisional handle for the real one (keeps the reference alive).
      handle.pid = realHandle.pid
      handle.exitCode = realHandle.exitCode
      handle.cancel = realHandle.cancel

      return { pid: realHandle.pid }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (err instanceof AppError && err.code === ErrorCode.LAUNCH_CANCELED) {
        // Cancel is not a failure — end the launch state on idle, not error.
        emitToRenderers(LAUNCH_STATUS, { status: 'idle' })
        throw new Error(`[${ErrorCode.LAUNCH_CANCELED}] ${msg}`)
      }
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
