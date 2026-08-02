import { existsSync, readdirSync, statSync } from 'fs'
import { createWriteStream } from 'fs'
import { mkdir, readFile } from 'fs/promises'
import { join } from 'path'
import { app } from 'electron'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import type { LibraryVerifyResult } from '../../shared/types'

// ─── Types ──────────────────────────────────────────────

interface RegistryEntry {
  path: string
  url: string
}

interface FabricLibraryEntry {
  name: string  // Maven coordinate: "net.fabricmc:fabric-loader:0.16.10"
  url?: string  // Maven base URL
}

/**
 * Convert a Maven coordinate like "net.fabricmc:fabric-loader:0.16.10"
 * into a local path like "net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar"
 * and a download URL like "https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar"
 */
export function mavenCoordsToPath(name: string, baseUrl?: string): { path: string; url: string } | null {
  const parts = name.split(':')
  if (parts.length < 3) return null
  const [group, artifact, version] = parts
  const groupPath = group.replace(/\./g, '/')
  const jarName = `${artifact}-${version}.jar`
  const relPath = `${groupPath}/${artifact}/${version}/${jarName}`
  const mavenBase = baseUrl || 'https://maven.fabricmc.net/'
  return {
    path: relPath,
    url: `${mavenBase.replace(/\/+$/, '')}/${relPath}`,
  }
}

// ─── Helpers ────────────────────────────────────────────

async function downloadFile(url: string, dest: string): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (!res.body) throw new Error('Empty response')
  const dir = join(dest, '..')
  await mkdir(dir, { recursive: true })
  const ws = createWriteStream(dest)
  await pipeline(Readable.fromWeb(res.body as any), ws)
}

async function ensureDir(subpath: string): Promise<string> {
  const dir = join(app.getPath('userData'), subpath)
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * Load the version manifest for a given MC version.
 * Mirrors the logic in LaunchPipeline.buildClasspath().
 */
async function loadVersionManifest(
  mcVersion: string,
  onLog?: (line: string) => void
): Promise<any | null> {
  const log = onLog || ((_line: string) => {})

  // Check managed libs dir first
  const managedLibsDir = join(app.getPath('userData'), 'libraries')
  const localPath = join(managedLibsDir, 'versions', mcVersion, `${mcVersion}.json`)
  if (existsSync(localPath)) {
    try {
      const { readFile } = await import('fs/promises')
      return JSON.parse(await readFile(localPath, 'utf-8'))
    } catch { /* corrupt, re-download */ }
  }

  // Download from Mojang
  try {
    log('[LibraryVerifier] Downloading version manifest...')
    const metaRes = await fetch('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json')
    if (!metaRes.ok) {
      log(`[LibraryVerifier] Version manifest HTTP ${metaRes.status}`)
      return null
    }
    const meta = await metaRes.json() as any
    const vEntry = meta.versions?.find((v: any) => v.id === mcVersion)
    if (!vEntry?.url) {
      log(`[LibraryVerifier] Version ${mcVersion} not found`)
      return null
    }
    const verRes = await fetch(vEntry.url)
    if (!verRes.ok) {
      log(`[LibraryVerifier] Version JSON HTTP ${verRes.status}`)
      return null
    }
    const versionManifest = await verRes.json()
    const verDir = await ensureDir(`libraries/versions/${mcVersion}`)
    const { writeFile } = await import('fs/promises')
    await writeFile(join(verDir, `${mcVersion}.json`), JSON.stringify(versionManifest))
    return versionManifest
  } catch (err) {
    log(`[LibraryVerifier] Manifest download threw: ${err instanceof Error ? err.message : err}`)
    return null
  }
}

/**
 * Detect the newest Fabric loader version from library directories.
 * Mirrors the same logic in LaunchPipeline.buildClasspath().
 */
async function detectFabricLoaderVersion(modpackDir?: string): Promise<string | null> {
  const managedLibsDir = join(app.getPath('userData'), 'libraries')
  const roots = modpackDir
    ? [join(modpackDir, 'libraries'), managedLibsDir]
    : [managedLibsDir]

  const versions = new Set<string>()
  const loaderBase = 'net/fabricmc/fabric-loader'

  for (const root of roots) {
    const componentDir = join(root, loaderBase)
    if (!existsSync(componentDir)) continue
    try {
      const dirs = readdirSync(componentDir, { withFileTypes: true })
      for (const entry of dirs) {
        if (entry.isDirectory()) {
          versions.add(entry.name)
        }
      }
    } catch { /* best-effort */ }
  }

  return versions.size > 0
    ? [...versions].sort().reverse()[0]
    : null
}

/**
 * Fetch Fabric loader profile from Fabric Meta API.
 * Returns the libraries array from the profile, or null on failure.
 */
async function fetchFabricProfile(
  mcVersion: string,
  loaderVersion: string,
  onLog?: (line: string) => void
): Promise<FabricLibraryEntry[] | null> {
  const log = onLog || ((_line: string) => {})
  const url = `https://meta.fabricmc.net/v2/versions/loader/${mcVersion}/${loaderVersion}/profile/json`

  try {
    // Check local cache first
    const managedLibsDir = join(app.getPath('userData'), 'libraries')
    const cachePath = join(managedLibsDir, 'fabric-meta', `${mcVersion}-${loaderVersion}.json`)
    if (existsSync(cachePath)) {
      try {
        const cached = JSON.parse(await readFile(cachePath, 'utf-8'))
        return cached.libraries || null
      } catch { /* corrupt, re-fetch */ }
    }

    log(`[LibraryVerifier] Fetching Fabric profile: ${url}`)
    const res = await fetch(url)
    if (!res.ok) {
      log(`[LibraryVerifier] Fabric Meta HTTP ${res.status}`)
      return null
    }
    const profile = await res.json() as any
    const fabricLibs: FabricLibraryEntry[] = (profile.libraries || []).map((lib: any) => ({
      name: lib.name,
      url: lib.url,
    }))

    // Cache locally
    const { mkdir: mkdirAsync } = await import('fs/promises')
    await mkdirAsync(join(managedLibsDir, 'fabric-meta'), { recursive: true })
    const { writeFile: writeFileAsync } = await import('fs/promises')
    await writeFileAsync(cachePath, JSON.stringify(profile))

    return fabricLibs
  } catch (err) {
    log(`[LibraryVerifier] Fabric Meta threw: ${err instanceof Error ? err.message : err}`)
    return null
  }
}

/**
 * Build the library registry — a list of {path, url} entries for all
 * libraries in the version manifest for a given MC version.
 *
 * This mirrors the filtering logic from LaunchPipeline.buildClasspath()
 * so the same URLs are used for download and re-download.
 *
 * Also queries Fabric Meta if a Fabric loader version is detected.
 */
export async function getLibraryRegistry(
  mcVersion: string,
  modpackDir?: string,
  onLog?: (line: string) => void
): Promise<RegistryEntry[]> {
  const log = onLog || ((_line: string) => {})
  const managedLibsDir = join(app.getPath('userData'), 'libraries')
  const entries: RegistryEntry[] = []
  const seenPaths = new Set<string>()

  // ── Step 1: Mojang manifest libraries ──────────────
  const versionManifest = await loadVersionManifest(mcVersion, onLog)
  if (versionManifest) {
    const platformTag = process.platform === 'win32' ? 'windows'
      : process.platform === 'darwin' ? 'macos'
      : 'linux'

    const allLibEntries = versionManifest.libraries || []
    for (const lib of allLibEntries) {
      const artifact = lib.downloads?.artifact
      if (!artifact?.path) continue
      // Skip cross-platform natives (only include matching platform)
      if (artifact.path.includes('natives-') && !artifact.path.includes(`natives-${platformTag}`)) continue

      const jarPath = join(managedLibsDir, artifact.path)
      const lower = jarPath.toLowerCase()
      if (seenPaths.has(lower)) continue
      seenPaths.add(lower)

      entries.push({
        path: jarPath,
        url: artifact.url || '',
      })

      // Also include the classifier if present (natives)
      const classifier = lib.downloads?.classifiers?.[`natives-${platformTag}`]
      if (classifier?.path && classifier?.url) {
        const nativePath = join(managedLibsDir, classifier.path)
        const nativeLower = nativePath.toLowerCase()
        if (!seenPaths.has(nativeLower)) {
          seenPaths.add(nativeLower)
          entries.push({
            path: nativePath,
            url: classifier.url,
          })
        }
      }
    }
  }

  // ── Step 2: Fabric Meta libraries ──────────────────
  const fabricLoaderVer = await detectFabricLoaderVersion(modpackDir)
  if (fabricLoaderVer) {
    log(`[LibraryVerifier] Detected Fabric loader v${fabricLoaderVer}, fetching profile...`)
    const fabricLibs = await fetchFabricProfile(mcVersion, fabricLoaderVer, onLog)
    if (fabricLibs) {
      let added = 0
      for (const lib of fabricLibs) {
        const resolved = mavenCoordsToPath(lib.name, lib.url)
        if (!resolved) continue
        const jarPath = join(managedLibsDir, resolved.path)
        const lower = jarPath.toLowerCase()
        if (seenPaths.has(lower)) continue
        seenPaths.add(lower)

        entries.push({
          path: jarPath,
          url: resolved.url,
        })
        added++
      }
      log(`[LibraryVerifier] Added ${added} Fabric libraries from profile`)
    } else {
      log(`[LibraryVerifier] Fabric profile fetch failed — skipping Fabric libs`)
    }
  } else {
    log(`[LibraryVerifier] No Fabric loader detected — skipping Fabric libs`)
  }

  log(`[LibraryVerifier] Built registry: ${entries.length} entries for ${mcVersion}`)
  return entries
}

/**
 * Verify all libraries in the registry exist and have content.
 * Re-downloads missing or zero-size files.
 *
 * @param mcVersion - Minecraft version (e.g. "1.21")
 * @param modpackDir - Optional modpack directory for Fabric loader detection
 * @param onLog - Optional log callback
 */
export async function verifyLibraries(
  mcVersion: string,
  modpackDir?: string,
  onLog?: (line: string) => void
): Promise<LibraryVerifyResult> {
  const log = onLog || ((_line: string) => {})
  const entries = await getLibraryRegistry(mcVersion, modpackDir, onLog)

  let verified = 0
  let redownloaded = 0
  let failed = 0

  for (const entry of entries) {
    if (!entry.url) {
      // No download URL — just check existence
      if (existsSync(entry.path) && statSync(entry.path).size > 0) {
        verified++
      } else {
        failed++
      }
      continue
    }

    if (existsSync(entry.path) && statSync(entry.path).size > 0) {
      verified++
      continue
    }

    // Missing or empty — re-download
    try {
      log(`[LibraryVerifier] Re-downloading: ${entry.path.split(/[/\\]/).pop()}`)
      await downloadFile(entry.url, entry.path)
      redownloaded++
    } catch (err) {
      failed++
      log(`[LibraryVerifier] FAILED: ${entry.path.split(/[/\\]/).pop()} — ${err instanceof Error ? err.message : err}`)
    }
  }

  return { verified, redownloaded, failed }
}
