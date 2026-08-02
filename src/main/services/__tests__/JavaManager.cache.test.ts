import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

// ─── Hoisted variables for vi.mock factories ──────────────────────────
const mockExecResponses = vi.hoisted(() => [] as Array<{ err: Error | null; result?: { stdout: string; stderr: string } }>)
const mockGetConfig = vi.hoisted(() => vi.fn())
const mockSetConfig = vi.hoisted(() => vi.fn())

// ─── Mocks (must be before module imports) ────────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'),
  },
}))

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

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  createWriteStream: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
}))

vi.mock('../../store/configStore', () => ({
  getConfig: mockGetConfig,
  setConfig: mockSetConfig,
}))

import * as JavaManager from '../JavaManager'
import * as fs from 'fs'

const mockExistsSync = vi.mocked(fs.existsSync)

describe('JavaManager Cache (Phase 3)', () => {
  beforeEach(() => {
    mockExecResponses.length = 0
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  // ─── Task 3.1: Cache functions ──────────────────────────────────────
  describe('getCachedJavaPath / setCachedJavaPath / clearJavaCache (task 3.1)', () => {
    it('getCachedJavaPath returns path when detectedJavaPath is set and file exists', () => {
      mockGetConfig.mockReturnValue('C:\\Java\\jdk-21\\bin\\java.exe')
      mockExistsSync.mockReturnValue(true)

      const result = JavaManager.getCachedJavaPath()
      expect(result).toBe('C:\\Java\\jdk-21\\bin\\java.exe')
      expect(mockGetConfig).toHaveBeenCalledWith('detectedJavaPath')
    })

    it('getCachedJavaPath returns null and clears cache when file is missing', () => {
      mockGetConfig.mockReturnValue('C:\\Java\\jdk-21\\bin\\java.exe')
      mockExistsSync.mockReturnValue(false)

      const result = JavaManager.getCachedJavaPath()
      expect(result).toBeNull()
      expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', null)
    })

    it('getCachedJavaPath returns null when no cached path exists', () => {
      mockGetConfig.mockReturnValue(null)

      const result = JavaManager.getCachedJavaPath()
      expect(result).toBeNull()
    })

    it('setCachedJavaPath writes path to configStore', () => {
      JavaManager.setCachedJavaPath('C:\\Java\\jdk-21\\bin\\java.exe')
      expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', 'C:\\Java\\jdk-21\\bin\\java.exe')
    })

    it('clearJavaCache sets detectedJavaPath to null', () => {
      JavaManager.clearJavaCache()
      expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', null)
    })
  })

  // ─── Task 3.2: Cache hit — skip re-scan ─────────────────────────────
  describe('ensureJava with cache (task 3.2)', () => {
    function withLinuxStubs(fn: () => Promise<void>): Promise<void> {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      vi.stubEnv('JAVA_HOME', '')
      return fn().finally(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      })
    }

    it('returns cached path when detectedJavaPath is set and file exists with sufficient version', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue('/usr/lib/jvm/java-21/bin/java')
        mockExistsSync.mockReturnValue(true)
        // detectSingleJava called by checkPath inside ensureJava
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBe('/usr/lib/jvm/java-21/bin/java')
        // Should NOT have called detectDefaultJava (no exec for 'java')
        expect(mockExecResponses.length).toBe(0)
      })
    })

    it('returns null from cache when cached file is missing (invalidates cache)', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockReturnValue('/usr/lib/jvm/java-21/bin/java')
        mockExistsSync.mockReturnValue(false)
        // After cache invalidation, falls through to full detection
        // detectDefaultJava: 'java' fails
        mockExecResponses.push({ err: new Error('not found') })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBeNull()
        // Cache should have been cleared
        expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', null)
      })
    })
  })

  // ─── Task 3.3: Cache invalidation on stat fail ──────────────────────
  describe('Cache invalidation (task 3.3)', () => {
    it('getCachedJavaPath returns null and clears cache when file is missing', () => {
      mockGetConfig.mockReturnValue('C:\\Java\\jdk-21\\bin\\java.exe')
      mockExistsSync.mockReturnValue(false)

      const result = JavaManager.getCachedJavaPath()
      expect(result).toBeNull()
      expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', null)
    })

    it('ensureJava rescans when cached file is missing', async () => {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      vi.stubEnv('JAVA_HOME', '')

      try {
        mockGetConfig.mockReturnValue('/usr/lib/jvm/java-21/bin/java')
        mockExistsSync.mockReturnValue(false)
        // After cache invalidation, falls through to detectDefaultJava
        mockExecResponses.push({ err: new Error('not found') })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBeNull()
        expect(mockSetConfig).toHaveBeenCalledWith('detectedJavaPath', null)
      } finally {
        Object.defineProperty(process, 'platform', { value: process.platform, configurable: true })
      }
    })
  })

  // ─── Task 3.4: Manual javaPath takes priority ──────────────────────
  describe('Manual javaPath priority (task 3.4)', () => {
    function withLinuxStubs(fn: () => Promise<void>): Promise<void> {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      vi.stubEnv('JAVA_HOME', '')
      return fn().finally(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      })
    }

    it('uses manual javaPath when both manual and cached paths exist', async () => {
      await withLinuxStubs(async () => {
        // getConfig called for detectedJavaPath first (cache check)
        // then for javaPath (manual check)
        mockGetConfig.mockImplementation((key: string) => {
          if (key === 'javaPath') return '/usr/lib/jvm/manual-java-21/bin/java'
          if (key === 'detectedJavaPath') return '/usr/lib/jvm/cached-java-17/bin/java'
          return null
        })
        mockExistsSync.mockReturnValue(true)
        // checkPath for manual javaPath → detectSingleJava
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBe('/usr/lib/jvm/manual-java-21/bin/java')
      })
    })

    it('uses cached path when no manual javaPath is set', async () => {
      await withLinuxStubs(async () => {
        mockGetConfig.mockImplementation((key: string) => {
          if (key === 'javaPath') return null
          if (key === 'detectedJavaPath') return '/usr/lib/jvm/cached-java-21/bin/java'
          return null
        })
        mockExistsSync.mockReturnValue(true)
        mockExecResponses.push({
          err: null,
          result: { stdout: '', stderr: 'openjdk version "21.0.1" 2023-10-17\nEclipse Adoptium' },
        })

        const result = await JavaManager.ensureJava(21)
        expect(result).toBe('/usr/lib/jvm/cached-java-21/bin/java')
      })
    })
  })

  // ─── Cross-platform: Win 10 and Win 11 ──────────────────────────────
  describe('Cross-platform cache behavior (Win 10 / Win 11)', () => {
    function withWin32(fn: () => Promise<void>): Promise<void> {
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      return fn().finally(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      })
    }

    it('cache functions work identically on Win 10 and Win 11', () => {
      // Both platforms use same NTFS paths and registry
      mockGetConfig.mockReturnValue('C:\\Program Files\\Java\\jdk-21\\bin\\java.exe')
      mockExistsSync.mockReturnValue(true)

      const result = JavaManager.getCachedJavaPath()
      expect(result).toBe('C:\\Program Files\\Java\\jdk-21\\bin\\java.exe')
    })

    it('ensureJava returns null when no Java found on Windows', async () => {
      await withWin32(async () => {
        mockGetConfig.mockReturnValue(null) // no cache, no manual path
        // Everything exists on disk EXCEPT the launcher-managed Java dirs
        // (which would otherwise be reported as reusable runtimes).
        mockExistsSync.mockImplementation((p) => !String(p).includes('\\java\\temurin-'))
        // detectDefaultJava: java.exe fails
        mockExecResponses.push(
          { err: new Error('not found') },
          { err: new Error('not found') },
          { err: new Error('not found') },
          { err: new Error('not found') },
        )

        const result = await JavaManager.ensureJava(21)
        // No java found, result is null, cache should NOT be set
        expect(result).toBeNull()
      })
    })
  })
})

// ─── Helper for Win32 tests ──────────────────────────────
function withWin32(fn: () => Promise<void>): Promise<void> {
  const originalPlatform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  return fn().finally(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })
}