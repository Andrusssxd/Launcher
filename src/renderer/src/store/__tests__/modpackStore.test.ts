import { describe, it, expect, beforeEach } from 'vitest'
import { mergeUpdateIntoEntry, useModpackStore } from '../modpackStore'
import type { ModpackEntry, ModpackUpdateInfo } from '../../../../shared/types'

function mockModpack(id: string, overrides?: Partial<ModpackEntry>): ModpackEntry {
  return {
    meta: {
      id,
      name: `Pack ${id}`,
      version: '1.0.0',
      mcVersion: '1.21',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      javaVersion: 21,
      minMemory: 4096,
      assetsDir: 'assets',
      icon: '',
      description: '',
      fileSize: 0,
      sha256: 'abc',
    },
    status: 'not_downloaded',
    installedVersion: null,
    ...overrides,
  }
}

describe('modpackStore', () => {
  beforeEach(() => {
    useModpackStore.setState({
      modpacks: [],
      launchStatus: {},
      availableUpdates: {},
      checkingUpdates: false,
    })
  })

  it('starts with empty modpack list', () => {
    expect(useModpackStore.getState().modpacks).toEqual([])
    expect(useModpackStore.getState().checkingUpdates).toBe(false)
  })

  it('sets modpack list', () => {
    const packs = [mockModpack('a'), mockModpack('b')]
    useModpackStore.getState().setModpacks(packs)

    expect(useModpackStore.getState().modpacks).toHaveLength(2)
    expect(useModpackStore.getState().modpacks[0].meta.id).toBe('a')
  })

  it('updates a single modpack by id', () => {
    useModpackStore.getState().setModpacks([mockModpack('x'), mockModpack('y')])
    useModpackStore.getState().updateModpack('x', { status: 'ready', installedVersion: '2.0.0' })

    const updated = useModpackStore.getState().modpacks.find((m) => m.meta.id === 'x')
    expect(updated?.status).toBe('ready')
    expect(updated?.installedVersion).toBe('2.0.0')

    const untouched = useModpackStore.getState().modpacks.find((m) => m.meta.id === 'y')
    expect(untouched?.status).toBe('not_downloaded')
  })

  it('sets and removes launch status per modpack', () => {
    useModpackStore.getState().setLaunchStatus('pack-1', {
      state: 'obfuscating',
      progress: { layer: 'download', progress: 50, message: 'Fetching...' },
    })

    expect(useModpackStore.getState().launchStatus['pack-1']).toBeDefined()
    expect(useModpackStore.getState().launchStatus['pack-1'].state).toBe('obfuscating')

    useModpackStore.getState().removeLaunchStatus('pack-1')
    expect(useModpackStore.getState().launchStatus['pack-1']).toBeUndefined()
  })

  it('retains obfuscating shape with additive monotonic progress fields (regression guard)', () => {
    useModpackStore.getState().setLaunchStatus('pack-1', {
      state: 'obfuscating',
      progress: {
        layer: 'launch',
        progress: 70,
        message: 'Ensamblando classpath...',
        stage: 'classpath',
        completed: 3,
        total: 3,
      },
    })

    const status = useModpackStore.getState().launchStatus['pack-1']
    expect(status?.state).toBe('obfuscating')
    // Base shape contract — { layer, progress, message } must survive.
    expect(status?.progress?.layer).toBe('launch')
    expect(status?.progress?.progress).toBe(70)
    expect(status?.progress?.message).toBe('Ensamblando classpath...')
    // Additive fields (D5) pass through harmlessly.
    expect(status?.progress?.stage).toBe('classpath')
    expect(status?.progress?.completed).toBe(3)
    expect(status?.progress?.total).toBe(3)
  })

  it('sets available updates as a map keyed by id', () => {
    const updates: ModpackUpdateInfo[] = [
      {
        id: 'pack-a',
        installedVersion: '1.0.0',
        latestVersion: '1.1.0',
        code: 'abcdef',
        repoOwner: 'owner',
        repoName: 'repo',
      },
    ]

    useModpackStore.getState().setAvailableUpdates(updates)

    expect(useModpackStore.getState().availableUpdates['pack-a']).toBeDefined()
    expect(useModpackStore.getState().availableUpdates['pack-a'].latestVersion).toBe('1.1.0')
  })

  it('clears a single update by id', () => {
    useModpackStore.getState().setAvailableUpdates([
      {
        id: 'pack-a',
        installedVersion: '1.0.0',
        latestVersion: '1.1.0',
        code: 'abcdef',
        repoOwner: 'owner',
        repoName: 'repo',
      },
      {
        id: 'pack-b',
        installedVersion: '2.0.0',
        latestVersion: '2.1.0',
        code: 'xyz123',
        repoOwner: 'owner',
        repoName: 'repo',
      },
    ])

    useModpackStore.getState().clearUpdate('pack-a')

    expect(useModpackStore.getState().availableUpdates['pack-a']).toBeUndefined()
    expect(useModpackStore.getState().availableUpdates['pack-b']).toBeDefined()
  })

  it('toggles checking updates flag', () => {
    useModpackStore.getState().setCheckingUpdates(true)
    expect(useModpackStore.getState().checkingUpdates).toBe(true)

    useModpackStore.getState().setCheckingUpdates(false)
    expect(useModpackStore.getState().checkingUpdates).toBe(false)
  })
})

describe('mergeUpdateIntoEntry', () => {
  const update: ModpackUpdateInfo = {
    id: 'pack-a',
    installedVersion: '1.0.0',
    latestVersion: '1.1.0',
    code: 'abcdef',
    repoOwner: 'owner',
    repoName: 'repo',
  }

  it('overrides meta.version with the update latest version and preserves the rest', () => {
    const entry = mockModpack('pack-a', { status: 'ready', installedVersion: '1.0.0' })

    const merged = mergeUpdateIntoEntry(entry, update)

    expect(merged.meta.version).toBe('1.1.0')
    // Non-version fields survive the override on both entry and meta levels.
    expect(merged.meta.id).toBe('pack-a')
    expect(merged.meta.mcVersion).toBe('1.21')
    expect(merged.status).toBe('ready')
    expect(merged.installedVersion).toBe('1.0.0')
  })

  it('returns the entry unchanged when no update is available', () => {
    const entry = mockModpack('pack-a')

    const merged = mergeUpdateIntoEntry(entry, undefined)

    expect(merged).toBe(entry)
    expect(merged.meta.version).toBe('1.0.0')
  })

  it('returns the entry unchanged when the update version equals meta.version (stale store — no bogus ACTUALIZAR)', () => {
    const entry = mockModpack('pack-a', { status: 'ready', installedVersion: '1.1.0' })
    entry.meta = { ...entry.meta, version: '1.1.0' }
    const stale = { ...update, latestVersion: '1.1.0' }

    const merged = mergeUpdateIntoEntry(entry, stale)

    expect(merged).toBe(entry)
    expect(merged.meta.version).toBe('1.1.0')
  })

  it('does not mutate the original entry', () => {
    const entry = mockModpack('pack-a', { status: 'ready' })

    mergeUpdateIntoEntry(entry, update)

    expect(entry.meta.version).toBe('1.0.0')
    expect(entry.status).toBe('ready')
  })
})
