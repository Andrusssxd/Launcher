import { app } from 'electron'
import * as fs from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { getConfig } from '../store/configStore'
import { AppError, ErrorCode } from '../../shared/errors'
import type { ElybyResolveResult } from '../../shared/types'

// ─── Endpoints ───────────────────────────────────────────
// Verified live at implementation time (2026-08):
//  - `api.ely.by/skins/skin/{u}` does NOT exist (route 404); the real metadata
//    endpoint is `skinsystem.ely.by/textures/{u}` with UPPERCASE SKIN/CAPE keys.
//  - `skinsystem.ely.by/skins/{u}.png` is the raw-texture fallback (301 → storage).
//  - Ely.by has no head endpoint; mc-heads is the same provider the premium
//    avatar path already uses (AuthService.buildSkinHeadUrl).

const TEXTURES_URL = (username: string) => `https://skinsystem.ely.by/textures/${username}`
const SKIN_PNG_URL = (username: string) => `https://skinsystem.ely.by/skins/${username}.png`
const HEAD_URL = (username: string) => `https://mc-heads.net/avatar/${username}`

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

// ─── Result builders ─────────────────────────────────────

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
// Resolution order: local PNG override → Ely.by → default (not_found/error).

export async function resolve(username: string): Promise<ElybyResolveResult> {
  const localSkinPath = getConfig('skinPath')
  if (localSkinPath && fs.existsSync(localSkinPath)) {
    return resolveLocal(username, localSkinPath)
  }

  const meta = await fetchTextures(username)
  if (meta.kind === 'network_failed' || meta.kind === 'error') {
    const message =
      meta.kind === 'network_failed' ? 'Network failure contacting Ely.by skin service' : meta.message
    return errorResult(username, { message })
  }
  if (meta.kind === 'not_modified') {
    // Cannot happen without a cached entry; kept for type-safety.
    return errorResult(username, { message: 'Unexpected 304 without cache entry' })
  }
  if (meta.kind === 'not_found' || !meta.payload.SKIN?.url) {
    return pngFallbackResolve(username)
  }

  const skin = meta.payload.SKIN
  const cape = meta.payload.CAPE
  return {
    status: 'ok',
    username,
    model: skin!.metadata?.model === 'slim' ? 'slim' : 'wide',
    skinUrl: skin!.url,
    capeUrl: cape?.url ?? null,
    headUrl: HEAD_URL(username),
  }
}

async function pngFallbackResolve(username: string): Promise<ElybyResolveResult> {
  const buf = await fetchBinary(SKIN_PNG_URL(username))
  if (!buf) {
    return { status: 'not_found', username, model: 'wide', capeUrl: null, headUrl: HEAD_URL(username) }
  }
  return {
    status: 'ok',
    username,
    model: 'wide',
    skinUrl: SKIN_PNG_URL(username),
    capeUrl: null,
    headUrl: HEAD_URL(username),
  }
}
