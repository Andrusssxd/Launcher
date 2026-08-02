import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'

// ─── Types ──────────────────────────────────────────────

export interface MojangLibraryDownload {
  path: string
  url: string
  sha1?: string
  size?: number
}

export interface MojangLibrary {
  name: string
  downloads?: {
    artifact?: MojangLibraryDownload
    classifiers?: Record<string, MojangLibraryDownload>
  }
  rules?: Array<{
    action: 'allow' | 'disallow'
    os?: { name?: string; arch?: string; version?: string }
  }>
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
}

/** Shape of a Mojang version JSON (launchermeta.mojang.com/.../<mc>.json). */
export interface VersionJson {
  id: string
  mainClass?: string
  javaVersion?: { component?: string; majorVersion?: number }
  assetIndex?: { id: string; url: string; sha1: string; size: number; totalSize?: number }
  libraries?: MojangLibrary[]
  downloads?: { client?: MojangLibraryDownload }
  minecraftArguments?: string
  arguments?: Record<string, unknown>
  releaseTime?: string
  type?: string
  complianceLevel?: number
}

interface VersionManifestEntry {
  id: string
  type: string
  url: string
  time: string
  releaseTime: string
}

const VERSION_MANIFEST_URL = 'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json'

// In-memory cache for the version list — avoids re-fetching launchermeta on
// every getVersionJson()/getJavaVersionComponent() call within a session.
let cachedVersionList: VersionManifestEntry[] | null = null

/** Test-only: reset the in-memory version manifest cache. */
export function __resetVersionResolverCache(): void {
  cachedVersionList = null
}

// ─── Paths ──────────────────────────────────────────────

function cachePath(...parts: string[]): string {
  return join(app.getPath('userData'), 'minecraft', ...parts)
}

// ─── Helpers ────────────────────────────────────────────

async function findVersionEntry(mc: string): Promise<VersionManifestEntry> {
  if (!cachedVersionList) {
    const res = await fetch(VERSION_MANIFEST_URL)
    if (!res.ok) {
      throw new Error(`No se pudo obtener el manifiesto de versiones (HTTP ${res.status})`)
    }
    const meta = (await res.json()) as { versions?: VersionManifestEntry[] }
    cachedVersionList = meta.versions || []
  }
  const entry = cachedVersionList.find((v) => v.id === mc)
  if (!entry?.url) {
    throw new Error(`La versión de Minecraft "${mc}" no existe`)
  }
  return entry
}

// ─── Public API ─────────────────────────────────────────

/**
 * Resolve the Mojang version JSON for a Minecraft version.
 *
 * Reads the file cache at userData/minecraft/versions/<mc>/<mc>.json first
 * (populated by v2 installs), otherwise downloads it and caches it there.
 * THROWS on network failure — v2 installs depend on this being fatal.
 */
export async function getVersionJson(mc: string): Promise<VersionJson> {
  const file = cachePath('versions', mc, `${mc}.json`)
  if (existsSync(file)) {
    try {
      return JSON.parse(await readFile(file, 'utf-8')) as VersionJson
    } catch {
      // corrupt cache — re-download below
    }
  }

  const entry = await findVersionEntry(mc)
  const res = await fetch(entry.url)
  if (!res.ok) {
    throw new Error(`No se pudo descargar el JSON de la versión ${mc} (HTTP ${res.status})`)
  }
  const versionJson = (await res.json()) as VersionJson
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, JSON.stringify(versionJson, null, 2), 'utf-8')
  return versionJson
}

/**
 * Mojang runtime component names for `javaVersion.component` used when a
 * version JSON omits `majorVersion`. `majorVersion` is authoritative when
 * present; this map is a safety net for legacy/snapshot JSONs.
 */
const JAVA_RUNTIME_COMPONENT_MAJOR: Record<string, number> = {
  'java-runtime-alpha': 8,
  'java-runtime-beta': 8,
  'java-runtime-gamma': 16,
  'java-runtime-delta': 17,
  'java-runtime-epsilon': 21,
  'java-runtime-jre-legacy': 8,
}

/**
 * Derive the required Java major version for a Minecraft version.
 *
 * Precedence:
 *  1. `javaVersion.majorVersion` (authoritative — present for Mojang runtime
 *     components like "java-runtime-epsilon" on modern versions)
 *  2. `javaVersion.component` parsed as a plain number (legacy manifests)
 *  3. Known Mojang runtime component name (e.g. "java-runtime-delta" → 17)
 *
 * THROWS if absent/invalid.
 */
export async function getJavaVersionComponent(mc: string): Promise<number> {
  const versionJson = await getVersionJson(mc)
  const { component, majorVersion } = versionJson.javaVersion ?? {}
  if (majorVersion && majorVersion > 0) {
    return majorVersion
  }
  if (component) {
    const parsed = Number.parseInt(component, 10)
    if (!Number.isNaN(parsed)) {
      return parsed
    }
    const mapped = JAVA_RUNTIME_COMPONENT_MAJOR[component]
    if (mapped) {
      return mapped
    }
  }
  const detail = component ? `"${component}"` : 'sin javaVersion.component'
  throw new Error(`Versión de Java inválida ${detail} para ${mc}`)
}
