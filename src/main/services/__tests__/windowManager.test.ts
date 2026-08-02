import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { createManagedWindow, WINDOW_ERROR_REASONS } from '../windowManager'
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'

type Listener = (...args: unknown[]) => void

interface FakeWindow {
  visible: boolean
  isVisible: Mock<() => boolean>
  show: Mock<() => void>
  reload: Mock<() => void>
  on: Mock<(event: string, cb: Listener) => void>
  once: Mock<(event: string, cb: Listener) => void>
  emit: Mock<(event: string, ...args: unknown[]) => void>
  webContents: {
    on: Mock<(event: string, cb: Listener) => void>
    emit: Mock<(event: string, ...args: unknown[]) => void>
  }
}

function createFakeWindow(initialVisible = false): {
  win: FakeWindow
  windowListeners: Record<string, Listener[]>
  contentsListeners: Record<string, Listener[]>
} {
  const windowListeners: Record<string, Listener[]> = {}
  const contentsListeners: Record<string, Listener[]> = {}

  const win: FakeWindow = {
    visible: initialVisible,
    isVisible: vi.fn(() => win.visible),
    show: vi.fn(() => {
      win.visible = true
    }),
    reload: vi.fn(),
    on: vi.fn((event: string, cb: Listener) => {
      (windowListeners[event] ??= []).push(cb)
    }),
    once: vi.fn((event: string, cb: Listener) => {
      (windowListeners[event] ??= []).push(cb)
    }),
    emit: vi.fn((event: string, ...args: unknown[]) => {
      (windowListeners[event] ?? []).forEach((cb) => cb(...args))
    }),
    webContents: {
      on: vi.fn((event: string, cb: Listener) => {
        (contentsListeners[event] ??= []).push(cb)
      }),
      emit: vi.fn((event: string, ...args: unknown[]) => {
        (contentsListeners[event] ?? []).forEach((cb) => cb(...args))
      })
    }
  }

  return { win, windowListeners, contentsListeners }
}

function createManaged(opts: { fallbackMs?: number; initialVisible?: boolean } = {}): {
  win: FakeWindow
  managed: ReturnType<typeof createManagedWindow>
} {
  const { win } = createFakeWindow(opts.initialVisible)
  const managed = createManagedWindow(
    {
      createBrowserWindow: (() => win) as unknown as (
        o: BrowserWindowConstructorOptions
      ) => BrowserWindow
    },
    {} as BrowserWindowConstructorOptions,
    opts.fallbackMs
  )
  return { win, managed }
}

describe('createManagedWindow — window resilience (D1)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // ─── Fallback show timer ───────────────────────────────────

  it('shows the window exactly once when the 8s fallback timer fires with no ready-to-show', () => {
    const { win } = createManaged()
    win.webContents.emit('did-start-loading')

    vi.advanceTimersByTime(7999)
    expect(win.show).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(win.show).toHaveBeenCalledTimes(1)

    // A stale timer firing again must not double-show
    vi.advanceTimersByTime(10000)
    expect(win.show).toHaveBeenCalledTimes(1)
  })

  it('uses the injected fallback delay instead of the default', () => {
    const { win } = createManaged({ fallbackMs: 4000 })
    win.webContents.emit('did-start-loading')

    vi.advanceTimersByTime(4000)
    expect(win.show).toHaveBeenCalledTimes(1)
  })

  it('does not call show() on timer fire when the window is already visible', () => {
    const { win } = createManaged({ initialVisible: true })
    win.webContents.emit('did-start-loading')

    vi.advanceTimersByTime(8000)
    expect(win.show).not.toHaveBeenCalled()
  })

  // ─── ready-to-show interaction ─────────────────────────────

  it('ready-to-show clears the fallback timer and shows the window', () => {
    const { win } = createManaged()
    win.webContents.emit('did-start-loading')

    win.emit('ready-to-show')
    expect(win.show).toHaveBeenCalledTimes(1)

    // Timer must have been cancelled — advancing past it shows nothing new
    vi.advanceTimersByTime(8000)
    expect(win.show).toHaveBeenCalledTimes(1)
  })

  it('ready-to-show arriving after the timer is a no-op (race-safe)', () => {
    const { win } = createManaged()
    win.webContents.emit('did-start-loading')

    vi.advanceTimersByTime(8000)
    expect(win.show).toHaveBeenCalledTimes(1)

    win.emit('ready-to-show')
    expect(win.show).toHaveBeenCalledTimes(1)
  })

  // ─── Load failure recovery ─────────────────────────────────

  it('did-fail-load: reloads once, then on the second failure shows + surfaces an error', () => {
    const { win, managed } = createManaged()
    const surfaceErrorSpy = vi.fn()
    managed.surfaceError = surfaceErrorSpy

    win.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://example.com', true)
    expect(win.reload).toHaveBeenCalledTimes(1)
    expect(surfaceErrorSpy).not.toHaveBeenCalled()
    expect(win.show).not.toHaveBeenCalled()

    win.webContents.emit(
      'did-fail-load',
      {},
      -105,
      'ERR_NAME_NOT_RESOLVED',
      'https://example.com',
      true
    )
    expect(win.reload).toHaveBeenCalledTimes(1)
    expect(win.show).toHaveBeenCalledTimes(1)
    expect(surfaceErrorSpy).toHaveBeenCalledTimes(1)
    expect(surfaceErrorSpy).toHaveBeenCalledWith(WINDOW_ERROR_REASONS.LOAD_FAILED)
  })

  // ─── Renderer process crash recovery ───────────────────────

  it('render-process-gone: shows the window and surfaces an error', () => {
    const { win, managed } = createManaged()
    const surfaceErrorSpy = vi.fn()
    managed.surfaceError = surfaceErrorSpy

    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' })

    expect(win.show).toHaveBeenCalledTimes(1)
    expect(surfaceErrorSpy).toHaveBeenCalledTimes(1)
    expect(surfaceErrorSpy).toHaveBeenCalledWith(WINDOW_ERROR_REASONS.RENDER_PROCESS_GONE)
  })

  // ─── Teardown hygiene ──────────────────────────────────────

  it('does not fire the fallback timer after the window is closed', () => {
    const { win } = createManaged()
    win.webContents.emit('did-start-loading')

    win.emit('closed')
    vi.advanceTimersByTime(8000)
    expect(win.show).not.toHaveBeenCalled()
  })
})
