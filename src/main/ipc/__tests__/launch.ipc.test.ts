import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { JavaWarningDialogResult, DetectionSource } from '../../../shared/types'

// ─── Hoisted mocks ─────────────────────────────────────────────────
const mockEnsureJava = vi.hoisted(() => vi.fn())
const mockDetectJavaVersions = vi.hoisted(() => vi.fn())

// ─── Mocks (must be before module imports) ─────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'),
  },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
    getFocusedWindow: vi.fn(() => ({
      webContents: { send: vi.fn() },
      isDestroyed: vi.fn(() => false),
    })),
  },
  dialog: {
    showMessageBox: vi.fn(),
    showOpenDialog: vi.fn(),
  },
}))

vi.mock('fs', () => ({
  existsSync: vi.fn(() => true),
  readdirSync: vi.fn(() => []),
  createWriteStream: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
}))

vi.mock('../../services/ModpackManager', () => ({
  getModpack: vi.fn(),
}))

vi.mock('../../services/AuthService', () => ({
  getSession: vi.fn(),
}))

vi.mock('../../store/configStore', () => ({
  getConfig: vi.fn(),
  setConfig: vi.fn(),
  getAllConfig: vi.fn(),
}))

vi.mock('../../services/LaunchPipeline', () => ({
  launchModpack: vi.fn(),
}))

vi.mock('../../services/JavaManager', () => ({
  ensureJava: mockEnsureJava,
  detectJavaVersions: mockDetectJavaVersions,
  downloadAndInstallTemurin21: vi.fn(),
  getManagedJavaPath: vi.fn(),
  getCachedJavaPath: vi.fn(),
  setCachedJavaPath: vi.fn(),
  clearJavaCache: vi.fn(),
}))

// ─── Module under test ─────────────────────────────────────────────
import { resolveJavaForLaunch } from '../launch.ipc'

describe('resolveJavaForLaunch (Phase 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ─── Task 5.1: ensureJava with version ─────────────────────────────
  describe('Task 5.1: Uses ensureJava with requiredVersion', () => {
    it('returns path when ensureJava finds a suitable Java', async () => {
      mockEnsureJava.mockResolvedValue('C:\\Java\\jdk-21\\bin\\java.exe')
      const showWarning = vi.fn()

      const result = await resolveJavaForLaunch(21, null, showWarning as any)

      expect(result).toBe('C:\\Java\\jdk-21\\bin\\java.exe')
      expect(mockEnsureJava).toHaveBeenCalledWith(21)
      expect(showWarning).not.toHaveBeenCalled()
    })

    it('passes the required version from modpack manifest', async () => {
      mockEnsureJava.mockResolvedValue('C:\\Java\\jdk-17\\bin\\java.exe')

      await resolveJavaForLaunch(17, null, vi.fn() as any)

      expect(mockEnsureJava).toHaveBeenCalledWith(17)
      expect(mockEnsureJava).not.toHaveBeenCalledWith(21)
    })

    it('returns path even when ensureJava version is above required', async () => {
      mockEnsureJava.mockResolvedValue('C:\\Java\\jdk-21\\bin\\java.exe')

      const result = await resolveJavaForLaunch(17, null, vi.fn() as any)

      expect(result).toBe('C:\\Java\\jdk-21\\bin\\java.exe')
    })

    it('passes null when ensureJava returns null and user cancels', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([])

      const result = await resolveJavaForLaunch(21, null, async () => ({
        action: 'cancel',
        source: { requiredVersion: 21, foundVersion: null, vendor: null, detectionSource: null, path: null },
      }))

      expect(result).toBeNull()
    })

    it('calls detectJavaVersions when ensureJava returns null', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([])

      await resolveJavaForLaunch(21, null, async () => ({
        action: 'cancel',
        source: { requiredVersion: 21, foundVersion: null, vendor: null, detectionSource: null, path: null },
      }))

      expect(mockDetectJavaVersions).toHaveBeenCalled()
    })
  })

  // ─── Task 5.2-5.4: Warning dialog with Continue/Cancel ────────────
  describe('Task 5.2-5.4: Warning dialog interaction', () => {
    it('shows warning with correct source data when lower Java version found', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([
        {
          path: 'C:\\Java\\jdk-17\\bin\\java.exe',
          version: 17,
          vendor: 'Eclipse Adoptium',
          architecture: 'x64',
          isDefault: false,
        },
      ])

      const showWarning = vi.fn<(source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>>()
      showWarning.mockResolvedValue({
        action: 'cancel',
        source: { requiredVersion: 0, foundVersion: 0, vendor: '', detectionSource: '' as DetectionSource, path: '' },
      })

      await resolveJavaForLaunch(21, null, showWarning)

      expect(showWarning).toHaveBeenCalledWith(
        expect.objectContaining({
          requiredVersion: 21,
          foundVersion: 17,
          vendor: 'Eclipse Adoptium',
          path: 'C:\\Java\\jdk-17\\bin\\java.exe',
        })
      )
    })

    it('shows warning with foundVersion=null and path=null when no Java at all', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([])

      const showWarning = vi.fn<(source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>>()
      showWarning.mockResolvedValue({
        action: 'cancel',
        source: { requiredVersion: 0, foundVersion: 0, vendor: '', detectionSource: '' as DetectionSource, path: '' },
      })

      await resolveJavaForLaunch(21, null, showWarning)

      expect(showWarning).toHaveBeenCalledWith(
        expect.objectContaining({
          requiredVersion: 21,
          foundVersion: null,
          vendor: null,
          detectionSource: 'none',
          path: null,
        })
      )
    })

    it('returns bestMatch path when user clicks Continue Anyway (task 5.3)', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([
        {
          path: 'C:\\Java\\jdk-17\\bin\\java.exe',
          version: 17,
          vendor: 'Eclipse Adoptium',
          architecture: 'x64',
          isDefault: false,
        },
      ])

      const result = await resolveJavaForLaunch(21, null, async () => ({
        action: 'continue',
        source: { requiredVersion: 21, foundVersion: 17, vendor: 'Eclipse Adoptium', detectionSource: 'well-known' as DetectionSource, path: 'C:\\Java\\jdk-17\\bin\\java.exe' },
      }))

      expect(result).toBe('C:\\Java\\jdk-17\\bin\\java.exe')
    })

    it('returns null when user clicks Cancel (task 5.4)', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([
        {
          path: 'C:\\Java\\jdk-17\\bin\\java.exe',
          version: 17,
          vendor: 'Eclipse Adoptium',
          architecture: 'x64',
          isDefault: false,
        },
      ])

      const result = await resolveJavaForLaunch(21, null, async () => ({
        action: 'cancel',
        source: { requiredVersion: 21, foundVersion: 17, vendor: 'Eclipse Adoptium', detectionSource: 'well-known' as DetectionSource, path: 'C:\\Java\\jdk-17\\bin\\java.exe' },
      }))

      expect(result).toBeNull()
    })

    it('returns manualSelection path when user browsed (task 5.6 browse flow)', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([])

      const result = await resolveJavaForLaunch(21, null, async () => ({
        action: 'continue',
        source: { requiredVersion: 21, foundVersion: null, vendor: null, detectionSource: 'none' as DetectionSource, path: null },
        manualSelection: 'C:\\Users\\test\\custom\\java.exe',
      }))

      expect(result).toBe('C:\\Users\\test\\custom\\java.exe')
    })
  })

  // ─── Task 5.5: Dialog content validation ──────────────────────────
  describe('Task 5.5: Warning dialog shows Java details', () => {
    it('passes detectionSource correctly as path when isDefault', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([
        {
          path: '/usr/bin/java',
          version: 17,
          vendor: 'OpenJDK',
          architecture: 'x64',
          isDefault: true,
        },
      ])

      const showWarning = vi.fn<(source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>>()
      showWarning.mockResolvedValue({
        action: 'cancel',
        source: { requiredVersion: 0, foundVersion: 0, vendor: '', detectionSource: '' as DetectionSource, path: '' },
      })

      await resolveJavaForLaunch(21, null, showWarning)

      expect(showWarning).toHaveBeenCalledWith(
        expect.objectContaining({
          detectionSource: 'path',
        })
      )
    })

    it('passes detectionSource correctly as well-known when not default', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockDetectJavaVersions.mockResolvedValue([
        {
          path: 'C:\\Program Files\\Java\\jdk-17\\bin\\java.exe',
          version: 17,
          vendor: 'Eclipse Adoptium',
          architecture: 'x64',
          isDefault: false,
        },
      ])

      const showWarning = vi.fn<(source: JavaWarningDialogResult['source']) => Promise<JavaWarningDialogResult>>()
      showWarning.mockResolvedValue({
        action: 'cancel',
        source: { requiredVersion: 0, foundVersion: 0, vendor: '', detectionSource: '' as DetectionSource, path: '' },
      })

      await resolveJavaForLaunch(21, null, showWarning)

      expect(showWarning).toHaveBeenCalledWith(
        expect.objectContaining({
          detectionSource: 'well-known',
        })
      )
    })
  })
})
