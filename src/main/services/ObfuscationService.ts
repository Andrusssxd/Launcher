import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { readdir, mkdir, rm, cp, writeFile } from 'node:fs/promises'
import { join, resolve, extname } from 'node:path'
import { tmpdir } from 'node:os'
import AdmZip from 'adm-zip'
import { decryptModpack, getModpackKey } from '../crypto/crypto'
import { AppError, ErrorCode } from '../../shared/errors'

// ─── Layer 1: HTTPS Download ────────────────────────────

/**
 * Download an encrypted modpack ZIP from a signed HTTPS URL.
 *
 * Streams the response directly to disk (never holds the full ZIP in memory).
 * Emits progress via the optional `onProgress` callback.
 */
export async function downloadModpack(
  url: string,
  destPath: string,
  onProgress?: (progress: { bytes: number; total: number }) => void
): Promise<string> {
  const response = await fetch(url)

  if (!response.ok) {
    throw new AppError(
      ErrorCode.MODPACK_DOWNLOAD_FAILED,
      `Download failed: HTTP ${response.status} for ${url}`,
      true,
      { status: response.status, url }
    )
  }

  const contentLength = parseInt(response.headers.get('content-length') || '0', 10)
  const reader = response.body!.getReader()
  const writeStream = createWriteStream(destPath)

  let downloadedBytes = 0
  let lastEmit = Date.now()

  try {
    let isReading = true
    while (isReading) {
      const { done, value } = await reader.read()
      if (done) { isReading = false; break }

      writeStream.write(Buffer.from(value))
      downloadedBytes += value.length

      const now = Date.now()
      if (onProgress && now - lastEmit > 100) {
        onProgress({ bytes: downloadedBytes, total: contentLength })
        lastEmit = now
      }
    }
  } finally {
    writeStream.end()
  }

  return destPath
}

// ─── Layer 2: AES-256-GCM Decrypt ───────────────────────

/**
 * Decrypt an encrypted modpack ZIP using AES-256-GCM.
 *
 * The AES key is derived at runtime from Electron's safeStorage
 * via HKDF-SHA256, scoped to the modpackId (see crypto.ts).
 * Uses the streaming decrypt function from crypto.ts.
 * The encrypted file format is: [IV (16 bytes)][auth tag (16 bytes)][ciphertext]
 */
export async function decryptModpackZip(
  encryptedPath: string,
  outputPath: string,
  modpackId: string
): Promise<string> {
  const key = getModpackKey(modpackId)

  try {
    await decryptModpack(encryptedPath, outputPath, key)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown decryption error'
    throw new AppError(
      ErrorCode.MODPACK_DECRYPT_FAILED,
      'Failed to decrypt modpack: ' + msg,
      true,
      { encryptedPath, error: msg }
    )
  }

  return outputPath
}

// ─── Layer 3: SHA-256 Hash Rename ───────────────────────

/**
 * Rename all non-.jar files in a directory to their SHA-256 hash.
 *
 * - Files ending in `.jar` keep their original names (required for classpath).
 * - All other files are renamed to `<sha256(relativePath)><ext>`.
 * - Writes a `hash-manifest.json` at the root mapping originalPath → hashedPath.
 * - Non-.jar files are moved to the root of the directory (flat structure).
 */
export async function hashRenameFiles(dirPath: string): Promise<void> {
  const manifest: Record<string, string> = {}
  await readdir(dirPath, { withFileTypes: true })

  // Collect all non-jar files recursively
  const filesToRename: Array<{ fullPath: string; relativePath: string; ext: string }> = []

  async function walk(currentPath: string, relativeBase: string): Promise<void> {
    const items = await readdir(currentPath, { withFileTypes: true })
    for (const item of items) {
      const itemFullPath = join(currentPath, item.name)
      const itemRelativePath = relativeBase ? `${relativeBase}/${item.name}` : item.name

      if (item.isDirectory()) {
        if (item.name === 'mods' || item.name === 'libraries') {
          // Keep .jar subdirectories intact — skip for hash rename
          continue
        }
        await walk(itemFullPath, itemRelativePath)
      } else if (item.isFile()) {
        const ext = extname(item.name).toLowerCase()
        if (ext === '.jar') {
          // Always preserve .jar files
          continue
        }
        filesToRename.push({
          fullPath: itemFullPath,
          relativePath: itemRelativePath,
          ext
        })
      }
    }
  }

  await walk(dirPath, '')

  // Process each non-jar file: hash → move to root with hashed name
  for (const file of filesToRename) {
    const hash = createHash('sha256').update(file.relativePath, 'utf-8').digest('hex')
    const newName = `${hash}${file.ext}`
    const newPath = join(dirPath, newName)

    // Avoid collisions
    if (existsSync(newPath)) {
      // If same hash already exists, skip (they're identical paths)
      await rm(file.fullPath, { force: true })
    } else {
      renameSync(file.fullPath, newPath)
    }

    manifest[file.relativePath] = newName
  }

  // Remove empty subdirectories that were flattened
  const remaining = await readdir(dirPath, { withFileTypes: true })
  for (const entry of remaining) {
    if (entry.isDirectory() && entry.name !== 'mods' && entry.name !== 'libraries') {
      const fullPath = join(dirPath, entry.name)
      try {
        const subItems = await readdir(fullPath)
        if (subItems.length === 0) {
          await rm(fullPath, { recursive: true, force: true })
        }
      } catch {
        // Best-effort
      }
    }
  }

  // Write manifest
  await writeFile(join(dirPath, 'hash-manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8')
}

// ─── Layer 4: Extract with Zip Slip Protection ──────────

/**
 * Extract a decrypted ZIP with Zip Slip protection.
 *
 * Validates that every entry path stays within the destination directory.
 * Rejects the entire ZIP on any violation.
 */
export async function extractModpackZip(
  zipPath: string,
  destDir: string,
  onProgress?: (files: number) => void
): Promise<void> {
  await mkdir(destDir, { recursive: true })

  const zip = new AdmZip(zipPath)
  const entries = zip.getEntries()
  const resolvedDest = resolve(destDir)
  let extractedCount = 0

  for (const entry of entries) {
    const entryName = entry.entryName

    // Zip Slip check: resolve and verify the target path
    const resolvedTarget = resolve(join(destDir, entryName))
    if (!resolvedTarget.startsWith(resolvedDest)) {
      // Clean up partial extract
      await rm(destDir, { recursive: true, force: true })
      throw new AppError(
        ErrorCode.OBFUSCATION_ERROR,
        `Zip Slip detected: entry "${entryName}" escapes target directory`,
        true,
        { entry: entryName, resolvedTarget }
      )
    }

    // Also reject absolute paths
    if (resolve(entryName) === resolve('/', entryName)) {
      await rm(destDir, { recursive: true, force: true })
      throw new AppError(
        ErrorCode.OBFUSCATION_ERROR,
        `Zip Slip detected: entry "${entryName}" uses absolute path`,
        true,
        { entry: entryName }
      )
    }

    if (entry.isDirectory) {
      mkdirSync(resolvedTarget, { recursive: true })
    } else {
      const parentDir = join(resolvedTarget, '..')
      mkdirSync(parentDir, { recursive: true })
      zip.extractEntryTo(entry, destDir, true, true)
    }

    extractedCount++
    if (onProgress && extractedCount % 50 === 0) {
      onProgress(extractedCount)
    }
  }

  if (onProgress) {
    onProgress(extractedCount)
  }
}

// ─── Layer 5: Optional RAM Disk ─────────────────────────

/**
 * Attempt to copy the modpack directory to a RAM disk.
 *
 * On Windows, tries to detect an existing RAM disk mounted at `R:\`.
 * Falls back to the original directory on any failure.
 */
export async function mountRamDisk(
  modpackDir: string,
  _sizeMB: number
): Promise<string> {
  const isWindows = process.platform === 'win32'

  if (!isWindows) {
    // RAM disk only supported on Windows
    return modpackDir
  }

  const ramDiskPath = 'R:\\modpacks'

  try {
    // Check if R:\ exists (ImDisk or similar)
    if (!existsSync('R:\\')) {
      console.log('[ObfuscationService] No RAM disk found at R:\\. Falling back to temp dir.')
      return modpackDir
    }

    await mkdir(ramDiskPath, { recursive: true })
    const destDir = join(ramDiskPath, `modpack-${Date.now()}`)

    // Copy modpack to RAM disk
    await cp(modpackDir, destDir, { recursive: true })

    console.log(`[ObfuscationService] Copied modpack to RAM disk at ${destDir}`)
    return destDir
  } catch (err) {
    console.warn(`[ObfuscationService] RAM disk copy failed: ${err}. Falling back to temp dir.`)
    return modpackDir
  }
}

// ─── Layer 7: Cleanup ───────────────────────────────────

/**
 * Clean up modpack temporary files.
 *
 * Removes the modpack directory and, if applicable, cleans up RAM disk files.
 */
export async function cleanupModpack(
  modpackDir: string,
  isRamDisk: boolean
): Promise<void> {
  try {
    await rm(modpackDir, { recursive: true, force: true })
    console.log(`[ObfuscationService] Cleaned up modpack at ${modpackDir}`)
  } catch (err) {
    console.warn(`[ObfuscationService] Cleanup failed for ${modpackDir}: ${err}`)
  }

  // Clean up RAM disk modpack dir
  if (isRamDisk && process.platform === 'win32') {
    const ramDiskPath = 'R:\\modpacks'
    try {
      if (existsSync(ramDiskPath)) {
        // Remove stale entries older than 1 hour
        const entries = readdirSync(ramDiskPath, { withFileTypes: true })
        const now = Date.now()
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const fullPath = join(ramDiskPath, entry.name)
            try {
              const stats = statSync(fullPath)
              if (now - stats.mtimeMs > 3600_000) {
                rmSync(fullPath, { recursive: true, force: true })
              }
            } catch {
              // Best-effort
            }
          }
        }
      }
    } catch {
      // Best-effort
    }
  }
}

// ─── Pipeline Orchestrator ──────────────────────────────

/**
 * Run the full 7-layer obfuscation pipeline for a modpack.
 *
 * Layers:
 *   1. HTTPS download (handled externally — this function receives the encrypted ZIP)
 *   2. AES-256-GCM decrypt
 *   3. SHA-256 hash rename (non-.jar files only)
 *   4. Extract with Zip Slip protection
 *   5. Optional RAM disk copy
 *   6. Return the prepared directory path
 *   7. Cleanup (separate function)
 *
 * @param modpackId - The modpack identifier (used for temp paths)
 * @param encryptedZipPath - Path to the downloaded encrypted ZIP on disk
 * @param options - Pipeline options
 * @returns The path to the prepared modpack directory
 */
export async function runObfuscationPipeline(
  modpackId: string,
  encryptedZipPath: string,
  options: { useRamDisk: boolean; ramDiskSize: number }
): Promise<{ dir: string; isRamDisk: boolean }> {
  const tempBase = join(tmpdir(), `modpack-${modpackId}-${Date.now()}`)
  const decryptedPath = join(tempBase, 'decrypted.zip')
  const extractDir = join(tempBase, 'extracted')
  join(tempBase, 'hashed') // reserved for future use

  try {
    // Layer 2: Decrypt
    await mkdir(tempBase, { recursive: true })
    console.log(`[ObfuscationService] Layer 2: Decrypting ${encryptedZipPath}`)
    await decryptModpackZip(encryptedZipPath, decryptedPath, modpackId)

    // Layer 4: Extract (done before hash-rename so we can hash on filesystem)
    console.log(`[ObfuscationService] Layer 4: Extracting to ${extractDir}`)
    await extractModpackZip(decryptedPath, extractDir)

    // Remove decrypted ZIP to save space
    await rm(decryptedPath, { force: true })

    // Layer 3: Hash rename non-.jar files
    console.log(`[ObfuscationService] Layer 3: Hash-renaming non-jar files`)
    await hashRenameFiles(extractDir)

    // Layer 5: Optional RAM disk
    let finalDir = extractDir
    let isRamDisk = false

    if (options.useRamDisk) {
      console.log(`[ObfuscationService] Layer 5: Attempting RAM disk copy`)
      const ramDiskDir = await mountRamDisk(extractDir, options.ramDiskSize)
      if (ramDiskDir !== extractDir) {
        finalDir = ramDiskDir
        isRamDisk = true
      }
    }

    console.log(`[ObfuscationService] Pipeline complete. Final dir: ${finalDir}`)
    return { dir: finalDir, isRamDisk }
  } catch (err) {
    // Clean up on failure
    await rm(tempBase, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}
