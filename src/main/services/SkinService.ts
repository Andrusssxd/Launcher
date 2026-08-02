import { app } from 'electron'
import * as fs from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { getConfig } from '../store/configStore'
import { AppError, ErrorCode } from '../../shared/errors'
import type { AuthSession, ElybyResolveResult } from '../../shared/types'

// ─── Endpoints ───────────────────────────────────────────
// Verified live at implementation time (2026-08):
//  - `api.ely.by/skins/skin/{u}` does NOT exist (route 404); the real metadata
//    endpoint is `skinsystem.ely.by/textures/{u}` with UPPERCASE SKIN/CAPE keys.
//  - `skinsystem.ely.by/skins/{u}.png` is the raw-texture fallback (301 → storage).
//  - The textures endpoint sends no ETag/Last-Modified; 304 revalidation is
//    supported generically but in practice stale entries just refetch.
//  - Ely.by has no head endpoint; mc-heads is the same provider the premium
//    avatar path already uses (AuthService.buildSkinHeadUrl).

const TEXTURES_URL = (username: string) => `https://skinsystem.ely.by/textures/${username}`
const SKIN_PNG_URL = (username: string) => `https://skinsystem.ely.by/skins/${username}.png`
const HEAD_URL = (username: string) => `https://mc-heads.net/avatar/${username}`

// ─── Cache policy ────────────────────────────────────────

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_MAX_BYTES = 50 * 1024 * 1024

// ─── Types ───────────────────────────────────────────────

interface ElybyTextureEntry {
  url?: string
  metadata?: { model?: string }
}

interface ElybyTexturesResponse {
  SKIN?: ElybyTextureEntry
  CAPE?: ElybyTextureEntry
}

type TexturesFetch =
  | { kind: 'ok'; payload: ElybyTexturesResponse; etag: string | null }
  | { kind: 'not_modified' }
  | { kind: 'not_found' }
  | { kind: 'error'; message: string }
  | { kind: 'network_failed' }

interface CacheEntry {
  fetchedAt: number
  etag: string | null
  model: 'wide' | 'slim'
  files: { skin?: string; cape?: string; head?: string }
  bytes: number
  skinUrl?: string
  capeUrl?: string | null
}

interface CacheIndex {
  version: number
  entries: Record<string, CacheEntry>
}

// ─── Paths ───────────────────────────────────────────────

function getCacheDir(): string {
  return join(app.getPath('userData'), 'skins')
}

function normalize(username: string): string {
  return username.toLowerCase()
}

function fileUrl(p: string): string {
  return pathToFileURL(p).toString()
}

// ─── Fetch helpers ───────────────────────────────────────

async function fetchTextures(username: string, etag?: string | null): Promise<TexturesFetch> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (etag) headers['If-None-Match'] = etag
  let res: Response
  try {
    res = await fetch(TEXTURES_URL(username), { headers })
  } catch {
    return { kind: 'network_failed' }
  }
  if (res.status === 304) return { kind: 'not_modified' }
  if (res.status === 204 || res.status === 404) return { kind: 'not_found' }
  if (res.status !== 200) return { kind: 'error', message: `Unexpected status ${res.status}` }
  let payload: unknown
  try {
    payload = await res.json()
  } catch {
    return { kind: 'error', message: 'Malformed JSON from Ely.by textures endpoint' }
  }
  return { kind: 'ok', payload: payload as ElybyTexturesResponse, etag: res.headers.get('etag') }
}

async function fetchBinary(url: string): Promise<Buffer | null> {
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    return null
  }
  if (!res.ok) return null
  try {
    const ab = await res.arrayBuffer()
    return Buffer.from(ab)
  } catch {
    return null
  }
}

// ─── Cache index ─────────────────────────────────────────

function loadIndex(): CacheIndex {
  const indexPath = join(getCacheDir(), 'index.json')
  let raw: string
  try {
    raw = fs.readFileSync(indexPath, 'utf-8')
  } catch {
    return { version: 1, entries: {} }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<CacheIndex>
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
      return rebuildIndexFromDisk()
    }
    return { version: 1, entries: parsed.entries as Record<string, CacheEntry> }
  } catch {
    return rebuildIndexFromDisk()
  }
}

function saveIndex(index: CacheIndex): void {
  const dir = getCacheDir()
  fs.mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, 'index.json'), Buffer.from(JSON.stringify(index, null, 2), 'utf-8'))
}

/**
 * Best-effort recovery when index.json is unreadable: scan `{userData}/skins/*`
 * directories for valid skin.png files and rebuild entries from disk metadata.
 * Remote URLs and ETags are lost; model is guessed as 'wide'.
 */
function rebuildIndexFromDisk(): CacheIndex {
  const index: CacheIndex = { version: 1, entries: {} }
  const dir = getCacheDir()
  let dirs: fs.Dirent[] = []
  try {
    dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())
  } catch {
    return index
  }
  for (const d of dirs) {
    const skinPath = join(dir, d.name, 'skin.png')
    try {
      const buf = fs.readFileSync(skinPath)
      if (!isPng(buf)) continue
      const stat = fs.statSync(skinPath)
      const files: CacheEntry['files'] = { skin: `${d.name}/skin.png` }
      let bytes = stat.size
      const capePath = join(dir, d.name, 'cape.png')
      const headPath = join(dir, d.name, 'head.png')
      if (fs.existsSync(capePath)) {
        files.cape = `${d.name}/cape.png`
        bytes += fs.statSync(capePath).size
      }
      if (fs.existsSync(headPath)) {
        files.head = `${d.name}/head.png`
        bytes += fs.statSync(headPath).size
      }
      index.entries[d.name] = {
        fetchedAt: stat.mtimeMs,
        etag: null,
        model: 'wide',
        files,
        bytes,
      }
    } catch {
      continue
    }
  }
  return index
}

// ─── Cache helpers ───────────────────────────────────────

function isPng(buf: Buffer): boolean {
  return (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
}

/** Write via `*.tmp` + rename so a crash mid-write never corrupts a cache file. */
function writeFileAtomic(p: string, data: Buffer): void {
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, p)
}

function isFresh(entry: CacheEntry): boolean {
  return Date.now() - entry.fetchedAt < CACHE_TTL_MS
}

function isValidEntry(entry: CacheEntry): boolean {
  const skinFile = entry.files.skin
  if (!skinFile) return false
  try {
    return isPng(fs.readFileSync(join(getCacheDir(), skinFile)))
  } catch {
    return false
  }
}

function evictIfOverCap(index: CacheIndex): void {
  let total = Object.values(index.entries).reduce((sum, e) => sum + e.bytes, 0)
  if (total <= CACHE_MAX_BYTES) return
  const oldestFirst = Object.entries(index.entries).sort((a, b) => a[1].fetchedAt - b[1].fetchedAt)
  for (const [key, entry] of oldestFirst) {
    if (total <= CACHE_MAX_BYTES) break
    for (const file of Object.values(entry.files)) {
      try {
        fs.rmSync(join(getCacheDir(), file), { force: true })
      } catch {
        // best effort — file may already be gone
      }
    }
    delete index.entries[key]
    total -= entry.bytes
  }
}

function toResult(
  username: string,
  entry: CacheEntry,
  remoteSkinUrl?: string,
  remoteCapeUrl?: string | null
): ElybyResolveResult {
  const skinPath = entry.files.skin ? join(getCacheDir(), entry.files.skin) : undefined
  const capePath = entry.files.cape ? join(getCacheDir(), entry.files.cape) : undefined
  return {
    status: 'ok',
    username,
    model: entry.model,
    skinUrl: remoteSkinUrl ?? entry.skinUrl ?? (skinPath ? fileUrl(skinPath) : undefined),
    skinDataUrl: skinPath ? fileUrl(skinPath) : undefined,
    capeUrl: remoteCapeUrl ?? entry.capeUrl ?? (capePath ? fileUrl(capePath) : null),
    capeCachePath: capePath,
    headUrl: HEAD_URL(username),
    cachePath: skinPath,
  }
}

function errorResult(username: string, meta: { message: string }): ElybyResolveResult {
  const err = new AppError(ErrorCode.SKIN_FETCH_FAILED, meta.message, true)
  return { status: 'error', username, model: 'wide', capeUrl: null, error: err.toJSON() }
}

function resolveLocal(username: string, localSkinPath: string): ElybyResolveResult {
  const dir = join(getCacheDir(), normalize(username))
  fs.mkdirSync(dir, { recursive: true })
  const target = join(dir, 'skin.png')
  fs.copyFileSync(localSkinPath, target)
  const model = getConfig('skinModel') === 'slim' ? 'slim' : 'wide'
  const url = fileUrl(target)
  return {
    status: 'ok',
    username,
    model,
    skinUrl: url,
    skinDataUrl: url,
    capeUrl: null,
    headUrl: HEAD_URL(username),
    cachePath: target,
  }
}

// ─── Resolve ─────────────────────────────────────────────
// Resolution order: local PNG override → cached Ely.by → Ely.by → default.

export async function resolve(username: string): Promise<ElybyResolveResult> {
  const localSkinPath = getConfig('skinPath')
  if (localSkinPath && fs.existsSync(localSkinPath)) {
    return resolveLocal(username, localSkinPath)
  }

  const key = normalize(username)
  const index = loadIndex()
  let existing: CacheEntry | undefined = index.entries[key]

  if (existing) {
    if (!isValidEntry(existing)) {
      // Corrupt cache file — drop and refetch.
      delete index.entries[key]
      existing = undefined
    } else if (isFresh(existing)) {
      return toResult(username, existing)
    }
  }

  const meta = await fetchTextures(username, existing?.etag)
  if (meta.kind === 'not_modified') {
    if (!existing) {
      return errorResult(username, { message: 'Unexpected 304 without cache entry' })
    }
    existing.fetchedAt = Date.now()
    saveIndex(index)
    return toResult(username, existing)
  }
  if (meta.kind === 'network_failed' || meta.kind === 'error') {
    if (existing) {
      // Network down / transient failure — serve stale cache, never block launch.
      return toResult(username, existing)
    }
    const message =
      meta.kind === 'network_failed' ? 'Network failure contacting Ely.by skin service' : meta.message
    return errorResult(username, { message })
  }
  if (meta.kind === 'not_found' || !meta.payload.SKIN?.url) {
    // Authoritative "no profile" — drop any stale entry, then try the PNG fallback.
    delete index.entries[key]
    return pngFallbackResolve(username, index)
  }
  return cacheFromMetadata(username, key, index, meta)
}

async function cacheFromMetadata(
  username: string,
  key: string,
  index: CacheIndex,
  meta: { payload: ElybyTexturesResponse; etag: string | null }
): Promise<ElybyResolveResult> {
  const skin = meta.payload.SKIN!
  const skinBuf = await fetchBinary(skin.url!)
  if (!skinBuf) {
    return errorResult(username, { message: 'Failed to download skin texture' })
  }
  if (!isPng(skinBuf)) {
    return errorResult(username, { message: 'Downloaded skin is not a valid PNG' })
  }
  const capeUrl = meta.payload.CAPE?.url ?? null
  const capeBuf = capeUrl ? await fetchBinary(capeUrl) : null
  const headBuf = await fetchBinary(HEAD_URL(username))

  const dir = join(getCacheDir(), key)
  fs.mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, 'skin.png'), skinBuf)
  const files: CacheEntry['files'] = { skin: `${key}/skin.png` }
  if (capeBuf && isPng(capeBuf)) {
    writeFileAtomic(join(dir, 'cape.png'), capeBuf)
    files.cape = `${key}/cape.png`
  }
  if (headBuf && isPng(headBuf)) {
    writeFileAtomic(join(dir, 'head.png'), headBuf)
    files.head = `${key}/head.png`
  }

  const entry: CacheEntry = {
    fetchedAt: Date.now(),
    etag: meta.etag,
    model: skin.metadata?.model === 'slim' ? 'slim' : 'wide',
    files,
    bytes: skinBuf.length + (capeBuf?.length ?? 0) + (headBuf?.length ?? 0),
    skinUrl: skin.url,
    capeUrl,
  }
  index.entries[key] = entry
  evictIfOverCap(index)
  saveIndex(index)
  return toResult(username, entry, skin.url, capeUrl)
}

async function pngFallbackResolve(username: string, index: CacheIndex): Promise<ElybyResolveResult> {  const buf = await fetchBinary(SKIN_PNG_URL(username))
  if (!buf) {
    saveIndex(index)
    return { status: 'not_found', username, model: 'wide', capeUrl: null, headUrl: HEAD_URL(username) }
  }
  const key = normalize(username)
  const dir = join(getCacheDir(), key)
  fs.mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, 'skin.png'), buf)
  const headBuf = await fetchBinary(HEAD_URL(username))
  const files: CacheEntry['files'] = { skin: `${key}/skin.png` }
  if (headBuf && isPng(headBuf)) {
    writeFileAtomic(join(dir, 'head.png'), headBuf)
    files.head = `${key}/head.png`
  }
  const entry: CacheEntry = {
    fetchedAt: Date.now(),
    etag: null,
    model: 'wide',
    files,
    bytes: buf.length + (headBuf?.length ?? 0),
    skinUrl: SKIN_PNG_URL(username),
    capeUrl: null,
  }
  index.entries[key] = entry
  evictIfOverCap(index)
  saveIndex(index)
  return toResult(username, entry, SKIN_PNG_URL(username), null)
}

/**
 * Resolves the skin for a launch session. The target username is the
 * per-account `elybyUsername` setting when set (non-empty), otherwise the
 * session's own username (offline or premium).
 */
export async function resolveForSession(session: AuthSession): Promise<ElybyResolveResult> {
  const configured = getConfig('elybyUsername')
  const target = configured && configured.trim() ? configured : session.username
  return resolve(target)
}

/**
 * Deletes the entire skin cache directory (`{userData}/skins`), index and
 * per-user texture dirs included. Backs the `skin:elyby-clear-cache` channel;
 * the next resolve() rebuilds the cache from scratch.
 */
export function clearSkinCache(): void {
  fs.rmSync(getCacheDir(), { recursive: true, force: true })
}
