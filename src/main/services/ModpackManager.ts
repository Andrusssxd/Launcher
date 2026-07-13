import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { rm, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModpackMeta } from '../../shared/types'
import { AppError, ErrorCode } from '../../shared/errors'
import { getConfig } from '../store/configStore'
import { runObfuscationPipeline } from './ObfuscationService'

// ─── Types ──────────────────────────────────────────────

export interface StoredModpack {
  id: string
  name: string
  version: string
  installedAt: number
  dir: string
  manifest: ModpackMeta
  code?: string
  repoOwner?: string
  repoName?: string
}

// ─── Paths ──────────────────────────────────────────────

function getModpacksDir(): string {
  return getConfig('modpacksDir')
}

function getModpackDir(id: string): string {
  return join(getModpacksDir(), id)
}

function getInstallMetaPath(id: string): string {
  return join(getModpackDir(id), '.install-meta.json')
}

// ─── Internal ───────────────────────────────────────────

function readInstallMeta(id: string): StoredModpack | null {
  const metaPath = getInstallMetaPath(id)
  try {
    const raw = readFileSync(metaPath, 'utf-8')
    return JSON.parse(raw) as StoredModpack
  } catch {
    return null
  }
}

function writeInstallMeta(modpack: StoredModpack): void {
  const metaPath = getInstallMetaPath(modpack.id)
  const dir = join(metaPath, '..')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  writeFileSync(metaPath, JSON.stringify(modpack, null, 2), 'utf-8')
}

// ─── Public API ─────────────────────────────────────────

/**
 * List all installed modpacks.
 *
 * Scans the modpacks directory and reads each modpack's install meta.
 * Returns an array of `StoredModpack` objects, sorted by install time (newest first).
 */
export function listModpacks(): StoredModpack[] {
  const modpacksDir = getModpacksDir()

  if (!existsSync(modpacksDir)) {
    return []
  }

  const results: StoredModpack[] = []
  try {
    const entries = readdirSync(modpacksDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue

      const meta = readInstallMeta(entry.name)
      if (meta) {
        results.push(meta)
      }
    }
  } catch {
    // Directory inaccessible
  }

  // Sort newest first
  results.sort((a, b) => b.installedAt - a.installedAt)
  return results
}

/**
 * Get a single installed modpack by ID.
 */
export function getModpack(id: string): StoredModpack | null {
  return readInstallMeta(id)
}

/**
 * Install a modpack from an encrypted ZIP.
 *
 * 1. Runs the obfuscation pipeline (decrypt → extract → hash-rename → optional RAM disk)
 * 2. Reads the modpack.json manifest
 * 3. Registers the modpack in the install registry
 *
 * @param manifest - The modpack metadata from the index
 * @param encryptedZipPath - Path to the downloaded encrypted ZIP
 * @param options - Obfuscation pipeline options
 * @returns The path to the installed modpack directory
 */
export async function installModpack(
  manifest: ModpackMeta,
  encryptedZipPath: string,
  options: { useRamDisk: boolean; ramDiskSize: number }
): Promise<string> {
  const modpackDir = getModpackDir(manifest.id)

  // Check for duplicate — but allow reinstall if the directory is orphaned (no install meta)
  const hasMeta = readInstallMeta(manifest.id) !== null
  if (existsSync(modpackDir) && hasMeta) {
    throw new AppError(
      ErrorCode.OBFUSCATION_ERROR,
      `Modpack "${manifest.id}" is already installed. Delete it first to reinstall.`,
      true,
      { modpackId: manifest.id }
    )
  }

  // Run the obfuscation pipeline
  const { dir: preparedDir } = await runObfuscationPipeline(
    manifest.id,
    encryptedZipPath,
    options
  )

  // Read the modpack.json from the prepared directory
  const manifestJsonPath = join(preparedDir, 'modpack.json')
  let modpackManifest: ModpackMeta
  try {
    const raw = await readFile(manifestJsonPath, 'utf-8')
    modpackManifest = JSON.parse(raw) as ModpackMeta
  } catch {
    await rm(preparedDir, { recursive: true, force: true }).catch(() => {})
    throw new AppError(
      ErrorCode.OBFUSCATION_ERROR,
      'Installed modpack is missing a valid modpack.json',
      false,
      { modpackId: manifest.id, path: manifestJsonPath }
    )
  }

  // Create the permanent modpack directory
  if (!existsSync(modpackDir)) {
    mkdirSync(modpackDir, { recursive: true })
  }

  // Copy prepared content to the permanent directory
  const { cp } = await import('node:fs/promises')
  try {
    const preparedEntries = await readdir(preparedDir)
    for (const entry of preparedEntries) {
      const src = join(preparedDir, entry)
      const dst = join(modpackDir, entry)
      await cp(src, dst, { recursive: true })
    }
  } finally {
    // Clean up the prepared directory
    await rm(preparedDir, { recursive: true, force: true }).catch(() => {})
  }

  // Register the modpack
  const stored: StoredModpack = {
    id: modpackManifest.id,
    name: modpackManifest.name,
    version: modpackManifest.version,
    installedAt: Date.now(),
    dir: modpackDir,
    manifest: modpackManifest
  }

  writeInstallMeta(stored)
  return modpackDir
}

/**
 * Delete an installed modpack.
 *
 * Removes the modpack directory and all its contents.
 * Silently succeeds if the modpack is not installed.
 */
export async function deleteModpack(id: string): Promise<void> {
  const modpackDir = getModpackDir(id)

  if (!existsSync(modpackDir)) {
    throw new AppError(
      ErrorCode.OBFUSCATION_ERROR,
      `Modpack "${id}" is not installed`,
      true,
      { modpackId: id }
    )
  }

  await rm(modpackDir, { recursive: true, force: true })
  console.log(`[ModpackManager] Deleted modpack ${id}`)
}

/**
 * Unlink an installed modpack (remove instance only).
 *
 * Removes the install meta file but keeps the modpack files on disk.
 * The modpack will no longer appear in the launcher list.
 */
export function unlinkModpack(id: string): void {
  const metaPath = getInstallMetaPath(id)
  if (!existsSync(metaPath)) {
    throw new AppError(
      ErrorCode.OBFUSCATION_ERROR,
      `Modpack "${id}" is not installed`,
      true,
      { modpackId: id }
    )
  }

  // Remove only the .install-meta.json, keep the directory and files
  rmSync(metaPath, { force: true })
  console.log(`[ModpackManager] Unlinked modpack ${id} (files kept)`)
}
