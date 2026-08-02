import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import type { ModpackMeta, AuthSession, LaunchHandle } from '../../../shared/types'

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
import * as fsPromises from 'fs/promises'
import { app } from 'electron'
import treeKill from 'tree-kill'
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

/**
 * Fake child that records event handlers so tests can simulate the
 * 'exit' event (game exit detection / canceled-exit scenarios).
 */
function makeFakeChild() {
  const handlers = new Map<string, (...args: unknown[]) => void>()
  return {
    pid: 4242,
    stdout: { on: vi.fn() },
    stderr: { on: vi.fn() },
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      handlers.set(event, cb)
    }),
    unref: vi.fn(),
    __emit(event: string, ...args: unknown[]): void {
      handlers.get(event)?.(...args)
    },
  }
}

function nativeJarEntries(): Array<{ name: string; isFile: () => boolean; isDirectory: () => boolean }> {
  return [
    { name: 'lwjgl-openal-natives-windows.jar', isFile: () => true, isDirectory: () => false },
    { name: 'lwjgl-glfw-natives-windows.jar', isFile: () => true, isDirectory: () => false },
  ]
}

// ─── F4 lifecycle tests (CL-3 detached spawn, CL-4 Stop/cancel intact) ───

describe('LaunchPipeline — F4 detached process lifecycle (CL-3, CL-4)', () => {
  const existing = new Set<string>()

  beforeEach(() => {
    vi.clearAllMocks()
    existing.clear()
    mockExistsSync.mockImplementation((p: unknown) => existing.has(String(p)))
    mockReadFileSync.mockReturnValue(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) // PNG magic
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

  async function runLaunch(onStatus = vi.fn()): Promise<LaunchHandle> {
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

    return launchModpack(
      makeOfflineSession(),
      modpackDir,
      makeManifest({ mcVersion: '1.21.1' }),
      makeConfig(),
      vi.fn(),
      onStatus
    )
  }

  // ─── CL-3: decoupled process lifetime ──────────────────────────

  it('spawns the game with detached: true, keeping executable, argfile, cwd and windowsHide', async () => {
    const handle = await runLaunch()
    expect(handle.pid).toBe(4242)

    const call = vi.mocked(mockSpawn).mock.calls[0]
    expect(call[0]).toBe('C:\\Java\\jdk-21\\bin\\java.exe')
    expect(call[1]).toHaveLength(1)
    expect(String(call[1][0])).toMatch(/^@.+mc-args-\d+\.txt$/)
    expect(call[2]).toMatchObject({
      cwd: modpackDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: true,
    })
  })

  it('unrefs the spawned child so the launcher parent does not keep the game attached', async () => {
    await runLaunch()

    const child = mockSpawn.mock.results[0].value
    expect(child.unref).toHaveBeenCalledTimes(1)
  })

  it('does NOT register a before-quit kill handler — closing the launcher leaves the game running', async () => {
    await runLaunch()
    expect(mockSpawn).toHaveBeenCalledTimes(1)

    const beforeQuitCalls = vi.mocked(app.on).mock.calls.filter(([event]) => String(event) === 'before-quit')
    expect(beforeQuitCalls).toHaveLength(0)
  })

  // ─── CL-4: Stop/cancel + exit detection intact ─────────────────

  it('Stop (cancel) still terminates the running game process tree', async () => {
    const handle = await runLaunch()
    expect(handle.pid).toBe(4242)

    handle.cancel()

    expect(vi.mocked(treeKill)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(treeKill).mock.calls[0][0]).toBe(4242)
  })

  it('game exit still reports idle and resolves the launch handle (exit detection intact)', async () => {
    const child = makeFakeChild()
    mockSpawn.mockReturnValue(child)
    const onStatus = vi.fn()
    const handle = await runLaunch(onStatus)

    child.__emit('exit', 0, null)

    await expect(handle.exitCode).resolves.toBe(0)
    expect(onStatus).toHaveBeenCalledWith({ status: 'idle' })
  })

  it('a canceled (Stop) exit is treated as user intent — idle, not a crash', async () => {
    const child = makeFakeChild()
    mockSpawn.mockReturnValue(child)
    const onStatus = vi.fn()
    const handle = await runLaunch(onStatus)

    handle.cancel()
    child.__emit('exit', 3, null)

    await expect(handle.exitCode).resolves.toBe(3)
    expect(onStatus).toHaveBeenCalledWith({ status: 'idle' })
    expect(onStatus.mock.calls.some((c) => c[0].status === 'error')).toBe(false)
  })
})
