import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { getConfig } from '../store/configStore'
import type { UpdateInfo, DownloadProgress, UpdateCheckResponse } from '../../shared/types'

// ─── Configuration ──────────────────────────────────────

autoUpdater.autoDownload = false
autoUpdater.autoInstallOnAppQuit = true

// ─── State ──────────────────────────────────────────────

/**
 * The latest known available update, or null if none.
 */
let updateAvailable: UpdateInfo | null = null

/**
 * Whether a check is currently in progress.
 */
let checking = false

/**
 * Timestamp of the last completed check (ms since epoch).
 */
let lastCheckTimestamp: number = 0

/**
 * Whether the autoUpdater has been initialised (events wired).
 */
let initialised = false

// ─── Emit helpers ───────────────────────────────────────

function emitEvent(channel: string, data: unknown): void {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  })
}

function emitProgress(progress: DownloadProgress): void {
  emitEvent('updater:progress', progress)
}

function emitReady(version: string): void {
  emitEvent('updater:ready', { version })
}

// ─── Skip-version check ─────────────────────────────────

/**
 * Returns true if the given version should be skipped (user chose to skip it).
 */
function isVersionSkipped(version: string): boolean {
  try {
    const skipped = getConfig('skippedUpdateVersion')
    return skipped === version
  } catch {
    return false
  }
}

// ─── Event wiring (called once) ─────────────────────────

/**
 * Wire up all autoUpdater events.
 * Safe to call multiple times — only wires once.
 */
function init(): void {
  if (initialised) return
  initialised = true

  autoUpdater.on('checking-for-update', () => {
    checking = true
  })

  autoUpdater.on('update-available', (info) => {
    checking = false
    lastCheckTimestamp = Date.now()

    const version = info.version || ''

    // Check if this version was skipped
    if (isVersionSkipped(version)) {
      console.log(`[UpdaterService] Version ${version} is skipped — ignoring`)
      updateAvailable = null
      return
    }

    updateAvailable = {
      version,
      releaseDate: info.releaseDate ?? '',
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : '',
      isMandatory: !!info.releaseDate
    }

    // Auto-download the update
    try {
      autoUpdater.downloadUpdate()
    } catch (err) {
      console.error('[UpdaterService] Failed to start download:', err)
    }
  })

  autoUpdater.on('update-not-available', () => {
    checking = false
    lastCheckTimestamp = Date.now()
    updateAvailable = null
  })

  autoUpdater.on('error', (err) => {
    checking = false
    lastCheckTimestamp = Date.now()
    console.error('[UpdaterService] Error:', err.message || err)
  })

  autoUpdater.on('download-progress', (progressObj) => {
    emitProgress({
      stage: 'updater',
      total: progressObj.total,
      completed: progressObj.transferred,
      current: 'Downloading update...',
      speedBytesPerSec: progressObj.bytesPerSecond
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    const version = info.version || ''
    updateAvailable = {
      version,
      releaseDate: info.releaseDate ?? '',
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : '',
      isMandatory: !!info.releaseDate
    }
    emitReady(version)
  })
}

// ─── Public API ─────────────────────────────────────────

/**
 * Initialise the updater and perform an initial check.
 *
 * Call this once shortly after app start (e.g. after a 5s delay).
 */
export function initUpdater(): void {
  init()

  // Defer the first check slightly so the app can settle
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch((err) => {
      // Silently ignore "no published versions" — expected before first release
      const msg = err?.message ?? ''
      if (msg.includes('No published versions')) {
        console.log('[UpdaterService] No releases yet — skipping update check')
      } else {
        console.error('[UpdaterService] Initial check failed:', err)
      }
    })
  }, 5000)
}

/**
 * Perform a manual update check.
 * Returns the current version and any available update.
 */
export async function checkForUpdates(): Promise<UpdateCheckResponse> {
  init()

  if (!checking) {
    try {
      autoUpdater.checkForUpdates()
    } catch (err) {
      console.error('[UpdaterService] checkForUpdates failed:', err)
    }
  }

  return {
    currentVersion: app.getVersion(),
    update: updateAvailable
  }
}

/**
 * Get the current cached update status (no network request).
 */
export function getUpdateStatus(): UpdateCheckResponse {
  return {
    currentVersion: app.getVersion(),
    update: updateAvailable
  }
}

/**
 * Quit and install the downloaded update.
 */
export function installUpdate(): void {
  autoUpdater.quitAndInstall()
}

/**
 * Get the timestamp of the last completed check.
 */
export function getLastCheckTimestamp(): number {
  return lastCheckTimestamp
}
