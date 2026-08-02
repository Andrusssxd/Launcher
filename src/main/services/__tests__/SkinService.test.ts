import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { app } from 'electron'
import { getConfig } from '../../store/configStore'
import * as SkinService from '../SkinService'
import fixture from './fixtures/elyby-skin-response.json'
import type { OfflineSession } from '../../../shared/types'

// ─── Mocks ───────────────────────────────────────────────
// global.fetch is replaced per-test; unexpected calls reject so an
// unconsumed mock queue degrades to a network failure instead of crashing.
const mockFetch = vi.fn()
global.fetch = mockFetch

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => 'C:\\test\\userData') },
}))

vi.mock('../../store/configStore', () => ({
  getConfig: vi.fn(),
}))

const mockGetPath = vi.mocked(app.getPath)
const mockGetConfig = vi.mocked(getConfig)

let tmpDir: string

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skin-svc-'))
  mockGetPath.mockImplementation((name) => (name === 'userData' ? tmpDir : os.tmpdir()))
  mockGetConfig.mockImplementation((key) => {
    if (key === 'skinModel') return 'wide'
    return null
  })
  mockFetch.mockReset()
  mockFetch.mockImplementation(() => Promise.reject(new Error('Unexpected fetch call')))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

// ─── Helpers ─────────────────────────────────────────────

const CACHE_DIR = () => path.join(tmpDir, 'skins')

function okJson(data: unknown, headers?: Record<string, string>) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => headers?.[name] ?? null },
    json: () => Promise.resolve(data),
  }
}

function pngBuffer(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
}

function okBinary(bytes: Buffer) {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    arrayBuffer: () => Promise.resolve(ab),
  }
}

function notFoundResponse() {
  return { ok: false, status: 404, headers: { get: () => null }, json: () => Promise.reject(new Error('no body')) }
}

interface IndexFile {
  version: number
  entries: Record<
    string,
    {
      fetchedAt: number
      etag: string | null
      model: string
      files: Record<string, string>
      bytes: number
      skinUrl?: string
      capeUrl?: string | null
    }
  >
}

function seedEntry(
  key: string,
  opts: { fetchedAt: number; etag?: string | null; model?: 'wide' | 'slim'; files?: string[]; bytes?: number }
): string {
  const dir = path.join(CACHE_DIR(), key)
  fs.mkdirSync(dir, { recursive: true })
  const names = opts.files ?? ['skin.png']
  for (const name of names) {
    fs.writeFileSync(path.join(dir, name), pngBuffer())
  }
  const files: Record<string, string> = {}
  for (const name of names) files[name.replace('.png', '')] = `${key}/${name}`
  const indexPath = path.join(CACHE_DIR(), 'index.json')
  const index: IndexFile = fs.existsSync(indexPath)
    ? JSON.parse(fs.readFileSync(indexPath, 'utf-8'))
    : { version: 1, entries: {} }
  index.entries[key] = {
    fetchedAt: opts.fetchedAt,
    etag: opts.etag ?? null,
    model: opts.model ?? 'wide',
    files,
    bytes: opts.bytes ?? pngBuffer().length,
  }
  fs.writeFileSync(indexPath, JSON.stringify(index))
  return path.join(dir, 'skin.png')
}

function readIndex(): IndexFile {
  return JSON.parse(fs.readFileSync(path.join(CACHE_DIR(), 'index.json'), 'utf-8'))
}

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walkFiles(path.join(dir, d.name)) : [path.join(dir, d.name)]))
}

// ─── 1.2 Fixture: real Ely.by textures response shape ────

describe('Ely.by textures response fixture', () => {
  it('was captured from the live API (not an approximation)', () => {
    expect(fixture.__verified).toBe(true)
  })

  it('places the skin under the top-level SKIN key with a url', () => {
    expect(fixture.SKIN.url).toBe(
      'http://textures.minecraft.net/texture/50c410fad8d9d8825ad56b0e443e2777a6b46bfa20dacd1d2f55edc71fbeb06d'
    )
  })

  it('places the cape under the top-level CAPE key with a url (cape key location)', () => {
    expect(fixture.CAPE.url).toBe(
      'http://textures.minecraft.net/texture/5786fe99be377dfb6858859f926c4dbc995751e91cee373468c5fbf4865e7151'
    )
  })
})

// ─── 1.3 resolve(username) ──────────────────────────────

describe('resolve', () => {
  it('wins with the local PNG override when skinPath exists (no fetch)', async () => {
    const localPath = path.join(tmpDir, 'local.png')
    fs.writeFileSync(localPath, pngBuffer())
    mockGetConfig.mockImplementation((key) => {
      if (key === 'skinPath') return localPath
      if (key === 'skinModel') return 'slim'
      return null
    })

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.model).toBe('slim')
    expect(result.capeUrl).toBeNull()
    expect(result.cachePath).toBe(path.join(CACHE_DIR(), 'playera', 'skin.png'))
    expect(fs.existsSync(result.cachePath!)).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('uses the real captured cape location: top-level CAPE.url (fixture payload)', async () => {
    mockFetch.mockResolvedValueOnce(okJson(fixture))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('Dinnerbone')

    expect(result.status).toBe('ok')
    expect(result.skinUrl).toBe(fixture.SKIN.url)
    expect(result.capeUrl).toBe(fixture.CAPE.url)
    expect(result.model).toBe('wide')
    expect(result.headUrl).toBe('https://mc-heads.net/avatar/Dinnerbone')
    expect(mockFetch).toHaveBeenCalledWith('https://skinsystem.ely.by/textures/Dinnerbone', expect.anything())
  })

  it('maps SKIN.metadata.model slim to model slim', async () => {
    mockFetch.mockResolvedValueOnce(
      okJson({ SKIN: { url: 'https://example.com/skin.png', metadata: { model: 'slim' } } })
    )
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('Alex')

    expect(result.status).toBe('ok')
    expect(result.model).toBe('slim')
  })

  it('returns capeUrl null when the payload has no CAPE key (ladder middle rung)', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('NoCape')

    expect(result.status).toBe('ok')
    expect(result.capeUrl).toBeNull()
    expect(result.skinUrl).toBe('https://example.com/skin.png')
  })

  it('tries the PNG fallback endpoint when metadata is empty (200 without SKIN)', async () => {
    mockFetch.mockResolvedValueOnce(okJson({}))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('EmptyMeta')

    expect(result.status).toBe('ok')
    expect(result.model).toBe('wide')
    expect(result.capeUrl).toBeNull()
    expect(mockFetch.mock.calls[1][0]).toBe('https://skinsystem.ely.by/skins/EmptyMeta.png')
  })

  it('tries the PNG fallback on metadata 204 and resolves ok when the PNG exists', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 204, headers: { get: () => null }, json: () => Promise.reject(new Error('no body')) })
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('PngOnly')

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[1][0]).toBe('https://skinsystem.ely.by/skins/PngOnly.png')
  })

  it('returns not_found when metadata 404 and the PNG fallback 404s too', async () => {
    mockFetch.mockResolvedValueOnce(notFoundResponse())
    mockFetch.mockResolvedValueOnce(notFoundResponse())

    const result = await SkinService.resolve('GhostUser')

    expect(result.status).toBe('not_found')
    expect(result.capeUrl).toBeNull()
    expect(mockFetch.mock.calls[1][0]).toBe('https://skinsystem.ely.by/skins/GhostUser.png')
  })

  it('returns not_found when the PNG fallback fails on a network error', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 204, headers: { get: () => null }, json: () => Promise.reject(new Error('no body')) })
    mockFetch.mockRejectedValueOnce(new Error('network down'))

    const result = await SkinService.resolve('OfflineUser')

    expect(result.status).toBe('not_found')
  })

  it('returns SKIN_FETCH_FAILED when metadata JSON is malformed', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: () => Promise.reject(new SyntaxError('Unexpected token')),
    })

    const result = await SkinService.resolve('BadJson')

    expect(result.status).toBe('error')
    expect(result.error?.code).toBe('SKIN_FETCH_FAILED')
  })

  it('returns SKIN_FETCH_FAILED when the metadata fetch fails with no cache', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network down'))

    const result = await SkinService.resolve('NoNetwork')

    expect(result.status).toBe('error')
    expect(result.error?.code).toBe('SKIN_FETCH_FAILED')
  })
})

// ─── 1.4 Cache: TTL / ETag / cap / atomicity / corruption ─

const TTL = 24 * 60 * 60 * 1000

describe('cache', () => {
  it('serves a fresh cached entry without any network call', async () => {
    const skinPath = seedEntry('playera', { fetchedAt: Date.now() })

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.cachePath).toBe(skinPath)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('refreshes fetchedAt on a stale entry when the server answers 304', async () => {
    const old = Date.now() - TTL - 1000
    const skinPath = seedEntry('playera', { fetchedAt: old, etag: '"v1"' })
    mockFetch.mockResolvedValueOnce({ ok: false, status: 304, headers: { get: () => null }, json: () => Promise.reject(new Error('no body')) })

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.cachePath).toBe(skinPath)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ headers: { 'If-None-Match': '"v1"' } })
    expect(readIndex().entries.playera.fetchedAt).toBeGreaterThan(old)
  })

  it('re-downloads and updates the entry when a stale entry gets a 200', async () => {
    const old = Date.now() - TTL - 1000
    seedEntry('playera', { fetchedAt: old, etag: '"old"' })
    mockFetch.mockResolvedValueOnce(
      okJson({ SKIN: { url: 'https://example.com/skin2.png' }, CAPE: { url: 'https://example.com/cape2.png' } }, { etag: '"new"' })
    )
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ headers: { 'If-None-Match': '"old"' } })
    expect(result.skinUrl).toBe('https://example.com/skin2.png')
    const entry = readIndex().entries.playera
    expect(entry.etag).toBe('"new"')
    expect(entry.fetchedAt).toBeGreaterThan(old)
  })

  it('serves the stale entry when revalidation fails on a network error', async () => {
    const old = Date.now() - TTL - 1000
    const skinPath = seedEntry('playera', { fetchedAt: old })
    mockFetch.mockRejectedValueOnce(new Error('network down'))

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.cachePath).toBe(skinPath)
  })

  it('drops the entry and resolves not_found when revalidation returns 404 and the PNG fallback 404s', async () => {
    seedEntry('playera', { fetchedAt: Date.now() - TTL - 1000 })
    mockFetch.mockResolvedValueOnce(notFoundResponse())
    mockFetch.mockResolvedValueOnce(notFoundResponse())

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('not_found')
    expect(readIndex().entries.playera).toBeUndefined()
  })

  it('evicts the oldest entry when the cache exceeds the size cap', async () => {
    const MB = 1024 * 1024
    const aSkin = seedEntry('aaa', { fetchedAt: 1000, bytes: 30 * MB })
    const bSkin = seedEntry('bbb', { fetchedAt: 2000, bytes: 25 * MB })
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/c.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('PlayerC')

    expect(result.status).toBe('ok')
    const entries = readIndex().entries
    expect(entries.aaa).toBeUndefined()
    expect(entries.bbb).toBeDefined()
    expect(entries.playerc).toBeDefined()
    expect(fs.existsSync(aSkin)).toBe(false)
    expect(fs.existsSync(bSkin)).toBe(true)
  })

  it('refetches when a fresh entry has a corrupt (non-PNG) skin file', async () => {
    const dir = path.join(CACHE_DIR(), 'playera')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'skin.png'), Buffer.from('not a png'))
    fs.writeFileSync(
      path.join(CACHE_DIR(), 'index.json'),
      JSON.stringify({
        version: 1,
        entries: { playera: { fetchedAt: Date.now(), etag: null, model: 'wide', files: { skin: 'playera/skin.png' }, bytes: 9 } },
      })
    )
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(mockFetch).toHaveBeenCalled()
    expect(fs.readFileSync(path.join(dir, 'skin.png'))[0]).toBe(0x89)
  })

  it('rebuilds the index from disk when index.json is corrupt', async () => {
    const dir = path.join(CACHE_DIR(), 'playera')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'skin.png'), pngBuffer())
    fs.writeFileSync(path.join(CACHE_DIR(), 'index.json'), '{ not json !!!')

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.cachePath).toBe(path.join(dir, 'skin.png'))
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('writes the cache atomically: no *.tmp files left behind and a valid index', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    await SkinService.resolve('PlayerA')

    expect(walkFiles(CACHE_DIR()).filter((f) => f.endsWith('.tmp'))).toEqual([])
    expect(() => JSON.parse(fs.readFileSync(path.join(CACHE_DIR(), 'index.json'), 'utf-8'))).not.toThrow()
  })

  it('returns SKIN_FETCH_FAILED when the downloaded skin is not a PNG', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/not-png.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(Buffer.from('html error page')))

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('error')
    expect(result.error?.code).toBe('SKIN_FETCH_FAILED')
  })

  it('exposes cachePath, skinDataUrl and capeCachePath on a cached ok result', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' }, CAPE: { url: 'https://example.com/cape.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolve('PlayerA')

    expect(result.status).toBe('ok')
    expect(result.cachePath).toBe(path.join(CACHE_DIR(), 'playera', 'skin.png'))
    expect(result.skinDataUrl).toBe(pathToFileURL(path.join(CACHE_DIR(), 'playera', 'skin.png')).toString())
    expect(result.capeCachePath).toBe(path.join(CACHE_DIR(), 'playera', 'cape.png'))
    expect(result.capeUrl).toBe('https://example.com/cape.png')
    expect(fs.existsSync(result.capeCachePath!)).toBe(true)
  })
})

// ─── 1.5 resolveForSession(session) ─────────────────────

describe('resolveForSession', () => {
  const offlineSession: OfflineSession = {
    provider: 'offline',
    username: 'OfflineGuy',
    uuid: 'uuid',
    accessToken: 'token',
    expiresAt: 0,
    skin: null,
  }

  it('targets elybyUsername when the setting is set, ignoring session.username', async () => {
    mockGetConfig.mockImplementation((key) =>
      key === 'elybyUsername' ? 'ElyUser' : key === 'skinModel' ? 'wide' : null
    )
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolveForSession(offlineSession)

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[0][0]).toBe('https://skinsystem.ely.by/textures/ElyUser')
    expect(result.username).toBe('ElyUser')
  })

  it('falls back to session.username when elybyUsername is null', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolveForSession(offlineSession)

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[0][0]).toBe('https://skinsystem.ely.by/textures/OfflineGuy')
    expect(result.username).toBe('OfflineGuy')
  })

  it('falls back to session.username when elybyUsername is an empty string', async () => {
    mockGetConfig.mockImplementation((key) =>
      key === 'elybyUsername' ? '' : key === 'skinModel' ? 'wide' : null
    )
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolveForSession(offlineSession)

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[0][0]).toBe('https://skinsystem.ely.by/textures/OfflineGuy')
  })

  it('uses the same target logic for a premium session shape', async () => {
    mockGetConfig.mockImplementation((key) =>
      key === 'elybyUsername' ? 'ElyUser' : key === 'skinModel' ? 'wide' : null
    )
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))
    mockFetch.mockResolvedValueOnce(okBinary(pngBuffer()))

    const result = await SkinService.resolveForSession({
      provider: 'microsoft',
      username: 'PremiumGuy',
      uuid: 'uuid',
      accessToken: 'token',
      refreshToken: 'r',
      expiresAt: 0,
      skin: null,
      skinHeadUrl: '',
    })

    expect(result.status).toBe('ok')
    expect(mockFetch.mock.calls[0][0]).toBe('https://skinsystem.ely.by/textures/ElyUser')
  })
})

// ─── 2.2 clearSkinCache (backing the skin:elyby-clear-cache channel) ──

describe('clearSkinCache', () => {
  it('removes the whole skin cache directory (index + per-user dirs)', () => {
    seedEntry('playera', { fetchedAt: Date.now(), files: ['skin.png', 'cape.png'] })
    seedEntry('playerb', { fetchedAt: Date.now() })
    expect(fs.existsSync(CACHE_DIR())).toBe(true)

    SkinService.clearSkinCache()

    expect(fs.existsSync(CACHE_DIR())).toBe(false)
  })

  it('is a no-op when no cache exists yet', () => {
    expect(fs.existsSync(CACHE_DIR())).toBe(false)

    expect(() => SkinService.clearSkinCache()).not.toThrow()
    expect(fs.existsSync(CACHE_DIR())).toBe(false)
  })
})


