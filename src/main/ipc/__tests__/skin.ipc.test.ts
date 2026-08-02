import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoisted mock variables ─────────────────────────────
const mockHandle = vi.hoisted(() => vi.fn())
const mockReadFile = vi.hoisted(() => vi.fn())
const mockShowOpenDialog = vi.hoisted(() => vi.fn())

// ─── Mocks ──────────────────────────────────────────────
vi.mock('electron', () => ({
  ipcMain: { handle: mockHandle },
  dialog: { showOpenDialog: mockShowOpenDialog },
  app: { getPath: () => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher' },
}))

vi.mock('fs/promises', () => ({
  readFile: mockReadFile,
}))

// ─── Module under test ──────────────────────────────────
import { registerSkinIpc } from '../skin.ipc'
import { SKIN_SELECT_FILE, SKIN_READ_BASE64 } from '../../../shared/ipcChannels'

function handlerFor(channel: string): (event: unknown, ...args: unknown[]) => unknown {
  const call = mockHandle.mock.calls.find(([ch]) => ch === channel)
  expect(call).toBeTruthy()
  return call![1] as (event: unknown, ...args: unknown[]) => unknown
}

describe('skin IPC — local PNG channels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers skin:select-file and returns the picked path, or null when canceled', async () => {
    mockShowOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\skins\\mine.png'] })
    registerSkinIpc()
    const picked = await handlerFor(SKIN_SELECT_FILE)(undefined)
    expect(picked).toBe('C:\\skins\\mine.png')
    expect(mockShowOpenDialog).toHaveBeenCalledWith({
      properties: ['openFile'],
      filters: [{ name: 'Skin PNG', extensions: ['png'] }],
    })

    mockShowOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    const canceled = await handlerFor(SKIN_SELECT_FILE)(undefined)
    expect(canceled).toBeNull()
  })

  it('registers skin:read-base64 and returns a data URL for the file', async () => {
    mockReadFile.mockResolvedValueOnce(Buffer.from('png-bytes'))
    registerSkinIpc()
    const dataUrl = await handlerFor(SKIN_READ_BASE64)(undefined, 'C:\\skins\\mine.png')
    expect(mockReadFile).toHaveBeenCalledWith('C:\\skins\\mine.png')
    expect(dataUrl).toBe('data:image/png;base64,cG5nLWJ5dGVz')
  })
})
