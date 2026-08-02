import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Mock fetch globally ────────────────────────────────
const mockFetch = vi.fn()
global.fetch = mockFetch

// Mock fs
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
  statSync: vi.fn(),
  createWriteStream: vi.fn(() => {
    const stream = { on: vi.fn(), end: vi.fn(), write: vi.fn() }
    return stream
  }),
  mkdirSync: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => {
      if (name === 'userData') return 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
      return 'C:\\Users\\test\\AppData\\Roaming'
    }),
  },
}))

vi.mock('stream/promises', () => ({
  pipeline: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('fs/promises', () => ({
  mkdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

import * as fs from 'fs'
import * as LibraryVerifier from '../LibraryVerifier'

const mockExistsSync = vi.mocked(fs.existsSync)
const mockReaddirSync = vi.mocked(fs.readdirSync)
const mockStatSync = vi.mocked(fs.statSync)

const MOCK_META = {
  versions: [{ id: '1.21', url: 'https://example.com/1.21.json' }],
}

const MOCK_VERSION = {
  libraries: [
    {
      name: 'net.minecraft:client:1.21',
      downloads: {
        artifact: {
          path: 'net/minecraft/client/1.21/client-1.21.jar',
          url: 'https://libraries.minecraft.net/net/minecraft/client/1.21/client-1.21.jar',
        },
      },
    },
    {
      name: 'org.lwjgl:lwjgl:3.3.1',
      downloads: {
        artifact: {
          path: 'org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1.jar',
          url: 'https://libraries.minecraft.net/org/lwjgl/lwjgl/3.3.1/lwjgl-3.3.1.jar',
        },
      },
    },
  ],
}

function okJson(data: unknown) {
  return { ok: true, json: () => Promise.resolve(data) }
}

function setupFetchManifest(): void {
  mockFetch.mockReset()
  mockFetch
    .mockResolvedValueOnce(okJson(MOCK_META))
    .mockResolvedValueOnce(okJson(MOCK_VERSION))
}

describe('LibraryVerifier', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('mavenCoordsToPath', () => {
    it('converts standard Fabric Maven coordinates', () => {
      const result = LibraryVerifier.mavenCoordsToPath('net.fabricmc:fabric-loader:0.16.10')

      expect(result).not.toBeNull()
      expect(result!.path).toBe('net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar')
      expect(result!.url).toBe('https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar')
    })

    it('uses custom Maven base URL when provided', () => {
      const result = LibraryVerifier.mavenCoordsToPath(
        'org.ow2.asm:asm:9.6',
        'https://maven.ow2.org/releases/'
      )

      expect(result).not.toBeNull()
      expect(result!.path).toBe('org/ow2/asm/asm/9.6/asm-9.6.jar')
      expect(result!.url).toBe('https://maven.ow2.org/releases/org/ow2/asm/asm/9.6/asm-9.6.jar')
    })

    it('returns null for invalid coordinates', () => {
      expect(LibraryVerifier.mavenCoordsToPath('invalid')).toBeNull()
      expect(LibraryVerifier.mavenCoordsToPath('')).toBeNull()
    })
  })

  describe('getLibraryRegistry', () => {
    it('returns library entries for a valid MC version', async () => {
      setupFetchManifest()

      const registry = await LibraryVerifier.getLibraryRegistry('1.21')

      expect(registry).toHaveLength(2)
      expect(registry[0].path).toContain('client-1.21.jar')
      expect(registry[0].url).toBe('https://libraries.minecraft.net/net/minecraft/client/1.21/client-1.21.jar')
      expect(registry[1].path).toContain('lwjgl-3.3.1.jar')
    })

    it('returns empty array when manifest cannot be loaded', async () => {
      mockFetch.mockRejectedValue(new Error('network error'))

      const registry = await LibraryVerifier.getLibraryRegistry('1.21')

      expect(registry).toEqual([])
    })

    it('includes Fabric Meta libraries when Fabric loader is detected', async () => {
      // Setup Mojang manifest fetch
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(MOCK_META) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(MOCK_VERSION) })

      // Simulate Fabric loader dir exists with version 0.16.10
      mockExistsSync.mockImplementation((p) => {
        // Make the fabric-loader version directory appear as existing
        if (typeof p === 'string' && p.includes('fabric-loader')) return true
        return false
      })
      mockReaddirSync.mockReturnValue([
        { name: '0.16.10', isFile: () => false, isDirectory: () => true },
      ] as any)

      // Mock Fabric Meta profile fetch
      const MOCK_FABRIC_PROFILE = {
        libraries: [
          { name: 'net.fabricmc:fabric-loader:0.16.10', url: 'https://maven.fabricmc.net/' },
          { name: 'net.fabricmc:intermediary:1.21', url: 'https://maven.fabricmc.net/' },
        ],
      }
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(MOCK_FABRIC_PROFILE) })

      const registry = await LibraryVerifier.getLibraryRegistry('1.21', 'C:\\modpacks\\test')

      // Should have 2 Mojang + 2 Fabric = 4 entries
      expect(registry).toHaveLength(4)

      // Mojang entries come first
      expect(registry[0].path).toContain('client-1.21.jar')
      expect(registry[1].path).toContain('lwjgl-3.3.1.jar')

      // Followed by Fabric entries
      expect(registry[2].path).toContain('fabric-loader-0.16.10.jar')
      expect(registry[2].url).toContain('maven.fabricmc.net')
      expect(registry[3].path).toContain('intermediary-1.21.jar')
    })

    it('skips Fabric libraries when no loader version detected', async () => {
      setupFetchManifest()
      // No fabric-loader directory exists
      mockExistsSync.mockReturnValue(false)
      mockReaddirSync.mockReturnValue([])

      const registry = await LibraryVerifier.getLibraryRegistry('1.21')

      // Should only have Mojang entries
      expect(registry).toHaveLength(2)
      expect(registry[0].path).toContain('client-1.21.jar')
    })

    it('handles Fabric Meta fetch failure gracefully', async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(MOCK_META) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(MOCK_VERSION) })

      // Fabric loader detected
      mockExistsSync.mockImplementation((p) => {
        if (typeof p === 'string' && p.includes('fabric-loader')) return true
        return false
      })
      mockReaddirSync.mockReturnValue([
        { name: '0.16.10', isFile: () => false, isDirectory: () => true },
      ] as any)

      // Fabric Meta fetch fails
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 })

      const registry = await LibraryVerifier.getLibraryRegistry('1.21', 'C:\\modpacks\\test')

      // Should fall back to Mojang-only registry
      expect(registry).toHaveLength(2)
    })
  })

  describe('verifyLibraries', () => {
    it('returns verified count when all files exist', async () => {
      setupFetchManifest()
      mockExistsSync.mockReturnValue(true)
      mockStatSync.mockReturnValue({ size: 1024 } as fs.Stats)

      const result = await LibraryVerifier.verifyLibraries('1.21')

      expect(result).toEqual({ verified: 2, redownloaded: 0, failed: 0 })
    })

    it('re-downloads missing files', async () => {
      setupFetchManifest()
      // All files missing
      mockExistsSync.mockReturnValue(false)
      // Both will need re-download — mock download responses
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]))
              controller.close()
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([4, 5, 6]))
              controller.close()
            },
          }),
        })

      const result = await LibraryVerifier.verifyLibraries('1.21')

      expect(result.verified).toBe(0)
      expect(result.redownloaded).toBe(2)
      expect(result.failed).toBe(0)
    })

    it('counts download failures', async () => {
      setupFetchManifest()
      mockExistsSync.mockReturnValue(false)
      // Both downloads fail
      mockFetch
        .mockRejectedValueOnce(new Error('download failed'))
        .mockRejectedValueOnce(new Error('download failed'))

      const result = await LibraryVerifier.verifyLibraries('1.21')

      expect(result.verified).toBe(0)
      expect(result.failed).toBe(2)
    })
  })
})
