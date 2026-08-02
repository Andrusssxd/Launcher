import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoisted mock variables ─────────────────────────────
const mockHandle = vi.hoisted(() => vi.fn())
const mockResolve = vi.hoisted(() => vi.fn())
const mockClearSkinCache = vi.hoisted(() => vi.fn())

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  ipcMain: { handle: mockHandle },
  dialog: { showOpenDialog: vi.fn() },
  app: { getPath: () => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher' },
}))

vi.mock('../../services/SkinService', () => ({
  resolve: mockResolve,
  clearSkinCache: mockClearSkinCache,
}))

// ─── Module under test ──────────────────────────────────
import { registerSkinIpc } from '../skin.ipc'
import { SKIN_ELYBY_RESOLVE, SKIN_ELYBY_CLEAR_CACHE, SKIN_SELECT_FILE } from '../../../shared/ipcChannels'

function handlerFor(channel: string): (event: unknown, ...args: unknown[]) => unknown {
  const call = mockHandle.mock.calls.find(([ch]) => ch === channel)
  expect(call).toBeTruthy()
  return call![1] as (event: unknown, ...args: unknown[]) => unknown
}

describe('skin IPC — Ely.by channels (slice 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers skin:elyby-resolve and delegates to SkinService.resolve with the username', async () => {
    mockResolve.mockResolvedValue({
      status: 'ok',
      username: 'PlayerX',
      model: 'slim',
      skinUrl: 'https://skinsystem.ely.by/skins/playerx.png',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/playerx',
      cachePath: 'C:\\Users\\test\\AppData\\Roaming\\optolauncher\\skins\\playerx\\skin.png',
    })

    registerSkinIpc()
    const result = await handlerFor(SKIN_ELYBY_RESOLVE)(undefined, { username: 'PlayerX' })

    expect(mockResolve).toHaveBeenCalledWith('PlayerX')
    expect(result).toMatchObject({ status: 'ok', username: 'PlayerX', model: 'slim' })
  })

  it('passes through not_found and error resolution results untouched', async () => {
    mockResolve.mockResolvedValue({
      status: 'not_found',
      username: 'Ghost',
      model: 'wide',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/ghost',
    })

    registerSkinIpc()
    const result = await handlerFor(SKIN_ELYBY_RESOLVE)(undefined, { username: 'Ghost' })

    expect(result).toEqual({
      status: 'not_found',
      username: 'Ghost',
      model: 'wide',
      capeUrl: null,
      headUrl: 'https://mc-heads.net/avatar/ghost',
    })
  })

  it('registers skin:elyby-clear-cache and delegates to clearSkinCache', async () => {
    registerSkinIpc()
    const result = await handlerFor(SKIN_ELYBY_CLEAR_CACHE)(undefined)

    expect(mockClearSkinCache).toHaveBeenCalled()
    expect(result).toBeUndefined()
  })

  it('keeps the local PNG file-select channel registered', () => {
    registerSkinIpc()
    expect(mockHandle).toHaveBeenCalledWith(SKIN_SELECT_FILE, expect.any(Function))
  })
})
