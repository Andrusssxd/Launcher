import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ipcMain, dialog } from 'electron'

// ─── Hoisted mocks ─────────────────────────────────────────────────
const mockSetConfig = vi.hoisted(() => vi.fn())
const mockDetectJavaVersions = vi.hoisted(() => vi.fn())
const mockClearJavaCache = vi.hoisted(() => vi.fn())

// ─── Mocks (must be before module imports) ─────────────────────────
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
  },
  dialog: {
    showOpenDialog: vi.fn(),
  },
  app: {
    getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'),
  },
}))

vi.mock('../../store/configStore', () => ({
  getConfig: vi.fn(),
  setConfig: mockSetConfig,
}))

vi.mock('../../services/JavaManager', () => ({
  detectJavaVersions: mockDetectJavaVersions,
  clearJavaCache: mockClearJavaCache,
  ensureJava: vi.fn(),
  getCachedJavaPath: vi.fn(),
  setCachedJavaPath: vi.fn(),
  getManagedJavaPath: vi.fn(),
}))

// ─── Module under test ─────────────────────────────────────────────
import { registerJavaIpc } from '../java.ipc'

const mockedIpcMain = vi.mocked(ipcMain)

describe('Java IPC Handlers (Phase 4/5)', () => {
  let registeredHandlers: Map<string, (...args: unknown[]) => unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    registeredHandlers = new Map()

    mockedIpcMain.handle.mockImplementation(
      (channel: string, handler: (...args: unknown[]) => unknown) => {
        registeredHandlers.set(channel, handler)
        return mockedIpcMain as any
      }
    )

    registerJavaIpc()
  })

  // ─── JAVA_SELECT_PATH handler ─────────────────────────────────────
  describe('java:select-path handler (task 4.1)', () => {
    it('returns selected path when user picks a java.exe file', async () => {
      const handler = registeredHandlers.get('java:select-path')
      expect(handler).toBeDefined()

      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: false,
        filePaths: ['C:\\Java\\jdk-21\\bin\\java.exe'],
      } as any)

      const result = await handler!()
      expect(result).toBe('C:\\Java\\jdk-21\\bin\\java.exe')
    })

    it('returns null when user cancels the file dialog', async () => {
      const handler = registeredHandlers.get('java:select-path')
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: true,
        filePaths: [],
      } as any)

      const result = await handler!()
      expect(result).toBeNull()
    })

    it('uses openFile property in dialog options', async () => {
      const handler = registeredHandlers.get('java:select-path')
      vi.mocked(dialog.showOpenDialog).mockResolvedValue({
        canceled: true,
        filePaths: [],
      } as any)

      await handler!()
      expect(vi.mocked(dialog.showOpenDialog)).toHaveBeenCalledWith(
        expect.objectContaining({
          properties: ['openFile'],
        })
      )
    })
  })

  // ─── JAVA_CLEAR_CACHE handler ─────────────────────────────────────
  describe('java:clear-cache handler (task 4.2)', () => {
    it('calls clearJavaCache when invoked', async () => {
      const handler = registeredHandlers.get('java:clear-cache')
      expect(handler).toBeDefined()

      await handler!()
      expect(mockClearJavaCache).toHaveBeenCalledOnce()
    })
  })

  // ─── JAVA_RESCAN handler ──────────────────────────────────────────
  describe('java:rescan handler (task 4.3)', () => {
    it('returns detection result with path, version, and vendor', async () => {
      const handler = registeredHandlers.get('java:rescan')
      expect(handler).toBeDefined()

      mockDetectJavaVersions.mockResolvedValue([
        {
          path: 'C:\\Java\\jdk-21\\bin\\java.exe',
          version: 21,
          vendor: 'Eclipse Adoptium',
          architecture: 'x64',
          isDefault: true,
        },
      ])

      const result = await handler!()
      expect(result).toEqual({
        path: 'C:\\Java\\jdk-21\\bin\\java.exe',
        version: 21,
        vendor: 'Eclipse Adoptium',
      })
    })

    it('returns null when no Java installations found', async () => {
      const handler = registeredHandlers.get('java:rescan')
      mockDetectJavaVersions.mockResolvedValue([])

      const result = await handler!()
      expect(result).toBeNull()
    })
  })
})
