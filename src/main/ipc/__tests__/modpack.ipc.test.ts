import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { Writable } from 'node:stream'

// ─── Hoisted mock variables ─────────────────────────────
const mockHandle = vi.hoisted(() => vi.fn())
const mockResolveLibraries = vi.hoisted(() => vi.fn())
const mockResolveAssets = vi.hoisted(() => vi.fn())
const mockGetJavaComponent = vi.hoisted(() => vi.fn())
const mockListModpacks = vi.hoisted(() => vi.fn())
const mockGetAllConfig = vi.hoisted(() => vi.fn())
const mockExistsSync = vi.hoisted(() => vi.fn())
const mockCreateWriteStream = vi.hoisted(() => vi.fn())
const mockWriteFile = vi.hoisted(() => vi.fn())
const mockMkdir = vi.hoisted(() => vi.fn())
const mockRm = vi.hoisted(() => vi.fn())
const mockReadFile = vi.hoisted(() => vi.fn())
const mockFetch = vi.hoisted(() => vi.fn())

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  ipcMain: { handle: mockHandle },
  BrowserWindow: { getAllWindows: () => [] },
  app: { getPath: () => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher' },
}))

vi.mock('../../services/ModpackManager', () => ({
  listModpacks: mockListModpacks,
  installModpack: vi.fn(),
  deleteModpack: vi.fn(),
  unlinkModpack: vi.fn(),
}))

vi.mock('../../store/configStore', () => ({
  getAllConfig: mockGetAllConfig,
  getPendingModpacks: vi.fn(() => []),
  setPendingModpacks: vi.fn(),
}))

vi.mock('../../services/AssetLibraryInstaller', () => ({
  resolveLibraries: mockResolveLibraries,
  resolveAssets: mockResolveAssets,
}))

vi.mock('../../services/MinecraftVersionResolver', () => ({
  getJavaVersionComponent: mockGetJavaComponent,
}))

vi.mock('node:fs', () => ({
  createWriteStream: mockCreateWriteStream,
  existsSync: mockExistsSync,
}))

vi.mock('node:fs/promises', () => ({
  writeFile: mockWriteFile,
  mkdir: mockMkdir,
  rm: mockRm,
  readFile: mockReadFile,
}))

vi.mock('adm-zip', () => {
  class MockAdmZip {
    getEntries() {
      return []
    }
  }
  return { default: MockAdmZip }
})

// ─── Module under test ──────────────────────────────────
import { registerModpackIpc } from '../modpack.ipc'

const MODPACKS_DIR = 'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\modpacks'
const BASE = 'https://github.com/acme/awesome-pack/releases/download/v1.0.0'
const ZIP_BODY = Buffer.from([1, 2, 3, 4, 5])
const ZIP_SHA256 = createHash('sha256').update(ZIP_BODY).digest('hex')

// Fabric Meta profile for loader 0.16.9 — mirrors the real profile shape:
// ASM components + sponge-mixin + the loader itself (skipped at install).
const FABRIC_PROFILE = {
  id: 'fabric-loader-0.16.9-1.21.4',
  inheritsFrom: '1.21.4',
  mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
  libraries: [
    { name: 'org.ow2.asm:asm:9.10.1', url: 'https://maven.fabricmc.net/' },
    { name: 'org.ow2.asm:asm-analysis:9.10.1', url: 'https://maven.fabricmc.net/' },
    { name: 'org.ow2.asm:asm-commons:9.10.1', url: 'https://maven.fabricmc.net/' },
    { name: 'org.ow2.asm:asm-tree:9.10.1', url: 'https://maven.fabricmc.net/' },
    { name: 'org.ow2.asm:asm-util:9.10.1', url: 'https://maven.fabricmc.net/' },
    { name: 'net.fabricmc:sponge-mixin:0.17.3+mixin.0.8.7', url: 'https://maven.fabricmc.net/' },
    { name: 'net.fabricmc:fabric-loader:0.16.9', url: 'https://maven.fabricmc.net/' },
  ],
}

function makeManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'test-pack',
    name: 'Test Pack',
    version: '1.0.0',
    mcVersion: '1.21.4',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    javaVersion: 21,
    minMemory: 2048,
    assetsDir: '',
    icon: '',
    description: 'test',
    fileSize: 123,
    sha256: ZIP_SHA256,
    zipName: 'pack.zip',
    formatVersion: 2,
    loader: 'fabric',
    loaderVersion: '0.16.9',
    ...overrides,
  }
}

function installHandler(): (event: unknown, args: unknown) => Promise<void> {
  registerModpackIpc()
  const call = mockHandle.mock.calls.find(([ch]) => ch === 'modpack:install-by-code')
  return call![1] as (event: unknown, args: unknown) => Promise<void>
}

const INSTALL_ARGS = { code: 'v1.0.0', repoOwner: 'acme', repoName: 'awesome-pack' }

describe('modpack IPC — v2 install-by-code', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockExistsSync.mockReset()
    mockCreateWriteStream.mockReset()
    mockExistsSync.mockReturnValue(false)
    mockMkdir.mockResolvedValue(undefined)
    mockWriteFile.mockResolvedValue(undefined)
    mockRm.mockResolvedValue(undefined)
    mockReadFile.mockResolvedValue('')
    mockResolveLibraries.mockResolvedValue(undefined)
    mockResolveAssets.mockResolvedValue('5')
    mockGetJavaComponent.mockResolvedValue(21)
    mockGetAllConfig.mockReturnValue({ modpacksDir: MODPACKS_DIR })
    mockCreateWriteStream.mockImplementation(
      () =>
        new Writable({
          write(_chunk, _encoding, callback) {
            callback()
          },
        })
    )
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubManifest(manifest: Record<string, unknown>) {
    mockFetch.mockImplementation(async (url: string) => {
      const u = String(url)
      if (u.endsWith('manifest.json')) {
        return new Response(JSON.stringify(manifest), { status: 200 })
      }
      if (u.includes('meta.fabricmc.net')) {
        return new Response(JSON.stringify(FABRIC_PROFILE), { status: 200 })
      }
      return new Response(ZIP_BODY, { status: 200 })
    })
  }

  function metaWriteCall(): string[] {
    return mockWriteFile.mock.calls.find(([p]) =>
      String(p).endsWith('.install-meta.json')
    )! as string[]
  }

  it('resolves libraries, assets and the Java version for a formatVersion 2 pack', async () => {
    const manifest = makeManifest({ javaVersion: 0 })
    stubManifest(manifest)

    const handler = installHandler()
    await expect(handler(undefined, INSTALL_ARGS)).resolves.toBeUndefined()

    expect(mockResolveLibraries).toHaveBeenCalledWith('1.21.4', expect.any(Function))
    expect(mockResolveAssets).toHaveBeenCalledWith('1.21.4', expect.any(Function))
    expect(mockGetJavaComponent).toHaveBeenCalledWith('1.21.4')
    expect(mockFetch).toHaveBeenCalledWith(`${BASE}/manifest.json`)
    expect(mockFetch).toHaveBeenCalledWith(`${BASE}/pack.zip`)

    // Derived Java version persisted into the install meta
    const meta = JSON.parse(metaWriteCall()[1])
    expect(meta.manifest.javaVersion).toBe(21)
    expect(meta.manifest.loader).toBe('fabric')
  })

  it('keeps a pinned javaVersion when the manifest already specifies one', async () => {
    const manifest = makeManifest({ javaVersion: 17 })
    stubManifest(manifest)

    const handler = installHandler()
    await handler(undefined, INSTALL_ARGS)

    const meta = JSON.parse(metaWriteCall()[1])
    expect(meta.manifest.javaVersion).toBe(17)
    // A pinned version skips the (potentially fatal) Java derivation entirely
    expect(mockGetJavaComponent).not.toHaveBeenCalled()
  })

  it('downloads the Fabric loader jar into the pack root when loaderVersion is set', async () => {
    const manifest = makeManifest()
    stubManifest(manifest)

    const handler = installHandler()
    await handler(undefined, INSTALL_ARGS)

    expect(mockFetch).toHaveBeenCalledWith(
      'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.9/fabric-loader-0.16.9.jar'
    )
    expect(mockCreateWriteStream).toHaveBeenCalledWith(
      `${MODPACKS_DIR}\\test-pack\\fabric-loader-0.16.9.jar`
    )
  })

  it('downloads Fabric loader runtime dependencies into the managed libraries dir', async () => {
    const manifest = makeManifest()
    stubManifest(manifest)

    const handler = installHandler()
    await handler(undefined, INSTALL_ARGS)

    // ASM + sponge-mixin come from the Fabric Meta profile, NOT the Mojang manifest
    expect(mockCreateWriteStream).toHaveBeenCalledWith(
      'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\libraries\\org\\ow2\\asm\\asm\\9.10.1\\asm-9.10.1.jar'
    )
    expect(mockCreateWriteStream).toHaveBeenCalledWith(
      'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\libraries\\net\\fabricmc\\sponge-mixin\\0.17.3+mixin.0.8.7\\sponge-mixin-0.17.3+mixin.0.8.7.jar'
    )
  })

  it('does not duplicate the Fabric loader jar as a managed dependency', async () => {
    const manifest = makeManifest()
    stubManifest(manifest)

    const handler = installHandler()
    await handler(undefined, INSTALL_ARGS)

    const loaderWrites = mockCreateWriteStream.mock.calls.filter(([p]) =>
      String(p).includes('fabric-loader')
    )
    // Only the pack-root copy is written; the profile lists the loader too,
    // but it is skipped to avoid a second copy in the managed libraries dir.
    expect(loaderWrites).toHaveLength(1)
    expect(String(loaderWrites[0][0])).toContain(MODPACKS_DIR)
  })

  it('does not resolve dependencies for a legacy pack (formatVersion undefined)', async () => {
    const manifest = makeManifest({ formatVersion: undefined, loader: undefined, loaderVersion: undefined })
    stubManifest(manifest)

    const handler = installHandler()
    await expect(handler(undefined, INSTALL_ARGS)).resolves.toBeUndefined()

    expect(mockResolveLibraries).not.toHaveBeenCalled()
    expect(mockResolveAssets).not.toHaveBeenCalled()
    expect(mockGetJavaComponent).not.toHaveBeenCalled()
    expect(metaWriteCall()).toBeTruthy()
  })

  it('rolls back the partial pack dir and surfaces the error when dependency resolution fails', async () => {
    const manifest = makeManifest()
    stubManifest(manifest)
    mockResolveLibraries.mockRejectedValue(new Error('download boom'))

    const handler = installHandler()
    await expect(handler(undefined, INSTALL_ARGS)).rejects.toThrow('download boom')

    expect(mockRm).toHaveBeenCalledWith(`${MODPACKS_DIR}\\test-pack`, expect.any(Object))
    expect(mockRm).toHaveBeenCalledWith(expect.stringContaining('modpack-code-v1.0.0-'), expect.any(Object))
  })
})
