import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isProtectedPath, isSafeMergePath, mergeModpackUpdate } from '../ModpackMerge'

// ─── Real-fs harness (temp dirs, no mocks) ─────────────────
// Merge semantics are filesystem-state assertions: we build extract/dest
// trees on disk, run the merge, and read the resulting tree back.

const roots: string[] = []

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'modpack-merge-'))
  roots.push(root)
  return root
}

function writeTree(root: string, tree: Record<string, string>): void {
  for (const [rel, content] of Object.entries(tree)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf-8')
  }
}

function readTree(root: string): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, prefix + entry.name + '/')
      else if (entry.isFile()) result[prefix + entry.name] = readFileSync(abs, 'utf-8')
    }
  }
  walk(root, '')
  return result
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

// ─── isProtectedPath table ─────────────────────────────────

describe('isProtectedPath', () => {
  it('protects top-level dirs recursively', () => {
    expect(isProtectedPath('worlds')).toBe(true)
    expect(isProtectedPath('worlds/a/level.dat')).toBe(true)
    expect(isProtectedPath('worlds/a/b/c/level.dat')).toBe(true)
    expect(isProtectedPath('saves/x')).toBe(true)
    expect(isProtectedPath('logs/latest.log')).toBe(true)
    expect(isProtectedPath('screenshots/2026.png')).toBe(true)
  })

  it('protects config/ and CustomSkinLoader/ dirs', () => {
    expect(isProtectedPath('config/options.txt')).toBe(true)
    expect(isProtectedPath('config/foo/bar.json')).toBe(true)
    expect(isProtectedPath('CustomSkinLoader/skins/Player.png')).toBe(true)
    expect(isProtectedPath('CustomSkinLoader/LocalSkin/skins/Player.png')).toBe(true)
  })

  it('protects exact top-level files case-insensitively', () => {
    expect(isProtectedPath('options.txt')).toBe(true)
    expect(isProtectedPath('servers.dat')).toBe(true)
    expect(isProtectedPath('OPTIONS.TXT')).toBe(true)
    expect(isProtectedPath('Servers.Dat')).toBe(true)
  })

  it('is case-insensitive for directory names too', () => {
    expect(isProtectedPath('WORLDS/a/level.dat')).toBe(true)
    expect(isProtectedPath('Config/a.json')).toBe(true)
    expect(isProtectedPath('CUSTOMSKINLOADER/x.png')).toBe(true)
  })

  it('does not protect non-allowlist paths', () => {
    expect(isProtectedPath('somefile')).toBe(false)
    expect(isProtectedPath('mods/a.jar')).toBe(false)
    expect(isProtectedPath('launcher.properties')).toBe(false)
    expect(isProtectedPath('config.yml')).toBe(false) // file, not the config/ dir
    expect(isProtectedPath('options.txt.bak')).toBe(false) // exact-file match only
    expect(isProtectedPath('sub/options.txt')).toBe(false) // exact files only at top level
    expect(isProtectedPath('worlds2/x')).toBe(false) // no prefix collision
    expect(isProtectedPath('mods/config/x.txt')).toBe(false) // protected dir only at top level
  })

  it('accepts a custom allowlist override', () => {
    const allowlist = { dirs: ['datapacks'], files: ['server.properties'] }
    expect(isProtectedPath('datapacks/a/b.json', allowlist)).toBe(true)
    expect(isProtectedPath('server.properties', allowlist)).toBe(true)
    expect(isProtectedPath('worlds/x', allowlist)).toBe(false)
  })
})

// ─── isSafeMergePath (zip-slip guard) ──────────────────────

describe('isSafeMergePath', () => {
  it('rejects traversal and absolute paths', () => {
    expect(isSafeMergePath('../evil.txt')).toBe(false)
    expect(isSafeMergePath('a/../../evil.txt')).toBe(false)
    expect(isSafeMergePath('..\\evil.txt')).toBe(false)
    expect(isSafeMergePath('/abs/evil.txt')).toBe(false)
    expect(isSafeMergePath('C:\\evil.txt')).toBe(false)
    expect(isSafeMergePath('C:/evil.txt')).toBe(false)
  })

  it('rejects empty and dot segments', () => {
    expect(isSafeMergePath('')).toBe(false)
    expect(isSafeMergePath('a//b.txt')).toBe(false)
    expect(isSafeMergePath('a/./b.txt')).toBe(false)
  })

  it('accepts clean relative paths', () => {
    expect(isSafeMergePath('mods/a.jar')).toBe(true)
    expect(isSafeMergePath('config/a.json')).toBe(true)
    expect(isSafeMergePath('worlds/a/level.dat')).toBe(true)
    expect(isSafeMergePath('a/b/c.txt')).toBe(true)
  })
})

// ─── mergeModpackUpdate (real fs) ──────────────────────────

describe('mergeModpackUpdate', () => {
  it('keeps zip-absent local files and never deletes anything in destDir', async () => {
    const root = makeRoot()
    const extract = join(root, 'extract')
    const dest = join(root, 'dest')
    const backup = join(root, 'backup')
    writeTree(extract, {
      'mods/a.jar': 'NEW_JAR',
      'config/new.json': '{"v":2}',
      'newfile.txt': 'hello',
    })
    writeTree(dest, {
      'mods/a.jar': 'OLD_JAR',
      'mods/user.jar': 'USER',
      'readme.txt': 'README',
      'extra-dir/x.txt': 'X',
      'worlds/level.dat': 'WORLD',
    })

    const result = await mergeModpackUpdate(extract, dest, backup)

    expect([...result.touched].sort()).toEqual(['config/new.json', 'mods/a.jar', 'newfile.txt'])
    expect([...result.protectedSkipped].sort()).toEqual(['config/new.json'])
    const tree = readTree(dest)
    expect(tree['mods/a.jar']).toBe('NEW_JAR') // zip-present replaced
    expect(tree['mods/user.jar']).toBe('USER') // zip-absent kept
    expect(tree['readme.txt']).toBe('README') // zip-absent kept
    expect(tree['extra-dir/x.txt']).toBe('X') // zip-absent kept (nested)
    expect(tree['worlds/level.dat']).toBe('WORLD') // protected + zip-absent → untouched
    expect(tree['config/new.json']).toBe('{"v":2}') // protected + zip-present → created
    expect(tree['newfile.txt']).toBe('hello')
  })

  it('replaces zip-present files even inside protected paths (REPLACE-WHEN-PRESENT)', async () => {
    const root = makeRoot()
    const extract = join(root, 'extract')
    const dest = join(root, 'dest')
    const backup = join(root, 'backup')
    writeTree(extract, {
      'config/a.json': 'NEW_CONFIG',
      'worlds/a/level.dat': 'NEW_WORLD',
    })
    writeTree(dest, {
      'config/a.json': 'OLD_CONFIG',
      'worlds/a/level.dat': 'OLD_WORLD',
    })

    const result = await mergeModpackUpdate(extract, dest, backup)

    expect(readFileSync(join(dest, 'config/a.json'), 'utf-8')).toBe('NEW_CONFIG')
    expect(readFileSync(join(dest, 'worlds/a/level.dat'), 'utf-8')).toBe('NEW_WORLD')
    expect([...result.touched].sort()).toEqual(['config/a.json', 'worlds/a/level.dat'])
    expect([...result.protectedSkipped].sort()).toEqual(['config/a.json', 'worlds/a/level.dat'])
    // protected paths are replaced WITHOUT backup (worlds/ can be GBs — never copied)
    expect(existsSync(join(backup, 'replaced'))).toBe(false)
  })

  it('backs up overwritten non-protected files to backupDir/replaced before replacing', async () => {
    const root = makeRoot()
    const extract = join(root, 'extract')
    const dest = join(root, 'dest')
    const backup = join(root, 'backup')
    writeTree(extract, { 'mods/a.jar': 'NEW_JAR' })
    writeTree(dest, { 'mods/a.jar': 'OLD_JAR' })

    await mergeModpackUpdate(extract, dest, backup)

    expect(readFileSync(join(dest, 'mods/a.jar'), 'utf-8')).toBe('NEW_JAR')
    expect(readFileSync(join(backup, 'replaced', 'mods/a.jar'), 'utf-8')).toBe('OLD_JAR')
  })

  it('never writes outside destDir when the extract holds a hostile junction/symlink (zip-slip)', async () => {
    const root = makeRoot()
    const extract = join(root, 'extract')
    const dest = join(root, 'dest')
    const backup = join(root, 'backup')
    const outside = join(root, 'outside')
    writeTree(extract, { 'normal.txt': 'OK' })
    writeTree(outside, { 'evil.txt': 'HOSTILE' })
    symlinkSync(outside, join(extract, 'evil'), process.platform === 'win32' ? 'junction' : 'dir')

    const result = await mergeModpackUpdate(extract, dest, backup)

    expect(result.touched).toEqual(['normal.txt'])
    expect(readFileSync(join(dest, 'normal.txt'), 'utf-8')).toBe('OK')
    // hostile content never landed in destDir and the outside file is untouched
    expect(readdirSync(dest).sort()).toEqual(['normal.txt'])
    expect(readFileSync(join(outside, 'evil.txt'), 'utf-8')).toBe('HOSTILE')
  })

  it('merges nothing when the extract is empty', async () => {
    const root = makeRoot()
    const extract = join(root, 'extract')
    const dest = join(root, 'dest')
    const backup = join(root, 'backup')
    mkdirSync(extract, { recursive: true })
    writeTree(dest, { 'keep.txt': 'KEEP' })

    const result = await mergeModpackUpdate(extract, dest, backup)

    expect(result.touched).toEqual([])
    expect(result.protectedSkipped).toEqual([])
    expect(readTree(dest)).toEqual({ 'keep.txt': 'KEEP' })
  })
})
