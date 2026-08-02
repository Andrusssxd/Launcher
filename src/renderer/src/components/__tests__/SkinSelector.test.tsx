// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SkinSelector } from '../SkinSelector'
import type { AppSettings } from '../../../../shared/types'

// ─── skinview3d mock (component uses dynamic import('skinview3d')) ──
const skinview3dMocks = vi.hoisted(() => {
  const instances: Array<{
    options: Record<string, unknown>
    playerObject: { backEquipment: string | null }
    autoRotate: boolean
    dispose: ReturnType<typeof vi.fn>
  }> = []
  class MockSkinViewer {
    options: Record<string, unknown>
    playerObject = { backEquipment: 'cape' as string | null }
    autoRotate = false
    dispose = vi.fn()
    constructor(options: Record<string, unknown>) {
      this.options = options
      instances.push(this)
    }
  }
  return { instances, MockSkinViewer }
})

vi.mock('skinview3d', () => ({ SkinViewer: skinview3dMocks.MockSkinViewer }))

function makeSettings(overrides?: Partial<AppSettings>): AppSettings {
  return {
    javaPath: null,
    detectedJavaPath: null,
    gameDir: 'C:\\games',
    memory: 4096,
    jvmArgs: [],
    offlineUsername: 'Player',
    theme: 'dark',
    modpacksDir: 'C:\\mods',
    useRamDisk: false,
    ramDiskSize: 2048,
    autoCleanup: true,
    consoleEnabled: true,
    lastModpackId: null,
    skippedUpdateVersion: null,
    creatorUsername: '',
    skinPath: null,
    skinModel: 'wide',
    capePath: null,
    githubRepoOwner: 'owner',
    githubRepoName: 'repo',
    ...overrides
  }
}

describe('SkinSelector (slice 3 — local skin + cape + 3D preview)', () => {
  const mockSelectFile = vi.fn()
  const mockReadBase64 = vi.fn()

  beforeEach(() => {
    skinview3dMocks.instances.length = 0
    mockSelectFile.mockReset()
    mockReadBase64.mockReset()
    ;(window as any).api = {
      skin: { selectFile: mockSelectFile, readBase64: mockReadBase64 }
    }
  })

  function lastViewer(): (typeof skinview3dMocks.instances)[number] {
    return skinview3dMocks.instances[skinview3dMocks.instances.length - 1]
  }

  function renderSelector(
    onSave = vi.fn().mockResolvedValue(undefined),
    overrides?: Partial<AppSettings>
  ) {
    const utils = render(
      <SkinSelector settings={makeSettings(overrides)} onSave={onSave} onClose={vi.fn()} />
    )
    return { ...utils, onSave }
  }

  it('renders the modal with the local PNG controls (existing flow)', () => {
    renderSelector()
    expect(screen.getByText('Selector de Skin')).toBeTruthy()
    expect(screen.getByText('Seleccionar PNG')).toBeTruthy()
    expect(screen.getByText('Guardar')).toBeTruthy()
  })

  it('keeps the local PNG flow: pick a skin and save skinPath + skinModel', async () => {
    mockSelectFile.mockResolvedValue('C:\\skins\\my.png')
    mockReadBase64.mockResolvedValue('data:image/png;base64,c2tpbg==')
    const { onSave } = renderSelector()

    fireEvent.click(screen.getByText('Seleccionar PNG'))
    expect(mockSelectFile).toHaveBeenCalled()
    await waitFor(() => {
      expect(mockReadBase64).toHaveBeenCalledWith('C:\\skins\\my.png')
    })

    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ skinPath: 'C:\\skins\\my.png', skinModel: 'wide' })
      )
    })
  })

  it('picks a local cape PNG and persists capePath on save', async () => {
    mockSelectFile.mockResolvedValue('C:\\capes\\my.png')
    mockReadBase64.mockResolvedValue('data:image/png;base64,Y2FwZQ==')
    const { onSave } = renderSelector()

    fireEvent.click(screen.getByText('Seleccionar Capa'))
    expect(mockSelectFile).toHaveBeenCalled()
    await waitFor(() => {
      expect(mockReadBase64).toHaveBeenCalledWith('C:\\capes\\my.png')
    })

    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ capePath: 'C:\\capes\\my.png' })
      )
    })
  })

  it('loads a saved cape preview from settings.capePath on mount and shows the toggle', async () => {
    mockReadBase64.mockResolvedValue('data:image/png;base64,Y2FwZQ==')
    renderSelector(undefined, { capePath: 'C:\\capes\\saved.png' })

    await waitFor(() => {
      expect(mockReadBase64).toHaveBeenCalledWith('C:\\capes\\saved.png')
    })
    expect(await screen.findByRole('checkbox')).toBeTruthy()
  })

  it('hides the cape toggle when no cape is loaded', () => {
    renderSelector()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('creates a 3D rotating preview via skinview3d with skin and cape', async () => {
    mockSelectFile
      .mockResolvedValueOnce('C:\\skins\\my.png')
      .mockResolvedValueOnce('C:\\capes\\my.png')
    mockReadBase64.mockImplementation(async (p: string) =>
      p.includes('skins') ? 'data:image/png;base64,c2tpbg==' : 'data:image/png;base64,Y2FwZQ=='
    )
    renderSelector()

    fireEvent.click(screen.getByText('Seleccionar PNG'))
    fireEvent.click(screen.getByText('Seleccionar Capa'))

    await waitFor(() => {
      const viewer = lastViewer()
      expect(viewer).toBeTruthy()
      expect(viewer.options.skin).toBe('data:image/png;base64,c2tpbg==')
      expect(viewer.options.cape).toBe('data:image/png;base64,Y2FwZQ==')
      expect(viewer.autoRotate).toBe(true)
    })
  })

  it('cape toggle hides and shows the cape in the 3D preview (backEquipment)', async () => {
    mockSelectFile
      .mockResolvedValueOnce('C:\\skins\\my.png')
      .mockResolvedValueOnce('C:\\capes\\my.png')
    mockReadBase64.mockImplementation(async (p: string) =>
      p.includes('skins') ? 'data:image/png;base64,c2tpbg==' : 'data:image/png;base64,Y2FwZQ=='
    )
    renderSelector()

    fireEvent.click(screen.getByText('Seleccionar PNG'))
    fireEvent.click(screen.getByText('Seleccionar Capa'))

    const toggle = await screen.findByRole('checkbox')
    const viewer = lastViewer()
    expect(viewer.playerObject.backEquipment).toBe('cape')
    expect((toggle as HTMLInputElement).checked).toBe(true)

    fireEvent.click(toggle)
    expect(viewer.playerObject.backEquipment).toBeNull()
    expect((toggle as HTMLInputElement).checked).toBe(false)

    fireEvent.click(toggle)
    expect(viewer.playerObject.backEquipment).toBe('cape')
    expect((toggle as HTMLInputElement).checked).toBe(true)
  })

  it('disposes the 3D viewer when the modal unmounts', async () => {
    mockReadBase64.mockResolvedValue('data:image/png;base64,c2tpbg==')
    const { unmount } = renderSelector(undefined, { skinPath: 'C:\\skins\\saved.png' })

    await waitFor(() => {
      expect(skinview3dMocks.instances.length).toBeGreaterThan(0)
    })
    const viewer = lastViewer()
    unmount()
    expect(viewer.dispose).toHaveBeenCalled()
  })

  // ─── SKIN-MODEL-2: preview model from skinModel ────────────────

  it('passes model "slim" to the 3D preview when skinModel=slim (Alex arms)', async () => {
    mockReadBase64.mockResolvedValue('data:image/png;base64,c2tpbg==')
    renderSelector(undefined, { skinPath: 'C:\\skins\\saved.png', skinModel: 'slim' })

    await waitFor(() => {
      const viewer = lastViewer()
      expect(viewer).toBeTruthy()
      expect(viewer.options.model).toBe('slim')
    })
  })

  it('passes model "default" to the 3D preview when skinModel=wide (never auto-detect)', async () => {
    mockReadBase64.mockResolvedValue('data:image/png;base64,c2tpbg==')
    renderSelector(undefined, { skinPath: 'C:\\skins\\saved.png', skinModel: 'wide' })

    await waitFor(() => {
      const viewer = lastViewer()
      expect(viewer).toBeTruthy()
      expect(viewer.options.model).toBe('default')
    })
  })
})
