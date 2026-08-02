import { spawn, ChildProcess } from 'child_process'
import { existsSync, mkdirSync, copyFileSync, createWriteStream, readdirSync, rmSync, statSync, readFileSync } from 'fs'
import { mkdir, rename, rm, readdir, readFile, writeFile } from 'fs/promises'
import { resolve, join, extname, delimiter, basename } from 'path'
import { tmpdir, homedir, totalmem } from 'os'
import { app } from 'electron'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import treeKill from 'tree-kill'
import { promisify } from 'util'
import AdmZip from 'adm-zip'

import type {
  AuthSession,
  LaunchState,
  LaunchHandle,
  ObfuscationProgress,
  LaunchProgressStage,
} from '../../shared/types'
import type { ModpackMeta } from '../../shared/types'
import { AppError, ErrorCode } from '../../shared/errors'
import { getAllConfig } from '../store/configStore'
import { setModpackActivity, clearModpackActivity } from './DiscordService'
import { applyGameWindowProperties } from './GameWindowHelper'
import { setLaunchContext } from '../ipc/libraries.ipc'
import { mavenCoordsToPath } from './LibraryVerifier'

const treeKillAsync = promisify(treeKill)

// ─── Monotonic Progress (D3) ────────────────────────────

/**
 * Floor percentage for each launch pipeline stage. Progress SHALL only move
 * forward: every emitted value is clamped to `max(last, max(stageMin, value))`.
 */
export const LAUNCH_STAGE_MIN: Record<LaunchProgressStage, number> = {
  preparing_modpack: 0,
  manifest: 10,
  asset_index: 25,
  asset_objects: 25,
  assets_verify: 45,
  libraries: 45,
  classpath: 70,
  natives: 70,
  spawn: 100,
}

// ─── Best-effort async guard (skin injection) ──────────

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * True when the file starts with a real PNG signature. CustomSkinLoader's
 * LocalSkin loader serves the file bytes as PNG (checkPNG=false), so a WebP
 * or JPEG renamed to `.png` makes Minecraft fail with "Bad PNG Signature".
 */
function isPngFile(src: string): boolean {
  try {
    return readFileSync(src).subarray(0, 8).equals(PNG_MAGIC)
  } catch {
    return false
  }
}

/**
 * Copy a skin/cape texture into the CustomSkinLoader LocalSkin tree.
 * Convention (verified 2026-08 against xfl03/MCCustomSkinLoader docs):
 * `LocalSkin/skins/{USERNAME}.png`, `LocalSkin/capes/{USERNAME}.png` and
 * `LocalSkin/elytras/{USERNAME}.png` live side by side.
 *
 * Returns the destination path on success, or `null` when the source is not
 * a real PNG. In the invalid case any stale destination file is removed so
 * CustomSkinLoader falls through to the next loader instead of serving bytes
 * Minecraft cannot decode.
 */
function copyToLocalSkin(
  src: string,
  modpackDir: string,
  username: string,
  kind: 'skins' | 'capes'
): string | null {
  const dir = join(modpackDir, 'CustomSkinLoader', 'LocalSkin', kind)
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, `${username}.png`)
  if (!isPngFile(src)) {
    if (existsSync(dest)) rmSync(dest, { force: true })
    return null
  }
  copyFileSync(src, dest)
  return dest
}

/**
 * CustomSkinLoader 15.0.1 default loadlist with `LocalSkin` moved directly
 * after `GameProfile`. Offline users with an injected local skin must win
 * over remote loaders — a plain CSL default lets a real Mojang account with
 * the same name shadow the local skin. Remote loaders stay because a Legacy
 * loader falls through when the local file is missing.
 */
const CSL_LOADLIST_LOCAL_FIRST: Array<Record<string, unknown>> = [
  { name: 'GameProfile', type: 'GameProfile' },
  {
    name: 'LocalSkin',
    type: 'Legacy',
    checkPNG: false,
    skin: 'LocalSkin/skins/{USERNAME}.png',
    model: 'auto',
    cape: 'LocalSkin/capes/{USERNAME}.png',
    elytra: 'LocalSkin/elytras/{USERNAME}.png'
  },
  {
    name: 'Mojang',
    type: 'MojangAPI',
    apiRoot: 'https://api.mojang.com/',
    sessionRoot: 'https://sessionserver.mojang.com/'
  },
  { name: 'LittleSkin', type: 'CustomSkinAPI', root: 'https://littleskin.cn/csl/' },
  { name: 'BlessingSkin', type: 'CustomSkinAPI', root: 'https://skin.prinzeugen.net/' },
  { name: 'ElyBy', type: 'ElyByAPI', root: 'http://skinsystem.ely.by/textures/' },
  {
    name: 'TLauncher',
    type: 'ElyByAPI',
    root: 'https://auth.tlauncher.org/skin/profile/texture/login/'
  },
  {
    name: 'GlitchlessGames',
    type: 'ElyByAPI',
    root: 'https://games.glitchless.ru/api/minecraft/users/profiles/textures/?nickname='
  },
  {
    name: 'MinecraftCapes',
    type: 'MinecraftCapesAPI',
    root: 'https://api.minecraftcapes.net/profile/'
  },
  {
    name: 'OptiFine',
    type: 'Legacy',
    checkPNG: false,
    model: 'auto',
    cape: 'https://optifine.net/capes/{USERNAME}.png'
  },
  {
    name: 'CloakPlus',
    type: 'Legacy',
    checkPNG: false,
    model: 'auto',
    cape: 'http://161.35.130.99/capes/{USERNAME}.png'
  },
  {
    name: 'Cosmetica',
    type: 'Legacy',
    checkPNG: false,
    model: 'auto',
    cape: 'https://api.cosmetica.cc/get/cloak?username={USERNAME}&uuid={STANDARD_UUID}&nothirdparty'
  }
]

const CSL_DEFAULT_FIELDS: Record<string, unknown> = {
  enableTransparentSkin: true,
  forceLoadAllTextures: true,
  enableCape: true,
  threadPoolSize: 8,
  enableLogStdOut: false,
  cacheExpiry: 30,
  forceUpdateSkull: false,
  enableLocalProfileCache: false,
  enableCacheAutoClean: false,
  forceDisableCache: false
}

/**
 * Map the launcher's skin model setting to the CustomSkinLoader `model`
 * value. 'slim' forces Alex deterministically; 'wide' and unset map to
 * 'default' — never 'auto', whose pixel heuristic fails many skins.
 */
const mapCslModel = (m: 'wide' | 'slim' | undefined): 'default' | 'slim' =>
  m === 'slim' ? 'slim' : 'default'

/**
 * Make CustomSkinLoader prefer LocalSkin over remote loaders (Mojang, skin
 * APIs) for the offline user whose skin is being injected. Reorders an
 * existing config in place and patches the LocalSkin entry's `model`, or
 * writes the CSL default template with LocalSkin first when no config exists
 * yet (the modpack's first run).
 */
async function ensureLocalSkinFirst(modpackDir: string, cslModel: 'default' | 'slim'): Promise<void> {
  const cfgPath = join(modpackDir, 'CustomSkinLoader', 'CustomSkinLoader.json')
  let cfg: Record<string, unknown> & { loadlist?: unknown[] }
  if (existsSync(cfgPath)) {
    try {
      cfg = JSON.parse(await readFile(cfgPath, 'utf-8')) as typeof cfg
    } catch (err) {
      console.warn('[Skin] CustomSkinLoader.json unreadable, leaving as-is:', err)
      return
    }
    if (!Array.isArray(cfg.loadlist)) return
    const list = cfg.loadlist
    const nameOf = (l: unknown): string | undefined => (l as { name?: string } | null)?.name
    const localIdx = list.findIndex((l) => nameOf(l) === 'LocalSkin')
    if (localIdx === -1) return
    const local = list[localIdx] as { model?: unknown }
    // Patch the model even when LocalSkin is already in position — the old
    // early-return below skipped this and existing users kept 'auto'.
    if (local.model !== cslModel) local.model = cslModel
    const gpIdx = list.findIndex((l) => nameOf(l) === 'GameProfile')
    if (localIdx !== (gpIdx === -1 ? 0 : gpIdx + 1)) {
      list.splice(localIdx, 1)
      const gpIdxNow = list.findIndex((l) => nameOf(l) === 'GameProfile')
      list.splice(gpIdxNow === -1 ? 0 : gpIdxNow + 1, 0, local)
    }
  } else {
    cfg = {
      version: '15.0.1',
      buildNumber: 40,
      loadlist: CSL_LOADLIST_LOCAL_FIRST.map((e) =>
        e.name === 'LocalSkin' ? { ...e, model: cslModel } : e
      ),
      ...CSL_DEFAULT_FIELDS
    }
  }
  await writeFile(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf-8')
  console.log('[Skin] CustomSkinLoader loadlist: LocalSkin wins over remote loaders')
}

export interface MonotonicProgressCounts {
  completed?: number
  total?: number
}

/**
 * Wrap the LAUNCH_STATUS callback with an only-forward clamp so a launch can
 * never report a lower percentage than the last one (kills the old 70→25
 * natives reset). Payloads stay additive: `{ layer, progress, message }` plus
 * optional `stage`/`completed`/`total` (D5).
 */
export function createMonotonicProgress(onStatus: (s: LaunchState) => void): {
  emit(stage: LaunchProgressStage, value: number, message: string, counts?: MonotonicProgressCounts): void
  current(): number
} {
  let last = 0
  const emit = (
    stage: LaunchProgressStage,
    value: number,
    message: string,
    counts?: MonotonicProgressCounts
  ): void => {
    const next = Math.max(last, Math.min(100, Math.max(LAUNCH_STAGE_MIN[stage], value)))
    last = next
    const progress: ObfuscationProgress = { layer: 'launch', progress: next, message, stage }
    if (counts?.completed !== undefined) progress.completed = counts.completed
    if (counts?.total !== undefined) progress.total = counts.total
    onStatus({ status: 'obfuscating', progress })
  }
  return {
    emit,
    current: () => last,
  }
}

// Module-level cache populated by buildClasspath() after downloading
// the asset index from Mojang, then consumed by buildGameArgs().
let cachedAssetIndexId: string | null = null

// ─── JVM Arg Whitelist ──────────────────────────────────

const ALLOWED_JVM_ARG_PREFIXES = [
  '-Xmx', '-Xms', '-Xmn', '-Xss',
  '-XX:', '-D',
  '-ea', '-da',
  '-enableassertions', '-disableassertions',
  '-server', '-client', '-d64', '-d32',
  '-verbose', '-version'
]

const DISALLOWED_D_PREFIXES = [
  'java.security.', 'java.rmi.', 'javax.net.ssl.',
  'jdk.tls.', 'file.encoding=', 'user.language=',
  'user.country=', 'user.variant='
]

function isJvmArgAllowed(arg: string): boolean {
  const hasAllowedPrefix = ALLOWED_JVM_ARG_PREFIXES.some((p) => arg.startsWith(p))
  if (!hasAllowedPrefix) return false

  if (arg.startsWith('-D')) {
    const propPart = arg.slice(2)
    const isDisallowed = DISALLOWED_D_PREFIXES.some((p) => propPart.startsWith(p))
    if (isDisallowed) return false
  }

  return true
}

// ─── State ──────────────────────────────────────────────

let currentProcess: ChildProcess | null = null
let currentPid: number | null = null
let cleanupDone = false
let tempDirs: string[] = []
let isCanceled = false

// ─── Helpers ────────────────────────────────────────────

function timestamp(): string {
  const now = new Date()
  return now.toISOString().replace(/[:.]/g, '-')
}

// ─── Bounded Network / Cancel Helpers ───────────────────

const DEFAULT_FETCH_TIMEOUT_MS = 30000
const WATCHDOG_TIMEOUT_MS = 60000

/**
 * `fetch` with a hard timeout (AbortSignal.timeout, Node 18+).
 * Returns the response plus the signal so callers can also abort a
 * streaming body (e.g. `pipeline(..., { signal })`) with the same signal.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<{ res: Response; signal: AbortSignal }> {
  const signal = options.signal ?? AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, { ...options, signal })
  return { res, signal }
}

function throwIfCanceled(): void {
  if (isCanceled) {
    throw new AppError(ErrorCode.LAUNCH_CANCELED, 'Launch cancelled', false)
  }
}

/**
 * One-shot timer with a manual arm. The watchdog is armed only once the
 * Java child has spawned (or a cancel is requested pre-spawn) and cleared
 * when the child actually exits.
 */
export function createWatchdog(
  timeoutMs: number,
  onFire: () => void
): { arm: () => void; clear: () => void } {
  let timer: NodeJS.Timeout | null = null
  const arm = (): void => {
    if (timer) return
    timer = setTimeout(onFire, timeoutMs)
    timer.unref?.()
  }
  const clear = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return { arm, clear }
}

/**
 * Map a child-process exit to the SINGLE terminal launch state.
 * - canceled -> idle (user intent, not a crash)
 * - exit code 0 -> idle
 * - anything else -> error (LAUNCH_CRASHED) — error is TERMINAL, no idle follows.
 */
export function buildExitTerminalState(
  code: number | null,
  signal: string | null,
  canceled: boolean,
  lastStderr: string
): LaunchState {
  if (canceled) return { status: 'idle' }
  if (code === 0) return { status: 'idle' }
  return {
    status: 'error',
    error: new AppError(
      ErrorCode.LAUNCH_CRASHED,
      `Minecraft exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}. Crash log written to modpack directory.`,
      true,
      { exitCode: code, signal, lastStderr }
    ).toJSON()
  }
}

// ─── Classpath Assembly ─────────────────────────────────

/**
 * Build the Java classpath from the modpack directory.
 *
 * Collects all .jar files from:
 * - Root of modpackDir
 * - libraries/ subdirectory (recursive)
 *
 * Mods are NOT on the classpath — they are encrypted .dat files that get
 * decrypted to a temp dir and loaded by Fabric via -Dfabric.modsFolder.
 *
 * Returns [classpath entries, temp mods dir to decrypt to (or empty string)]
 */

/**
 * Atomic rename con retry para Windows.
 * Windows Defender/antivirus puede retener un archivo recién escrito,
 * causando EPERM/EBUSY/EACCES en el rename bajo paralelismo (batch de 50).
 * Reintenta con backoff lineal solo en win32.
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

async function buildClasspath(
  modpackDir: string,
  onLog: (line: string, level: 'stdout' | 'stderr') => void,
  mcVersion?: string,
  onProgress?: (
    stage: LaunchProgressStage,
    value: number,
    message: string,
    counts?: { completed?: number; total?: number }
  ) => void,
  formatVersion?: number
): Promise<[string[], string]> {
  const jars: string[] = []
  const seen = new Set<string>()

  /** Extract Maven coordinate from a full JAR path (e.g. "org/ow2/asm/asm") */
  function extractLibCoord(jarPath: string): string | null {
    const normalized = jarPath.replace(/\\/g, '/')
    const idx = normalized.indexOf('/libraries/')
    if (idx === -1) return null
    const artifactPath = normalized.slice(idx + '/libraries/'.length)
    const parts = artifactPath.split('/')
    if (parts.length < 3) return null
    return parts.slice(0, -2).join('/')
  }

  async function collectJars(dir: string, recursive: boolean): Promise<void> {
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = join(dir, entry.name)
        if (entry.isFile() && extname(entry.name).toLowerCase() === '.jar') {
          if (!seen.has(fullPath)) {
            jars.push(fullPath)
            seen.add(fullPath)
          }
        } else if (entry.isDirectory() && recursive) {
          await collectJars(fullPath, true)
        }
      }
    } catch {
      // Directory doesn't exist or not accessible
    }
  }

  // Root jars
  await collectJars(modpackDir, false)

  // ─── Encrypted mods → decrypt to temp dir ───────────────────────────
  // Mods are stored as encrypted .dat files in .fabric/.cache/<hash>/<hash2>/
  // We decrypt them to a temp directory and Fabric loads them via -Dfabric.modsFolder
  const cacheBase = join(modpackDir, '.fabric', '.cache')
  const modsDir = join(modpackDir, 'mods')
  const oldHiddenDir = join(modpackDir, '.fabric', '.d')
  let decryptedModsDir = ''

  // Find the encrypted mods directory
  let encryptedDir = ''
  if (existsSync(cacheBase)) {
    const cacheEntries = await readdir(cacheBase, { withFileTypes: true }).catch(() => [])
    const hashDir = cacheEntries.find((e) => e.isDirectory() && !e.name.startsWith('.'))
    if (hashDir) {
      const innerBase = join(cacheBase, hashDir.name)
      const innerEntries = await readdir(innerBase, { withFileTypes: true }).catch(() => [])
      const innerDir = innerEntries.find((e) => e.isDirectory() && !e.name.startsWith('.'))
      if (innerDir) {
        encryptedDir = join(innerBase, innerDir.name)
      } else if (existsSync(join(innerBase, '.bin'))) {
        // Single level — this IS the encrypted dir
        encryptedDir = innerBase
      }
    }
  }

  // Migrate legacy .d/ or mods/ → encrypt them into .fabric/.cache/
  if (!encryptedDir) {
    const migrateFrom = existsSync(oldHiddenDir) ? oldHiddenDir : existsSync(modsDir) ? modsDir : null
    if (migrateFrom) {
      const { readdir: readdirAsync, readFile: readFileAsync, writeFile: writeFileAsync, unlink, rm: rmAsync } = await import('node:fs/promises')
      const { createHash, createCipheriv, randomBytes, pbkdf2Sync } = await import('node:crypto')

      const outerHash = createHash('sha256').update(modpackDir, 'utf-8').digest('hex').slice(0, 16)
      const innerHash = createHash('sha256').update('mods', 'utf-8').digest('hex').slice(0, 16)
      encryptedDir = join(cacheBase, outerHash, innerHash)
      await mkdir(encryptedDir, { recursive: true })

      // Use manifest.id as key (same as install does) — read from .install-meta.json
      let keyInput = modpackDir
      try {
        const metaPath = join(modpackDir, '.install-meta.json')
        if (existsSync(metaPath)) {
          const meta = JSON.parse(await readFile(metaPath, 'utf-8'))
          keyInput = meta.id || meta.manifest?.id || modpackDir
        }
      } catch { /* use fallback */ }

      const salt = createHash('sha256').update(keyInput, 'utf-8').digest()
      const key = pbkdf2Sync(keyInput, salt, 100000, 32, 'sha256')

      const mods = (await readdirAsync(migrateFrom)).filter((f: string) => f.endsWith('.jar'))
      const mapping: Record<string, string> = {}

      for (const mod of mods) {
        const hash = createHash('sha256').update(mod, 'utf-8').digest('hex')
        const datName = `${hash}.dat`
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, iv)
        const jarData = await readFileAsync(join(migrateFrom, mod))
        const encrypted = Buffer.concat([cipher.update(jarData), cipher.final()])
        const tag = cipher.getAuthTag()
        await writeFileAsync(join(encryptedDir, datName), Buffer.concat([iv, tag, encrypted]))
        await unlink(join(migrateFrom, mod)).catch(() => {})
        mapping[mod] = datName
      }

      await writeFileAsync(join(encryptedDir, '.bin'), JSON.stringify({ salt: salt.toString('hex'), mapping }, null, 2), 'utf-8')

      if (existsSync(oldHiddenDir)) {
        await rmAsync(oldHiddenDir, { recursive: true, force: true }).catch(() => {})
      }
      if (existsSync(modsDir)) {
        await rmAsync(modsDir, { recursive: true, force: true }).catch(() => {})
      }
      console.log(`[LaunchPipeline] Encrypted ${mods.length} migrated mods -> .fabric/.cache/${outerHash}/${innerHash}/`)
    }
  }

  // Decrypt .dat files to a persistent hidden location for Fabric to load
  // Location: .fabric/.cache/<hash>/<hash2>/bin/ — hidden alongside the encrypted files
  if (encryptedDir && existsSync(join(encryptedDir, '.bin'))) {
    const { readFile: readFileAsync, writeFile: writeFileAsync, mkdir: mkdirAsync } = await import('node:fs/promises')
    const { createDecipheriv, pbkdf2Sync } = await import('node:crypto')

    const binData = JSON.parse(await readFile(join(encryptedDir, '.bin'), 'utf-8'))
    const salt = Buffer.from(binData.salt, 'hex')
    const mapping: Record<string, string> = binData.mapping

    // Read manifest ID from .install-meta.json (same key used during install encryption)
    let keyInput = modpackDir
    try {
      const metaPath = join(modpackDir, '.install-meta.json')
      if (existsSync(metaPath)) {
        const meta = JSON.parse(await readFile(metaPath, 'utf-8'))
        keyInput = meta.id || meta.manifest?.id || modpackDir
      }
    } catch { /* use fallback */ }

    const key = pbkdf2Sync(keyInput, salt, 100000, 32, 'sha256')

    // Persistent decrypted dir — lives inside the encrypted cache, hidden from users
    const decryptedDir = join(encryptedDir, 'bin')

    // Skip decryption if already decrypted (check if first .dat maps to existing .jar)
    const firstJar = Object.keys(mapping)[0]
    const alreadyDecrypted = firstJar && existsSync(join(decryptedDir, firstJar))

    if (!alreadyDecrypted) {
      await mkdirAsync(decryptedDir, { recursive: true })

      let decryptCount = 0
      for (const [originalName, datName] of Object.entries(mapping)) {
        try {
          const encrypted = await readFileAsync(join(encryptedDir, datName))
          const iv = encrypted.subarray(0, 12)
          const tag = encrypted.subarray(12, 28)
          const data = encrypted.subarray(28)
          const decipher = createDecipheriv('aes-256-gcm', key, iv)
          decipher.setAuthTag(tag)
          const jarData = Buffer.concat([decipher.update(data), decipher.final()])
          await writeFileAsync(join(decryptedDir, originalName), jarData)
          decryptCount++
        } catch (err) {
          console.error(`[LaunchPipeline] Failed to decrypt ${datName}:`, err)
        }
      }
      console.log(`[LaunchPipeline] Decrypted ${decryptCount}/${Object.keys(mapping).length} mods`)
    } else {
      console.log(`[LaunchPipeline] Mods already decrypted in ${decryptedDir}`)
    }

    decryptedModsDir = decryptedDir
  }

  // .kilt/ jars — Minecraft client JAR (recursive, contains extracted/processed dirs)
  const kiltDir = join(modpackDir, '.kilt')
  if (existsSync(kiltDir)) {
    await collectJars(kiltDir, true)
  }

  // .fabric/processedMods/ jars — remapped Fabric API + loader infrastructure
  const processedModsDir = join(modpackDir, '.fabric', 'processedMods')
  if (existsSync(processedModsDir)) {
    await collectJars(processedModsDir, false)
  }

  // modpack libraries/ (if present)
  const libsDir = join(modpackDir, 'libraries')
  if (existsSync(libsDir)) {
    await collectJars(libsDir, true)
  }

  // Track library coordinates already on the classpath (for later deduplication
  // against Mojang version manifest libraries)
  const knownCoords = new Set<string>()
  for (const jar of jars) {
    const coord = extractLibCoord(jar)
    if (coord) knownCoords.add(coord)
  }
  console.log(`[Launch] buildClasspath: ${jars.length} jars after modpack libs, ${knownCoords.size} knownCoords`)

  // Standard Minecraft libraries from version manifest
  // ─── Managed libraries directory (fallback when no .minecraft) ──────
  const managedLibsDir = join(app.getPath('userData'), 'libraries')

  async function ensureLibraryDir(subpath: string): Promise<string> {
    const dir = join(managedLibsDir, subpath)
    await mkdir(dir, { recursive: true }).catch(() => {})
    return dir
  }

  async function downloadFile(url: string, dest: string): Promise<void> {
    const { res, signal } = await fetchWithTimeout(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (!res.body) throw new Error(`Empty response`)
    const ws = createWriteStream(dest)
    await pipeline(Readable.fromWeb(res.body as any), ws, { signal })
  }

  // Fabric Loader runtime deps (ASM, sponge-mixin, ...) are not part of the
  // Mojang version manifest. When they are missing from every library root,
  // resolve them from the Fabric Meta profile and download into the managed
  // libs dir — Loader boot hard-verifies ASM on the classpath, so a missing
  // component is a hard crash, not a warning.
  let fabricProfileCache: Array<{ name: string; url?: string }> | null = null
  let fabricProfileLoaderVersion = ''

  async function resolveFabricProfile(): Promise<Array<{ name: string; url?: string }> | null> {
    if (!mcVersion) return null
    const loaderJar = jars.find(
      (j) => basename(j).startsWith('fabric-loader-') && j.toLowerCase().endsWith('.jar')
    )
    if (!loaderJar) return null
    const loaderVersion = basename(loaderJar).replace(/^fabric-loader-/, '').replace(/\.jar$/i, '')
    if (fabricProfileCache && fabricProfileLoaderVersion === loaderVersion) {
      return fabricProfileCache
    }
    try {
      const res = await fetch(
        `https://meta.fabricmc.net/v2/versions/loader/${mcVersion}/${loaderVersion}/profile/json`
      )
      if (!res.ok) return null
      const profile = (await res.json()) as { libraries?: Array<{ name: string; url?: string }> }
      fabricProfileCache = profile.libraries || []
      fabricProfileLoaderVersion = loaderVersion
      return fabricProfileCache
    } catch {
      return null
    }
  }

  /** Ensure a Fabric profile lib whose maven path starts with `coordBase` exists in the managed libs dir. */
  async function ensureFabricLib(coordBase: string): Promise<string | null> {
    const profile = await resolveFabricProfile()
    if (!profile) return null
    const entry = profile.find((lib) => {
      const resolved = mavenCoordsToPath(lib.name, lib.url)
      return !!resolved && resolved.path.toLowerCase().startsWith(`${coordBase.toLowerCase()}/`)
    })
    if (!entry) return null
    const resolved = mavenCoordsToPath(entry.name, entry.url)
    if (!resolved) return null
    const dest = join(managedLibsDir, resolved.path)
    if (!existsSync(dest)) {
      try {
        await ensureLibraryDir(resolved.path.replace(/\/[^/]+\.jar$/, ''))
        await downloadFile(resolved.url, dest)
      } catch {
        return null
      }
    }
    return dest
  }

  if (mcVersion) {
    console.log(`[Launch] buildClasspath: entering version manifest block, mcVersion=${mcVersion}`)
    onProgress?.('manifest', 10, 'Verificando versión de Minecraft...')
    // Search all known library roots: home .minecraft, AppData .minecraft, CurseForge
    const appData = app.getPath('appData') // %APPDATA% on Windows
    const systemRoots = [
      join(homedir(), '.minecraft'),
      join(appData, '.minecraft'),
      join(homedir(), 'curseforge', 'minecraft', 'Install')
    ].filter((p) => existsSync(join(p, 'libraries')))

    // Always add the launcher-managed libraries dir as fallback
    const libraryRoots = [
      ...systemRoots,
      managedLibsDir,
      // v2 version-scoped cache root: its `libraries/` and `versions/` subdirs
      // are populated at install time (AssetLibraryInstaller +
      // MinecraftVersionResolver). Harmless for legacy packs (empty until a v2
      // install of the same MC version exists).
      join(app.getPath('userData'), 'minecraft')
    ]

    // Find version manifest from system, or download it
    let versionManifest: any = null
    let mcLibsRoot = ''

    for (const root of libraryRoots) {
      const versionJsonPath = join(root, 'versions', mcVersion, `${mcVersion}.json`)
      if (existsSync(versionJsonPath)) {
        try {
          const raw = await readFile(versionJsonPath, 'utf-8')
          versionManifest = JSON.parse(raw)
          mcLibsRoot = root
          break
        } catch { /* corrupt — try next */ }
      }
    }

    // If not found in system, download from Mojang meta
    if (!versionManifest) {
      onLog(`[Launch] System roots found: ${systemRoots.length}`, 'stdout')
      for (const r of systemRoots) onLog(`[Launch]   root: ${r}`, 'stdout')
      try {
        onLog('[Launch] Downloading version manifest from launchermeta.mojang.com...', 'stdout')
        const { res: metaRes } = await fetchWithTimeout('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json')
        if (!metaRes.ok) {
          onLog(`[Launch] Version manifest HTTP ${metaRes.status}`, 'stderr')
        } else {
          const meta = await metaRes.json() as any
          const vEntry = meta.versions?.find((v: any) => v.id === mcVersion)
          if (!vEntry?.url) {
            onLog(`[Launch] Version ${mcVersion} not found in manifest`, 'stderr')
          } else {
            const { res: verRes } = await fetchWithTimeout(vEntry.url)
            if (!verRes.ok) {
              onLog(`[Launch] Version JSON HTTP ${verRes.status}`, 'stderr')
            } else {
              versionManifest = await verRes.json()
              const verDir = await ensureLibraryDir(`versions/${mcVersion}`)
              await writeFile(join(verDir, `${mcVersion}.json`), JSON.stringify(versionManifest))
              mcLibsRoot = managedLibsDir
              onLog(`[Launch] Downloaded version manifest OK`, 'stdout')
            }
          }
        }
      } catch (err) {
        onLog(`[Launch] Version manifest download threw: ${err instanceof Error ? err.message : err}`, 'stderr')
      }
    }
    onLog(`[Launch] Version manifest ${versionManifest ? 'FOUND' : 'MISSING'}, mcLibsRoot=${mcLibsRoot}`, 'stdout')
    onProgress?.('asset_index', 25, 'Resolviendo bibliotecas...')

    // ─── Download asset index if available ────────────────
    if (versionManifest?.assetIndex?.url) {
      const ai = versionManifest.assetIndex

      // Resolve assetsDir — misma lógica que buildGameArgs(). For v2 packs the
      // launcher-managed userData/minecraft/assets cache is authoritative (the
      // pack carries no assets/ folder).
      const isV2 = (formatVersion ?? 0) >= 2
      const minecraftData = app.getPath('appData')
      const modpackAssets = resolve(join(modpackDir, 'assets'))
      const assetsDir = isV2
        ? join(app.getPath('userData'), 'minecraft', 'assets')
        : existsSync(modpackAssets) ? modpackAssets : join(minecraftData, '.minecraft', 'assets')
      const indexesDir = join(assetsDir, 'indexes')
      const aiPath = join(indexesDir, `${ai.id}.json`)

      if (!existsSync(aiPath)) {
        try {
          onLog(`[Launch] Downloading asset index: ${ai.id}`, 'stdout')
          await mkdir(indexesDir, { recursive: true })
          const { res } = await fetchWithTimeout(ai.url)
          if (res.ok) {
            const text = await res.text()
            await writeFile(aiPath, text)
            onLog(`[Launch] Asset index ${ai.id} saved to ${aiPath}`, 'stdout')
          } else {
            onLog(`[Launch] Asset index HTTP ${res.status}`, 'stdout')
          }
        } catch (err) {
          onLog(`[Launch] Asset index download threw: ${err instanceof Error ? err.message : err}`, 'stderr')
        }
      } else {
        onLog(`[Launch] Asset index ${ai.id} already cached`, 'stdout')
      }
      // Store the real asset index ID from Mojang (may differ from mcVersion)
      cachedAssetIndexId = ai.id

      // ─── Download asset objects (sound files, textures, etc.) ───
      const objectsDir = join(assetsDir, 'objects')
      const baseUrl = 'https://resources.download.minecraft.net'
      try {
        const indexContent = await readFile(aiPath, 'utf-8')
        const indexJson = JSON.parse(indexContent)
        const objects: Record<string, { hash: string; size: number }> = indexJson.objects || {}
        const objectKeys = Object.keys(objects)
        onLog(`[Launch] Asset index has ${objectKeys.length} objects to verify`, 'stdout')

        let verifiedObjs = 0
        let downloadedObjs = 0
        let failedObjs = 0
        const BATCH_SIZE = 50

        for (let i = 0; i < objectKeys.length; i += BATCH_SIZE) {
          throwIfCanceled()
          const batch = objectKeys.slice(i, i + BATCH_SIZE)
          const tasks = batch.map(async (key) => {
            const obj = objects[key]
            if (!obj?.hash) return
            const subDir = obj.hash.substring(0, 2)
            const objPath = join(objectsDir, subDir, obj.hash)
            if (existsSync(objPath)) {
              try {
                const st = statSync(objPath)
                if (st.size === obj.size) {
                  verifiedObjs++
                  return
                }
              } catch { /* re-download */ }
            }
            // Missing or wrong size — download to temp then rename atomically
            const url = `${baseUrl}/${subDir}/${obj.hash}`
            const tmpPath = join(objectsDir, subDir, `.tmp.${process.pid}-${Date.now()}`)
            try {
              await mkdir(join(objectsDir, subDir), { recursive: true })
              const { res, signal } = await fetchWithTimeout(url)
              if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
              await pipeline(Readable.fromWeb(res.body as any), createWriteStream(tmpPath), { signal })
              // Atomic rename con retry (Windows Defender race)
              await atomicRename(tmpPath, objPath)
              downloadedObjs++
            } catch (err) {
              failedObjs++
              onLog(
                `[Launch] Asset object failed: ${obj.hash?.slice(0, 8)}… ` +
                  `${err instanceof Error ? err.message : err}`,
                'stderr',
              )
              // Clean up orphaned tmp on failure
              try { rmSync(tmpPath, { force: true }) } catch { /* best-effort */ }
            }
          })
          await Promise.all(tasks)

          // Per-batch progress — real total from the asset index (D3): 25→45.
          const processed = Math.min(i + BATCH_SIZE, objectKeys.length)
          onProgress?.(
            'asset_objects',
            25 + Math.round((processed / objectKeys.length) * 20),
            `Descargando assets (${processed}/${objectKeys.length})...`,
            { completed: processed, total: objectKeys.length }
          )
        }
        onLog(
          `[Launch] Assets: ${verifiedObjs} verified, ${downloadedObjs} downloaded, ${failedObjs} failed`,
          'stdout',
        )
      } catch (err) {
        onLog(`[Launch] Asset objects sync threw: ${err instanceof Error ? err.message : err}`, 'stderr')
      }
    }
    onProgress?.('assets_verify', 45, 'Verificando archivos de assets...')

    if (versionManifest) {
      const platformTag = process.platform === 'win32' ? 'windows'
        : process.platform === 'darwin' ? 'macos'
        : 'linux'

      let totalLibs = 0
      let foundLibs = 0
      let downloadedLibs = 0
      let failedLibs = 0

      const allLibEntries = versionManifest.libraries || []
      const totalManifestLibs = allLibEntries.length
      console.log(`[Launch] Version manifest has ${totalManifestLibs} library entries`)
      let libsProcessed = 0

      for (const lib of allLibEntries) {
        throwIfCanceled()

        // Per-library progress — total from the version manifest (D3): 45→70.
        libsProcessed++
        onProgress?.(
          'libraries',
          45 + Math.round((libsProcessed / totalManifestLibs) * 25),
          `Descargando bibliotecas (${libsProcessed}/${totalManifestLibs})...`,
          { completed: libsProcessed, total: totalManifestLibs }
        )

        const artifact = lib.downloads?.artifact
        if (!artifact?.path) continue
        if (artifact.path.includes('natives-') && !artifact.path.includes(`natives-${platformTag}`)) continue

        // Maven coordinate for dedup (e.g. "org/ow2/asm/asm" from
        // "org/ow2/asm/asm/9.8/asm-9.8.jar")
        const libCoord = artifact.path.split('/').slice(0, -2).join('/')

        // If the modpack already has a different version of this library,
        // remove it — the version manifest pin is authoritative
        if (knownCoords.has(libCoord)) {
          let removed = 0
          for (let i = jars.length - 1; i >= 0; i--) {
            if (extractLibCoord(jars[i]) === libCoord) {
              console.log(`[Launch] DEDUP removing ${jars[i]} (coord=${libCoord})`)
              jars.splice(i, 1)
              removed++
            }
          }
          knownCoords.delete(libCoord)
          if (removed > 0) console.log(`[Launch] DEDUP removed ${removed} jar(s) for coord=${libCoord}`)
        }

        totalLibs++
        let found = false
        for (const root of libraryRoots) {
          const jarPath = join(root, 'libraries', artifact.path)
          if (existsSync(jarPath) && !seen.has(jarPath)) {
            jars.push(jarPath)
            seen.add(jarPath)
            found = true
            foundLibs++
            break
          }
        }

        if (!found && artifact.url) {
          try {
            await ensureLibraryDir(artifact.path.replace(/\/[^/]+\.jar$/, ''))
            const destPath = join(managedLibsDir, artifact.path)
            if (!existsSync(destPath)) {
              onLog(`[Launch] DL lib: ${artifact.path.split('/').pop()}`, 'stdout')
              await downloadFile(artifact.url, destPath)
              downloadedLibs++
            }
            if (!seen.has(destPath)) {
              jars.push(destPath)
              seen.add(destPath)
              foundLibs++
            }
          } catch (err) {
            failedLibs++
            const shortName = artifact.path.split('/').pop()
            console.error(`[Launch] FAILED lib: ${shortName} - ${err instanceof Error ? err.message : err}`)
            onLog(`[Launch] FAILED lib: ${shortName} - ${err instanceof Error ? err.message : err}`, 'stderr')
          }
        }
      }

      console.log(`[Launch] Libs: ${totalLibs} total (eligible), ${foundLibs} found, ${downloadedLibs} downloaded, ${failedLibs} failed (from ${totalManifestLibs} manifest entries)`)
      onLog(`[Launch] Libs: ${totalLibs} total, ${foundLibs} found, ${downloadedLibs} downloaded, ${failedLibs} failed`, 'stdout')
      onProgress?.('classpath', 70, 'Ensamblando classpath...')

      // If no .kilt/ (Kilt-processed), add the vanilla client JAR directly
      const kiltDir = join(modpackDir, '.kilt')
      if (!existsSync(kiltDir)) {
        let clientJar = join(mcLibsRoot, 'versions', mcVersion, `${mcVersion}.jar`)
        let clientStatus = 'not found'
        if (existsSync(clientJar)) {
          clientStatus = 'found'
        } else {
          const clientDownload = versionManifest.downloads?.client?.url
          if (clientDownload) {
            try {
              const verDir = await ensureLibraryDir(`versions/${mcVersion}`)
              clientJar = join(verDir, `${mcVersion}.jar`)
              if (!existsSync(clientJar)) {
                onLog('[Launch] DL client.jar (~50 MB)...', 'stdout')
                await downloadFile(clientDownload, clientJar)
                clientStatus = 'downloaded'
              } else {
                clientStatus = 'found (managed)'
              }
            } catch (err) {
              clientStatus = `download failed: ${err instanceof Error ? err.message : err}`
              onLog(`[Launch] FAILED client.jar: ${err}`, 'stderr')
            }
          } else {
            clientStatus = 'no download URL in manifest'
          }
        }
        onLog(`[Launch] Client JAR: ${clientStatus} - ${clientJar}`, 'stdout')
        if (existsSync(clientJar) && !seen.has(clientJar)) {
          jars.push(clientJar)
          seen.add(clientJar)
        }
      }

      // Fabric libraries — search system, but dedup by filename so bundled
      // versions (from the ZIP's libraries/) always win over system copies.
      const jarNameSeen = new Set<string>([...seen].map((j) => j.split(/[/\\]/).pop()!))
      const jarNotAlreadyAdded = (jarPath: string): boolean => {
        const name = jarPath.split(/[/\\]/).pop()!
        if (jarNameSeen.has(name)) return false
        jarNameSeen.add(name)
        return true
      }

      {
        const dirName = (component: string) => component.split('/').pop()!
        const alreadyHasLoader = [...seen].some((j) => j.includes('fabric-loader') && j.endsWith('.jar'))

        // 1. Fabric loader — only the newest version across all roots
        //    SKIP if already bundled in the modpack root ZIP
        if (!alreadyHasLoader) {
          const loaderBase = 'net/fabricmc/fabric-loader'
          const loaderVersions = new Map<string, string>()
          for (const root of libraryRoots) {
            const componentBase = join(root, 'libraries', loaderBase)
            if (!existsSync(componentBase)) continue
            try {
              const versions = await readdir(componentBase)
              for (const ver of versions) {
                const jarPath = join(componentBase, ver, `${dirName(loaderBase)}-${ver}.jar`)
                if (existsSync(jarPath) && !loaderVersions.has(ver)) {
                  loaderVersions.set(ver, jarPath)
                }
              }
            } catch { /* best-effort */ }
          }
          const newestLoader = [...loaderVersions.keys()].sort().reverse()[0]
          if (newestLoader) {
            const loaderJar = loaderVersions.get(newestLoader)!
            if (jarNotAlreadyAdded(loaderJar)) {
              jars.push(loaderJar)
              seen.add(loaderJar)
            }
          }
        }

        // 2. Intermediary — must match the MC version exactly.
        //    Fabric Maven artifact: net/fabricmc/intermediary/<mcVersion>/intermediary-<mcVersion>.jar
        const interBase = 'net/fabricmc/intermediary'

        // Check if modpack's intermediary version matches mcVersion
        const modpackInterJars = jars.filter(j => j.replace(/\\/g, '/').includes(interBase.replace(/\//g, '/')))
        let interMatches = false
        for (const j of modpackInterJars) {
          const ver = j.replace(/\\/g, '/').split('/').slice(-2, -1)[0] // the version directory
          if (ver === mcVersion) { interMatches = true; break }
        }

        if (interMatches) {
          console.log(`[Launch] Intermediary ${mcVersion} already in modpack, skipping`)
        } else {
          // Remove mismatched intermediary from modpack (e.g. 1.21.11 vs 1.21.1)
          if (modpackInterJars.length > 0) {
            console.log(`[Launch] Removing mismatched intermediary(ies): ${modpackInterJars}`)
            for (const j of modpackInterJars) {
              const idx = jars.indexOf(j)
              if (idx !== -1) jars.splice(idx, 1)
            }
          }

          // Try system roots first
          const interVersions = new Map<string, string>()
          for (const root of libraryRoots) {
            const componentBase = join(root, 'libraries', interBase)
            if (!existsSync(componentBase)) continue
            try {
              const versions = await readdir(componentBase)
              for (const ver of versions) {
                const jarPath = join(componentBase, ver, `${dirName(interBase)}-${ver}.jar`)
                if (existsSync(jarPath) && !interVersions.has(ver)) {
                  interVersions.set(ver, jarPath)
                }
              }
            } catch { /* best-effort */ }
          }

          const interJar = interVersions.get(mcVersion)
          if (interJar) {
            jars.push(interJar)
            seen.add(interJar)
            console.log(`[Launch] Found matching intermediary in system: ${interJar}`)
          } else {
            // Download from Fabric Maven
            const interMavenUrl = `https://maven.fabricmc.net/${interBase}/${mcVersion}/${dirName(interBase)}-${mcVersion}.jar`
            try {
              await ensureLibraryDir(`${interBase}/${mcVersion}`)
              const destPath = join(managedLibsDir, interBase, mcVersion, `${dirName(interBase)}-${mcVersion}.jar`)
              console.log(`[Launch] Downloading intermediary from: ${interMavenUrl} -> ${destPath}`)
              if (!existsSync(destPath)) {
                await downloadFile(interMavenUrl, destPath)
              }
              jars.push(destPath)
              seen.add(destPath)
              console.log(`[Launch] Intermediary ${mcVersion} ready at ${destPath}`)
            } catch (err) {
              console.error(`[Launch] FAILED to download intermediary: ${err instanceof Error ? err.message : err}`)
              onLog(`[Launch] FAILED to download intermediary: ${err instanceof Error ? err.message : err}`, 'stderr')
            }
          }
        }

        // 3. Sponge mixin — only the newest version across all roots
        //    Skip if modpack already provides it
        const mixinBase = 'net/fabricmc/sponge-mixin'
        if (knownCoords.has(mixinBase)) {
          console.log(`[Launch] Sponge mixin already in modpack, skipping system copy`)
        } else {
        const mixinVersions = new Map<string, string>()
        for (const root of libraryRoots) {
          const componentBase = join(root, 'libraries', mixinBase)
          if (!existsSync(componentBase)) continue
          try {
            const versions = await readdir(componentBase)
            for (const ver of versions) {
              const jarPath = join(componentBase, ver, `${dirName(mixinBase)}-${ver}.jar`)
              if (existsSync(jarPath) && !mixinVersions.has(ver)) {
                mixinVersions.set(ver, jarPath)
              }
            }
          } catch { /* best-effort */ }
        }
        const newestMixin = [...mixinVersions.keys()].sort().reverse()[0]
        if (newestMixin) {
          const mixinJar = mixinVersions.get(newestMixin)!
          if (jarNotAlreadyAdded(mixinJar)) {
            jars.push(mixinJar)
            seen.add(mixinJar)
          }
        } else {
          // Self-heal: no sponge-mixin anywhere — fetch it from the Fabric profile
          const ensured = await ensureFabricLib(mixinBase)
          if (ensured && jarNotAlreadyAdded(ensured)) {
            jars.push(ensured)
            seen.add(ensured)
            console.log(`[Launch] Downloaded missing sponge-mixin to ${ensured}`)
          }
        }
    }

      // 5. Ensure LWJGL is on the classpath (core Minecraft dependency)
      if (!jars.some(j => j.includes('lwjgl') && !j.includes('natives-'))) {
        console.log('[Launch] LWJGL missing from classpath, downloading core from libraries.minecraft.net...')
        const lwjglLibs = versionManifest.libraries?.filter((l: any) =>
          l.name?.startsWith('org.lwjgl') && !l.name?.includes('natives')
        ) || []
        for (const lib of lwjglLibs) {
          throwIfCanceled()
          const artifact = lib.downloads?.artifact
          if (!artifact?.path || !artifact?.url) continue
          const destPath = join(managedLibsDir, artifact.path)
          try {
            if (!existsSync(destPath)) {
              await ensureLibraryDir(artifact.path.replace(/\/[^/]+\.jar$/, ''))
              console.log(`[Launch] DL ${artifact.path.split('/').pop()}`)
              await downloadFile(artifact.url, destPath)
            }
            if (!seen.has(destPath)) {
              jars.push(destPath)
              seen.add(destPath)
            }
          } catch (err) {
            console.error(`[Launch] FAILED LWJGL ${artifact.path}: ${err instanceof Error ? err.message : err}`)
          }
        }
        // Also download platform natives
        const lwjglNatives = versionManifest.libraries?.filter((l: any) =>
          l.name?.startsWith('org.lwjgl') && l.name?.includes('natives') &&
          l.name?.includes(platformTag)
        ) || []
        for (const lib of lwjglNatives) {
          throwIfCanceled()
          const classifier = lib.downloads?.classifiers?.[`natives-${platformTag}`]
          if (!classifier?.path || !classifier?.url) continue
          const destPath = join(managedLibsDir, classifier.path)
          try {
            if (!existsSync(destPath)) {
              await ensureLibraryDir(classifier.path.replace(/\/[^/]+\.jar$/, ''))
              console.log(`[Launch] DL ${classifier.path.split('/').pop()}`)
              await downloadFile(classifier.url, destPath)
            }
            if (!seen.has(destPath)) {
              jars.push(destPath)
              seen.add(destPath)
            }
          } catch (err) {
            console.error(`[Launch] FAILED LWJGL native ${classifier.path}: ${err instanceof Error ? err.message : err}`)
          }
        }
      }

        // 4. ASM libraries — Fabric loader dependency, not in Mojang manifest.
        //    If the modpack already provides these (via its libraries/ dir),
        //    skip the system copy to avoid duplicate versions on the classpath.
        const asmComponents = [
          'org/ow2/asm/asm',
          'org/ow2/asm/asm-analysis',
          'org/ow2/asm/asm-commons',
          'org/ow2/asm/asm-tree',
          'org/ow2/asm/asm-util'
        ]
        for (const component of asmComponents) {
          // Modpack already has this ASM component — don't add a second copy
          if (knownCoords.has(component)) {
            console.log(`[Launch] ASM ${component} already in modpack, skipping system copy`)
            continue
          }
          const asmVersions = new Map<string, string>()
          for (const root of libraryRoots) {
            const componentBase = join(root, 'libraries', component)
            if (!existsSync(componentBase)) continue
            try {
              const versions = await readdir(componentBase)
              for (const ver of versions) {
                const jarPath = join(componentBase, ver, `${dirName(component)}-${ver}.jar`)
                if (existsSync(jarPath) && !asmVersions.has(ver)) {
                  asmVersions.set(ver, jarPath)
                }
              }
            } catch { /* best-effort */ }
          }
          const newestAsm = [...asmVersions.keys()].sort().reverse()[0]
          if (newestAsm) {
            const asmJar = asmVersions.get(newestAsm)!
            if (jarNotAlreadyAdded(asmJar)) {
              jars.push(asmJar)
              seen.add(asmJar)
            }
          } else {
            // Self-heal: no ASM anywhere — fetch the exact version Fabric pins
            // from the Fabric Meta profile (Loader boot verifies ASM presence).
            const ensured = await ensureFabricLib(component)
            if (ensured && jarNotAlreadyAdded(ensured)) {
              jars.push(ensured)
              seen.add(ensured)
              console.log(`[Launch] Downloaded missing ${component} to ${ensured}`)
            }
          }
        }
      }
    }
  } else {
    console.log(`[Launch] buildClasspath: mcVersion is falsy (${mcVersion}), skipping version manifest`)
  }

  // DEBUG: dump classpath for troubleshooting duplicate ASM
  const asmJars = jars.filter(j => j.toLowerCase().includes('asm'))
  if (asmJars.length > 1) {
    console.log(`[Launch] WARNING: ${asmJars.length} ASM jars on classpath!`)
    for (const j of asmJars) console.log(`[Launch]   ASM: ${j}`)
  }
  console.log(`[Launch] knownCoords size: ${knownCoords.size}`)

  return [jars, decryptedModsDir]
}

// ─── Natives Extraction ─────────────────────────────────

/**
 * Extract native libraries (DLL/SO/DYLIB) from modpack libraries.
 *
 * Scans for JARs matching `*-natives-*.jar` patterns and extracts
 * their native files to a temp directory.
 *
 * @param onProgress Optional per-JAR callback `(done, total)` — used to drive
 *   the monotonic `natives` stage (70→85) in launchModpack.
 */
async function extractNatives(
  modpackDir: string,
  onProgress?: (done: number, total: number) => void,
  formatVersion?: number
): Promise<string> {
  const nativesDir = join(tmpdir(), `natives-${Date.now()}`)
  await mkdir(nativesDir, { recursive: true })
  tempDirs.push(nativesDir)

  const managedLibsDir = join(app.getPath('userData'), 'libraries')
  const libsDir = join(modpackDir, 'libraries')

  // Collect native JARs from both modpack libraries and managed libraries.
  // v2 packs: natives live in the version-scoped userData/minecraft/libraries
  // cache (nested Maven paths) — collect recursively so LWJGL/audio natives
  // are extracted (Windows 11 missing-natives fix). Gated on formatVersion >= 2.
  const platformTag = process.platform === 'win32'
    ? 'windows'
    : process.platform === 'darwin' ? 'macos' : 'linux'
  const nativeJars: string[] = [
    ...collectNativeJars(libsDir),
    ...collectNativeJars(managedLibsDir),
  ]
  if ((formatVersion ?? 0) >= 2) {
    nativeJars.push(
      ...(await collectNativeJarsRecursive(
        join(app.getPath('userData'), 'minecraft', 'libraries'),
        platformTag
      ))
    )
  }

  // Dedup by filename first (same JAR may appear in both dirs or multiple
  // versions) so the progress denominator is the actual work performed.
  const seen = new Set<string>()
  const uniqueJars = nativeJars.filter((jarPath) => {
    const name = basename(jarPath).toLowerCase()
    if (seen.has(name)) return false
    seen.add(name)
    return true
  })

  const nativeExts = new Set(['.dll', '.so', '.dylib', '.jnilib'])
  const total = uniqueJars.length
  let done = 0

  for (const jarPath of uniqueJars) {
    try {
      const zip = new AdmZip(jarPath)
      const zipEntries = zip.getEntries()

      for (const zipEntry of zipEntries) {
        const ext = extname(zipEntry.entryName).toLowerCase()
        if (nativeExts.has(ext)) {
          const targetPath = join(nativesDir, zipEntry.entryName)
          const resolvedTarget = resolve(targetPath)
          const resolvedDest = resolve(nativesDir)
          if (resolvedTarget.startsWith(resolvedDest)) {
            const parentDir = join(targetPath, '..')
            if (!existsSync(parentDir)) {
              mkdirSync(parentDir, { recursive: true })
            }
            zip.extractEntryTo(zipEntry, nativesDir, true, true)
          }
        }
      }
    } catch {
      // Best-effort: skip problematic JARs
    }
    done++
    onProgress?.(done, total)
  }

  return nativesDir
}

// ─── JVM Args Builder ──────────────────────────────────

function buildJvmArgs(
  memory: number,
  nativesDir: string,
  configJvmArgs: string[],
  modpackId: string,
  modpackVersion: string
): string[] {
  const args: string[] = []

  // Memory
  args.push(`-Xms${memory}M`)
  args.push(`-Xmx${memory}M`)

  // System properties
  args.push(`-Djava.library.path=${resolve(nativesDir)}`)
  args.push('-Dlog4j.configurationFile=log4j2.xml')
  args.push('-Dlog4j2.formatMsgNoLookups=true')
  args.push(`-Dminecraft.launcher.brand=${modpackId}`)
  args.push(`-Dminecraft.launcher.version=${modpackVersion}`)

  // User-configured JVM args (whitelist-filtered)
  for (const userArg of configJvmArgs) {
    if (isJvmArgAllowed(userArg)) {
      args.push(userArg)
    }
  }

  return args
}

// ─── Game Args Builder ──────────────────────────────────

function buildGameArgs(
  session: AuthSession,
  modpackDir: string,
  manifest: ModpackMeta
): string[] {
  const uuidNoDashes = session.uuid.replace(/-/g, '')

  // v2 packs resolve assets into the launcher-managed userData/minecraft/assets
  // cache at install time — no pack assets/ folder, no %APPDATA% fallback.
  const isV2 = (manifest.formatVersion ?? 0) >= 2

  // Assets — fall back to the standard .minecraft assets directory.
  // On Windows, the official launcher stores assets under %APPDATA%\.minecraft,
  // which is NOT the same as os.homedir() + '.minecraft'.
  const minecraftData = app.getPath('appData')  // %APPDATA% on Windows
  const modpackAssets = resolve(join(modpackDir, manifest.assetsDir || 'assets'))
  const assetsDir = isV2
    ? join(app.getPath('userData'), 'minecraft', 'assets')
    : existsSync(modpackAssets)
      ? modpackAssets
      : join(minecraftData, '.minecraft', 'assets')

  // Asset index — use the real ID from Mojang manifest if downloaded,
  // otherwise fall back to mcVersion (with major-version fallback).
  // v2: the ID always comes from the cached version JSON (no major-version guess).
  let assetIndex = cachedAssetIndexId || manifest.mcVersion
  if (isV2) {
    const versionFile = join(
      app.getPath('userData'),
      'minecraft',
      'versions',
      manifest.mcVersion,
      `${manifest.mcVersion}.json`
    )
    try {
      if (existsSync(versionFile)) {
        const versionJson = JSON.parse(readFileSync(versionFile, 'utf-8')) as {
          assetIndex?: { id?: string }
        }
        if (versionJson?.assetIndex?.id) assetIndex = versionJson.assetIndex.id
      }
    } catch {
      // corrupt/missing cache — fall back to cachedAssetIndexId / mcVersion
    }
  }
  if (assetIndex && !existsSync(join(assetsDir, 'indexes', `${assetIndex}.json`)) && !isV2) {
    // Try extracting the base major version (e.g. "1.21.1" → "1.21")
    const parts = assetIndex.split('.')
    const majorVer = parts.length >= 3 ? `${parts[0]}.${parts[1]}` : null
    if (majorVer) {
      const majorIndex = join(assetsDir, 'indexes', `${majorVer}.json`)
      if (existsSync(majorIndex)) {
        assetIndex = majorVer
      }
    }
  }

  return [
    '--username', session.username,
    '--uuid', uuidNoDashes,
    '--accessToken', session.accessToken,
    '--gameDir', modpackDir,
    '--assetsDir', assetsDir,
    '--assetIndex', assetIndex,
    '--version', manifest.name,
    '--versionType', manifest.id,
    '--userProperties', '{}',
    '--userType', 'msa'
  ]
}

// ─── Main Launch Function ───────────────────────────────

/**
 * Launch a modpack using the simplified pipeline.
 *
 * 1. Build classpath from modpack directory
 * 2. Extract native libraries
 * 3. Build JVM args with whitelist filtering
 * 4. Build game args from session + manifest
 * 5. Spawn Java process
 * 6. Pipe stdout/stderr
 * 7. Return handle with PID and exit promise
 */
export async function launchModpack(
  session: AuthSession,
  modpackDir: string,
  manifest: ModpackMeta,
  config: {
    modpackId: string
    javaPath: string
    memory: number
    jvmArgs: string[]
    gameDir: string
    useRamDisk: boolean
  },
  onLog: (line: string, level: 'stdout' | 'stderr') => void,
  onStatus: (state: LaunchState) => void
): Promise<LaunchHandle> {
  isCanceled = false
  cleanupDone = false
  cachedAssetIndexId = null

  // Set launch context for LibraryVerifier launch guard + Fabric detection
  setLaunchContext(manifest.mcVersion || null, true, modpackDir)

  onStatus({ status: 'preparing_modpack' })

  // Monotonic wrapper: every progress emit only moves forward (D3).
  const progress = createMonotonicProgress(onStatus)

  // 0a. Cap memory to available RAM (leave 1GB for system)
  const availableMB = totalmem() / 1024 / 1024
  const maxSafeMem = Math.max(1024, Math.floor(availableMB - 1024))
  if (config.memory > maxSafeMem) {
    onLog(`[Launch] Memory ${config.memory}MB exceeds safe limit ${maxSafeMem}MB, capping to ${maxSafeMem}MB`, 'stdout')
    config = { ...config, memory: maxSafeMem }
  }

  // 0b. Fabric .tmp cleanup — remove leftover temp files from crashed Fabric launches
  const remappedJarsDir = join(modpackDir, '.fabric', 'remappedJars')
  if (existsSync(remappedJarsDir)) {
    try {
      const entries = readdirSync(remappedJarsDir)
      for (const entry of entries) {
        if (entry.endsWith('.tmp')) {
          rmSync(join(remappedJarsDir, entry), { force: true })
        }
      }
    } catch { /* best-effort */ }
  }

  // 1. Build classpath
  // 1. Build classpath (mods are decrypted separately to temp dir)
  const [classpathJars, decryptedModsDir] = await buildClasspath(
    modpackDir,
    onLog,
    manifest.mcVersion,
    (stage, value, message, counts) => progress.emit(stage, value, message, counts),
    manifest.formatVersion
  )
  if (classpathJars.length === 0) {
    throw new AppError(
      ErrorCode.LAUNCH_SPAWN_FAILED,
      'No mod JARs found in modpack directory',
      true,
      { modpackDir }
    )
  }

  const classpath = classpathJars.join(delimiter)

  // Auto-detect Fabric: if Fabric loader JAR is on the classpath and
  // no .kilt/ dir, switch main class to Fabric's KnotClient
  const hasKilt = existsSync(join(modpackDir, '.kilt'))
  const hasFabricLoader = classpathJars.some((j) =>
    j.includes('fabric-loader') && j.endsWith('.jar')
  )
  if (hasFabricLoader && !hasKilt) {
    const fabricMain = 'net.fabricmc.loader.impl.launch.knot.KnotClient'
    onLog(`[Fabric] Detected Fabric loader, using main class: ${fabricMain}`, 'stdout')
    manifest.mainClass = fabricMain
  }

  // 2. Extract natives — monotonic 70→85 (D3: the old 70→25 reset is gone).
  progress.emit('natives', 70, 'Extracting native libraries...')
  const nativesDir = await extractNatives(modpackDir, (done, total) => {
    const value = total > 0 ? 70 + Math.round((done / total) * 15) : 85
    progress.emit('natives', value, `Extracting native libraries (${done}/${total})...`, {
      completed: done,
      total,
    })
  }, manifest.formatVersion)

  // 3. Build JVM args
  const jvmArgs = buildJvmArgs(
    config.memory,
    nativesDir,
    config.jvmArgs,
    manifest.id,
    manifest.version
  )

  // 3b. Point Fabric loader to decrypted mods temp directory
  let fabricModsDirProp = ''
  if (hasFabricLoader && !hasKilt && decryptedModsDir) {
    fabricModsDirProp = `-Dfabric.modsFolder=${decryptedModsDir.replace(/\\/g, '/')}`
    onLog(`[Fabric] ${fabricModsDirProp}`, 'stdout')
  }

  // 4. Build game args
  const gameArgs = buildGameArgs(session, modpackDir, manifest)

  // 5. Write args to temp file (avoids Windows 32K cmd-line limit with large classpath)
  // Java 9+ supports @argfile: one arg per line, quoted if contains spaces
  const argFile = join(tmpdir(), `mc-args-${Date.now()}.txt`)

  // Verify all classpath JARs exist with content (debug before Java launch)
  console.log('[Launch] ─── FULL CLASSPATH DUMP ───')
  for (const j of classpathJars) console.log(`[Launch]   ${j}`)
  console.log('[Launch] ─── END CLASSPATH ───')

  let asmFound = false
  for (const jar of classpathJars) {
    try {
      const stat = await import('fs').then(m => m.statSync(jar))
      if (stat.size === 0) {
        console.error(`[Launch] EMPTY JAR: ${jar}`)
      }
    } catch {
      console.error(`[Launch] MISSING JAR: ${jar}`)
    }
    if (jar.includes('asm')) asmFound = true
  }

  const cpLength = classpath.length
  const cpEntries = classpathJars.length
  console.log(`[Launch] Classpath: ${cpEntries} jars, ${cpLength} chars, ASM found: ${asmFound}`)
  if (!asmFound) console.error(`[Launch] ASM NOT on classpath!`)
  if (cpEntries < 20) {
    console.error(`[Launch] Classpath too small (${cpEntries} jars)! Dumping:`)
    for (const j of classpathJars) console.error(`[Launch]   cp: ${j}`)
  }

  const argLines = [
    ...jvmArgs,
    ...(fabricModsDirProp ? [fabricModsDirProp] : []),
    '-cp', classpath,
    manifest.mainClass,
    ...gameArgs
  ]
  // Quote args with spaces for the argfile format
  // Convert backslashes to forward slashes — Java argfile parser treats \ as escape char
  const argFileContent = argLines
    .map(a => a.includes(' ') ? `"${a.replace(/\\/g, '/')}"` : a.replace(/\\/g, '/'))
    .join('\n')
  await writeFile(argFile, argFileContent, 'utf-8')
  tempDirs.push(argFile)  // cleanup later

  // 6. Ensure game dir exists
  if (!existsSync(config.gameDir)) {
    mkdirSync(config.gameDir, { recursive: true })
  }

  // 6b. Inject skin for CustomSkinLoader — only for offline users.
  // Microsoft users have their own skins managed by Mojang.
  // Pure-local flow: the user's own skin PNG (and optional cape PNG) is
  // copied into the CustomSkinLoader LocalSkin tree so every other client in
  // the launcher sees it. Premium sessions stay untouched (premium UUID +
  // Mojang skin); offline sessions use OfflinePlayer UUID + the local
  // textures. A cape without a skin is a no-op — the skin is the anchor.
  if (session.provider !== 'microsoft') {
    try {
      const skinSettings = getAllConfig()
      if (skinSettings.skinPath && existsSync(skinSettings.skinPath)) {
        const skinDest = copyToLocalSkin(skinSettings.skinPath, modpackDir, session.username, 'skins')
        if (skinDest) {
          console.log(`[Skin] Injected local skin for ${session.username} -> ${skinDest}`)
          if (skinSettings.capePath && existsSync(skinSettings.capePath)) {
            const capeDest = copyToLocalSkin(skinSettings.capePath, modpackDir, session.username, 'capes')
            if (capeDest) {
              console.log(`[Skin] Injected local cape for ${session.username} -> ${capeDest}`)
            } else {
              console.warn(`[Skin] Skipped cape ${skinSettings.capePath}: not a PNG (CustomSkinLoader needs PNG)`)
            }
          }
        } else {
          console.warn(`[Skin] Skipped skin ${skinSettings.skinPath}: not a PNG (CustomSkinLoader needs PNG)`)
        }
        await ensureLocalSkinFirst(modpackDir, mapCslModel(skinSettings.skinModel))
      }
    } catch (err) {
      console.error('[Skin] Failed to inject skin:', err)
    }
  }

  // 7. Spawn
  if (isCanceled) {
    throw new AppError(ErrorCode.LAUNCH_CANCELED, 'Launch cancelled', false)
  }
  progress.emit('spawn', 100, 'Iniciando Minecraft...')
  onStatus({ status: 'launching' })

  console.log(`[Launch] javaPath=${config.javaPath}, gameDir=${config.gameDir}, memory=${config.memory}M`)
  console.log(`[Launch] argFile=${argFile}, classpath length=${classpath.length}`)

  // Terminal status guard — exactly ONE terminal event (idle/error) per launch.
  let terminalSent = false
  const sendTerminal = (state: LaunchState): void => {
    if (terminalSent) return
    terminalSent = true
    onStatus(state)
  }

  let child: ChildProcess
  try {
    child = spawn(config.javaPath, [`@${argFile}`], {
      cwd: config.gameDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: true,
    })
    // Detached + unref (CL-3): the game runs in its own process group and is
    // not tied to the launcher's lifetime — closing the launcher leaves the
    // game running. Stop/cancel and the watchdog still kill the process tree.
    child.unref()
    console.log(`[Launch] spawn() returned, PID=${child.pid}`)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    console.error(`[Launch] spawn() threw: ${message}`)
    const appErr = new AppError(
      ErrorCode.LAUNCH_SPAWN_FAILED,
      `Failed to launch Java: ${message}`,
      true,
      { javaPath: config.javaPath, error: message }
    )
    sendTerminal({ status: 'error', error: appErr.toJSON() })
    throw appErr
  }

  currentProcess = child
  currentPid = child.pid || null

  const pid = child.pid || 0
  onLog(`Java process started (PID ${pid})`, 'stdout')
  onStatus({ status: 'playing', pid })

  // Set Discord Rich Presence
  setModpackActivity(manifest.name, manifest.version)

  // Set game window icon and title (fire-and-forget, polls for window)
  if (pid && process.platform === 'win32') {
    const iconPath = app.isPackaged
      ? join(process.resourcesPath, 'build', 'extremo.ico')
      : join(__dirname, '../../build/extremo.ico')
    applyGameWindowProperties(pid, manifest.name, iconPath).catch((err) => {
      console.error('[Launch] Failed to set game window properties:', err)
    })
  }

  // 8. stdout/stderr streaming — capture ALL stderr for crash diagnostics
  const stderrLines: string[] = []
  let crashLogWritten = false

  if (child.stdout) {
    child.stdout.on('data', (data: Buffer) => {
      const lines = data.toString('utf-8').split('\n')
      for (const line of lines) {
        if (line) onLog(line, 'stdout')
      }
    })
  }

  if (child.stderr) {
    child.stderr.on('data', (data: Buffer) => {
      const lines = data.toString('utf-8').split('\n')
      for (const line of lines) {
        if (line) {
          stderrLines.push(line)
          if (stderrLines.length > 500) stderrLines.splice(0, 100)
          onLog(line, 'stderr')
        }
      }
    })
  }

  // 9. Exit handling

  async function writeCrashLog(code: number | null, signal: string | null): Promise<void> {
    if (crashLogWritten) return
    crashLogWritten = true
    try {
      const crashLog = join(modpackDir, `crash-${timestamp()}.log`)
      const header = [
        `# Minecraft crash log`,
        `# Modpack: ${manifest.name} (${manifest.id} v${manifest.version})`,
        `# Exit code: ${code}  Signal: ${signal || 'none'}`,
        `# Timestamp: ${new Date().toISOString()}`,
        `# Classpath JARs: ${classpathJars.length}`,
        `#`,
        ``
      ].join('\n')
      const body = stderrLines.length > 0
        ? stderrLines.join('\n')
        : '(no stderr output)'
      await writeFile(crashLog, header + body, 'utf-8')
      onLog(`Crash log written to ${crashLog}`, 'stdout')
    } catch (err) {
      onLog(`Failed to write crash log: ${err}`, 'stderr')
    }
  }

  let armWatchdog: () => void = () => {}

  const exitPromise = new Promise<number | null>((resolveExit) => {
    // Watchdog — bounds how long we wait for the child to actually exit
    // after a cancel/kill request. If neither 'exit' nor 'error' fires in
    // time, force a terminal error state and settle the promise.
    const watchdog = createWatchdog(WATCHDOG_TIMEOUT_MS, () => {
      isCanceled = true
      const appErr = new AppError(
        ErrorCode.LAUNCH_TIMEOUT,
        `Java process did not exit within ${WATCHDOG_TIMEOUT_MS / 1000}s of being stopped. Killed by watchdog.`,
        true
      )
      sendTerminal({ status: 'error', error: appErr.toJSON() })
      onLog(`[Launch] Watchdog: no exit within ${WATCHDOG_TIMEOUT_MS / 1000}s, killing process`, 'stderr')
      killProcess(onLog).catch(() => {})
      resolveExit(null)
    })
    armWatchdog = watchdog.arm
    const clearWatchdog = watchdog.clear

    child.on('exit', async (code, signal) => {
      console.log(`[Launch] Process exited: code=${code}, signal=${signal}`)
      onLog(`Java process exited (code: ${code}, signal: ${signal})`, 'stdout')

      // Clear Discord Rich Presence (reverts to launcher idle)
      clearModpackActivity()
      clearWatchdog()

      const lastStderr = stderrLines.slice(-50).join('\n')
      const terminal = buildExitTerminalState(code, signal, isCanceled, lastStderr)

      if (terminal.status === 'error') {
        await writeCrashLog(code, signal)
        console.error(`[Launch] CRASH (exit code ${code}). Stderr:\n${lastStderr || '(empty)'}`)
        onLog('─── Last 50 stderr lines ───', 'stderr')
        for (const line of stderrLines.slice(-50)) {
          onLog(line, 'stderr')
        }
        onLog('────────────────────────────', 'stderr')
        onLog(terminal.error.userMessage, 'stderr')
      }

      await cleanup()
      setLaunchContext(null, false)
      sendTerminal(terminal)
      resolveExit(code)

      currentProcess = null
      currentPid = null
    })

    child.on('error', async (err) => {
      console.error(`[Launch] Process error event: ${err.message}`)
      onLog(`Process error: ${err.message}`, 'stderr')
      clearWatchdog()
      if (!isCanceled) {
        const appErr = new AppError(
          ErrorCode.LAUNCH_SPAWN_FAILED,
          `Java process error: ${err.message}`,
          true,
          { error: err.message }
        )
        sendTerminal({ status: 'error', error: appErr.toJSON() })
      } else {
        sendTerminal({ status: 'idle' })
      }
      await cleanup()
      currentProcess = null
      currentPid = null
      resolveExit(null)
    })
  })

  return {
    pid,
    exitCode: exitPromise,
    cancel: () => {
      isCanceled = true
      armWatchdog()
      killProcess(onLog).catch(() => {})
    }
  }
}

// ─── Kill / Cancel ──────────────────────────────────────

async function killProcess(
  onLog?: (line: string, level: 'stdout' | 'stderr') => void
): Promise<void> {
  if (currentProcess && currentPid) {
    const log = onLog ?? ((line: string) => console.log('[LaunchPipeline]', line))
    try {
      log(`Killing Java process tree (PID ${currentPid})...`, 'stdout')
      await treeKillAsync(currentPid)
      log('Java process tree killed', 'stdout')
    } catch (err) {
      log(`Failed to kill process: ${err}`, 'stderr')
    }
  }
}

/**
 * Cancel a running launch — marks the launch as canceled and kills the
 * Java process tree. `isCanceled` is consulted by the pre-spawn network
 * and classpath phases so a cancel during download aborts immediately.
 */
export function cancelLaunch(): void {
  isCanceled = true
  killProcess().catch(() => {})
}

// ─── Cleanup ────────────────────────────────────────────

async function cleanup(): Promise<void> {
  if (cleanupDone) return
  cleanupDone = true

  for (const dir of tempDirs) {
    try {
      await rm(dir, { recursive: true, force: true })
    } catch {
      // Best-effort
    }
  }
  tempDirs = []
}

export function resetLaunchState(): void {
  currentProcess = null
  currentPid = null
  cleanupDone = false
  isCanceled = false
}

// ─── Native JAR Collector ─────────────────────────────

/**
 * Collect native JARs (*natives-*.jar) from a directory.
 * Used by extractNatives to find LWJGL native DLLs/SO/DYLIBs.
 * Filters by current platform to avoid extracting natives from other OSes.
 */
export function collectNativeJars(dir: string): string[] {
  if (!existsSync(dir)) return []
  const platformTag = process.platform === 'win32' ? 'windows'
    : process.platform === 'darwin' ? 'macos'
    : 'linux'
  const results: string[] = []
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile() || !extname(entry.name).toLowerCase().startsWith('.jar')) continue
      if (!entry.name.includes(`natives-${platformTag}`)) continue
      results.push(join(dir, entry.name))
    }
  } catch {
    // best-effort
  }
  return results
}

/**
 * Recursive native JAR collector for the v2 version-scoped cache, where
 * libraries live in nested Maven paths (userData/minecraft/libraries/...).
 * Gated on formatVersion >= 2 in extractNatives so legacy behavior is untouched.
 */
async function collectNativeJarsRecursive(dir: string, platformTag: string): Promise<string[]> {
  const results: string[] = []
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (
        entry.isFile() &&
        extname(entry.name).toLowerCase().startsWith('.jar') &&
        entry.name.includes(`natives-${platformTag}`)
      ) {
        results.push(full)
      } else if (entry.isDirectory()) {
        results.push(...(await collectNativeJarsRecursive(full, platformTag)))
      }
    }
  } catch {
    // best-effort
  }
  return results
}
