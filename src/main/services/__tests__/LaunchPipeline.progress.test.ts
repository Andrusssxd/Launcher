import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import type { LaunchState, ModpackMeta, AuthSession } from '../../../shared/types'

// ─── Hoisted mocks ─────────────────────────────────────────────
const mockExistsSync = vi.hoisted(() => vi.fn())
const mockReaddirSync = vi.hoisted(() => vi.fn())
const mockSpawn = vi.hoisted(() => vi.fn())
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
    mkdirSync: vi.fn(),
    copyFileSync: vi.fn(),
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
  getAllConfig: vi.fn(() => ({ memory: 4096, jvmArgs: [], skinPath: null })),
}))

// ─── Module under test ──────────────────────────────────────────
import * as fsPromises from 'fs/promises'
import { launchModpack, LAUNCH_STAGE_MIN, createMonotonicProgress } from '../LaunchPipeline'

const APP_USER_DATA = 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
const modpackDir = 'C:\\mods\\pack-1'

function makeSession(): AuthSession {
  return {
    provider: 'microsoft',
    username: 'TestUser',
    uuid: '00000000-0000-0000-0000-000000000001',
    accessToken: 'tok',
    refreshToken: 'ref',
    expiresAt: Date.now() + 100000,
    skin: null,
    skinHeadUrl: '',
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

function obfuscatingEmits(onStatus: ReturnType<typeof vi.fn>): Array<Extract<LaunchState, { status: 'obfuscating' }>> {
  return onStatus.mock.calls
    .map((c) => c[0] as LaunchState)
    .filter((s): s is Extract<LaunchState, { status: 'obfuscating' }> => s.status === 'obfuscating')
}

describe('LAUNCH_STAGE_MIN (D3 floors)', () => {
  it('defines a floor percentage for every launch progress stage', () => {
    expect(LAUNCH_STAGE_MIN.preparing_modpack).toBe(0)
    expect(LAUNCH_STAGE_MIN.manifest).toBe(10)
    expect(LAUNCH_STAGE_MIN.asset_index).toBe(25)
    expect(LAUNCH_STAGE_MIN.asset_objects).toBe(25)
    expect(LAUNCH_STAGE_MIN.assets_verify).toBe(45)
    expect(LAUNCH_STAGE_MIN.libraries).toBe(45)
    expect(LAUNCH_STAGE_MIN.classpath).toBe(70)
    expect(LAUNCH_STAGE_MIN.natives).toBe(70)
    expect(LAUNCH_STAGE_MIN.spawn).toBe(100)
  })
})

describe('createMonotonicProgress (D3 only-forward clamp)', () => {
  it('floors emitted values at the stage minimum and emits obfuscating state', () => {
    const onStatus = vi.fn()
    const p = createMonotonicProgress(onStatus)

    p.emit('classpath', 1, 'building classpath')

    expect(p.current()).toBe(70)
    const last = onStatus.mock.calls.at(-1)![0] as Extract<LaunchState, { status: 'obfuscating' }>
    expect(last.status).toBe('obfuscating')
    expect(last.progress.progress).toBe(70)
    expect(last.progress.message).toBe('building classpath')
    expect(last.progress.layer).toBe('launch')
  })

  it('never regresses below the last emitted value', () => {
    const onStatus = vi.fn()
    const p = createMonotonicProgress(onStatus)

    p.emit('asset_objects', 60, 'assets batch')
    p.emit('assets_verify', 20, 'verify') // below last — clamped

    expect(p.current()).toBe(60)
    const last = onStatus.mock.calls.at(-1)![0] as Extract<LaunchState, { status: 'obfuscating' }>
    expect(last.progress.progress).toBe(60)
  })

  it('kills the 70→25 regression: a natives emit of 25 after 70 stays at 70', () => {
    const onStatus = vi.fn()
    const p = createMonotonicProgress(onStatus)

    p.emit('classpath', 70, 'classpath ready')
    p.emit('natives', 25, 'extracting natives') // the old reset value

    expect(p.current()).toBe(70)
    const last = onStatus.mock.calls.at(-1)![0] as Extract<LaunchState, { status: 'obfuscating' }>
    expect(last.progress.progress).toBe(70)
  })

  it('clamps values at 100', () => {
    const p = createMonotonicProgress(vi.fn())
    p.emit('spawn', 150, 'spawn')
    expect(p.current()).toBe(100)
  })

  it('carries additive counts and stage on the payload (D5)', () => {
    const onStatus = vi.fn()
    const p = createMonotonicProgress(onStatus)

    p.emit('asset_objects', 33, 'assets (50/120)', { completed: 50, total: 120 })

    const last = onStatus.mock.calls.at(-1)![0] as Extract<LaunchState, { status: 'obfuscating' }>
    expect(last.progress.stage).toBe('asset_objects')
    expect(last.progress.completed).toBe(50)
    expect(last.progress.total).toBe(120)
  })
})

describe('LaunchPipeline — monotonic progress through a real launch (D3)', () => {
  const existing = new Set<string>()

  beforeEach(() => {
    vi.clearAllMocks()
    existing.clear()
    mockExistsSync.mockImplementation((p: unknown) => existing.has(String(p)))
    mockReaddirSync.mockReturnValue([])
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

  it('natives never regress below 70 (70→25 reset gone) and spawn ends at 100', async () => {
    const onStatus = vi.fn()

    // Version manifest with NO libraries/assets: the only granular progress
    // comes from the natives stage (70→85) and the final spawn=100.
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
      makeSession(),
      modpackDir,
      makeManifest({ mcVersion: '1.21.1' }),
      makeConfig(),
      vi.fn(),
      onStatus
    )

    const emits = obfuscatingEmits(onStatus)
    const values = emits.map((s) => s.progress.progress)

    expect(emits.length).toBeGreaterThanOrEqual(3)
    // Monotonic across the whole launch — never regresses.
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1])
    }

    // Natives stage starts ≥70 and reports done/total per JAR.
    const natives = emits.filter((s) => s.progress.stage === 'natives')
    expect(natives.length).toBeGreaterThan(0)
    expect(natives[0].progress.progress).toBeGreaterThanOrEqual(70)
    const lastNatives = natives[natives.length - 1]
    expect(lastNatives.progress.completed).toBe(2)
    expect(lastNatives.progress.total).toBe(2)

    // No value dips back to 25 after the first ≥70 emit.
    const first70 = values.findIndex((v) => v >= 70)
    expect(values.slice(first70 + 1).every((v) => v >= 70)).toBe(true)

    // spawn ends the obfuscating phase at 100.
    const spawnEmit = emits.find((s) => s.progress.stage === 'spawn')
    expect(spawnEmit?.progress.progress).toBe(100)

    const statuses = onStatus.mock.calls.map((c) => c[0] as LaunchState)
    expect(statuses.some((s) => s.status === 'launching')).toBe(true)
    expect(statuses.some((s) => s.status === 'playing')).toBe(true)
  })

  it('emits per-batch asset progress (current/total from indexJson) and per-library counts', async () => {
    const objects: Record<string, { hash: string; size: number }> = {}
    for (let i = 0; i < 120; i++) {
      objects[`obj-${i}`] = { hash: `ab${i.toString(16).padStart(62, '0')}`, size: 1 }
    }
    const indexJson = JSON.stringify({ objects })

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
      libraries: [
        { name: 'a:a:1', downloads: { artifact: { path: 'a/a/1/a-1.jar', url: 'https://libs/a.jar', sha1: 'a', size: 1 } } },
        { name: 'b:b:1', downloads: { artifact: { path: 'b/b/1/b-1.jar', url: 'https://libs/b.jar', sha1: 'b', size: 1 } } },
        { name: 'c:c:1', downloads: { artifact: { path: 'c/c/1/c-1.jar', url: 'https://libs/c.jar', sha1: 'c', size: 1 } } },
      ],
    }

    existing.add(join(APP_USER_DATA, 'libraries'))
    existing.add(join(APP_USER_DATA, 'libraries', 'versions', '1.21.1', '1.21.1.json'))
    existing.add(join(modpackDir, 'libraries'))
    mockReaddirSync.mockReturnValue(nativeJarEntries() as any)

    vi.mocked(fsPromises.readFile).mockImplementation(async (p: unknown) => {
      const s = String(p)
      if (s.includes('versions')) return JSON.stringify(versionManifest)
      if (s.includes('indexes')) return indexJson
      return '{}'
    })

    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('assets/1.21.json')) return new Response(indexJson, { status: 200 })
      return new Response('data', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const onStatus = vi.fn()
    await launchModpack(
      makeSession(),
      modpackDir,
      makeManifest({ mcVersion: '1.21.1' }),
      makeConfig(),
      vi.fn(),
      onStatus
    )

    const emits = obfuscatingEmits(onStatus)

    // Per-batch assets: 120 objects / 50 per batch → 3 emits with real total.
    const assetEmits = emits.filter((s) => s.progress.stage === 'asset_objects')
    expect(assetEmits).toHaveLength(3)
    expect(assetEmits[0].progress.completed).toBe(50)
    expect(assetEmits[0].progress.total).toBe(120)
    expect(assetEmits[2].progress.completed).toBe(120)
    expect(assetEmits[2].progress.total).toBe(120)

    // Per-library counts: 3 manifest libraries → 1/3, 2/3, 3/3 ending at 70.
    const libEmits = emits.filter((s) => s.progress.stage === 'libraries')
    expect(libEmits).toHaveLength(3)
    expect(libEmits[0].progress.completed).toBe(1)
    expect(libEmits[0].progress.total).toBe(3)
    expect(libEmits[2].progress.completed).toBe(3)
    expect(libEmits[2].progress.progress).toBe(70)

    // Whole sequence remains monotonic.
    const values = emits.map((s) => s.progress.progress)
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1])
    }
  })
})
