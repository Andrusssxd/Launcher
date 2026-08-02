import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import type { ModpackMeta, AuthSession } from '../../../shared/types'

// ─── Hoisted mocks ─────────────────────────────────────────────
const mockExistsSync = vi.hoisted(() => vi.fn())
const mockReaddirSync = vi.hoisted(() => vi.fn())
const mockSpawn = vi.hoisted(() => vi.fn())
const mockMkdirSync = vi.hoisted(() => vi.fn())
const mockCopyFileSync = vi.hoisted(() => vi.fn())
const mockGetAllConfig = vi.hoisted(() => vi.fn())
const mockResolveForSession = vi.hoisted(() => vi.fn())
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
vi.mock('../SkinService', () => ({
  resolveForSession: mockResolveForSession,
}))

// ─── Module under test ──────────────────────────────────────────
import * as fsPromises from 'fs/promises'
import { launchModpack, withTimeout } from '../LaunchPipeline'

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
  }
}

function nativeJarEntries(): Array<{ name: string; isFile: () => boolean; isDirectory: () => boolean }> {
  return [
    { name: 'lwjgl-openal-natives-windows.jar', isFile: () => true, isDirectory: () => false },
    { name: 'lwjgl-glfw-natives-windows.jar', isFile: () => true, isDirectory: () => false },
  ]
}

// ─── withTimeout unit tests ─────────────────────────────────────

describe('withTimeout', () => {
  it('resolves with the value when the promise settles before the timeout', async () => {
    await expect(withTimeout(Promise.resolve('skin.png'), 50)).resolves.toBe('skin.png')
  })

  it('resolves undefined when the promise is slower than the timeout', async () => {
    let cancel: (() => void) | undefined
    const slow = new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('late'), 5000)
      cancel = () => clearTimeout(timer)
    })

    await expect(withTimeout(slow, 20)).resolves.toBeUndefined()
    cancel?.()
  })

  it('resolves undefined when the promise rejects (never throws, no unhandled rejection)', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 50)).resolves.toBeUndefined()
  })
})

// ─── Injection integration tests ────────────────────────────────

describe('LaunchPipeline — offline skin injection (slice 2)', () => {
  const existing = new Set<string>()

  beforeEach(() => {
    vi.clearAllMocks()
    existing.clear()
    mockExistsSync.mockImplementation((p: unknown) => existing.has(String(p)))
    mockReaddirSync.mockReturnValue([])
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: null })
    mockResolveForSession.mockResolvedValue(undefined)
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

  it('local PNG wins: copies skinPath under LocalSkin/skins and never calls Ely.by resolution', async () => {
    mockGetAllConfig.mockReturnValue({ memory: 4096, jvmArgs: [], skinPath: 'C:\\skins\\my.png' })
    existing.add('C:\\skins\\my.png')

    const onStatus = await runLaunch()

    expect(mockResolveForSession).not.toHaveBeenCalled()
    const copies = cslCopies()
    expect(copies).toHaveLength(1)
    expect(copies[0][0]).toBe('C:\\skins\\my.png')
    expect(copies[0][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png'))
    expect(onStatus.mock.calls.some((s) => s[0].status === 'launching')).toBe(true)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('injects the resolved Ely.by skin AND cape when no local PNG is configured', async () => {
    const skinCache = join(APP_USER_DATA, 'skins', 'playerx', 'skin.png')
    const capeCache = join(APP_USER_DATA, 'skins', 'playerx', 'cape.png')
    mockResolveForSession.mockResolvedValue({
      status: 'ok',
      username: 'PlayerX',
      model: 'slim',
      skinUrl: 'https://skinsystem.ely.by/skins/playerx.png',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/playerx',
      cachePath: skinCache,
      capeCachePath: capeCache,
    })

    const onStatus = await runLaunch()

    expect(mockResolveForSession).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'offline', username: 'PlayerX' })
    )
    const copies = cslCopies()
    expect(copies).toHaveLength(2)
    expect(copies[0][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png'))
    // CustomSkinLoader LocalSkin cape convention (verified 2026-08 against
    // xfl03/MCCustomSkinLoader docs): capes live in LocalSkin/capes/{USERNAME}.png
    expect(copies[1][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'capes', 'PlayerX.png'))
    expect(mockSpawn).toHaveBeenCalled()
    expect(onStatus.mock.calls.some((s) => s[0].status === 'launching')).toBe(true)
  })

  it('injects only the skin when the Ely.by result has no cape', async () => {
    mockResolveForSession.mockResolvedValue({
      status: 'ok',
      username: 'PlayerX',
      model: 'wide',
      skinUrl: 'https://skinsystem.ely.by/skins/playerx.png',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/playerx',
      cachePath: join(APP_USER_DATA, 'skins', 'playerx', 'skin.png'),
    })

    await runLaunch()

    const copies = cslCopies()
    expect(copies).toHaveLength(1)
    expect(copies[0][1]).toBe(join(modpackDir, 'CustomSkinLoader', 'LocalSkin', 'skins', 'PlayerX.png'))
    expect(String(copies[0][1])).not.toContain('capes')
  })

  it('skips injection entirely when resolution finds no skin (not_found) and still launches', async () => {
    mockResolveForSession.mockResolvedValue({
      status: 'not_found',
      username: 'PlayerX',
      model: 'wide',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/playerx',
    })

    await runLaunch()

    expect(cslCopies()).toHaveLength(0)
    expect(mockSpawn).toHaveBeenCalled()
  })

  it('skips injection when resolution times out / resolves undefined and still launches (never blocked)', async () => {
    mockResolveForSession.mockResolvedValue(undefined)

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
    expect(mockResolveForSession).not.toHaveBeenCalled()
    expect(mockSpawn).toHaveBeenCalled()
  })
})
