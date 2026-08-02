import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash, createDecipheriv, pbkdf2Sync } from 'node:crypto'
import AdmZip from 'adm-zip'
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// ─── Hoisted mocks (process-boundary only; fs stays REAL) ──
// The update flow is exercised against real temp dirs (ModpackMerge.test.ts
// style). Only electron, config, repo metadata, and the network are mocked.
const mockHandle = vi.hoisted(() => vi.fn())
const mockListModpacks = vi.hoisted(() => vi.fn())
const mockGetAllConfig = vi.hoisted(() => vi.fn())
const mockResolveLibraries = vi.hoisted(() => vi.fn())
const mockResolveAssets = vi.hoisted(() => vi.fn())
const mockGetJavaComponent = vi.hoisted(() => vi.fn())
const mockFetch = vi.hoisted(() => vi.fn())
const mockRm = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  ipcMain: { handle: mockHandle },
  BrowserWindow: { getAllWindows: () => [] },
  app: { getPath: () => 'C:\\tmp\\optolauncher-userdata' },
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

// Partial mock: every node:fs/promises op stays REAL except `rm`, which is
// wrapped so tests can prove rm(destDir) is NEVER called in the update path.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  mockRm.mockImplementation((...args: unknown[]) => {
    // @ts-expect-error passthrough to the real implementation
    return actual.rm(...args)
  })
  return { ...actual, rm: mockRm }
})

// ─── Module under test ─────────────────────────────────────
import { registerModpackIpc } from '../modpack.ipc'

// ─── Real-fs harness (temp dirs) ───────────────────────────
const roots: string[] = []

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'modpack-update-'))
  roots.push(root)
  return root
}

function writeTree(root: string, tree: Record<string, string>): void {
  for (const [rel, content] of Object.entries(tree)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf-8')
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

// ─── Encryption-path helpers (mirror modpack.ipc.ts) ───────
const ID = 'test-pack'

function cacheHashes(id: string): { outer: string; inner: string } {
  return {
    outer: createHash('sha256').update(id, 'utf-8').digest('hex').slice(0, 16),
    inner: createHash('sha256').update('mods', 'utf-8').digest('hex').slice(0, 16),
  }
}

function hiddenDirFor(destDir: string, id: string): string {
  const { outer, inner } = cacheHashes(id)
  return join(destDir, '.fabric', '.cache', outer, inner)
}

function datNameFor(mod: string): string {
  return `${createHash('sha256').update(mod, 'utf-8').digest('hex')}.dat`
}

function decryptDat(datPath: string, id: string): Buffer {
  const salt = createHash('sha256').update(id, 'utf-8').digest()
  const key = pbkdf2Sync(id, salt, 100000, 32, 'sha256')
  const raw = readFileSync(datPath)
  const iv = raw.subarray(0, 12)
  const tag = raw.subarray(12, 28)
  const data = raw.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

// ─── Fixture builders ──────────────────────────────────────
function buildZip(files: Record<string, string | Buffer>): Buffer {
  const zip = new AdmZip()
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8'))
  }
  return zip.toBuffer()
}

function makeManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: ID,
    name: 'Test Pack',
    version: '1.1.0',
    mcVersion: '1.21.4',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    javaVersion: 21,
    minMemory: 2048,
    assetsDir: '',
    icon: '',
    description: 'test',
    fileSize: 123,
    sha256: '',
    zipName: 'pack.zip',
    formatVersion: 2,
    ...overrides,
  }
}

function stubRelease(zipBytes: Buffer, manifest: Record<string, unknown>, tag: string): void {
  const sha = createHash('sha256').update(zipBytes).digest('hex')
  mockFetch.mockImplementation(async (url: string) => {
    const u = String(url)
    if (u.includes('api.github.com')) {
      return new Response(JSON.stringify({ tag_name: tag }), { status: 200 })
    }
    if (u.endsWith('manifest.json')) {
      return new Response(JSON.stringify({ ...manifest, sha256: sha }), { status: 200 })
    }
    return new Response(zipBytes, { status: 200 })
  })
}

function updateHandler(): (event: unknown, args: { id: string }) => Promise<void> {
  registerModpackIpc()
  const call = mockHandle.mock.calls.find(([ch]) => ch === 'modpack:update-by-code')
  return call![1] as (event: unknown, args: { id: string }) => Promise<void>
}

function installHandler(): (event: unknown, args: unknown) => Promise<void> {
  registerModpackIpc()
  const call = mockHandle.mock.calls.find(([ch]) => ch === 'modpack:install-by-code')
  return call![1] as (event: unknown, args: unknown) => Promise<void>
}

function priorMetaFor(destDir: string, version: string): string {
  return JSON.stringify(
    { id: ID, name: 'Test Pack', version, installedAt: 1, dir: destDir },
    null,
    2
  )
}

function priorBinFor(oldMod: string): string {
  return JSON.stringify(
    {
      salt: createHash('sha256').update(ID, 'utf-8').digest('hex'),
      mapping: { [oldMod]: datNameFor(oldMod) },
    },
    null,
    2
  )
}

function stubCommon(modpacksDir: string): void {
  mockGetAllConfig.mockReturnValue({ modpacksDir })
  mockListModpacks.mockReturnValue([{ id: ID, repoOwner: 'acme', repoName: 'awesome-pack' }])
  mockResolveLibraries.mockResolvedValue(undefined)
  mockResolveAssets.mockResolvedValue(undefined)
  mockGetJavaComponent.mockResolvedValue(21)
  vi.stubGlobal('fetch', mockFetch)
}

// ─── INSTANCE-UPDATE-1: non-destructive update ─────────────

describe('MODPACK_UPDATE_BY_CODE — non-destructive merge update', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps zip-absent data, replaces zip-present files, re-encrypts touched mods, refreshes meta, never rms destDir', async () => {
    const root = makeRoot()
    const modpacksDir = join(root, 'modpacks')
    const destDir = join(modpacksDir, ID)
    const hd = hiddenDirFor(destDir, ID)

    // The live instance before the update
    writeTree(destDir, {
      '.install-meta.json': priorMetaFor(destDir, '1.0.0'),
      'mods/user.jar': 'USER_JAR',
      'worlds/level.dat': 'WORLD_DATA',
      'config/options.json': '{"old":true}',
      'readme.txt': 'README',
    })
    writeTree(hd, {
      '.bin': priorBinFor('oldmod.jar'),
      [datNameFor('oldmod.jar')]: 'PRIOR_DAT',
    })

    const zip = buildZip({
      'mods/a.jar': 'NEW_JAR_BYTES',
      'config/options.json': '{"new":true}',
      'newfile.txt': 'hello-update',
    })
    stubCommon(modpacksDir)
    stubRelease(zip, makeManifest({ version: '1.1.0' }), 'v1.1.0')

    const handler = updateHandler()
    await expect(handler(undefined, { id: ID })).resolves.toBeUndefined()

    // destDir NOT wiped — zip-absent data preserved
    expect(existsSync(destDir)).toBe(true)
    expect(readFileSync(join(destDir, 'worlds/level.dat'), 'utf-8')).toBe('WORLD_DATA')
    expect(readFileSync(join(destDir, 'mods/user.jar'), 'utf-8')).toBe('USER_JAR')
    expect(readFileSync(join(destDir, 'readme.txt'), 'utf-8')).toBe('README')

    // zip-present replaced (protected config included — REPLACE-WHEN-PRESENT)
    expect(readFileSync(join(destDir, 'config/options.json'), 'utf-8')).toBe('{"new":true}')
    expect(readFileSync(join(destDir, 'newfile.txt'), 'utf-8')).toBe('hello-update')

    // touched mod re-encrypted: jar unlinked, .dat present, decrypts back
    const newDat = join(hd, datNameFor('a.jar'))
    expect(existsSync(join(destDir, 'mods/a.jar'))).toBe(false)
    expect(existsSync(newDat)).toBe(true)
    expect(decryptDat(newDat, ID).toString('utf-8')).toBe('NEW_JAR_BYTES')

    // user-added jar survives unencrypted; mods/ dir itself is NOT deleted
    expect(readdirSync(join(destDir, 'mods')).sort()).toEqual(['user.jar'])

    // .bin mapping merges the prior entries with the freshly encrypted mod
    const bin = JSON.parse(readFileSync(join(hd, '.bin'), 'utf-8'))
    expect(bin.mapping['a.jar']).toBe(datNameFor('a.jar'))
    expect(bin.mapping['oldmod.jar']).toBe(datNameFor('oldmod.jar'))

    // meta refreshed with the new release
    const meta = JSON.parse(readFileSync(join(destDir, '.install-meta.json'), 'utf-8'))
    expect(meta.version).toBe('1.1.0')
    expect(meta.code).toBe('v1.1.0')

    // rm(destDir) NEVER called — only the temp-extract cleanup runs
    expect(mockRm).not.toHaveBeenCalledWith(destDir, expect.anything())
    expect(mockRm.mock.calls.some(([p]) => String(p).includes('modpack-update-'))).toBe(true)
  })
})

// ─── INSTANCE-UPDATE-2: failure rollback ───────────────────

describe('MODPACK_UPDATE_BY_CODE — targeted rollback on failure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('restores meta/.bin + overwritten non-protected files; protected replacements are NOT claimed restored; destDir NOT wiped', async () => {
    const root = makeRoot()
    const modpacksDir = join(root, 'modpacks')
    const destDir = join(modpacksDir, ID)
    const hd = hiddenDirFor(destDir, ID)

    writeTree(destDir, {
      '.install-meta.json': priorMetaFor(destDir, '1.0.0'),
      'mods/a.jar': 'OLD_JAR',
      'mods/user.jar': 'USER_JAR',
      'worlds/level.dat': 'WORLD_DATA',
      'config/options.json': '{"old":true}',
    })
    writeTree(hd, {
      '.bin': priorBinFor('oldmod.jar'),
      [datNameFor('oldmod.jar')]: 'PRIOR_DAT',
    })

    const zip = buildZip({
      'mods/a.jar': 'NEW_JAR_BYTES',
      'config/options.json': '{"new":true}',
    })
    stubCommon(modpacksDir)
    stubRelease(zip, makeManifest(), 'v1.1.0')
    // Force the failure AFTER the merge completed (dependency resolution)
    mockResolveLibraries.mockRejectedValue(new Error('download boom'))

    const handler = updateHandler()
    await expect(handler(undefined, { id: ID })).rejects.toThrow('download boom')

    // prior meta restored
    expect(readFileSync(join(destDir, '.install-meta.json'), 'utf-8')).toBe(
      priorMetaFor(destDir, '1.0.0')
    )
    // prior .bin restored
    expect(readFileSync(join(hd, '.bin'), 'utf-8')).toBe(priorBinFor('oldmod.jar'))
    // overwritten non-protected file restored from backupDir/replaced
    expect(readFileSync(join(destDir, 'mods/a.jar'), 'utf-8')).toBe('OLD_JAR')
    // protected zip-present file was replaced WITHOUT backup — stays new (D4)
    expect(readFileSync(join(destDir, 'config/options.json'), 'utf-8')).toBe('{"new":true}')
    // zip-absent + protected data intact
    expect(readFileSync(join(destDir, 'mods/user.jar'), 'utf-8')).toBe('USER_JAR')
    expect(readFileSync(join(destDir, 'worlds/level.dat'), 'utf-8')).toBe('WORLD_DATA')
    // destDir NOT wiped (instance still usable)
    expect(existsSync(destDir)).toBe(true)
    expect(mockRm).not.toHaveBeenCalledWith(destDir, expect.anything())
  })

  it('never wipes destDir when the merge itself fails mid-way', async () => {
    const root = makeRoot()
    const modpacksDir = join(root, 'modpacks')
    const destDir = join(modpacksDir, ID)

    writeTree(destDir, {
      '.install-meta.json': priorMetaFor(destDir, '1.0.0'),
      'worlds/level.dat': 'WORLD_DATA',
      'config/options.json': '{"old":true}',
    })
    // mods/ is a FILE, so the merge's mkdir(mods) throws EEXIST mid-way
    writeFileSync(join(destDir, 'mods'), 'not a directory')

    const zip = buildZip({ 'mods/a.jar': 'NEW_JAR' })
    stubCommon(modpacksDir)
    stubRelease(zip, makeManifest(), 'v1.1.0')

    const handler = updateHandler()
    await expect(handler(undefined, { id: ID })).rejects.toThrow()

    // nothing wiped, prior state intact
    expect(existsSync(destDir)).toBe(true)
    expect(readFileSync(join(destDir, 'worlds/level.dat'), 'utf-8')).toBe('WORLD_DATA')
    expect(readFileSync(join(destDir, '.install-meta.json'), 'utf-8')).toBe(
      priorMetaFor(destDir, '1.0.0')
    )
    expect(mockRm).not.toHaveBeenCalledWith(destDir, expect.anything())
  })
})

// ─── 3.5: shared encryptMods reaches the install path ──────

describe('MODPACK_INSTALL_BY_CODE — shared encryptMods (3.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('encrypts jars individually, leaving an EMPTY mods/ dir after install', async () => {
    const root = makeRoot()
    const modpacksDir = join(root, 'modpacks')
    const destDir = join(modpacksDir, ID)
    const hd = hiddenDirFor(destDir, ID)

    const zip = buildZip({
      'mods/foo.jar': 'FOO_JAR',
      'textures/icon.png': 'PNG_BYTES',
    })
    stubCommon(modpacksDir)
    stubRelease(zip, makeManifest({ version: '1.0.0' }), 'v1.0.0')

    const handler = installHandler()
    await expect(
      handler(undefined, { code: 'v1.0.0', repoOwner: 'acme', repoName: 'awesome-pack' })
    ).resolves.toBeUndefined()

    // foo.jar encrypted to the deterministic hidden cache and decrypts back
    const fooDat = join(hd, datNameFor('foo.jar'))
    expect(existsSync(fooDat)).toBe(true)
    expect(decryptDat(fooDat, ID).toString('utf-8')).toBe('FOO_JAR')
    // the jar is unlinked individually and the mods/ dir REMAINS (empty) — 3.5 delta
    expect(existsSync(join(destDir, 'mods'))).toBe(true)
    expect(readdirSync(join(destDir, 'mods'))).toEqual([])
    // fresh mapping (no prior .bin to merge into on install)
    const bin = JSON.parse(readFileSync(join(hd, '.bin'), 'utf-8'))
    expect(bin.mapping).toEqual({ 'foo.jar': datNameFor('foo.jar') })
    // non-mod zip content extracted as-is
    expect(readFileSync(join(destDir, 'textures/icon.png'), 'utf-8')).toBe('PNG_BYTES')
    // install meta written
    const meta = JSON.parse(readFileSync(join(destDir, '.install-meta.json'), 'utf-8'))
    expect(meta.version).toBe('1.0.0')
  })
})
