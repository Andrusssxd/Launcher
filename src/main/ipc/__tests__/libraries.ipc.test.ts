import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoisted mock variables ─────────────────────────────
const mockHandle = vi.hoisted(() => vi.fn())

// Mock electron's ipcMain
vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => 'C:\\Users\\test\\AppData\\Roaming\\optolauncher') },
  ipcMain: { handle: mockHandle },
}))

// Mock LibraryVerifier
vi.mock('../../services/LibraryVerifier', () => ({
  verifyLibraries: vi.fn(),
}))

import { registerLibrariesIpc, setLaunchContext } from '../libraries.ipc'
import { verifyLibraries } from '../../services/LibraryVerifier'

const mockVerifyLibraries = vi.mocked(verifyLibraries)

describe('libraries IPC handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHandle.mockReset()
  })

  it('registers the LIBRARIES_VERIFY handler via ipcMain.handle', () => {
    registerLibrariesIpc()

    expect(mockHandle).toHaveBeenCalledTimes(1)
    expect(mockHandle.mock.calls[0][0]).toBe('libraries:verify')
  })

  it('rejects with LAUNCH_IN_PROGRESS when launch is active', async () => {
    registerLibrariesIpc()
    const handler = mockHandle.mock.calls[0][1]

    setLaunchContext('1.21', true) // active launch

    await expect(handler()).rejects.toThrow('LAUNCH_IN_PROGRESS')
  })

  it('invokes verifyLibraries when no launch is active', async () => {
    registerLibrariesIpc()
    const handler = mockHandle.mock.calls[0][1]

    setLaunchContext('1.21', false)
    mockVerifyLibraries.mockResolvedValue({ verified: 100, redownloaded: 2, failed: 0 })

    const result = await handler()

    // verifyLibraries(mcVersion, modpackDir, onLog) — modpackDir is undefined when not set
    expect(mockVerifyLibraries).toHaveBeenCalledWith('1.21', undefined, expect.any(Function))
    expect(result).toEqual({ verified: 100, redownloaded: 2, failed: 0 })
  })

  it('passes modpackDir to verifyLibraries when set in launch context', async () => {
    registerLibrariesIpc()
    const handler = mockHandle.mock.calls[0][1]

    setLaunchContext('1.21', false, 'C:\\modpacks\\test-pack')
    mockVerifyLibraries.mockResolvedValue({ verified: 100, redownloaded: 2, failed: 0 })

    const result = await handler()

    expect(mockVerifyLibraries).toHaveBeenCalledWith('1.21', 'C:\\modpacks\\test-pack', expect.any(Function))
    expect(result).toEqual({ verified: 100, redownloaded: 2, failed: 0 })
  })

  it('returns zero result when no modpack has been set', async () => {
    registerLibrariesIpc()
    const handler = mockHandle.mock.calls[0][1]

    setLaunchContext(null, false)

    const result = await handler()

    expect(result).toEqual({ verified: 0, redownloaded: 0, failed: 0 })
    expect(mockVerifyLibraries).not.toHaveBeenCalled()
  })
})
