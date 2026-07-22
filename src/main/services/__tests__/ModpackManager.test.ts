import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

// ─── Mocks ────────────────────────────────────────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'),
  },
}))

const mockGetConfig = vi.hoisted(() => vi.fn())

vi.mock('../../store/configStore', () => ({
  getConfig: mockGetConfig,
  setConfig: vi.fn(),
  getAllConfig: vi.fn(),
}))

vi.mock('node:fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  mkdirSync: vi.fn(),
  readdirSync: vi.fn(),
  rmSync: vi.fn(),
}))

vi.mock('node:fs/promises', () => ({
  rm: vi.fn(),
  readFile: vi.fn(),
  readdir: vi.fn(),
  cp: vi.fn(),
  mkdir: vi.fn(),
}))

// ─── Module under test ────────────────────────────────────────────────
import * as ModpackManager from '../ModpackManager'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'

const mockExistsSync = vi.mocked(fs.existsSync)
const mockReadFileSync = vi.mocked(fs.readFileSync)
const mockReaddirSync = vi.mocked(fs.readdirSync)
const mockRmSync = vi.mocked(fs.rmSync)
const mockRm = vi.mocked(fsp.rm)

const testModpacksDir = 'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\modpacks'

/**
 * Helper: create a fake install meta JSON string.
 */
function installMetaJson(id: string, version: string, sha256?: string, installedAt?: number): string {
  const ts = installedAt ?? 1700000000000
  return JSON.stringify({
    id,
    name: `Pack ${id}`,
    version,
    installedAt: ts,
    dir: join(testModpacksDir, id),
    manifest: {
      id,
      name: `Pack ${id}`,
      version,
      mcVersion: '1.21',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      javaVersion: 21,
      minMemory: 4096,
      assetsDir: 'assets',
      icon: '',
      description: '',
      fileSize: 0,
      sha256: sha256 || 'abc123',
    },
    code: 'v1.0',
    repoOwner: 'test-owner',
    repoName: 'test-repo',
  }, null, 2)
}

describe('ModpackManager', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetConfig.mockReturnValue(testModpacksDir)
  })

  describe('listModpacks', () => {
    it('returns empty array when modpacks dir does not exist', () => {
      mockExistsSync.mockReturnValue(false)

      const result = ModpackManager.listModpacks()

      expect(result).toEqual([])
      expect(mockExistsSync).toHaveBeenCalledWith(testModpacksDir)
    })

    it('returns installed modpacks sorted newest first', () => {
      mockExistsSync.mockReturnValue(true)

      // Two modpacks — pack-b installed later (newer timestamp)
      mockReaddirSync.mockReturnValue([
        { name: 'pack-a', isDirectory: () => true },
        { name: 'pack-b', isDirectory: () => true },
      ] as any)

      mockReadFileSync
        .mockReturnValueOnce(installMetaJson('pack-a', '1.0.0', 'sha-a', 1700000000000))
        .mockReturnValueOnce(installMetaJson('pack-b', '2.0.0', 'sha-b', 1700000001000))

      const result = ModpackManager.listModpacks()

      expect(result).toHaveLength(2)
      // Sorted newest first (pack-b installed later)
      expect(result[0].id).toBe('pack-b')
      expect(result[0].version).toBe('2.0.0')
      expect(result[0].manifest.sha256).toBe('sha-b')
      expect(result[1].id).toBe('pack-a')
      expect(result[1].version).toBe('1.0.0')
      expect(result[1].manifest.sha256).toBe('sha-a')
    })

    it('skips non-directory entries', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'pack-a', isDirectory: () => true },
        { name: 'notes.txt', isDirectory: () => false },
      ] as any)
      mockReadFileSync.mockReturnValue(installMetaJson('pack-a', '1.0.0'))

      const result = ModpackManager.listModpacks()

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe('pack-a')
    })

    it('skips directories without valid install meta', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'pack-a', isDirectory: () => true },
      ] as any)
      // readInstallMeta returns null when readFileSync throws
      mockReadFileSync.mockImplementation(() => { throw new Error('ENOENT') })

      const result = ModpackManager.listModpacks()

      expect(result).toEqual([])
    })

    it('includes repoOwner and repoName from install meta', () => {
      mockExistsSync.mockReturnValue(true)
      mockReaddirSync.mockReturnValue([
        { name: 'pack-a', isDirectory: () => true },
      ] as any)
      mockReadFileSync.mockReturnValue(installMetaJson('pack-a', '1.0.0', 'sha-a'))

      const result = ModpackManager.listModpacks()

      expect(result[0].repoOwner).toBe('test-owner')
      expect(result[0].repoName).toBe('test-repo')

      // repoOwner/repoName are used by MODPACK_CHECK_UPDATES to determine
      // if an update check should be performed for this modpack
      expect(result[0].manifest.sha256).toBe('sha-a')
    })
  })

  describe('getModpack', () => {
    it('returns null when modpack is not installed', () => {
      mockExistsSync.mockReturnValue(false)
      mockReadFileSync.mockImplementation(() => { throw new Error('ENOENT') })

      const result = ModpackManager.getModpack('nonexistent')

      expect(result).toBeNull()
    })

    it('returns installed modpack data', () => {
      mockExistsSync.mockReturnValue(true)
      mockReadFileSync.mockReturnValue(installMetaJson('pack-a', '1.0.0'))

      const result = ModpackManager.getModpack('pack-a')

      expect(result).not.toBeNull()
      expect(result!.id).toBe('pack-a')
      expect(result!.version).toBe('1.0.0')
      expect(result!.manifest.sha256).toBe('abc123')
    })
  })

  describe('unlinkModpack (used in update flow)', () => {
    it('removes install meta file and keeps directory', () => {
      mockExistsSync.mockReturnValue(true)

      ModpackManager.unlinkModpack('pack-a')

      expect(mockRmSync).toHaveBeenCalledWith(
        join(testModpacksDir, 'pack-a', '.install-meta.json'),
        { force: true }
      )
    })

    it('throws when modpack is not installed', () => {
      mockExistsSync.mockReturnValue(false)

      expect(() => ModpackManager.unlinkModpack('nonexistent')).toThrow()
    })
  })

  describe('deleteModpack', () => {
    it('removes entire modpack directory', async () => {
      mockExistsSync.mockReturnValue(true)

      await ModpackManager.deleteModpack('pack-a')

      expect(mockRm).toHaveBeenCalledWith(
        join(testModpacksDir, 'pack-a'),
        { recursive: true, force: true }
      )
    })
  })
})
