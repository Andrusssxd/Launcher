import { useEffect, useMemo, useRef, useState } from 'react'
import { ModpackCard } from './ModpackCard'
import { useModpackStore } from '../store/modpackStore'
import { showToast } from './ToastContainer'
import type { ModpackMeta } from '../../../shared/types'

interface ModpackGridProps {
  isCreator: boolean
  onSelectModpack: (id: string) => void
  onAddModpack: () => void
  onPlay: (id: string) => void
  pendingModpacks?: { meta: ModpackMeta; code: string; repoOwner: string; repoName: string }[]
  onRemovePending?: (id: string) => void
  onInstallingRef?: (id: string | null) => void
}

export function ModpackGrid({
  isCreator,
  onSelectModpack,
  onAddModpack,
  onPlay,
  pendingModpacks = [],
  onRemovePending,
  onInstallingRef
}: ModpackGridProps): JSX.Element {
  const gridInstallingRef = useRef<string | null>(null)
  // Ids currently installing — flips the card into the extracting/busy state so
  // the button shows "Instalando..." instead of staying "Instalar" the whole run.
  const [installingIds, setInstallingIds] = useState<Record<string, boolean>>({})
  const {
    modpacks,
    launchStatus,
    availableUpdates,
    checkingUpdates,
    refresh,
    removeLaunchStatus
  } = useModpackStore()

  // Combine installed + pending modpacks.
  // Use availableUpdates from the store to override meta.version for installed modpacks
  // so needsUpdate fires in ModpackCard.
  const allModpacks = useMemo(() => {
    const installedMap = new Map(modpacks.map((m) => [m.meta.id, m]))
    const pending = pendingModpacks
      .filter((p) => {
        const installed = installedMap.get(p.meta.id)
        if (installed && installed.installedVersion === p.meta.version) return false
        return true
      })
      .map((p) => {
        const installed = installedMap.get(p.meta.id)
        return {
          meta: p.meta,
          status: installed
            ? 'ready' as const
            : (installingIds[p.meta.id] ? 'extracting' as const : 'not_downloaded' as const),
          installedVersion: installed ? installed.installedVersion : null,
          error: installed?.error
        }
      })
    const installed = modpacks.filter((m) => {
      const pending = pendingModpacks.find((p) => p.meta.id === m.meta.id)
      return !pending || pending.meta.version === m.meta.version
    }).map((m) => {
      // If there's an available update, override meta.version to trigger needsUpdate
      const update = availableUpdates[m.meta.id]
      if (update) {
        return {
          ...m,
          meta: { ...m.meta, version: update.latestVersion }
        }
      }
      // Reinstall in progress — reflect the busy state on the card immediately.
      if (installingIds[m.meta.id]) {
        return { ...m, status: 'extracting' as const }
      }
      return m
    })
    return [...installed, ...pending]
  }, [modpacks, pendingModpacks, availableUpdates, installingIds])

  // Fetch modpacks on mount
  useEffect(() => {
    refresh()
  }, [refresh])

  const handleInstall = async (id: string): Promise<void> => {
    if (gridInstallingRef.current) return
    gridInstallingRef.current = id
    setInstallingIds((prev) => ({ ...prev, [id]: true }))
    try {
      onInstallingRef?.(id)

      // Check if there's an available update from the store
      const update = availableUpdates[id]
      if (update) {
        useModpackStore.getState().setLaunchStatus(id, { state: 'download', progress: { layer: 'download', progress: 0, message: 'Iniciando actualización...' } })
        await window.api.modpack.updateByCode(id)
        useModpackStore.getState().clearUpdate(id)
        useModpackStore.getState().removeLaunchStatus(id)
        await refresh()
        return
      }

      // Check if pending (code-based)
      const pending = pendingModpacks.find((p) => p.meta.id === id)
      if (pending) {
        await window.api.modpack.installByCode(pending.code, pending.repoOwner, pending.repoName)
        onRemovePending?.(id)
        await refresh()
        return
      }
      // Regular install
      const entry = modpacks.find((m) => m.meta.id === id)
      if (!entry) return
      await window.api.modpack.install(entry.meta)
      await refresh()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Install failed'
      showToast({ message, type: 'error', duration: 6000 })
      console.error('Install error:', message)
    } finally {
      gridInstallingRef.current = null
      setInstallingIds((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      onInstallingRef?.(null)
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    // Check if it's a pending (not yet installed) modpack
    const isPending = pendingModpacks.some((p) => p.meta.id === id)
    if (isPending) {
      onRemovePending?.(id)
      showToast({ message: 'Modpack quitado de la lista', type: 'info' })
      return
    }
    try {
      await window.api.modpack.delete(id)
      removeLaunchStatus(id)
      refresh()
      showToast({ message: 'Modpack eliminado', type: 'success' })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Delete failed'
      showToast({ message, type: 'error', duration: 6000 })
      console.error('Delete error:', message)
    }
  }

  const handleUnlink = async (id: string): Promise<void> => {
    try {
      await window.api.modpack.unlink(id)
      removeLaunchStatus(id)
      refresh()
      showToast({ message: 'Instancia eliminada (archivos conservados)', type: 'info' })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unlink failed'
      showToast({ message, type: 'error', duration: 6000 })
      console.error('Unlink error:', message)
    }
  }

  const handleCheckUpdates = async (): Promise<void> => {
    try {
      const updates = await window.api.modpack.checkUpdates()
      useModpackStore.getState().setAvailableUpdates(updates)
      if (updates.length === 0) {
        showToast({ message: 'Todos los modpacks están actualizados', type: 'info' })
      } else {
        showToast({ message: `${updates.length} actualización(es) disponible(s)`, type: 'success' })
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error al buscar actualizaciones'
      showToast({ message, type: 'error', duration: 6000 })
    }
  }

  if (allModpacks.length === 0) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          fontSize: 14,
          color: '#7a7a8a',
          flexDirection: 'column',
          gap: 8
        }}
      >
        <p style={{ margin: 0 }}>No hay modpacks disponibles.</p>
        <p style={{ margin: 0, fontSize: 12, color: '#4a4a52' }}>
          {isCreator ? 'Añade un modpack para empezar.' : 'Pide a un creador que añada modpacks.'}
        </p>
      </div>
    )
  }

  return (
    <div
      className="fade-in"
      style={{
        padding: 32,
        height: '100%',
        overflowY: 'auto'
      }}
    >
      {/* ─── Header bar ────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 24
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 20,
            fontWeight: 700,
            color: '#e8e8ed'
          }}
        >
          Modpacks
        </h2>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {modpacks.length > 0 && (
            <button
              onClick={handleCheckUpdates}
              disabled={checkingUpdates}
              style={{
                padding: '7px 16px',
                borderRadius: 4,
                border: '1px solid #2a2a32',
                backgroundColor: 'transparent',
                color: checkingUpdates ? '#4a4a52' : '#7a7a8a',
                cursor: checkingUpdates ? 'not-allowed' : 'pointer',
                fontSize: 12,
                fontWeight: 600,
                transition: 'background-color 0.15s',
                opacity: checkingUpdates ? 0.5 : 1
              }}
              onMouseEnter={(e) => {
                if (!checkingUpdates) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
              }}
              onMouseLeave={(e) => {
                if (!checkingUpdates) e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              {checkingUpdates ? 'Buscando...' : 'Buscar actualizaciones'}
            </button>
          )}

          {isCreator && (
            <button
              onClick={onAddModpack}
              style={{
                padding: '7px 16px',
                borderRadius: 4,
                border: '1px solid #e8e8ed',
                backgroundColor: 'transparent',
                color: '#e8e8ed',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
                transition: 'background-color 0.15s'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              + Añadir Pack
            </button>
          )}
        </div>
      </div>

      {/* ─── Grid ──────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 16,
          alignItems: 'flex-start'
        }}
      >
        {allModpacks.map((entry) => {
          const ls = launchStatus[entry.meta.id]
          return (
            <div
              key={entry.meta.id}
              onClick={() => onSelectModpack(entry.meta.id)}
              style={{ cursor: 'pointer' }}
            >
              <ModpackCard
                entry={entry}
                onPlay={onPlay}
                onInstall={handleInstall}
                onDelete={handleDelete}
                onUnlink={handleUnlink}
                launchState={ls?.state}
                launchProgress={ls?.progress?.progress}
                launchMessage={ls?.progress?.message}
                isCreator={isCreator}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
