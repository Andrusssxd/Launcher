// @vitest-environment jsdom

import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { ModpackCard } from '../ModpackCard'
import type { ModpackEntry, ModpackMeta } from '../../../../shared/types'

/**
 * Spec §3 renderer-shell / D6: Play must stay disabled from click through
 * `playing` across ALL six launch states (preparing, preparing_modpack,
 * obfuscating, checking_java, launching, playing) — kills the double-launch
 * race on the card.
 */

const LAUNCHING_STATES: string[] = [
  'preparing',
  'preparing_modpack',
  'obfuscating',
  'checking_java',
  'launching',
  'playing'
]

function readyEntry(id = 'pack-a'): ModpackEntry {
  return {
    meta: {
      id,
      name: 'Test Pack',
      version: '1.0.0',
      mcVersion: '1.21',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      javaVersion: 21,
      minMemory: 4096,
      assetsDir: 'assets',
      icon: '',
      description: '',
      fileSize: 0,
      sha256: 'abc'
    },
    status: 'ready',
    installedVersion: '1.0.0'
  }
}

function entryWithMeta(meta: Partial<ModpackMeta>): ModpackEntry {
  return {
    ...readyEntry(),
    meta: { ...readyEntry().meta, ...meta }
  }
}

describe('ModpackCard launch guard (D6)', () => {
  it.each(LAUNCHING_STATES)(
    'disables Play and shows "Iniciando..." while launchState=%s',
    (state) => {
      const onPlay = vi.fn()
      render(
        <ModpackCard
          entry={readyEntry()}
          launchState={state}
          onPlay={onPlay}
          onInstall={vi.fn()}
          onDelete={vi.fn()}
          onUnlink={vi.fn()}
          isCreator={false}
        />
      )

      const play = screen.getByRole('button', { name: /Jugar|Iniciando/ })
      expect(play).toBeDisabled()
      expect(play).toHaveTextContent('Iniciando...')

      // A disabled Play must never trigger a launch attempt.
      fireEvent.click(play)
      expect(onPlay).not.toHaveBeenCalled()
    }
  )

  it('calls onPlay exactly once when Play is clicked twice during the launch window', () => {
    const onPlay = vi.fn()

    function Harness() {
      const [launchState, setLaunchState] = useState<string | undefined>(undefined)
      return (
        <ModpackCard
          entry={readyEntry()}
          launchState={launchState}
          onPlay={(id) => {
            // Simulate the App.tsx flow: first click flips the card into a
            // launching state, which must disable the button before the
            // second click of a rapid double-click lands.
            setLaunchState('checking_java')
            onPlay(id)
          }}
          onInstall={vi.fn()}
          onDelete={vi.fn()}
          onUnlink={vi.fn()}
          isCreator={false}
        />
      )
    }

    render(<Harness />)
    const play = screen.getByRole('button', { name: 'Jugar' })
    expect(play).not.toBeDisabled()

    fireEvent.click(play)
    fireEvent.click(play)

    expect(onPlay).toHaveBeenCalledTimes(1)
    expect(onPlay).toHaveBeenCalledWith('pack-a')
  })

  it('calls onPlay once with the modpack id when not launching', () => {
    const onPlay = vi.fn()
    render(
      <ModpackCard
        entry={readyEntry()}
        launchState={undefined}
        onPlay={onPlay}
        onInstall={vi.fn()}
        onDelete={vi.fn()}
        onUnlink={vi.fn()}
        isCreator={false}
      />
    )

    const play = screen.getByRole('button', { name: 'Jugar' })
    expect(play).not.toBeDisabled()
    fireEvent.click(play)

    expect(onPlay).toHaveBeenCalledTimes(1)
    expect(onPlay).toHaveBeenCalledWith('pack-a')
  })

  it('renders the live progress bar and message while obfuscating', () => {
    render(
      <ModpackCard
        entry={readyEntry()}
        launchState="obfuscating"
        launchProgress={45}
        launchMessage="Descargando assets"
        onPlay={vi.fn()}
        onInstall={vi.fn()}
        onDelete={vi.fn()}
        onUnlink={vi.fn()}
        isCreator={false}
      />
    )

    expect(screen.getByText('Descargando assets')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Iniciando...' })).toBeDisabled()
  })
})

describe('ModpackCard images (icon + banner)', () => {
  it('renders the banner URL when meta.banner is set', () => {
    const { container } = render(
      <ModpackCard
        entry={entryWithMeta({
          icon: '',
          banner: 'https://example.com/banner.png'
        })}
        onPlay={vi.fn()}
        onInstall={vi.fn()}
        onDelete={vi.fn()}
        onUnlink={vi.fn()}
        isCreator={false}
      />
    )

    expect(container.querySelector('img[src="https://example.com/banner.png"]')).toBeInTheDocument()
  })

  it('renders the circular instance icon with src=meta.icon when meta.icon is set', () => {
    const { container } = render(
      <ModpackCard
        entry={entryWithMeta({
          icon: 'https://example.com/icon.png',
          banner: 'https://example.com/banner.png'
        })}
        onPlay={vi.fn()}
        onInstall={vi.fn()}
        onDelete={vi.fn()}
        onUnlink={vi.fn()}
        isCreator={false}
      />
    )

    const icon = container.querySelector('img[src="https://example.com/icon.png"]')
    expect(icon).toBeInTheDocument()
    expect(icon).toHaveStyle({ borderRadius: '50%' })
    expect(container.querySelector('img[src="https://example.com/banner.png"]')).toBeInTheDocument()
  })

  it('falls back to banner.jpg and renders no circular icon when icon/banner are empty', () => {
    const { container } = render(
      <ModpackCard
        entry={entryWithMeta({ icon: '', banner: undefined })}
        onPlay={vi.fn()}
        onInstall={vi.fn()}
        onDelete={vi.fn()}
        onUnlink={vi.fn()}
        isCreator={false}
      />
    )

    expect(container.querySelector('img[src="banner.jpg"]')).toBeInTheDocument()
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })
})
