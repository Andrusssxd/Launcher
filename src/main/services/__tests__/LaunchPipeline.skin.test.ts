import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import type { ModpackMeta, AuthSession } from '../../../shared/types'

// ─── Hoisted mocks ─────────────────────────────────────────────
const mockExistsSync = vi.hoisted(() => vi.fn())
const mockReaddirSync = vi.hoisted(() => vi.fn())
const mockSpawn = vi.hoisted(() => vi.fn())
const mockMkdirSync = vi.hoisted(() => vi.fn())
const mockCopyFileSync = vi.hoisted(() => vi.fn())
const mockReadFileSync = vi.hoisted(() => vi.fn())
const mockGetAllConfig = vi.hoisted(() => vi.fn())
const admZipMocks = vi.hoisted(() => ({
  getEntries: vi.fn(),
  extractEntryTo: vi.fn(),
}))

// ─── Mocks (must be before module imports) ─────────────────────
vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) =>
      name === 'userData'
        ? 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
        : 'C:\\Users\\test\\AppData\\Roaming'
    ),
    on: vi.fn(),
    removeListener: vi.fn(),
    isPackaged: false,
  },
}))

vi.mock('fs', async () => {
  const { PassThrough } = await import('stream')
  return {
    existsSync: mockExistsSync,
    readdirSync: mockReaddirSync,
    mkdirSync: mockMkdirSync,
    copyFileSync: mockCopyFileSync,
    readFileSync: mockReadFileSync,
    createWriteStream: vi.fn(() => new PassThrough()),
    rmSync: vi.fn(),
    statSync: vi.fn(),
  }
})

vi.mock('fs/promises', () => ({
  mkdir: vi.fn(),
  rename: vi.fn(),
  rm: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('adm-zip', () => ({
  default: vi.fn(() => ({
    getEntries: admZipMocks.getEntries,
    extractEntryTo: admZipMocks.extractEntryTo,
  })),
}))

vi.mock('tree-kill', () => ({ default: vi.fn() }))

vi.mock('child_process', () => ({ spawn: mockSpawn }))

vi.mock('../../ipc/libraries.ipc', () => ({ setLaunchContext: vi.fn() }))
vi.mock('../DiscordService', () => ({
  setModpackActivity: vi.fn(),
  clearModpackActivity: vi.fn(),
}))
vi.mock('../GameWindowHelper', () => ({
  applyGameWindowProperties: vi.fn(() => Promise.resolve()),
}))
vi.mock('../../store/configStore', () => ({
  getAllConfig: mockGetAllConfig,
}))

// ─── Module under test ──────────────────────────────────────────
import * as fs from 'fs'
import * as fsPromises from 'fs/promises'
import { launchModpack } from '../LaunchPipeline'

const APP_USER_DATA = 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
const modpackDir = 'C:\\mods\\pack-1'

function makeOfflineSession(): AuthSession {
  return {
    provider: 'offline',
    username: 'PlayerX',
    uuid: '3b8a5c30-4e8a-4a2d-9f0b-1234567890ab',
    accessToken: 'offline-token',
    expiresAt: Date.now() + 100000,
    skin: null,
  }
}

function makeManifest(overrides?: Partial<ModpackMeta>): ModpackMeta {
  return {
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
    ...overrides,
  }
}

function makeConfig() {
  return {
    modpackId: 'pack-1',
    javaPath: 'C:\\Java\\jdk-21\\bin\\java.exe',
    memory: 4096,
    jvmArgs: [],
    gameDir: modpackDir,
    useRamDisk: false,
  }
}

function makeFakeChild() {
  return {
    pid: 4242,
    stdout: { on: vi.fn() },
    stderr: { on: vi.fn() },
    on: vi.fn(),
    unref: vi.fn(),
  }
}

function nativeJarEntries(): Array<{ name: string; isFile: () => boolean; isDirectory: () => boolean }> {
  return [
    { name: 'lwjgl-openal-natives-windows.jar', isFile: () => true, isDirectory: () => false },
    { name: 'lwjgl-glfw-natives-windows.jar', isFile: () => true, isDirectory: () => false },
  ]
}

// ─── Injection integration tests ────────────────────────────────

describe('LaunchPipeline — offline local skin injection (pure local)', () => {
  const existing = new Set<string>()
  const invalidPng = new Set<string>()

  beforeEach(() => {
    vi.clearAllMocks()
    existing.clear()
    invalidPng.clear()
    mockExistsSync.mockImplementation((p: unknown) => existing.has(String(p)))
    mockReadFileSync.mockImplementation((p: unknown) => {
      const s = String(p)
      if (invalidPng.has(s)) return Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) // GIF magic
      return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) // PNG magic
    })
    mockReaddirSync.mockReturnValue([])
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: null })
    vi.mocked(fsPromises.readdir).mockResolvedValue([
      { name: 'mod.jar', isFile: () => true, isDirectory: () => false },
    ] as any)
    vi.mocked(fsPromises.readFile).mockResolvedValue('{}' as any)
    admZipMocks.getEntries.mockReturnValue([])
    admZipMocks.extractEntryTo.mockReturnValue(undefined)
    mockSpawn.mockReturnValue(makeFakeChild())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const versionManifest = {
    id: '1.21.1',
    assetIndex: {
      id: '1.21',
      url: 'https://launchermeta.mojang.com/assets/1.21.json',
      sha1: 'x',
      size: 1,
      totalSize: 1,
    },
    downloads: { client: { url: 'https://launcher.mojang.com/client.jar' } },
    libraries: [],
  }

  async function runLaunch(onStatus = vi.fn()): Promise<ReturnType<typeof vi.fn>> {
    existing.add(join(APP_USER_DATA, 'libraries'))
    existing.add(join(APP_USER_DATA, 'libraries', 'versions', '1.21.1', '1.21.1.json'))
    existing.add(join(modpackDir, 'libraries'))
    mockReaddirSync.mockReturnValue(nativeJarEntries() as any)
    admZipMocks.getEntries.mockReturnValue([{ entryName: 'opengl.dll' }] as any)

    vi.mocked(fsPromises.readFile).mockImplementation(async (p: unknown) => {
      const s = String(p)
      if (s.includes('versions')) return JSON.stringify(versionManifest)
      if (s.includes('indexes')) return '{"objects":{}}'
      return '{}'
    })
    const fetchMock = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await launchModpack(
      makeOfflineSession(),
      modpackDir,
      makeManifest({ mcVersion: '1.21.1' }),
      makeConfig(),
      vi.fn(),
      onStatus
    )
    return onStatus
  }

  function cslCopies(): string[][] {
    return mockCopyFileSync.mock.calls.filter(([, dest]) => String(dest).includes('LocalSkin')) as string[][]
  }

  it('local PNG wins: copies skinPath under LocalSkin/skins and launches', async () => {
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: 'C:\\skins\\my.png' })
    existing.add('C:\\skins\\my.png')

    const onStatus = await runLaunch()

    const copies = cslCopies()
    expect(copies).toHaveLength(1)
    expect(copies[0][0]).toBe('C:\\skins\\my.png')
    expect(copies[0][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png'))
    expect(onStatus.mock.calls.some((s) => s[0].status === 'launching')).toBe(true)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('injects nothing when no local skin is configured and still launches', async () => {
    const onStatus = await runLaunch()

    expect(cslCopies()).toHaveLength(0)
    expect(onStatus.mock.calls.some((s) => s[0].status === 'launching')).toBe(true)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('injects both the local skin AND the local cape under LocalSkin (skin + cape)', async () => {
    mockGetAllConfig.mockReturnValue({
      memory: 4096,
      jvmArgs: [],
      skinPath: 'C:\\skins\\my.png',
      capePath: 'C:\\capes\\my.png',
    })
    existing.add('C:\\skins\\my.png')
    existing.add('C:\\capes\\my.png')

    await runLaunch()

    const copies = cslCopies()
    expect(copies).toHaveLength(2)
    expect(copies[0][0]).toBe('C:\\skins\\my.png')
    expect(copies[0][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png'))
    // CustomSkinLoader LocalSkin cape convention (verified 2026-08 against
    // xfl03/MCCustomSkinLoader docs): capes live in LocalSkin/capes/{USERNAME}.png
    expect(copies[1][0]).toBe('C:\\capes\\my.png')
    expect(copies[1][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'capes', 'PlayerX.png'))
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('injects only the skin when no cape is configured (cape is optional)', async () => {
    mockGetAllConfig.mockReturnValue({
      memory: 4096,
      jvmArgs: [],
      skinPath: 'C:\\skins\\my.png',
      capePath: null,
    })
    existing.add('C:\\skins\\my.png')

    await runLaunch()

    const copies = cslCopies()
    expect(copies).toHaveLength(1)
    expect(String(copies[0][1])).toContain('skins')
    expect(String(copies[0][1])).not.toContain('capes')
  })

  it('is a no-op when only a cape is configured (no skin, no cape copy)', async () => {
    mockGetAllConfig.mockReturnValue({
      memory: 4096,
      jvmArgs: [],
      skinPath: null,
      capePath: 'C:\\capes\\my.png',
    })
    existing.add('C:\\capes\\my.png')

    await runLaunch()

    expect(cslCopies()).toHaveLength(0)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('never touches the skin injection for Microsoft sessions (regression guard)', async () => {
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: 'C:\\skins\\my.png' })
    existing.add('C:\\skins\\my.png')
    existing.add(join(APP_USER_DATA, 'libraries'))
    existing.add(join(APP_USER_DATA, 'libraries', 'versions', '1.21.1', '1.21.1.json'))
    existing.add(join(modpackDir, 'libraries'))
    mockReaddirSync.mockReturnValue(nativeJarEntries() as any)
    admZipMocks.getEntries.mockReturnValue([{ entryName: 'opengl.dll' }] as any)
    vi.mocked(fsPromises.readFile).mockImplementation(async (p: unknown) => {
      const s = String(p)
      if (s.includes('versions')) return JSON.stringify(versionManifest)
      if (s.includes('indexes')) return '{"objects":{}}'
      return '{}'
    })
    const fetchMock = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await launchModpack(
      {
        provider: 'microsoft',
        username: 'PremiumGuy',
        uuid: '00000000-0000-0000-0000-000000000001',
        accessToken: 'tok',
        refreshToken: 'ref',
        expiresAt: Date.now() + 100000,
        skin: null,
        skinHeadUrl: '',
      },
      modpackDir,
      makeManifest({ mcVersion: '1.21.1' }),
      makeConfig(),
      vi.fn(),
      vi.fn()
    )

    expect(cslCopies()).toHaveLength(0)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('skips a non-PNG skin and removes the stale LocalSkin file instead of serving it', async () => {
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: 'C:\\skins\\bad.png' })
    existing.add('C:\\skins\\bad.png')
    invalidPng.add('C:\\skins\\bad.png')
    const staleDest = join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png')
    existing.add(staleDest)

    const onStatus = await runLaunch()

    expect(cslCopies()).toHaveLength(0)
    expect(fs.rmSync).toHaveBeenCalledWith(staleDest, { force: true })
    expect(onStatus.mock.calls.some((s) => s[0].status === 'launching')).toBe(true)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('injects the skin but skips a non-PNG cape (cape is validated independently)', async () => {
    mockGetAllConfig.mockReturnValue({
      memory: 4096,
      jvmArgs: [],
      skinPath: 'C:\\skins\\my.png',
      capePath: 'C:\\capes\\bad.png',
    })
    existing.add('C:\\skins\\my.png')
    existing.add('C:\\capes\\bad.png')
    invalidPng.add('C:\\capes\\bad.png')

    await runLaunch()

    const copies = cslCopies()
    expect(copies).toHaveLength(1)
    expect(String(copies[0][1])).toContain('skins')
    expect(mockSpawn).toHaveBeenCalled()
  })

  async function launchWithCslConfig(cslConfig: string | null, skinModel?: 'wide' | 'slim'): Promise<void> {
    mockGetAllConfig.mockReturnValue({
      memory: 4096,
      jvmArgs: [],
      skinPath: 'C:\\skins\\my.png',
      ...(skinModel !== undefined ? { skinModel } : {})
    })
    existing.add('C:\\skins\\my.png')
    const cfgPath = join(modpackDir, 'CustomSkinLoader', 'CustomSkinLoader.json')
    if (cslConfig !== null) existing.add(cfgPath)
    existing.add(join(APP_USER_DATA, 'libraries'))
    existing.add(join(APP_USER_DATA, 'libraries', 'versions', '1.21.1', '1.21.1.json'))
    existing.add(join(modpackDir, 'libraries'))
    mockReaddirSync.mockReturnValue(nativeJarEntries() as any)
    admZipMocks.getEntries.mockReturnValue([{ entryName: 'opengl.dll' }] as any)
    vi.mocked(fsPromises.readFile).mockImplementation(async (p: unknown) => {
      const s = String(p)
      if (s.includes('versions')) return JSON.stringify(versionManifest)
      if (s.includes('indexes')) return '{"objects":{}}'
      if (s.includes('CustomSkinLoader.json')) return cslConfig ?? '{}'
      return '{}'
    })
    const fetchMock = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await launchModpack(makeOfflineSession(), modpackDir, makeManifest({ mcVersion: '1.21.1' }), makeConfig(), vi.fn(), vi.fn())
  }

  function cslConfigWrite(): { loadlist: Array<{ name: string } & Record<string, unknown>> } {
    const writes = vi.mocked(fsPromises.writeFile).mock.calls
    const cfgWrite = writes.find((c) => String(c[0]).includes('CustomSkinLoader.json'))
    expect(cfgWrite).toBeTruthy()
    return JSON.parse(String(cfgWrite![1])) as {
      loadlist: Array<{ name: string } & Record<string, unknown>>
    }
  }

  function localSkinEntry(
    saved: { loadlist: Array<{ name: string } & Record<string, unknown>> }
  ): { name: string } & Record<string, unknown> {
    const entry = saved.loadlist.find((l) => l.name === 'LocalSkin')
    expect(entry).toBeTruthy()
    return entry!
  }

  it('reorders an existing CustomSkinLoader loadlist so LocalSkin wins over Mojang', async () => {
    await launchWithCslConfig(
      JSON.stringify({
        version: '15.0.1',
        buildNumber: 40,
        loadlist: [
          { name: 'GameProfile', type: 'GameProfile' },
          { name: 'Mojang', type: 'MojangAPI', apiRoot: 'https://api.mojang.com/' },
          { name: 'LocalSkin', type: 'Legacy', skin: 'LocalSkin/skins/{USERNAME}.png' },
        ],
      })
    )

    const saved = cslConfigWrite()
    const names = saved.loadlist.map((l) => l.name)
    expect(names[0]).toBe('GameProfile')
    expect(names[1]).toBe('LocalSkin')
    expect(names.indexOf('LocalSkin')).toBeLessThan(names.indexOf('Mojang'))
  })

  it('writes the LocalSkin-first template when the modpack has no CustomSkinLoader config yet', async () => {
    await launchWithCslConfig(null)

    const saved = cslConfigWrite()
    const names = saved.loadlist.map((l) => l.name)
    expect(names[0]).toBe('GameProfile')
    expect(names[1]).toBe('LocalSkin')
    expect(names.indexOf('LocalSkin')).toBeLessThan(names.indexOf('Mojang'))
  })

  // ─── SKIN-MODEL-1: CSL LocalSkin model mapping ────────────────

  it('writes model "slim" into the LocalSkin template entry when skinModel=slim', async () => {
    await launchWithCslConfig(null, 'slim')

    const saved = cslConfigWrite()
    expect(localSkinEntry(saved).model).toBe('slim')
  })

  it('writes model "default" into the LocalSkin template entry when skinModel=wide', async () => {
    await launchWithCslConfig(null, 'wide')

    const saved = cslConfigWrite()
    expect(localSkinEntry(saved).model).toBe('default')
  })

  it('maps an unset skinModel to "default" in the LocalSkin template entry', async () => {
    await launchWithCslConfig(null)

    const saved = cslConfigWrite()
    expect(localSkinEntry(saved).model).toBe('default')
  })

  it('patches the model of an existing LocalSkin entry even when it is already in position', async () => {
    await launchWithCslConfig(
      JSON.stringify({
        version: '15.0.1',
        buildNumber: 40,
        loadlist: [
          { name: 'GameProfile', type: 'GameProfile' },
          { name: 'LocalSkin', type: 'Legacy', skin: 'LocalSkin/skins/{USERNAME}.png', model: 'auto' },
          { name: 'Mojang', type: 'MojangAPI', apiRoot: 'https://api.mojang.com/' }
        ]
      }),
      'slim'
    )

    const saved = cslConfigWrite()
    const names = saved.loadlist.map((l) => l.name)
    expect(names.indexOf('LocalSkin')).toBe(1)
    expect(localSkinEntry(saved).model).toBe('slim')
  })

  it('moves an out-of-position LocalSkin and patches its model to "default"', async () => {
    await launchWithCslConfig(
      JSON.stringify({
        version: '15.0.1',
        buildNumber: 40,
        loadlist: [
          { name: 'GameProfile', type: 'GameProfile' },
          { name: 'Mojang', type: 'MojangAPI', apiRoot: 'https://api.mojang.com/' },
          { name: 'LocalSkin', type: 'Legacy', skin: 'LocalSkin/skins/{USERNAME}.png', model: 'auto' }
        ]
      }),
      'wide'
    )

    const saved = cslConfigWrite()
    const names = saved.loadlist.map((l) => l.name)
    expect(names[1]).toBe('LocalSkin')
    expect(localSkinEntry(saved).model).toBe('default')
  })
})
