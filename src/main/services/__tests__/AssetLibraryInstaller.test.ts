import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { Writable } from 'node:stream'

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher') },
}))

const mockGetVersionJson = vi.hoisted(() => vi.fn())

vi.mock('../MinecraftVersionResolver', () => ({
  getVersionJson: mockGetVersionJson,
}))

const fileStore = vi.hoisted(() => ({ files: new Map<string, Buffer>() }))
const mockExistsSync = vi.hoisted(() => vi.fn())
const mockStatSync = vi.hoisted(() => vi.fn())
const mockCreateWriteStream = vi.hoisted(() => vi.fn())
const mockReadFile = vi.hoisted(() => vi.fn())
const mockRename = vi.hoisted(() => vi.fn())
const mockMkdir = vi.hoisted(() => vi.fn())
const mockRm = vi.hoisted(() => vi.fn())
const mockFetch = vi.hoisted(() => vi.fn())

vi.mock('node:fs', () => ({
  createWriteStream: mockCreateWriteStream,
  existsSync: mockExistsSync,
  statSync: mockStatSync,
}))

vi.mock('node:fs/promises', () => ({
  mkdir: mockMkdir,
  readFile: mockReadFile,
  rename: mockRename,
  rm: mockRm,
}))

// ─── Module under test ──────────────────────────────────
import { resolveLibraries, resolveAssets } from '../AssetLibraryInstaller'

function sha1Of(data: Buffer): string {
  return createHash('sha1').update(data).digest('hex')
}

function okResponse(body: string | Buffer): Response {
  return new Response(body, { status: 200 })
}

describe('AssetLibraryInstaller', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fileStore.files.clear()
    mockExistsSync.mockReset()
    mockStatSync.mockReset()
    mockCreateWriteStream.mockReset()
    mockReadFile.mockReset()
    mockRename.mockReset()
    mockMkdir.mockReset()
    mockRm.mockReset()
    mockFetch.mockReset()
    mockExistsSync.mockReturnValue(false)
    mockStatSync.mockReturnValue({ size: 0 })
    mockMkdir.mockResolvedValue(undefined)
    mockRename.mockResolvedValue(undefined)
    mockRm.mockResolvedValue(undefined)
    mockReadFile.mockImplementation(async (p: string) => fileStore.files.get(String(p)) ?? Buffer.alloc(0))
    mockCreateWriteStream.mockImplementation(
      (p: string) =>
        new Writable({
          write(chunk, _encoding, callback) {
            const key = String(p)
            const prev = fileStore.files.get(key) ?? Buffer.alloc(0)
            fileStore.files.set(key, Buffer.concat([prev, Buffer.from(chunk)]))
            callback()
          },
        })
    )
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('resolveLibraries', () => {
    it('downloads the artifact and natives classifier for the current OS, honoring OS rules', async () => {
      const rulesName =
        process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
      const classifierName =
        process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
      const otherOs = rulesName === 'windows' ? 'osx' : 'windows'

      const artifactBody = Buffer.from('artifact-jar-content')
      const nativeBody = Buffer.from('natives-jar-content')
      const fallbackBody = Buffer.from([0])
      const artifactSha1 = sha1Of(artifactBody)
      const nativeSha1 = sha1Of(nativeBody)
      const fallbackSha1 = sha1Of(fallbackBody)

      mockGetVersionJson.mockResolvedValue({
        id: '1.21.4',
        libraries: [
          {
            name: 'com.example:allowed:1.0',
            rules: [{ action: 'allow', os: { name: rulesName } }],
            downloads: {
              artifact: {
                path: 'com/example/allowed/1.0/allowed-1.0.jar',
                url: 'https://libraries.minecraft.net/com/example/allowed/1.0/allowed-1.0.jar',
                sha1: artifactSha1,
              },
            },
          },
          {
            name: 'com.example:disallowed:1.0',
            rules: [{ action: 'disallow', os: { name: rulesName } }],
            downloads: {
              artifact: {
                path: 'com/example/disallowed/1.0/disallowed-1.0.jar',
                url: 'https://libraries.minecraft.net/com/example/disallowed/1.0/disallowed-1.0.jar',
                sha1: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
              },
            },
          },
          {
            name: 'com.example:other-os:1.0',
            rules: [{ action: 'allow', os: { name: otherOs } }],
            downloads: {
              artifact: {
                path: 'com/example/other-os/1.0/other-os-1.0.jar',
                url: 'https://libraries.minecraft.net/com/example/other-os/1.0/other-os-1.0.jar',
                sha1: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
              },
            },
          },
          {
            name: 'com.example:natives:1.0',
            downloads: {
              artifact: {
                path: 'com/example/natives/1.0/natives-1.0.jar',
                url: 'https://libraries.minecraft.net/com/example/natives/1.0/natives-1.0.jar',
                sha1: fallbackSha1,
              },
              classifiers: {
                [`natives-${classifierName}`]: {
                  path: `com/example/natives/1.0/natives-1.0-${classifierName}.jar`,
                  url: `https://libraries.minecraft.net/com/example/natives/1.0/natives-1.0-${classifierName}.jar`,
                  sha1: nativeSha1,
                },
              },
            },
            natives: { [rulesName]: `natives-${classifierName}` },
          },
        ],
      } as any)

      mockFetch.mockImplementation(async (url: string) => {
        const u = String(url)
        if (u.endsWith('allowed-1.0.jar')) return okResponse(artifactBody)
        if (u.includes(`natives-1.0-${classifierName}.jar`)) return okResponse(nativeBody)
        return okResponse(Buffer.from([0]))
      })

      const onProgress = vi.fn()
      await resolveLibraries('1.21.4', onProgress)

      // Allowed lib + natives classifier downloaded; disallowed / other-OS skipped
      expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining('allowed-1.0.jar'))
      expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining(`natives-1.0-${classifierName}.jar`))
      expect(mockFetch).not.toHaveBeenCalledWith(expect.stringContaining('disallowed-1.0.jar'))
      expect(mockFetch).not.toHaveBeenCalledWith(expect.stringContaining('other-os-1.0.jar'))
      // SHA-1 verified for every target → no mismatch → 3 progress ticks
      // (allowed artifact + natives artifact + natives classifier)
      expect(onProgress).toHaveBeenCalledTimes(3)
    })

    it('throws when a downloaded library fails SHA-1 verification', async () => {
      mockGetVersionJson.mockResolvedValue({
        id: '1.21.4',
        libraries: [
          {
            name: 'com.example:bad:1.0',
            downloads: {
              artifact: {
                path: 'com/example/bad/1.0/bad-1.0.jar',
                url: 'https://libraries.minecraft.net/com/example/bad/1.0/bad-1.0.jar',
                sha1: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
              },
            },
          },
        ],
      } as any)

      mockFetch.mockResolvedValue(okResponse(Buffer.from('actual-content')))

      await expect(resolveLibraries('1.21.4')).rejects.toThrow('SHA-1 mismatch')
      // temp file cleaned up after the failed verification
      expect(mockRm).toHaveBeenCalledWith(expect.stringContaining('.part-'), expect.any(Object))
    })
  })

  describe('resolveAssets', () => {
    const indexId = '5'
    const indexUrl = 'https://launchermeta.mojang.com/assets/indexes/5.json'
    const hash = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
    const assetUrl = `https://resources.download.minecraft.net/de/${hash}`

    function stubVersionJson(indexBody: string) {
      mockGetVersionJson.mockResolvedValue({
        id: '1.21.4',
        assetIndex: {
          id: indexId,
          url: indexUrl,
          sha1: sha1Of(Buffer.from(indexBody)),
          size: Buffer.byteLength(indexBody),
        },
      } as any)
    }

    it('downloads the index and missing objects, skipping objects with the expected size', async () => {
      const indexBody = JSON.stringify({ objects: { 'icons/icon.png': { hash, size: 4 } } })
      stubVersionJson(indexBody)

      // Existing object with the expected size → no re-download
      mockExistsSync.mockImplementation((p: string) =>
        String(p).includes(`objects\\de\\${hash}`)
      )
      mockStatSync.mockReturnValue({ size: 4 })
      mockReadFile.mockImplementation(async (p: string, enc?: unknown) => {
        if (String(p).endsWith(`indexes\\${indexId}.json`)) {
          return enc === 'utf-8' ? indexBody : Buffer.from(indexBody)
        }
        return fileStore.files.get(String(p)) ?? Buffer.alloc(0)
      })

      mockFetch.mockImplementation(async (url: string) => {
        if (String(url) === indexUrl) return okResponse(indexBody)
        return okResponse(Buffer.from([1, 2, 3, 4]))
      })

      const result = await resolveAssets('1.21.4')

      expect(result).toBe(indexId)
      expect(mockFetch).toHaveBeenCalledWith(indexUrl)
      expect(mockFetch).not.toHaveBeenCalledWith(assetUrl)
    })

    it('downloads missing asset objects into the objects cache', async () => {
      const indexBody = JSON.stringify({ objects: { 'sounds/click.ogg': { hash, size: 4 } } })
      stubVersionJson(indexBody)

      mockReadFile.mockImplementation(async (p: string, enc?: unknown) => {
        if (String(p).endsWith(`indexes\\${indexId}.json`)) {
          return enc === 'utf-8' ? indexBody : Buffer.from(indexBody)
        }
        return fileStore.files.get(String(p)) ?? Buffer.alloc(0)
      })

      mockFetch.mockImplementation(async (url: string) => {
        if (String(url) === indexUrl) return okResponse(indexBody)
        return okResponse(Buffer.from([1, 2, 3, 4]))
      })

      await resolveAssets('1.21.4')

      expect(mockFetch).toHaveBeenCalledWith(assetUrl)
    })
  })
})
