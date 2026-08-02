import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Mock } from 'vitest'
import { ipcMain, BrowserWindow } from 'electron'
import type { JavaWarningDialogResult, DetectionSource } from '../../../shared/types'
import {
  LAUNCH_PLAY,
  LAUNCH_STATUS,
  JAVA_WARNING_RESPONSE,
} from '../../../shared/ipcChannels'

// ─── Hoisted mocks ─────────────────────────────────────────────────
const mockEnsureJava = vi.hoisted(() => vi.fn())
const mockDetectJavaVersions = vi.hoisted(() => vi.fn())
const mockGetManagedJavaPath = vi.hoisted(() => vi.fn())
const mockDownloadAndInstallTemurin = vi.hoisted(() => vi.fn())

// Shared renderer window so emitToRenderers sends land on the SAME spy.
const mockWindow = vi.hoisted(() => ({
  webContents: { send: vi.fn() },
  isDestroyed: () => false,
}))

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
    getAllWindows: vi.fn(() => [mockWindow]),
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
  cancelLaunch: vi.fn(),
}))

vi.mock('../../services/JavaManager', () => ({
  ensureJava: mockEnsureJava,
  detectJavaVersions: mockDetectJavaVersions,
  downloadAndInstallTemurin: mockDownloadAndInstallTemurin,
  getManagedJavaPath: mockGetManagedJavaPath,
  getCachedJavaPath: vi.fn(),
  setCachedJavaPath: vi.fn(),
  clearJavaCache: vi.fn(),
}))

// ─── Module under test ─────────────────────────────────────────────
import { resolveJavaForLaunch, registerLaunchIpc } from '../launch.ipc'
import { getModpack } from '../../services/ModpackManager'
import { getSession } from '../../services/AuthService'
import { getAllConfig } from '../../store/configStore'
import { launchModpack } from '../../services/LaunchPipeline'

function getSendSpy(): Mock {
  return (mockWindow.webContents.send as unknown) as Mock
}

function capturePlayHandler(): (event: unknown, config: unknown) => Promise<{ pid: number }> {
  const handleMock = ipcMain.handle as unknown as Mock
  const call = handleMock.mock.calls.find(
    (args: unknown[]) => args[0] === LAUNCH_PLAY
  ) as unknown[]
  if (!call) throw new Error('LAUNCH_PLAY handler was not registered')
  return call[1] as (event: unknown, config: unknown) => Promise<{ pid: number }>
}

function stubLaunchDependencies(): void {
  vi.mocked(getModpack).mockReturnValue({
    id: 'pack-1',
    dir: 'C:\\mods\\pack-1',
    manifest: {
      id: 'pack-1',
      name: 'Pack 1',
      version: '1.0.0',
      mcVersion: '1.21.1',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      javaVersion: 21,
      minMemory: 4096,
      assetsDir: 'assets',
      icon: '',
      description: '',
      fileSize: 0,
      sha256: 'abc',
    },
  } as any)
  vi.mocked(getSession).mockReturnValue({
    provider: 'microsoft',
    username: 'TestUser',
    uuid: '00000000-0000-0000-0000-000000000001',
    accessToken: 'tok',
    refreshToken: 'ref',
    expiresAt: Date.now() + 100000,
    skin: null,
    skinHeadUrl: '',
  } as any)
  vi.mocked(getAllConfig).mockReturnValue({ memory: 4096, jvmArgs: [] } as any)
  vi.mocked(launchModpack).mockResolvedValue({
    pid: 1234,
    exitCode: new Promise(() => {}),
    cancel: vi.fn(),
  } as any)
}

describe('LAUNCH_PLAY progress signals (task 4.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Default: no managed runtime installed and auto-install fails, so flows
    // that need the warning dialog reach it unchanged.
    mockGetManagedJavaPath.mockReturnValue(null)
    mockDownloadAndInstallTemurin.mockRejectedValue(new Error('auto-install disabled in test'))
    stubLaunchDependencies()
    registerLaunchIpc()
  })

  it('emits checking_java on LAUNCH_STATUS BEFORE resolveJavaForLaunch/ensureJava runs', async () => {
    const send = getSendSpy()
    const playHandler = capturePlayHandler()

    let orderChecked = false
    mockEnsureJava.mockImplementation(async (): Promise<string> => {
      // The checking_java signal must already be on the wire when Java
      // resolution starts — proving the emit happens BEFORE ensureJava.
      expect(send).toHaveBeenCalledWith(LAUNCH_STATUS, { status: 'checking_java' })
      orderChecked = true
      return 'C:\\Java\\jdk-21\\bin\\java.exe'
    })

    const result = await playHandler({}, { modpackId: 'pack-1' })

    expect(result).toEqual({ pid: 1234 })
    expect(orderChecked).toBe(true)
    // The signal is emitted at least once before the launch pipeline starts.
    expect(send).toHaveBeenCalledWith(LAUNCH_STATUS, { status: 'checking_java' })
  })

  it('emits idle when the user cancels the Java warning dialog', async () => {
    const send = getSendSpy()
    const playHandler = capturePlayHandler()

    mockEnsureJava.mockResolvedValue(null)
    mockDetectJavaVersions.mockResolvedValue([])

    const pending = playHandler({}, { modpackId: 'pack-1' }).catch((e: Error) => e)

    // Settle the real showJavaWarningDialog via its response handler (it is
    // registered asynchronously, after ensureJava/detectJavaVersions resolve).
    await vi.waitFor(() => {
      const handleMock = ipcMain.handle as unknown as Mock
      const call = handleMock.mock.calls.find(
        (args: unknown[]) => args[0] === JAVA_WARNING_RESPONSE
      ) as unknown[]
      if (!call) throw new Error('JAVA_WARNING_RESPONSE handler was not registered')
      return call
    }).then((responseCall) => {
      const responseHandler = responseCall[1] as (event: unknown, result: unknown) => void
      responseHandler({}, {
        action: 'cancel',
        source: { requiredVersion: 21, foundVersion: null, vendor: null, detectionSource: 'none', path: null },
      })
    })

    const err = await pending
    expect(err).toBeInstanceOf(Error)
    expect(String((err as Error).message)).toContain('LAUNCH_CANCELED')
    // Cancel is not a failure — the launch state ends on idle, not error.
    expect(send).toHaveBeenCalledWith(LAUNCH_STATUS, { status: 'idle' })
  })
})

describe('resolveJavaForLaunch (Phase 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Default: no managed runtime installed and auto-install fails, so flows
    // that need the warning dialog reach it unchanged.
    mockGetManagedJavaPath.mockReturnValue(null)
    mockDownloadAndInstallTemurin.mockRejectedValue(new Error('auto-install disabled in test'))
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

  // ─── Managed shared Java: reuse / auto-download / fallback ──────────
  describe('Task 7: Managed Java (shared runtime)', () => {
    it('keeps the manual config javaPath override unchanged', async () => {
      const result = await resolveJavaForLaunch(21, 'C:\\manual\\java.exe', vi.fn() as any)

      expect(result).toBe('C:\\manual\\java.exe')
      expect(mockEnsureJava).not.toHaveBeenCalled()
      expect(mockDownloadAndInstallTemurin).not.toHaveBeenCalled()
    })

    it('reuses an existing managed Java matching the required version (no download)', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockGetManagedJavaPath.mockReturnValue(
        'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\java\\temurin-21\\bin\\java.exe'
      )
      const showWarning = vi.fn()

      const result = await resolveJavaForLaunch(21, null, showWarning as any)

      expect(result).toBe('C:\\Users\\test\\AppData\\Roaming\\optolauncher\\java\\temurin-21\\bin\\java.exe')
      expect(mockGetManagedJavaPath).toHaveBeenCalledWith(21)
      expect(mockDownloadAndInstallTemurin).not.toHaveBeenCalled()
      expect(showWarning).not.toHaveBeenCalled()
    })

    it('auto-downloads the required version when no Java is found', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockGetManagedJavaPath.mockReturnValue(null)
      mockDownloadAndInstallTemurin.mockResolvedValue(
        'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\java\\temurin-21\\bin\\java.exe'
      )
      const showWarning = vi.fn()

      const result = await resolveJavaForLaunch(21, null, showWarning as any)

      expect(result).toBe('C:\\Users\\test\\AppData\\Roaming\\optolauncher\\java\\temurin-21\\bin\\java.exe')
      expect(mockDownloadAndInstallTemurin).toHaveBeenCalledWith(21, expect.any(Function))
      expect(showWarning).not.toHaveBeenCalled()
    })

    it('emits download progress over LAUNCH_STATUS while auto-installing', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockGetManagedJavaPath.mockReturnValue(null)
      let progressCb: ((pct: number) => void) | undefined
      mockDownloadAndInstallTemurin.mockImplementation(async (_version, onProgress) => {
        progressCb = onProgress
        return 'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\java\\temurin-21\\bin\\java.exe'
      })

      await resolveJavaForLaunch(21, null, vi.fn() as any)

      progressCb?.(42)
      expect(getSendSpy()).toHaveBeenCalledWith(LAUNCH_STATUS, {
        status: 'checking_java',
        progress: {
          layer: 'download',
          progress: 42,
          message: 'Descargando Java 21 (Temurin)...',
        },
      })
    })

    it('falls back to the warning dialog when auto-download fails', async () => {
      mockEnsureJava.mockResolvedValue(null)
      mockGetManagedJavaPath.mockReturnValue(null)
      mockDownloadAndInstallTemurin.mockRejectedValue(new Error('network error'))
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
