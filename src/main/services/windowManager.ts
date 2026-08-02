import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'

/**
 * Dependency seam for window creation — lets tests inject a fake
 * BrowserWindow constructor without mocking Electron (D1).
 */
export interface ManagedWindowDeps {
  createBrowserWindow: (opts: BrowserWindowConstructorOptions) => BrowserWindow
}

/** Reasons surfaced through `surfaceError`, mapped to UI messages by the caller. */
export const WINDOW_ERROR_REASONS = {
  LOAD_FAILED: 'WINDOW_LOAD_FAILED',
  RENDER_PROCESS_GONE: 'RENDER_PROCESS_GONE'
} as const

export interface ManagedWindowResult {
  win: BrowserWindow
  /**
   * Live-bound error callback: the window's load-failure/crash handlers
   * invoke it. Callers may replace it (e.g. to forward the error to the
   * renderer over IPC) — internal handlers read the property at call
   * time, so the replacement is picked up.
   */
  surfaceError: (reason: string) => void
}

/**
 * Creates a BrowserWindow with a bounded visibility guarantee (D1):
 *
 * - `ready-to-show` clears the fallback timer and shows the window.
 * - A fallback timer armed on `did-start-loading` calls `show()` once
 *   after `fallbackShowDelayMs` when the window is still hidden — the
 *   app is never stuck invisible even if `ready-to-show` never fires.
 * - `did-fail-load` reloads once; a second failure shows the window and
 *   surfaces an error.
 * - `render-process-gone` shows the window and surfaces an error — never
 *   an invisible app after a GPU/renderer crash.
 */
export function createManagedWindow(
  deps: ManagedWindowDeps,
  opts: BrowserWindowConstructorOptions,
  fallbackShowDelayMs = 8000
): ManagedWindowResult {
  const win = deps.createBrowserWindow(opts)
  const result: ManagedWindowResult = {
    win,
    surfaceError: () => {}
  }

  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let hasReloaded = false

  const clearFallbackTimer = (): void => {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
  }

  const showIfHidden = (): void => {
    if (!win.isVisible()) {
      win.show()
    }
  }

  const armFallbackTimer = (): void => {
    clearFallbackTimer()
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null
      showIfHidden()
    }, fallbackShowDelayMs)
  }

  win.once('ready-to-show', () => {
    clearFallbackTimer()
    showIfHidden()
  })

  win.webContents.on('did-start-loading', armFallbackTimer)

  win.webContents.on('did-fail-load', () => {
    if (!hasReloaded) {
      hasReloaded = true
      win.reload()
      return
    }
    clearFallbackTimer()
    showIfHidden()
    result.surfaceError(WINDOW_ERROR_REASONS.LOAD_FAILED)
  })

  const onProcessGone = (): void => {
    clearFallbackTimer()
    showIfHidden()
    result.surfaceError(WINDOW_ERROR_REASONS.RENDER_PROCESS_GONE)
  }
  win.webContents.on('render-process-gone', onProcessGone)

  // A destroyed window must never keep a pending fallback timer alive.
  win.on('closed', clearFallbackTimer)

  return result
}
