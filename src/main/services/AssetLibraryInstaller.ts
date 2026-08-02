import { createWriteStream, existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import { getVersionJson } from './MinecraftVersionResolver'
import type { MojangLibrary, MojangLibraryDownload } from './MinecraftVersionResolver'

export type InstallProgress = (pct: number, message: string) => void

const LIBRARIES_BASE_URL = 'https://libraries.minecraft.net/'
const ASSETS_BASE_URL = 'https://resources.download.minecraft.net'
const ASSET_BATCH_SIZE = 10

// ─── Platform mapping ───────────────────────────────────
// NOTE: Mojang OS rules use `osx` for macOS, but natives classifier keys use
// `macos`. Two separate tags are required.

interface PlatformInfo {
  rulesName: string
  classifierName: string
  arch: string
}

function currentPlatform(): PlatformInfo {
  const rulesName =
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
  const classifierName =
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'ia32' ? 'x86' : process.arch
  return { rulesName, classifierName, arch }
}

// ─── OS rules ───────────────────────────────────────────

function ruleMatches(
  rule: NonNullable<MojangLibrary['rules']>[number],
  os: PlatformInfo
): boolean {
  if (!rule.os) return true
  const { name, arch, version } = rule.os
  // OS-version regex rules (rare, LWJGL 2 era) are not evaluated — treat as
  // non-applicable, matching the official launcher for all modern manifests.
  if (version) return false
  if (name && name !== os.rulesName) return false
  if (arch && arch !== os.arch) return false
  return true
}

function libraryApplies(lib: MojangLibrary, os: PlatformInfo): boolean {
  if (!lib.rules || lib.rules.length === 0) return true
  // Mojang semantics: a library applies only when an allow-rule actually
  // matches the current OS. Non-matching rules are ignored — they never grant
  // applicability (an allow rule for macOS must NOT pull the lib on Windows).
  let allowed = false
  for (const rule of lib.rules) {
    if (ruleMatches(rule, os)) allowed = rule.action === 'allow'
  }
  return allowed
}

/**
 * Classifier keys to try for natives, newest-first:
 * `natives-<os>-<arch>` (e.g. natives-windows-x86_64) then the legacy
 * `natives-<os>` (e.g. natives-windows).
 */
function nativesClassifierKeys(os: PlatformInfo): string[] {
  const keys: string[] = []
  if (os.classifierName === 'windows') {
    keys.push(`natives-windows-${os.arch}`)
  }
  keys.push(`natives-${os.classifierName}`)
  return keys
}

function selectNativesClassifier(
  lib: MojangLibrary,
  os: PlatformInfo
): MojangLibraryDownload | null {
  const classifiers = lib.downloads?.classifiers
  if (!classifiers) return null
  const keyFromNatives = lib.natives?.[os.rulesName]
  if (keyFromNatives && classifiers[keyFromNatives]) return classifiers[keyFromNatives]
  for (const key of nativesClassifierKeys(os)) {
    if (classifiers[key]) return classifiers[key]
  }
  return null
}

/**
 * Derive { path, url } from a Maven coordinate when downloads.artifact is
 * missing (fallback for Mojang manifest entries without explicit downloads).
 */
function artifactFromCoords(name: string): { path: string; url: string; sha1?: string } | null {
  const parts = name.split(':')
  if (parts.length < 3) return null
  const [group, artifact, version] = parts
  const groupPath = group.replace(/\./g, '/')
  const relPath = `${groupPath}/${artifact}/${version}/${artifact}-${version}.jar`
  return { path: relPath, url: `${LIBRARIES_BASE_URL}${relPath}` }
}

// ─── Download helpers ───────────────────────────────────

function cachePath(...parts: string[]): string {
  return join(app.getPath('userData'), 'minecraft', ...parts)
}

async function sha1Of(file: string): Promise<string> {
  const data = await readFile(file)
  return createHash('sha1').update(data).digest('hex').toLowerCase()
}

/**
 * Atomic rename with retry for Windows Defender/AV file-locking (EPERM/EBUSY).
 * Mirrors LaunchPipeline.atomicRename().
 */
async function atomicRename(src: string, dest: string, retries = 5): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await rename(src, dest)
      return
    } catch (err: any) {
      const retryable =
        process.platform === 'win32' && ['EPERM', 'EBUSY', 'EACCES'].includes(err?.code ?? '')
      if (!retryable || attempt === retries) throw err
      await new Promise((r) => setTimeout(r, 100 * attempt))
    }
  }
}

async function downloadToTemp(url: string, tmp: string): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (!res.body) throw new Error(`Respuesta vacía para ${url}`)
  await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmp))
}

/** Download to `dest`, verifying SHA-1 and writing atomically. THROWS on failure. */
async function downloadVerified(url: string, dest: string, sha1?: string): Promise<void> {
  await mkdir(join(dest, '..'), { recursive: true })
  const tmp = `${dest}.part-${process.pid}-${Date.now()}`
  try {
    await downloadToTemp(url, tmp)
    if (sha1) {
      const actual = await sha1Of(tmp)
      if (actual !== sha1.toLowerCase()) {
        await rm(tmp, { force: true }).catch(() => {})
        throw new Error(`SHA-1 mismatch (esperado: ${sha1}, obtenido: ${actual})`)
      }
    }
    await atomicRename(tmp, dest)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

async function ensureLibraryDownloaded(relPath: string, url: string, sha1?: string): Promise<void> {
  const dest = cachePath('libraries', relPath)
  if (existsSync(dest)) {
    if (sha1) {
      try {
        if ((await sha1Of(dest)) === sha1.toLowerCase()) return
      } catch {
        // unreadable — re-download
      }
    } else {
      return
    }
  }
  await downloadVerified(url, dest, sha1)
}

async function ensureAssetObject(subDir: string, hash: string, size: number): Promise<void> {
  const dest = join(cachePath('assets', 'objects'), subDir, hash)
  if (existsSync(dest)) {
    try {
      if (statSync(dest).size === size) return
    } catch {
      // unreadable — re-download
    }
  }
  const tmp = `${dest}.part-${process.pid}-${Date.now()}`
  try {
    await mkdir(join(dest, '..'), { recursive: true })
    await downloadToTemp(`${ASSETS_BASE_URL}/${subDir}/${hash}`, tmp)
    await atomicRename(tmp, dest)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

// ─── Public API ─────────────────────────────────────────

/**
 * Download every library (and the current OS's natives classifier) required
 * by the Minecraft version into userData/minecraft/libraries/<maven path>.
 *
 * Applies Mojang OS rules, verifies SHA-1 for every artifact, and THROWS on
 * any failure so the caller can roll back the install.
 */
export async function resolveLibraries(mc: string, onProgress?: InstallProgress): Promise<void> {
  const versionJson = await getVersionJson(mc)
  const os = currentPlatform()

  const targets: Array<{ path: string; url: string; sha1?: string }> = []
  for (const lib of versionJson.libraries || []) {
    if (!libraryApplies(lib, os)) continue
    const artifact =
      lib.downloads?.artifact ?? (lib.name ? artifactFromCoords(lib.name) : null)
    if (artifact?.path && artifact?.url) {
      targets.push({ path: artifact.path, url: artifact.url, sha1: artifact.sha1 })
    }
    const natives = selectNativesClassifier(lib, os)
    if (natives?.path && natives?.url) {
      targets.push({ path: natives.path, url: natives.url, sha1: natives.sha1 })
    }
  }

  const total = targets.length
  let done = 0
  for (const target of targets) {
    await ensureLibraryDownloaded(target.path, target.url, target.sha1)
    done++
    onProgress?.(
      total > 0 ? Math.round((done / total) * 100) : 100,
      `Descargando librerías ${done}/${total}...`
    )
  }
}

/**
 * Download the Minecraft assets for the version into
 * userData/minecraft/assets (index + objects), verifying object SIZES and the
 * index SHA-1. Returns the asset index id. THROWS on any failure.
 */
export async function resolveAssets(mc: string, onProgress?: InstallProgress): Promise<string> {
  const versionJson = await getVersionJson(mc)
  const ai = versionJson.assetIndex
  if (!ai?.id || !ai?.url) {
    throw new Error(`La versión ${mc} no define un índice de assets`)
  }

  const indexFile = cachePath('assets', 'indexes', `${ai.id}.json`)
  if (existsSync(indexFile)) {
    try {
      if ((await sha1Of(indexFile)) !== ai.sha1.toLowerCase()) {
        await rm(indexFile, { force: true }).catch(() => {})
      }
    } catch {
      await rm(indexFile, { force: true }).catch(() => {})
    }
  }
  if (!existsSync(indexFile)) {
    await downloadVerified(ai.url, indexFile, ai.sha1)
  }

  const indexJson = JSON.parse(await readFile(indexFile, 'utf-8')) as {
    objects: Record<string, { hash: string; size: number }>
  }
  const objects = indexJson.objects || {}
  const keys = Object.keys(objects)
  let done = 0

  for (let i = 0; i < keys.length; i += ASSET_BATCH_SIZE) {
    const batch = keys.slice(i, i + ASSET_BATCH_SIZE)
    await Promise.all(
      batch.map(async (key) => {
        const obj = objects[key]
        if (!obj?.hash) return
        await ensureAssetObject(obj.hash.slice(0, 2), obj.hash, obj.size)
        done++
      })
    )
    onProgress?.(
      keys.length > 0 ? Math.round((done / keys.length) * 100) : 100,
      `Descargando assets ${done}/${keys.length}...`
    )
  }

  return ai.id
}
