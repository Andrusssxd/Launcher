import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'userData') return 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
      return 'C:\\Users\\test\\AppData\\Roaming'
    }),
  },
}))

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  mkdirSync: vi.fn(),
  rmSync: vi.fn(),
  createWriteStream: vi.fn(),
  copyFileSync: vi.fn(),
  statSync: vi.fn(),
}))

vi.mock('adm-zip', () => {
  const mockExtractEntryTo = vi.fn()
  const mockGetEntries = vi.fn()
  const MockAdmZip = vi.fn((_path: string) => ({
    getEntries: mockGetEntries,
    extractEntryTo: mockExtractEntryTo,
  }))
  MockAdmZip.prototype = { getEntries: mockGetEntries, extractEntryTo: mockExtractEntryTo }
  return { default: MockAdmZip, __mockExtractEntryTo: mockExtractEntryTo, __mockGetEntries: mockGetEntries }
})

// ─── Module under test ──────────────────────────────────
import * as fs from 'fs'
import * as LaunchPipeline from '../LaunchPipeline'

const mockExistsSync = vi.mocked(fs.existsSync)
const mockReaddirSync = vi.mocked(fs.readdirSync)

describe('LaunchPipeline — Native JAR Collection (Task 1.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('collectNativeJars', () => {
    it('returns native JAR paths from a directory', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'lwjgl-openal-natives-windows.jar', isFile: () => true, isDirectory: () => false },
        { name: 'lwjgl-glfw-natives-windows.jar', isFile: () => true, isDirectory: () => false },
        { name: 'lwjgl-core-3.3.1.jar', isFile: () => true, isDirectory: () => false },
      ] as any)

      const result = LaunchPipeline.collectNativeJars('C:\\libs')

      expect(result).toHaveLength(2)
      expect(result[0]).toContain('lwjgl-openal-natives-windows.jar')
      expect(result[1]).toContain('lwjgl-glfw-natives-windows.jar')
    })

    it('returns empty array when directory does not exist', () => {
      mockExistsSync.mockReturnValue(false)

      const result = LaunchPipeline.collectNativeJars('C:\\nonexistent')

      expect(result).toEqual([])
    })

    it('returns empty array when no native JARs are present', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'lwjgl-core-3.3.1.jar', isFile: () => true, isDirectory: () => false },
        { name: 'asm-9.7.jar', isFile: () => true, isDirectory: () => false },
      ] as any)

      const result = LaunchPipeline.collectNativeJars('C:\\libs')

      expect(result).toEqual([])
    })

    it('filters out directories and non-jar files', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'subdir', isFile: () => false, isDirectory: () => true },
        { name: 'notes.txt', isFile: () => true, isDirectory: () => false },
      ] as any)

      const result = LaunchPipeline.collectNativeJars('C:\\libs')

      expect(result).toEqual([])
    })

    it('handles readdir errors gracefully', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockImplementation(() => { throw new Error('permission denied') })

      const result = LaunchPipeline.collectNativeJars('C:\\restricted')

      expect(result).toEqual([])
    })
  })
})
