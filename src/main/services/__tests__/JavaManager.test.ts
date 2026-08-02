import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

// ─── Hoisted variables for vi.mock factories ──────────────────────────
const mockExecResponses = vi.hoisted(() => [] as Array<{ err: Error | null; result?: { stdout: string; stderr: string } }>)
const mockGetConfig = vi.hoisted(() => vi.fn())

// ─── Mocks (must be before module imports) ────────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'),
  },
}))

// Mock child_process so execFile uses callback pattern (promisify-compatible)
vi.mock('child_process', () => ({
  execFile: vi.fn(
    (_cmd: string, _args: string[], _options: unknown, callback?: (err: Error | null, result?: { stdout: string; stderr: string }) => void) => {
      const response = mockExecResponses.shift()
      if (callback) {
        if (response) {
          callback(response.err, response.result)
        } else {
          callback(null, { stdout: '', stderr: '' })
        }
      }
    },
  ),
}))

// Mock fs
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  createWriteStream: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
}))

// Do NOT mock path — use the real module for correct platform-aware paths

// Mock configStore (from __tests__/ ../../ goes to src/main/)
vi.mock('../../store/configStore', () => ({
  getConfig: mockGetConfig,
  setConfig: vi.fn(),
}))

// ─── Module under test ────────────────────────────────────────────────
import * as JavaManager from '../JavaManager'
import * as fs from 'fs'

const mockExistsSync = vi.mocked(fs.existsSync)
const mockReaddirSync = vi.mocked(fs.readdirSync)

describe('JavaManager', () => {
  beforeEach(() => {
    mockExecResponses.length = 0
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  // ─── Task 2.1: getWellKnownPaths ────────────────────────────────────
  describe('getWellKnownPaths (task 2.1)', () => {
    it('returns Programs\\Eclipse Adoptium under LOCALAPPDATA on Windows', () => {
      vi.stubEnv('LOCALAPPDATA', 'C:\\Users\\test\\AppData\\Local')
      vi.stubEnv('ProgramW6432', 'C:\\Program Files')

      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

      try {
        const paths = JavaManager.getWellKnownPaths()

        const localAppDataAdoptium = paths.find(
          (p) => p.includes('AppData\\Local') && p.includes('Programs\\Eclipse Adoptium')
        )
        expect(localAppDataAdoptium).toBeDefined()
        expect(localAppDataAdoptium).toContain('Eclipse Adoptium')
      } finally {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      }
    })

    it('still includes well-known system-wide paths on Windows', () => {
      vi.stubEnv('ProgramW6432', 'C:\\Program Files')

      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

      try {
        const paths = JavaManager.getWellKnownPaths()

        expect(paths).toContain('C:\\Program Files\\Java')
        expect(paths).toContain('C:\\Program Files\\Eclipse Adoptium')
        expect(paths).toContain('C:\\Program Files\\Microsoft\\jdk')
      } finally {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      }
    })
  })

  // ─── Task 2.2: scanRegistry ─────────────────────────────────────────
  describe('scanRegistry (task 2.2)', () => {
    function withWin32(fn: () => Promise<void>): Promise<void> {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      return fn().finally(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      })
    }

    it('returns java paths from JavaSoft registry key', async () => {
      return withWin32(async () => {
        mockExecResponses.push(
          { err: null, result: { stdout: '    CurrentVersion    REG_SZ    21', stderr: '' } },
          { err: null, result: { stdout: '    JavaHome    REG_SZ    C:\\Program Files\\Java\\jdk-21', stderr: '' } },
          { err: new Error('not found') },
          { err: new Error('not found') },
        )

        mockExistsSync.mockReturnValue(true)

        const paths = await JavaManager.scanRegistry()

        expect(paths).toHaveLength(1)
        expect(paths[0]).toContain('Program Files\\Java\\jdk-21\\bin\\java.exe')
      })
    })

    it('returns paths from all available registry keys', async () => {
      return withWin32(async () => {
        mockExecResponses.push(
          { err: null, result: { stdout: '    CurrentVersion    REG_SZ    21', stderr: '' } },
          { err: null, result: { stdout: '    JavaHome    REG_SZ    C:\\Program Files\\Java\\jdk-21', stderr: '' } },
          { err: null, result: { stdout: '    CurrentVersion    REG_SZ    17', stderr: '' } },
          { err: null, result: { stdout: '    JavaHome    REG_SZ    C:\\Program Files\\Eclipse Adoptium\\jdk-17', stderr: '' } },
          { err: null, result: { stdout: '    JavaHome    REG_SZ    C:\\Program Files\\Microsoft\\jdk-11', stderr: '' } },
        )

        mockExistsSync.mockReturnValue(true)

        const paths = await JavaManager.scanRegistry()

        expect(paths).toHaveLength(3)
        expect(paths[0]).toContain('Java\\jdk-21\\bin\\java.exe')
        expect(paths[1]).toContain('Eclipse Adoptium\\jdk-17\\bin\\java.exe')
        expect(paths[2]).toContain('Microsoft\\jdk-11\\bin\\java.exe')
      })
    })

    it('gracefully handles reg query failures', async () => {
      return withWin32(async () => {
        mockExecResponses.push(
          { err: new Error('access denied') },
          { err: new Error('access denied') },
          { err: new Error('access denied') },
          { err: new Error('access denied') },
        )

        const paths = await JavaManager.scanRegistry()
        expect(paths).toEqual([])
      })
    })

    it('returns empty on non-Windows platforms', async () => {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      try {
        const paths = await JavaManager.scanRegistry()
        expect(paths).toEqual([])
      } finally {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      }
    })
  })

  // ─── Task 2.3: scanJavaHome ─────────────────────────────────────────
  describe('scanJavaHome (task 2.3)', () => {
    it('returns java path when JAVA_HOME is set and points to a valid java', async () => {
      vi.stubEnv('JAVA_HOME', 'C:\\Program Files\\Java\\jdk-21')
      mockExecResponses.push(
        { err: null, result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' } },
      )
      mockExistsSync.mockReturnValue(true)

      const result = await JavaManager.scanJavaHome()

      expect(result).not.toBeNull()
      expect(result).toBe('C:\\Program Files\\Java\\jdk-21\\bin\\java.exe')
    })

    it('returns null when JAVA_HOME is not set', async () => {
      vi.stubEnv('JAVA_HOME', '')

      const result = await JavaManager.scanJavaHome()
      expect(result).toBeNull()
    })

    it('returns null when java binary does not exist in JAVA_HOME', async () => {
      vi.stubEnv('JAVA_HOME', 'C:\\Program Files\\Java\\jdk-21')
      mockExistsSync.mockReturnValue(false)

      const result = await JavaManager.scanJavaHome()
      expect(result).toBeNull()
    })

    it('returns null when java -version fails', async () => {
      vi.stubEnv('JAVA_HOME', 'C:\\Program Files\\Java\\jdk-21')
      mockExistsSync.mockReturnValue(true)
      mockExecResponses.push(
        { err: new Error('java not found') },
      )

      const result = await JavaManager.scanJavaHome()
      expect(result).toBeNull()
    })
  })

  // ─── Task 2.4: ensureJava ───────────────────────────────────────────
  describe('ensureJava (task 2.4)', () => {
    // Use linux so scanRegistry is skipped (no reg query calls)
    // detectDefaultJava tries 'java' once
    function withLinuxStubs(fn: () => Promise<void>): Promise<void> {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      // Clear JAVA_HOME so scanJavaHome returns immediately (no execFile calls)
      vi.stubEnv('JAVA_HOME', '')
      return fn().finally(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      })
    }

    it('returns null when no Java candidates exist', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        mockExistsSync.mockReturnValue(false)
        // detectDefaultJava: 'java' fails
        mockExecResponses.push({ err: new Error('not found') })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBeNull()
      })
    })

    it('finds java from default PATH when no cache/config/env/registry exist', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        mockExistsSync.mockReturnValue(false)
        // detectDefaultJava: 'java' succeeds with version 21
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBe('java')
      })
    })

    it('finds java from JAVA_HOME when PATH has no Java', async () => {
      await withLinuxStubs(async () => {
        vi.stubEnv('JAVA_HOME', '/usr/lib/jvm/java-21')
        mockGetConfig.mockReturnValue(null)
        mockExistsSync.mockReturnValue(true)

        // EnsureJava calls ensureJava steps:
        // Step 3: scanJavaHome → detectSingleJava → 1 exec call
        // Step 3b: ensureJava's checkPath → detectSingleJava again → 1 exec call
        // Step 5: detectDefaultJava would be called AFTER JAVA_HOME returns
        // But wait — scanJavaHome returns a path, and checkPath also succeeds,
        // so ensureJava returns early at step 3, never reaching step 5
        mockExecResponses.push(
          { err: null, result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' } },
          { err: null, result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' } },
        )

        const result = await JavaManager.ensureJava(21)
        expect(result).toBe(join('/usr/lib/jvm/java-21', 'bin', 'java'))
      })
    })

    it('returns null when found java version is below required', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        mockExistsSync.mockReturnValue(false)
        // detectDefaultJava: 'java' succeeds with version 17
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "17.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBeNull()
      })
    })

    it('version requirement 0 accepts any version', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        mockExistsSync.mockReturnValue(false)
        // detectDefaultJava: 'java' succeeds with version 17
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "17.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(0)
        expect(result).toBe('java')
      })
    })

    // ─── Task 2.7: Managed Java scan (exact match first, then >= required)
    it('prefers a launcher-managed Java with exact version match', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        const managedPath = join(
          'C:\\Users\\test\\AppData\\Roaming\\optolauncher',
          'java',
          'temurin-21',
          'bin',
          'java'
        )
        // Only the managed temurin-21 runtime exists on disk
        mockExistsSync.mockImplementation((p) => String(p) === managedPath)

        const result = await JavaManager.ensureJava(21)

        expect(result).toBe(managedPath)
      })
    })

    it('uses a launcher-managed Java whose version is >= required', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue(null)
        const managed17 = join(
          'C:\\Users\\test\\AppData\\Roaming\\optolauncher',
          'java',
          'temurin-17',
          'bin',
          'java'
        )
        const javaBaseDir = join('C:\\Users\\test\\AppData\\Roaming\\optolauncher', 'java')
        mockExistsSync.mockImplementation((p) => String(p) === managed17 || String(p) === javaBaseDir)
        mockReaddirSync.mockReturnValue([{ isDirectory: () => true, name: 'temurin-17' }] as any)
        // detectDefaultJava: 'java' fails, then checkPath → detectSingleJava
        // on the managed runtime
        mockExecResponses.push(
          { err: new Error('not found') },
          {
            err: null,
            result: { stdout: '', stderr: 'openjdk version "17.0.1" 2023-10-17\nEclipse Adoptium' },
          }
        )

        const result = await JavaManager.ensureJava(8)

        expect(result).toBe(managed17)
      })
    })
  })

  // ─── Task 2.6: Detection order — verified by ensureJava tests above
  // Order implemented in ensureJava: cache → javaPath → JAVA_HOME → Registry
  // → PATH → well-known directories. Each step is tested individually:
  //   "finds java from default PATH" proves PATH fallback works.
  //   "finds java from JAVA_HOME" proves JAVA_HOME checked before PATH.
  //   "returns null when no candidates" proves all sources exhaust.
  //   Cache/manual-path checking is structural (getConfig calls).
})
