import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { app } from 'electron'
import { getConfig } from '../../store/configStore'
import * as SkinService from '../SkinService'
import fixture from './fixtures/elyby-skin-response.json'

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
  fs.writeFileSync(
    path.join(CACHE_DIR(), 'index.json'),
    JSON.stringify({
      version: 1,
      entries: {
        [key]: {
          fetchedAt: opts.fetchedAt,
          etag: opts.etag ?? null,
          model: opts.model ?? 'wide',
          files,
          bytes: opts.bytes ?? pngBuffer().length,
        },
      },
    })
  )
  return path.join(dir, 'skin.png')
}

function readIndex(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(CACHE_DIR(), 'index.json'), 'utf-8'))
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

    const result = await SkinService.resolve('Alex')

    expect(result.status).toBe('ok')
    expect(result.model).toBe('slim')
  })

  it('returns capeUrl null when the payload has no CAPE key (ladder middle rung)', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ SKIN: { url: 'https://example.com/skin.png' } }))

    const result = await SkinService.resolve('NoCape')

    expect(result.status).toBe('ok')
    expect(result.capeUrl).toBeNull()
    expect(result.skinUrl).toBe('https://example.com/skin.png')
  })

  it('tries the PNG fallback endpoint when metadata is empty (200 without SKIN)', async () => {
    mockFetch.mockResolvedValueOnce(okJson({}))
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

