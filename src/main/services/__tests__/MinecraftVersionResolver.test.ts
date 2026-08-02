import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) =>
      name === 'userData'
        ? 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
        : 'C:\\Users\\test\\AppData\\Roaming'
    ),
  },
}))

const mockExistsSync = vi.hoisted(() => vi.fn())
const mockReadFile = vi.hoisted(() => vi.fn())
const mockWriteFile = vi.hoisted(() => vi.fn())
const mockMkdir = vi.hoisted(() => vi.fn())
const mockFetch = vi.hoisted(() => vi.fn())

vi.mock('node:fs', () => ({ existsSync: mockExistsSync }))

vi.mock('node:fs/promises', () => ({
  readFile: mockReadFile,
  writeFile: mockWriteFile,
  mkdir: mockMkdir,
  rm: vi.fn(),
}))

// ─── Module under test ──────────────────────────────────
import {
  getVersionJson,
  getJavaVersionComponent,
  __resetVersionResolverCache,
} from '../MinecraftVersionResolver'

const VERSION_URL = 'https://launchermeta.mojang.com/v1/packages/xyz/1.21.4.json'

function versionJson(id: string, javaComponent?: string, javaMajorVersion?: number) {
  return {
    id,
    mainClass: 'net.minecraft.client.main.Main',
    javaVersion: {
      component: javaComponent ?? '21',
      ...(javaMajorVersion !== undefined ? { majorVersion: javaMajorVersion } : {}),
    },
  }
}

function manifestResponse(versionId: string, url: string): Response {
  return new Response(
    JSON.stringify({
      versions: [{ id: versionId, type: 'release', url, time: 't', releaseTime: 't' }],
    }),
    { status: 200 }
  )
}

describe('MinecraftVersionResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    __resetVersionResolverCache()
    mockExistsSync.mockReset()
    mockReadFile.mockReset()
    mockWriteFile.mockReset()
    mockMkdir.mockReset()
    mockFetch.mockReset()
    mockExistsSync.mockReturnValue(false)
    mockMkdir.mockResolvedValue(undefined)
    mockWriteFile.mockResolvedValue(undefined)
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns the version JSON from the file cache when present', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(JSON.stringify(versionJson('1.21.4')))

    const vj = await getVersionJson('1.21.4')

    expect(vj.id).toBe('1.21.4')
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('downloads the version JSON and caches it when the file cache is empty', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('version_manifest_v2')) {
        return manifestResponse('1.21.4', VERSION_URL)
      }
      return new Response(JSON.stringify(versionJson('1.21.4')), { status: 200 })
    })

    const vj = await getVersionJson('1.21.4')

    expect(vj.id).toBe('1.21.4')
    const writeCall = mockWriteFile.mock.calls.find(([p]) =>
      String(p).endsWith('versions\\1.21.4\\1.21.4.json')
    )
    expect(writeCall).toBeTruthy()
  })

  it('caches the version manifest in memory and refetches it after a reset', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('version_manifest_v2')) {
        return manifestResponse('1.21.4', VERSION_URL)
      }
      return new Response(JSON.stringify(versionJson('1.21.4')), { status: 200 })
    })

    await getVersionJson('1.21.4')
    const afterFirst = mockFetch.mock.calls.length // manifest + version json

    await getVersionJson('1.21.4') // manifest list cached in memory — only version json refetched
    expect(mockFetch.mock.calls.length).toBe(afterFirst + 1)

    __resetVersionResolverCache()
    await getVersionJson('1.21.4') // manifest + version json fetched again
    expect(mockFetch.mock.calls.length).toBe(afterFirst + 3)
  })

  it('throws a fatal error when the version manifest cannot be fetched', async () => {
    mockFetch.mockImplementation(async () => new Response('', { status: 500 }))

    await expect(getVersionJson('1.21.4')).rejects.toThrow('No se pudo obtener el manifiesto de versiones')
  })

  it('throws when the Minecraft version does not exist', async () => {
    mockFetch.mockResolvedValue(manifestResponse('1.20.4', VERSION_URL))

    await expect(getVersionJson('9.9.9')).rejects.toThrow('La versión de Minecraft "9.9.9" no existe')
  })

  it('returns the Java major version from javaVersion.component', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(JSON.stringify(versionJson('1.21.4', '21')))

    await expect(getJavaVersionComponent('1.21.4')).resolves.toBe(21)
  })

  it('prefers javaVersion.majorVersion over a named runtime component', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(
      JSON.stringify(versionJson('26.2', 'java-runtime-epsilon', 21))
    )

    await expect(getJavaVersionComponent('26.2')).resolves.toBe(21)
  })

  it('maps known Mojang runtime components when majorVersion is absent', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(JSON.stringify(versionJson('26.2', 'java-runtime-epsilon')))

    await expect(getJavaVersionComponent('26.2')).resolves.toBe(21)
  })

  it('throws when javaVersion is missing entirely', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(JSON.stringify({ id: '1.21.4' }))

    await expect(getJavaVersionComponent('1.21.4')).rejects.toThrow('Versión de Java inválida')
  })

  it('throws when javaVersion.component is not numeric or a known component', async () => {
    mockExistsSync.mockReturnValue(true)
    mockReadFile.mockResolvedValue(JSON.stringify(versionJson('1.21.4', 'not-a-number')))

    await expect(getJavaVersionComponent('1.21.4')).rejects.toThrow('Versión de Java inválida')
  })
})
