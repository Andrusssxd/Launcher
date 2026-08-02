import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoisted mocks for vi.mock factories ─────────────────────────────
const fsMocks = vi.hoisted(() => ({
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  existsSync: vi.fn(),
  mkdirSync: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) =>
      name === 'appData'
        ? 'C:\\Users\\test\\AppData\\Roaming'
        : 'C:\\Users\\test\\AppData\\Roaming\\optolauncher'
    )
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: vi.fn(),
    decryptString: vi.fn()
  }
}))

// configStore uses fs.readFileSync/writeFileSync/existsSync/mkdirSync only.
vi.mock('node:fs', () => ({
  readFileSync: fsMocks.readFileSync,
  writeFileSync: fsMocks.writeFileSync,
  existsSync: fsMocks.existsSync,
  mkdirSync: fsMocks.mkdirSync
}))

type ConfigStore = typeof import('../configStore')

/** Fresh module state per test: configStore caches `cachedData` module-wide. */
async function loadStore(): Promise<ConfigStore> {
  vi.resetModules()
  return await import('../configStore')
}

describe('configStore — consoleEnabled (F4, CL-1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Default: no config file exists → readStore falls into the "start fresh" branch.
    fsMocks.readFileSync.mockImplementation(() => {
      throw new Error('ENOENT: no such file')
    })
  })

  it('fresh launch with no config file defaults consoleEnabled to true', async () => {
    const store = await loadStore()

    expect(store.getAllConfig().consoleEnabled).toBe(true)
  })

  it('existing config file without consoleEnabled gets the true default via zod', async () => {
    fsMocks.readFileSync.mockReturnValue(
      JSON.stringify({ settings: { memory: 4096 }, tokens: {}, pendingModpacks: [] })
    )

    const store = await loadStore()

    expect(store.getConfig('consoleEnabled')).toBe(true)
  })

  it('toggle round-trip: setConfig(false) is persisted and survives a restart', async () => {
    const store = await loadStore()
    store.setConfig('consoleEnabled', false)

    // The value must be written to disk (proves real persistence, not just cache).
    const lastWrite = fsMocks.writeFileSync.mock.calls.at(-1)
    expect(lastWrite).toBeDefined()
    const persisted = JSON.parse(String(lastWrite?.[1] ?? '{}')) as {
      settings: Record<string, unknown>
    }
    expect(persisted.settings.consoleEnabled).toBe(false)

    // Simulate a restart: fresh module state, file now contains the written payload.
    fsMocks.readFileSync.mockReturnValue(String(lastWrite?.[1]))
    const reloaded = await loadStore()
    expect(reloaded.getConfig('consoleEnabled')).toBe(false)
  })
})
