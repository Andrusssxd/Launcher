// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { JavaWarningDialog } from '../JavaWarningDialog'
import type { JavaWarningDialogResult } from '../../../../shared/types'

describe('JavaWarningDialog (task 5.6)', () => {
  const defaultSource: JavaWarningDialogResult['source'] = {
    requiredVersion: 21,
    foundVersion: 17,
    vendor: 'Eclipse Adoptium',
    detectionSource: 'well-known',
    path: 'C:\\Java\\jdk-17\\bin\\java.exe',
  }

  beforeEach(() => {
    // Set up window.api mock directly on the jsdom window
    const mockJava = {
      detect: vi.fn(),
      selectJavaPath: vi.fn().mockResolvedValue(null),
      clearJavaCache: vi.fn(),
      rescanJava: vi.fn(),
      onShowWarning: vi.fn(() => vi.fn()),
      respondWarning: vi.fn(),
    }
    ;(window as any).api = { java: mockJava }
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('renders the dialog with correct Java details (task 5.5)', () => {
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Java Version Mismatch')).toBeTruthy()
    expect(screen.getByText(/Required/)).toBeTruthy()
    expect(screen.getByText(/Java 21/)).toBeTruthy()
    expect(screen.getByText(/Java 17/)).toBeTruthy()
    expect(screen.getByText(/Eclipse Adoptium/)).toBeTruthy()
    expect(screen.getByText(/well-known/)).toBeTruthy()
    expect(screen.getByText(/C:\\Java\\jdk-17\\bin\\java.exe/)).toBeTruthy()
  })

  it('shows "Continue Anyway" button (task 5.3)', () => {
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Continue Anyway')).toBeTruthy()
  })

  it('shows "Browse..." button (task 5.6)', () => {
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Browse...')).toBeTruthy()
  })

  it('shows "Cancel" button (task 5.4)', () => {
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Cancel')).toBeTruthy()
  })

  it('calls onClose with continue action when "Continue Anyway" is clicked', () => {
    const onClose = vi.fn()
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={onClose}
      />
    )

    fireEvent.click(screen.getByText('Continue Anyway'))
    expect(onClose).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'continue' })
    )
  })

  it('calls onClose with cancel action when "Cancel" is clicked', () => {
    const onClose = vi.fn()
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={onClose}
      />
    )

    fireEvent.click(screen.getByText('Cancel'))
    expect(onClose).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'cancel' })
    )
  })

  it('calls selectJavaPath when "Browse..." is clicked', async () => {
    const selectJavaPath = vi.fn().mockResolvedValue('C:\\custom\\java.exe')
    ;(window as any).api.java.selectJavaPath = selectJavaPath

    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText('Browse...'))
    expect(selectJavaPath).toHaveBeenCalled()
  })

  it('calls onClose with manualSelection when Browse picks a file', async () => {
    const selectJavaPath = vi.fn().mockResolvedValue('C:\\custom\\java.exe')
    ;(window as any).api.java.selectJavaPath = selectJavaPath

    const onClose = vi.fn()
    render(
      <JavaWarningDialog
        source={defaultSource}
        onClose={onClose}
      />
    )

    fireEvent.click(screen.getByText('Browse...'))

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'continue',
          manualSelection: 'C:\\custom\\java.exe',
        })
      )
    })
  })

  it('shows minimal details when no Java found (foundVersion is null)', () => {
    const noJavaSource: JavaWarningDialogResult['source'] = {
      requiredVersion: 21,
      foundVersion: null,
      vendor: null,
      detectionSource: 'none',
      path: null,
    }

    render(
      <JavaWarningDialog
        source={noJavaSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('No Java Installation Found')).toBeTruthy()
    expect(screen.queryByText(/Eclipse Adoptium/)).toBeNull()
    expect(screen.getByText(/Required/)).toBeTruthy()
    expect(screen.getByText(/Java 21/)).toBeTruthy()
  })

  it('does NOT show "Continue Anyway" when no Java found', () => {
    const noJavaSource: JavaWarningDialogResult['source'] = {
      requiredVersion: 21,
      foundVersion: null,
      vendor: null,
      detectionSource: 'none',
      path: null,
    }

    render(
      <JavaWarningDialog
        source={noJavaSource}
        onClose={vi.fn()}
      />
    )

    expect(screen.queryByText('Continue Anyway')).toBeNull()
  })
})
