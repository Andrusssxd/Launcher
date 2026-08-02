// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ModpackAddDialog } from '../ModpackAddDialog'

describe('ModpackAddDialog (java version selector)', () => {
  const installMock = vi.fn().mockResolvedValue('pack-id')

  beforeEach(() => {
    installMock.mockClear()
    ;(window as any).api = {
      modpack: {
        install: installMock,
        list: vi.fn().mockResolvedValue([]),
      },
    }
  })

  it('defaults the Java version selector to 21', () => {
    render(<ModpackAddDialog onClose={vi.fn()} />)

    const select = screen.getByRole('combobox') as HTMLSelectElement
    expect(select.value).toBe('21')
  })

  it('offers Java 8, 11, 16, 17, 21 and 25', () => {
    render(<ModpackAddDialog onClose={vi.fn()} />)

    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Java 8', 'Java 11', 'Java 16', 'Java 17', 'Java 21', 'Java 25'])
  })

  it('submits the selected Java version (Java 8 → javaVersion 8)', async () => {
    render(<ModpackAddDialog onClose={vi.fn()} />)

    fireEvent.change(screen.getByPlaceholderText('Ej: Mi Super Pack'), {
      target: { value: 'Pack 1.8' },
    })
    fireEvent.change(screen.getByPlaceholderText('Ej: 1.21'), {
      target: { value: '1.8' },
    })
    fireEvent.change(screen.getByPlaceholderText('https://ejemplo.com/pack.zip.enc'), {
      target: { value: 'https://ejemplo.com/pack.zip.enc' },
    })
    fireEvent.change(screen.getByPlaceholderText('64 caracteres hexadecimales'), {
      target: { value: 'abc123' },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '8' } })

    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }))

    await waitFor(() => {
      expect(installMock).toHaveBeenCalledWith(
        expect.objectContaining({ javaVersion: 8, mcVersion: '1.8' })
      )
    })
  })

  it('still requires all text fields before submitting', async () => {
    render(<ModpackAddDialog onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }))

    await waitFor(() => {
      expect(installMock).not.toHaveBeenCalled()
    })
    expect(screen.getByText('Todos los campos son obligatorios.')).toBeTruthy()
  })
})
