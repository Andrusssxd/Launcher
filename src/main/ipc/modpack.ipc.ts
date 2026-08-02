import { ipcMain, BrowserWindow, app } from 'electron'
import { writeFile, mkdir, rm, readFile, readdir, stat, cp } from 'node:fs/promises'
import { createWriteStream, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import AdmZip from 'adm-zip'
import {
  MODPACK_LIST,
  MODPACK_INSTALL,
  MODPACK_DELETE,
  MODPACK_UNLINK,
  MODPACK_INSTALL_BY_CODE,
  MODPACK_FETCH_MANIFEST,
  MODPACK_SAVE_LOCAL_MANIFEST,
  MODPACK_PROGRESS,
  MODPACK_CHECK_UPDATES,
  MODPACK_UPDATE_BY_CODE,
  MODPACK_GET_PENDING,
  MODPACK_SET_PENDING
} from '../../shared/ipcChannels'
import { listModpacks, installModpack, deleteModpack, unlinkModpack } from '../services/ModpackManager'
import { resolveLibraries, resolveAssets } from '../services/AssetLibraryInstaller'
import { getJavaVersionComponent } from '../services/MinecraftVersionResolver'
import { mavenCoordsToPath } from '../services/LibraryVerifier'
import { mergeModpackUpdate } from '../services/ModpackMerge'
import { getAllConfig, getPendingModpacks, setPendingModpacks } from '../store/configStore'
import type { ModpackEntry, ModpackMeta, ModpackUpdateInfo, ObfuscationProgress, PendingModpack } from '../../shared/types'

async function downloadFile(url: string, dest: string, expectedSha256?: string, retries = 2): Promise<void> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      if (!res.body) throw new Error(`Empty response body`)
      const ws = createWriteStream(dest)

      // Transform stream: hash on the fly + pass through to file
      const hash = createHash('sha256')
      const hasher = new Transform({
        transform(chunk: Buffer, _encoding: string, callback: (err?: Error | null, data?: Buffer) => void) {
          hash.update(chunk)
          callback(null, chunk)
        }
      })

      await pipeline(Readable.fromWeb(res.body as any), hasher, ws)

      // Verify integrity
      if (expectedSha256) {
        const actual = hash.digest('hex').toLowerCase()
        const expected = expectedSha256.toLowerCase()
        if (actual !== expected) {
          try { await import('node:fs/promises').then(m => m.rm(dest, { force: true })) } catch { /* cleanup — ignore */ }
          throw new Error(
            `SHA-256 mismatch (esperado: ${expected}, obtenido: ${actual})`
          )
        }
      }

      // Success
      return
    } catch (err) {
      // Clean up on failure
      try { await import('node:fs/promises').then(m => m.rm(dest, { force: true })) } catch { /* cleanup — ignore */ }

      if (attempt < retries) {
        console.warn(`[Download] Attempt ${attempt + 1}/${retries + 1} failed: ${err instanceof Error ? err.message : err}. Retrying...`)
        await new Promise(r => setTimeout(r, (attempt + 1) * 1000))
        continue
      }

      throw new Error(
        `No se pudo descargar el modpack después de ${retries + 1} intentos: ${err instanceof Error ? err.message : err}`
      )
    }
  }
}

/**
 * Extract a ZIP entry with retry on EPERM (Windows file locking).
 *
 * On Windows 11, Defender real-time scanning and stricter NTFS journaling
 * can lock newly created files for a few ms. Retrying with a backoff
 * resolves most transient EPERM errors.
 */
async function extractEntryWithRetry(
  zip: AdmZip,
  entry: AdmZip.IZipEntry,
  destDir: string,
  maxRetries = 3
): Promise<void> {
  // Ensure the parent directory exists before extraction
  const parentDir = join(destDir, dirname(entry.entryName))
  await mkdir(parentDir, { recursive: true })

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      zip.extractEntryTo(entry, destDir, true, true)

      // Verify the file actually exists after extraction.
      // AdmZip can silently fail or create 0-byte stub files on corrupt entries,
      // so check by entryName rather than assuming success.
      const targetPath = join(destDir, entry.entryName)
      if (!existsSync(targetPath)) {
        throw Object.assign(new Error(`File not found after extraction`), { code: 'ENOENT' })
      }

      return
    } catch (err: any) {
      const code = err?.code ?? ''

      if (code === 'EPERM' || code === 'ENOENT' || code === 'EBUSY') {
        console.warn(
          `[ModpackIPC] ${code} extracting "${entry.entryName}", attempt ${attempt + 1}/${maxRetries + 1}`
        )
        if (attempt < maxRetries) {
          // Exponential-ish backoff: 50ms, 150ms, 350ms
          await new Promise((r) => setTimeout(r, 50 * Math.pow(2, attempt)))
          continue
        }
        // Final attempt failed — log and skip (don't silently swallow)
        console.error(
          `[ModpackIPC] SKIPPED "${entry.entryName}" after ${maxRetries + 1} ${code} failures`
        )
        return
      }
      throw err
    }
  }
}

/**
 * Resolve a v2 pack's runtime dependencies AFTER extraction and BEFORE the mods
 * encryption step (order: extract → libraries → assets → encrypt).
 *
 * v2 packs carry ONLY creative content — no libraries/ and no hand-assembled
 * assets. The launcher downloads the Minecraft version's libraries and assets
 * into the version-scoped userData/minecraft cache, derives the required Java
 * version when the manifest does not pin one, and fetches the Fabric loader
 * jar when the manifest names a loader version.
 *
 * EVERY step is fatal: a failure throws so the caller's catch() deletes the
 * partial modpack dir (rollback). Legacy manifests (formatVersion < 2) never
 * reach this code path.
 */
async function resolveV2Dependencies(
  manifest: ModpackMeta,
  destDir: string,
  emitProgress: (progress: ObfuscationProgress) => void
): Promise<void> {
  const onProgress = (pct: number, message: string): void => {
    emitProgress({
      layer: 'extract',
      progress: Math.min(88, 63 + Math.floor(pct * 0.25)),
      message,
      modpackId: manifest.id
    })
  }

  emitProgress({
    layer: 'extract',
    progress: 63,
    message: 'Resolviendo versión de Minecraft...',
    modpackId: manifest.id
  })
  await resolveLibraries(manifest.mcVersion, onProgress)

  emitProgress({
    layer: 'extract',
    progress: 68,
    message: 'Descargando assets de Minecraft...',
    modpackId: manifest.id
  })
  await resolveAssets(manifest.mcVersion, onProgress)

  // Derive the required Java major version ONLY when the manifest does not
  // pin one. Skipping the resolution for pinned manifests avoids a fatal
  // network/parse path that would roll back an otherwise valid install.
  if (!manifest.javaVersion || manifest.javaVersion <= 0) {
    const derivedJava = await getJavaVersionComponent(manifest.mcVersion)
    manifest.javaVersion = derivedJava
  }

  if (manifest.loader === 'fabric' && manifest.loaderVersion) {
    const loaderJar = join(destDir, `fabric-loader-${manifest.loaderVersion}.jar`)
    if (!existsSync(loaderJar)) {
      emitProgress({
        layer: 'extract',
        progress: 90,
        message: `Descargando Fabric Loader ${manifest.loaderVersion}...`,
        modpackId: manifest.id
      })
      await downloadFile(
        `https://maven.fabricmc.net/net/fabricmc/fabric-loader/${manifest.loaderVersion}/fabric-loader-${manifest.loaderVersion}.jar`,
        loaderJar
      )
    }

    // Fabric Loader's runtime dependencies (ASM, sponge-mixin, ...) are NOT
    // part of the Mojang version manifest — they come from the Fabric Meta
    // profile. Without them the loader dies at boot ("ASM not detected on the
    // classpath"). Cache them in the shared managed libraries dir so
    // buildClasspath() finds them at launch. FATAL, consistent with the
    // install contract: a Fabric pack without its loader deps cannot start.
    emitProgress({
      layer: 'extract',
      progress: 92,
      message: 'Resolviendo dependencias de Fabric Loader...',
      modpackId: manifest.id
    })
    const profileRes = await fetch(
      `https://meta.fabricmc.net/v2/versions/loader/${manifest.mcVersion}/${manifest.loaderVersion}/profile/json`
    )
    if (!profileRes.ok) {
      throw new Error(
        `No se pudo obtener el perfil de Fabric Loader ${manifest.loaderVersion} (HTTP ${profileRes.status})`
      )
    }
    const profile = (await profileRes.json()) as {
      libraries?: Array<{ name: string; url?: string }>
    }
    const managedLibsDir = join(app.getPath('userData'), 'libraries')
    for (const lib of profile.libraries ?? []) {
      // The loader jar already lives in the pack root — avoid a second copy.
      if (lib.name.startsWith('net.fabricmc:fabric-loader:')) continue
      const resolved = mavenCoordsToPath(lib.name, lib.url)
      if (!resolved) continue
      const dest = join(managedLibsDir, resolved.path)
      if (existsSync(dest)) continue
      await mkdir(dirname(dest), { recursive: true })
      await downloadFile(resolved.url, dest)
    }
  }
}

/**
 * Encrypt every mod JAR in `destDir/mods` into AES-256-GCM `.dat` files under
 * the deterministic hidden cache dir (`.fabric/.cache/<outer>/<inner>`, derived
 * from the modpack id), then unlink each encrypted JAR individually.
 *
 * Shared by install and update (D6). The `.bin` mapping is MERGED into any
 * prior mapping: same-named mods overwrite the same `.dat` (mapping stays
 * accurate); renamed mods leave orphan `.dat` files behind (R4 — harmless,
 * mapping-ignored, instance remains usable). `only` limits encryption to the
 * given rel paths (the update path passes the merge-touched jars) so
 * user-added jars in `mods/` survive untouched.
 */
async function encryptMods(
  destDir: string,
  modpackId: string,
  options?: { only?: string[] }
): Promise<void> {
  const modsDir = join(destDir, 'mods')
  if (!existsSync(modsDir)) return

  const {
    readdir: readdirAsync,
    readFile: readFileAsync,
    writeFile: writeFileAsync,
    unlink,
    mkdir: mkdirAsync
  } = await import('node:fs/promises')
  const { createHash, createCipheriv, randomBytes, pbkdf2Sync } = await import('node:crypto')

  const salt = createHash('sha256').update(modpackId, 'utf-8').digest()
  const key = pbkdf2Sync(modpackId, salt, 100000, 32, 'sha256')

  const outerHash = createHash('sha256').update(modpackId, 'utf-8').digest('hex').slice(0, 16)
  const innerHash = createHash('sha256').update('mods', 'utf-8').digest('hex').slice(0, 16)
  const hiddenDir = join(destDir, '.fabric', '.cache', outerHash, innerHash)
  await mkdirAsync(hiddenDir, { recursive: true })

  // Merge into the prior mapping (update path; install starts from a fresh dir)
  let mapping: Record<string, string> = {}
  const binPath = join(hiddenDir, '.bin')
  if (existsSync(binPath)) {
    try {
      const prior = JSON.parse(await readFileAsync(binPath, 'utf-8')) as {
        mapping?: Record<string, string>
      }
      mapping = prior.mapping ?? {}
    } catch {
      mapping = {}
    }
  }

  const onlyRels = options?.only ? new Set(options.only) : null
  const mods = (await readdirAsync(modsDir)).filter(
    (f) => f.endsWith('.jar') && (!onlyRels || onlyRels.has(`mods/${f}`))
  )
  let skipped = 0

  for (const mod of mods) {
    const modPath = join(modsDir, mod)
    // Skip if the file doesn't actually exist on disk (corrupt zip / Windows Defender race)
    if (!existsSync(modPath)) {
      console.warn(`[ModpackIPC] SKIPPING missing mod file: ${modPath}`)
      skipped++
      continue
    }
    const hash = createHash('sha256').update(mod, 'utf-8').digest('hex')
    const datName = `${hash}.dat`
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const jarData = await readFileAsync(modPath)
    const encrypted = Buffer.concat([cipher.update(jarData), cipher.final()])
    const tag = cipher.getAuthTag()
    // Store: iv (12) + tag (16) + encrypted data
    await writeFileAsync(join(hiddenDir, datName), Buffer.concat([iv, tag, encrypted]))
    // Delete ONLY the encrypted jar — user-added jars in mods/ survive (D6)
    await unlink(modPath).catch(() => {})
    mapping[mod] = datName
  }
  if (skipped > 0) {
    console.warn(
      `[ModpackIPC] Encrypted ${mods.length - skipped}/${mods.length} mods (${skipped} missing)`
    )
  }

  // Save mapping + salt for decryption at launch
  await writeFileAsync(
    binPath,
    JSON.stringify(
      {
        salt: salt.toString('hex'),
        mapping
      },
      null,
      2
    ),
    'utf-8'
  )
  console.log(
    `[ModpackIPC] Encrypted ${mods.length} mods -> .fabric/.cache/${outerHash}/${innerHash}/`
  )
}

/**
 * Register modpack IPC handlers.
 *
 * Channels:
 * - `modpack:list` — returns all installed modpacks
 * - `modpack:install` — install a modpack from its manifest (downloads + decrypts + extracts)
 * - `modpack:delete` — uninstall a modpack
 * - `modpack:install-by-code` — install from a GitHub release code
 */
export function registerModpackIpc(): void {
  ipcMain.handle(MODPACK_LIST, (): ModpackEntry[] => {
    const stored = listModpacks()
    return stored.map((s) => ({
      meta: s.manifest,
      status: 'ready' as const,
      installedVersion: s.version
    }))
  })

  ipcMain.handle(
    MODPACK_INSTALL_BY_CODE,
    async (
      _event,
      { code, repoOwner, repoName }: { code: string; repoOwner: string; repoName: string }
    ): Promise<void> => {
      const base = `https://github.com/${repoOwner}/${repoName}/releases/download/${code}`

      function emitProgress(progress: ObfuscationProgress): void {
        BrowserWindow.getAllWindows().forEach((win) => {
          if (!win.isDestroyed()) {
            win.webContents.send(MODPACK_PROGRESS, progress)
          }
        })
      }

      // 1. Fetch manifest.json
      const manifestRes = await fetch(`${base}/manifest.json`)
      if (!manifestRes.ok) throw new Error(`Manifest not found (HTTP ${manifestRes.status})`)
      const manifest: ModpackMeta = (await manifestRes.json()) as ModpackMeta

      emitProgress({
        layer: 'download',
        progress: 0,
        message: 'Obteniendo manifiesto...',
        modpackId: manifest.id
      })

      let tempDir = ''
      let destDir = ''

      try {
        // 2. Download zip to temp
        const zipName = manifest.zipName || `${repoName}.zip`
        const zipUrl = `${base}/${zipName}`
        tempDir = join(tmpdir(), `modpack-code-${code}-${Date.now()}`)
        await mkdir(tempDir, { recursive: true })
        const zipPath = join(tempDir, 'modpack.zip')

        emitProgress({
          layer: 'download',
          progress: 5,
          message: 'Descargando modpack...',
          modpackId: manifest.id
        })
        await downloadFile(zipUrl, zipPath, manifest.sha256)

        emitProgress({
          layer: 'download',
          progress: 60,
          message: 'Extrayendo modpack...',
          modpackId: manifest.id
        })

        // 3. Extract directly to modpacks dir
        const settings = getAllConfig()
        destDir = join(settings.modpacksDir, manifest.id)

        // Clean dest dir if it exists (overwrite previous install or orphaned files)
        if (existsSync(destDir)) {
          await rm(destDir, { recursive: true, force: true }).catch(() => {})
        }

        const zip = new AdmZip(zipPath)
        const entries = zip.getEntries()
        const totalEntries = entries.length
        for (let i = 0; i < totalEntries; i++) {
          const entry = entries[i]
          if (entry.isDirectory) {
            await mkdir(join(destDir, entry.entryName), { recursive: true })
          } else {
            await extractEntryWithRetry(zip, entry, destDir)
          }
          if (i % Math.max(1, Math.floor(totalEntries / 10)) === 0) {
            const pct = Math.min(90, 60 + Math.floor((i / totalEntries) * 30))
            emitProgress({
              layer: 'extract',
              progress: pct,
              message: `Extrayendo... ${Math.floor((i / totalEntries) * 100)}%`,
              modpackId: manifest.id
            })
          }
        }

        // v2 packs: resolve libraries + assets into the version-scoped cache
        // (fatal on failure — the catch below rolls back the partial install).
        if ((manifest.formatVersion ?? 0) >= 2) {
          await resolveV2Dependencies(manifest, destDir, emitProgress)
        }

        emitProgress({
          layer: 'extract',
          progress: 90,
          message: 'Encriptando mods...',
          modpackId: manifest.id
        })

        // 4. Encrypt: JARs → AES-256-GCM .dat files, unlinking each jar (D6)
        await encryptMods(destDir, manifest.id)

        emitProgress({
          layer: 'extract',
          progress: 95,
          message: 'Registrando instalación...',
          modpackId: manifest.id
        })

        // 5. Write install meta
        const meta = {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          installedAt: Date.now(),
          dir: destDir,
          manifest,
          code,
          repoOwner,
          repoName
        }
        await writeFile(join(destDir, '.install-meta.json'), JSON.stringify(meta, null, 2))

        // 5. Cleanup temp
        await rm(tempDir, { recursive: true, force: true }).catch(() => {})

        emitProgress({
          layer: 'cleanup',
          progress: 100,
          message: '¡Instalación completa!',
          modpackId: manifest.id
        })
      } catch (err) {
        // Clean up partial destDir/tempDir before re-throwing
        await rm(destDir, { recursive: true, force: true }).catch(() => {})
        await rm(tempDir, { recursive: true, force: true }).catch(() => {})
        throw err
      }
    }
  )

  ipcMain.handle(
    MODPACK_FETCH_MANIFEST,
    async (
      _event,
      { code, repoOwner, repoName }: { code: string; repoOwner: string; repoName: string }
    ): Promise<ModpackMeta> => {
      const base = `https://github.com/${repoOwner}/${repoName}/releases/download/${code}`
      const manifestRes = await fetch(`${base}/manifest.json`)
      if (!manifestRes.ok) throw new Error(`Manifest no encontrado (HTTP ${manifestRes.status})`)
      const manifest: ModpackMeta = (await manifestRes.json()) as ModpackMeta
      return manifest
    }
  )

  ipcMain.handle(
    MODPACK_SAVE_LOCAL_MANIFEST,
    async (
      _event,
      { id, updates }: { id: string; updates: Partial<ModpackMeta> }
    ): Promise<void> => {
      const settings = getAllConfig()
      const metaPath = join(settings.modpacksDir, id, '.install-meta.json')
      if (!existsSync(metaPath)) throw new Error(`Modpack "${id}" no encontrado`)

      const raw = await readFile(metaPath, 'utf-8')
      const meta = JSON.parse(raw)
      meta.manifest = { ...meta.manifest, ...updates }
      await writeFile(metaPath, JSON.stringify(meta, null, 2))
    }
  )

  ipcMain.handle(MODPACK_INSTALL, async (_event, manifest: ModpackMeta): Promise<void> => {
    const settings = getAllConfig()
    await installModpack(manifest, join(tmpdir(), 'placeholder.zip'), {
      useRamDisk: settings.useRamDisk,
      ramDiskSize: settings.ramDiskSize
    })
  })

  ipcMain.handle(MODPACK_DELETE, async (_event, id: string): Promise<void> => {
    await deleteModpack(id)
  })

  ipcMain.handle(MODPACK_UNLINK, (_event, id: string): void => {
    unlinkModpack(id)
  })

  ipcMain.handle(MODPACK_CHECK_UPDATES, async (): Promise<ModpackUpdateInfo[]> => {
    const stored = listModpacks()
    const updates: ModpackUpdateInfo[] = []

    for (const modpack of stored) {
      if (!modpack.repoOwner || !modpack.repoName) continue

      try {
        const apiUrl = `https://api.github.com/repos/${modpack.repoOwner}/${modpack.repoName}/releases/latest`
        const res = await fetch(apiUrl, {
          headers: { 'Accept': 'application/vnd.github+json' }
        })
        if (!res.ok) continue

        const release = (await res.json()) as { tag_name: string; assets: Array<{ name: string; browser_download_url: string }> }
        const latestCode = release.tag_name

        const base = `https://github.com/${modpack.repoOwner}/${modpack.repoName}/releases/download/${latestCode}`
        const manifestRes = await fetch(`${base}/manifest.json`)
        if (!manifestRes.ok) continue

        const manifest = (await manifestRes.json()) as ModpackMeta
        if (manifest.sha256 !== modpack.manifest.sha256) {
          updates.push({
            id: modpack.id,
            installedVersion: modpack.version,
            latestVersion: manifest.version,
            code: latestCode,
            repoOwner: modpack.repoOwner,
            repoName: modpack.repoName
          })
        }
      } catch (err) {
        console.error(`[ModpackIPC] Update check failed for ${modpack.id}:`, err)
      }
    }

    return updates
  })

  ipcMain.handle(MODPACK_UPDATE_BY_CODE, async (_event, { id }: { id: string }): Promise<void> => {
    const stored = listModpacks()
    const modpack = stored.find((m) => m.id === id)
    if (!modpack || !modpack.repoOwner || !modpack.repoName) {
      throw new Error(`Modpack "${id}" not found or has no repo info`)
    }

    const { repoOwner, repoName } = modpack

    // Get latest release tag
    const apiUrl = `https://api.github.com/repos/${repoOwner}/${repoName}/releases/latest`
    const releaseRes = await fetch(apiUrl, {
      headers: { 'Accept': 'application/vnd.github+json' }
    })
    if (!releaseRes.ok)
      throw new Error(`Failed to fetch latest release (HTTP ${releaseRes.status})`)
    const release = (await releaseRes.json()) as { tag_name: string }
    const code = release.tag_name

    function emitProgress(progress: ObfuscationProgress): void {
      BrowserWindow.getAllWindows().forEach((win) => {
        if (!win.isDestroyed()) {
          win.webContents.send(MODPACK_PROGRESS, progress)
        }
      })
    }

    const base = `https://github.com/${repoOwner}/${repoName}/releases/download/${code}`
    const manifestRes = await fetch(`${base}/manifest.json`)
    if (!manifestRes.ok) throw new Error(`Manifest not found (HTTP ${manifestRes.status})`)
    const manifest: ModpackMeta = (await manifestRes.json()) as ModpackMeta

    emitProgress({
      layer: 'download',
      progress: 0,
      message: 'Obteniendo manifiesto...',
      modpackId: manifest.id
    })

    let tempDir = ''
    let destDir = ''
    let backupDir = ''
    let hiddenDir = ''
    let priorMeta: string | null = null
    let priorBin: string | null = null

    try {
      const zipName = manifest.zipName || `${repoName}.zip`
      const zipUrl = `${base}/${zipName}`
      tempDir = join(tmpdir(), `modpack-update-${code}-${Date.now()}`)
      await mkdir(tempDir, { recursive: true })
      const zipPath = join(tempDir, 'modpack.zip')

      emitProgress({
        layer: 'download',
        progress: 5,
        message: 'Descargando actualización...',
        modpackId: manifest.id
      })
      await downloadFile(zipUrl, zipPath, manifest.sha256)

      emitProgress({
        layer: 'download',
        progress: 60,
        message: 'Extrayendo modpack...',
        modpackId: manifest.id
      })

      const settings = getAllConfig()
      destDir = join(settings.modpacksDir, manifest.id)

      // Snapshot the prior install state BEFORE any write to destDir. The
      // merge below never deletes, but the failure rollback needs the prior
      // meta + prior .bin mapping (R4: renamed mods can leave orphan .dat).
      const outerHash = createHash('sha256').update(manifest.id, 'utf-8').digest('hex').slice(0, 16)
      const innerHash = createHash('sha256').update('mods', 'utf-8').digest('hex').slice(0, 16)
      hiddenDir = join(destDir, '.fabric', '.cache', outerHash, innerHash)
      const priorMetaPath = join(destDir, '.install-meta.json')
      const priorBinPath = join(hiddenDir, '.bin')
      if (existsSync(priorMetaPath)) priorMeta = await readFile(priorMetaPath, 'utf-8')
      if (existsSync(priorBinPath)) priorBin = await readFile(priorBinPath, 'utf-8')

      // Extract the new pack to a temp dir, then MERGE it over the live
      // instance — destDir is NEVER wiped by the update path.
      const extractDir = join(tempDir, 'extract')
      backupDir = join(tempDir, 'backup')
      await mkdir(extractDir, { recursive: true })

      const zip = new AdmZip(zipPath)
      const entries = zip.getEntries()
      const totalEntries = entries.length
      for (let i = 0; i < totalEntries; i++) {
        const entry = entries[i]
        if (entry.isDirectory) {
          await mkdir(join(extractDir, entry.entryName), { recursive: true })
        } else {
          await extractEntryWithRetry(zip, entry, extractDir)
        }
        if (i % Math.max(1, Math.floor(totalEntries / 10)) === 0) {
          const pct = Math.min(90, 60 + Math.floor((i / totalEntries) * 30))
          emitProgress({
            layer: 'extract',
            progress: pct,
            message: `Extrayendo... ${Math.floor((i / totalEntries) * 100)}%`,
            modpackId: manifest.id
          })
        }
      }

      // Merge the fresh extract over the live instance: replaces zip-present
      // files (protected paths included — REPLACE-WHEN-PRESENT), keeps
      // zip-absent data, never deletes. Non-protected overwritten files are
      // staged in backupDir/replaced for the failure rollback.
      const mergeResult = await mergeModpackUpdate(extractDir, destDir, backupDir)
      const touchedMods = mergeResult.touched.filter(
        (rel) => rel.startsWith('mods/') && rel.endsWith('.jar')
      )

      // v2 packs: re-resolve libraries + assets after the re-extract (the MC
      // version may have changed). Fatal on failure — rollback in the catch.
      if ((manifest.formatVersion ?? 0) >= 2) {
        await resolveV2Dependencies(manifest, destDir, emitProgress)
      }

      emitProgress({
        layer: 'extract',
        progress: 90,
        message: 'Encriptando mods...',
        modpackId: manifest.id
      })

      // Re-encrypt ONLY the merge-touched jars (user-added jars in mods/
      // survive untouched); the new mapping is merged into the prior .bin.
      await encryptMods(destDir, manifest.id, { only: touchedMods })

      emitProgress({
        layer: 'extract',
        progress: 95,
        message: 'Registrando actualización...',
        modpackId: manifest.id
      })

      const meta = {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        installedAt: Date.now(),
        dir: destDir,
        manifest,
        code,
        repoOwner,
        repoName
      }
      await writeFile(join(destDir, '.install-meta.json'), JSON.stringify(meta, null, 2))

      await rm(tempDir, { recursive: true, force: true }).catch(() => {})

      emitProgress({
        layer: 'cleanup',
        progress: 100,
        message: '¡Actualización completa!',
        modpackId: manifest.id
      })
    } catch (err) {
      // TARGETED rollback (D4): restore only what the merge overwrote
      // (non-protected files staged in backupDir/replaced) plus the prior
      // .bin mapping and prior .install-meta.json. Protected paths are NOT
      // restored — REPLACE-WHEN-PRESENT, NEVER-DELETE applies, and their
      // updates are treated as user data by design.
      console.error('[ModpackIPC] Update failed — rolling back non-protected files', err)
      try {
        if (backupDir) {
          const replacedDir = join(backupDir, 'replaced')
          if (existsSync(replacedDir)) {
            for (const rel of await readdir(replacedDir, { recursive: true })) {
              const src = join(replacedDir, rel)
              if (!existsSync(src) || (await stat(src)).isDirectory()) continue
              const dest = join(destDir, rel)
              await mkdir(dirname(dest), { recursive: true })
              await cp(src, dest, { force: true })
            }
          }
        }
        // Restore prior crypto mapping + meta so the instance stays launchable
        if (priorBin) await writeFile(join(hiddenDir, '.bin'), priorBin)
        if (priorMeta) await writeFile(join(destDir, '.install-meta.json'), priorMeta)
      } catch (rollbackErr) {
        console.error('[ModpackIPC] Rollback also failed', rollbackErr)
      }
      // Always clean the temp extract dir; destDir itself is NEVER removed
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      throw err
    }
  })

  // Note: MODPACK_LAUNCH is handled via launch.ipc.ts

  ipcMain.handle(MODPACK_GET_PENDING, (): PendingModpack[] => {
    return getPendingModpacks()
  })

  ipcMain.handle(MODPACK_SET_PENDING, (_event, pending: PendingModpack[]): void => {
    setPendingModpacks(pending)
  })
}
