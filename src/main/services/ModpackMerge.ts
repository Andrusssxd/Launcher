import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

// ─── Policy ─────────────────────────────────────────────────
// REPLACE-WHEN-PRESENT: the protected-path allowlist is NEVER-DELETE protection,
// NOT overwrite-protection. Files present in the new pack replace local copies
// (including inside protected paths); files absent from the pack are kept; the
// merge NEVER deletes anything in destDir.

// ─── Types ──────────────────────────────────────────────────

export interface ProtectedAllowlist {
  dirs: readonly string[]
  files: readonly string[]
}

export const DEFAULT_PROTECTED_PATHS: ProtectedAllowlist = {
  dirs: ['worlds', 'saves', 'logs', 'screenshots', 'config', 'customskinloader'],
  files: ['options.txt', 'servers.dat']
}

export interface MergeResult {
  touched: string[]
  protectedSkipped: string[]
}

// ─── Protected-path matching ────────────────────────────────

/**
 * Case-insensitive protected-path matching (Windows NTFS). `relPath` uses '/'
 * separators. Top-level allowlist dirs are protected recursively; exact-named
 * allowlist files are protected only at the top level.
 */
export function isProtectedPath(
  relPath: string,
  allowlist: ProtectedAllowlist = DEFAULT_PROTECTED_PATHS
): boolean {
  const first = relPath.split('/')[0].toLowerCase()
  if (allowlist.dirs.includes(first)) return true
  if (relPath.indexOf('/') === -1 && allowlist.files.includes(first)) return true
  return false
}

/**
 * Zip-slip guard: a merge rel must stay inside destDir. Rejects absolute paths,
 * drive-relative paths, and '.', '..' or empty segments. Backslashes are
 * normalized (Windows-authored zips) before the checks.
 */
export function isSafeMergePath(rel: string): boolean {
  const normalized = rel.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false
  if (normalized.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false
  }
  return true
}

// ─── Merge ──────────────────────────────────────────────────

/** Collect rel paths ('/' separated) of every regular file under `dir`. */
async function collectRelFiles(dir: string, prefix: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    // Never follow symlinks/junctions out of the extract tree (zip-slip defense)
    if (entry.isSymbolicLink()) continue
    const rel = prefix + entry.name
    if (entry.isDirectory()) {
      await collectRelFiles(join(dir, entry.name), rel + '/', out)
    } else if (entry.isFile()) {
      out.push(rel)
    }
  }
}

/**
 * Merge a freshly extracted modpack over an existing instance, non-destructively.
 *
 * - Walks every file in `extractDir` and copies it onto `destDir` (replace-when-present).
 * - Files absent from the extract are left untouched — nothing in destDir is ever deleted.
 * - Protected paths are replaced like any other file but are never backed up
 *   (worlds/ can be gigabytes — D4: never copied for rollback).
 * - Existing non-protected targets are copied to `backupDir/replaced/<rel>` before
 *   being overwritten, so a failed update can restore them.
 *
 * @param extractDir - fresh pack extract (source of truth for what ships)
 * @param destDir - live instance dir (protected paths + user data live here)
 * @param backupDir - rollback staging for overwritten non-protected files
 * @returns `touched` (every rel written) and `protectedSkipped` (protected rels
 *   replaced without backup — rollback cannot restore their previous content)
 */
export async function mergeModpackUpdate(
  extractDir: string,
  destDir: string,
  backupDir: string
): Promise<MergeResult> {
  const rels: string[] = []
  await collectRelFiles(extractDir, '', rels)

  const touched: string[] = []
  const protectedSkipped: string[] = []

  for (const rel of rels) {
    if (!isSafeMergePath(rel)) {
      console.warn(`[ModpackMerge] Skipping unsafe entry "${rel}"`)
      continue
    }
    const source = join(extractDir, rel)
    const target = join(destDir, rel)

    if (isProtectedPath(rel)) {
      protectedSkipped.push(rel)
    } else if (existsSync(target)) {
      const backupTarget = join(backupDir, 'replaced', rel)
      await mkdir(dirname(backupTarget), { recursive: true })
      await copyFile(target, backupTarget)
    }

    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
    touched.push(rel)
  }

  return { touched, protectedSkipped }
}
