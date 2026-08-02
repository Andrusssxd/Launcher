import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { LoginPage } from './components/LoginPage'
import { ModpackGrid } from './components/ModpackGrid'
import { ModpackDetail } from './components/ModpackDetail'
import { ModpackAddDialog } from './components/ModpackAddDialog'
import { ModpackCodeDialog } from './components/ModpackCodeDialog'
import { JavaWarningDialog } from './components/JavaWarningDialog'
import { SettingsPanel } from './components/SettingsPanel'
import { SkinSelector } from './components/SkinSelector'
import { GameConsole } from './components/GameConsole'
import { ToastContainer, showToast } from './components/ToastContainer'
import { UpdateNotification } from './components/UpdateNotification'
import { mergeUpdateIntoEntry, useModpackStore } from './store/modpackStore'
import { useLaunchStore } from './store/launchStore'
import { useIpcEvent } from './hooks/useIpcEvent'
import type { AuthSession, AppSettings, ModpackEntry, ModpackMeta, LaunchState, LaunchLogLine, ObfuscationProgress, PendingModpack, JavaWarningDialogResult, WindowErrorPayload } from '../../shared/types'

import './styles.css'

type Page = 'login' | 'modpacks' | 'detail' | 'settings'

/* ─── SVG Icons ─────────────────────────────────────────── */

const GridIcon = (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
    <rect x="1" y="1" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    <rect x="11" y="1" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    <rect x="1" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    <rect x="11" y="11" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
  </svg>
)

const SettingsIcon = (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
    <circle cx="9" cy="9" r="3" stroke="currentColor" strokeWidth="1.5" />
    <path
      d="M9 1.5v2M9 14.5v2M1.5 9h2M14.5 9h2M3.4 3.4l1.4 1.4M13.2 13.2l1.4 1.4M3.4 14.6l1.4-1.4M13.2 4.8l1.4-1.4"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
)

const SkinIcon = (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="none">
    <circle cx="11" cy="7" r="4" stroke="currentColor" strokeWidth="1.5" />
    <path
      d="M3 19c0-4.4 3.6-8 8-8s8 3.6 8 8"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
)

const AddInstanceIcon = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <rect x="2" y="4" width="16" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
    <path d="M2 8h16" stroke="currentColor" strokeWidth="1.5" />
    <path d="M10 11v5M7.5 13.5h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
)

const LogoutIcon = (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
    <path
      d="M7 1.5H3.5a1 1 0 00-1 1v13a1 1 0 001 1H7M12.5 13L16 9l-3.5-4M5.5 9H16"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/* ─── Sidebar ───────────────────────────────────────────── */

function Sidebar({
  modpackIds,
  activeModpackId,
  currentPage,
  onSelectModpack,
  onShowGrid,
  onSettings,
  onSkin,
  onLogout,
  onAddByCode,
  isPremium,
  session,
  modpackIcons
}: {
  modpackIds: string[]
  activeModpackId: string | null
  currentPage: Page
  onSelectModpack: (id: string) => void
  onShowGrid: () => void
  onSettings: () => void
  onSkin: () => void
  onLogout: () => void
  onAddByCode: () => void
  isPremium: boolean
  session: AuthSession | null
  modpackIcons: Record<string, string | undefined>
}): JSX.Element {
  return (
    <nav className="sidebar">
      {/* Logo */}
      <div className="sidebar-logo">
        <img src="foto.png" alt="Logo" className="sidebar-logo-img" />
      </div>

      {/* Modpack icons + All grid */}
      <div className="sidebar-scroll">
        {/* All modpacks grid icon */}
        <div className="sidebar-icon-wrapper">
          <button
            className={`sidebar-icon ${currentPage === 'modpacks' ? 'active-grid' : ''}`}
            onClick={onShowGrid}
            title="Todos los packs"
          >
            {GridIcon}
          </button>
          <span className="sidebar-icon-tooltip">Todos los packs</span>
        </div>

        {/* Separador sutil */}
        {modpackIds.length > 0 && (
          <div style={{ width: 20, height: 1, backgroundColor: '#1e1e24', margin: '4px 0' }} />
        )}

        {/* Modpack circular icons — real instance icon (installed + pending), fallback a extremo.png */}
        {modpackIds.map((id) => {
          const icon = modpackIcons[id]
          return (
            <div key={id} className="sidebar-icon-wrapper">
              <button
                className={`sidebar-icon ${activeModpackId === id ? 'active' : ''}`}
                onClick={() => onSelectModpack(id)}
                title={id}
              >
                <img
                  src={icon || 'extremo.png'}
                  alt={id}
                  onError={(e) => {
                    e.currentTarget.src = 'extremo.png'
                  }}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 4,
                    objectFit: 'cover'
                  }}
                />
              </button>
              <span className="sidebar-icon-tooltip">{id}</span>
            </div>
          )
        })}
      </div>

      {/* Bottom section */}
      <div className="sidebar-bottom">
        <div className="sidebar-icon-wrapper">
          {!isPremium ? (
            <button
              className="sidebar-icon"
              onClick={onSkin}
              title="Selector de Skin"
            >
              {SkinIcon}
            </button>
          ) : session?.skinHeadUrl ? (
            <button
              className="sidebar-icon"
              onClick={onSkin}
              title={session.username}
            >
              <img
                src={session.skinHeadUrl}
                alt="Skin"
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  objectFit: 'cover'
                }}
              />
            </button>
          ) : (
            <button
              className="sidebar-icon"
              onClick={onSkin}
              title="Selector de Skin"
            >
              {SkinIcon}
            </button>
          )}
          <span className="sidebar-icon-tooltip">{session?.username ?? 'Selector de Skin'}</span>
        </div>

        <div className="sidebar-icon-wrapper">
          <button
            className="sidebar-icon"
            onClick={onAddByCode}
            title="Añadir instancia"
          >
            {AddInstanceIcon}
          </button>
          <span className="sidebar-icon-tooltip">Añadir instancia</span>
        </div>

        <div className="sidebar-icon-wrapper">
          <button
            className={`sidebar-icon ${currentPage === 'settings' ? 'active-grid' : ''}`}
            onClick={onSettings}
            title="Configuración"
          >
            {SettingsIcon}
          </button>
          <span className="sidebar-icon-tooltip">Configuración</span>
        </div>

        <div className="sidebar-divider" />

        <div className="sidebar-icon-wrapper">
          <button
            className="sidebar-icon"
            onClick={onLogout}
            title="Cerrar sesión"
            style={{ borderColor: '#1e1e24' }}
          >
            {LogoutIcon}
          </button>
          <span className="sidebar-icon-tooltip">Cerrar sesión</span>
        </div>
      </div>
    </nav>
  )
}

/* ─── App ────────────────────────────────────────────────── */

/**
 * Gate for the GameConsole overlay (F4/CL-2): the overlay renders only while a
 * game is playing AND the user has not disabled it via the consoleEnabled
 * setting. `consoleEnabled` defaults to true, so an unset value keeps the
 * previous behavior. The LAUNCH_LOG subscription and the 500-line log buffer
 * stay active regardless of this gate.
 */
export function shouldShowGameConsole(
  visible: boolean,
  consoleEnabled: boolean | undefined
): boolean {
  return visible && consoleEnabled !== false
}

function App(): JSX.Element {
  const [page, setPage] = useState<Page>('login')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [showCodeDialog, setShowCodeDialog] = useState(false)
  const [showSkinSelector, setShowSkinSelector] = useState(false)
  const [pendingModpacks, setPendingModpacks] = useState<PendingModpack[]>([])
  const [selectedModpackId, setSelectedModpackId] = useState<string | null>(null)
  const [javaWarning, setJavaWarning] = useState<JavaWarningDialogResult['source'] | null>(null)
  const [gameConsoleVisible, setGameConsoleVisible] = useState(false)
  const activeLaunchRef = useRef<string | null>(null)
  const installingRef = useRef<string | null>(null)
  // Monotonic launch sequence token — incremented on every launch attempt so
  // terminal status events from a superseded attempt can be ignored.
  const launchSeqRef = useRef(0)
  const launchSeqByIdRef = useRef<Record<string, number>>({})

  const { modpacks, availableUpdates, launchStatus, refresh, setLaunchStatus, removeLaunchStatus } =
    useModpackStore()
  const launchLogLines = useLaunchStore((s) => s.logLines)

  // Check for existing session + load settings + load modpacks on mount
  useEffect(() => {
    window.api.auth.getSession().then((s) => {
      if (s) {
        setSession(s)
        setPage('modpacks')
      }
    })
    window.api.settings.get().then(setSettings).catch(() => {
      // Settings may not be available yet
    })
    refresh()
    // Load persisted pending modpacks from config
    window.api.modpack.getPending().then((pending) => {
      setPendingModpacks(pending)
    }).catch(() => {})

    // Auto-check for modpack updates on startup
    const checkUpdates = async (): Promise<void> => {
      try {
        const updates = await window.api.modpack.checkUpdates()
        useModpackStore.getState().setAvailableUpdates(updates)
      } catch {
        // Silent — network may be unavailable at startup
      }
    }
    checkUpdates()
  }, [refresh])

  // Persist pending modpacks to config whenever they change
  useEffect(() => {
    window.api.modpack.setPending(pendingModpacks).catch(() => {})
  }, [pendingModpacks])

  // Subscribe to obfuscation/install progress events
  useEffect(() => {
    const unsub = window.api.modpack.onProgress(
      (progress: ObfuscationProgress) => {
        // Re-attach after a renderer reload: progress now carries the modpack id.
        const installId = progress.modpackId ?? installingRef.current
        if (!installId) return
        installingRef.current = installId
        setLaunchStatus(installId, { state: progress.layer, progress })
      }
    )
    return unsub
  }, [setLaunchStatus])

  // Subscribe to launch status events (playing, idle, error, etc.)
  useIpcEvent(
    (cb) => window.api.modpack.onStatus(cb),
    (state: LaunchState) => {
      const id = activeLaunchRef.current
      if (!id) return
      // Guard: ignore terminal events that belong to a superseded launch
      // attempt (e.g. a stale 'idle' from an earlier failed launch).
      const isTerminal = state.status === 'idle' || state.status === 'error'
      if (isTerminal && launchSeqByIdRef.current[id] !== launchSeqRef.current) return
      if (state.status === 'idle') {
        setLaunchStatus(id, { state: 'idle' })
        activeLaunchRef.current = null
        setGameConsoleVisible(false)
      } else if (state.status === 'playing') {
        setLaunchStatus(id, { state: 'playing' })
        setGameConsoleVisible(true)
      } else if (state.status === 'error') {
        setLaunchStatus(id, { state: 'error' })
        activeLaunchRef.current = null
        setGameConsoleVisible(false)
      } else if (state.status === 'preparing_modpack') {
        setLaunchStatus(id, { state: 'preparing_modpack' })
      } else if (state.status === 'checking_java') {
        setLaunchStatus(id, { state: 'checking_java' })
      } else if (state.status === 'obfuscating') {
        setLaunchStatus(id, { state: 'obfuscating', progress: state.progress })
      } else if (state.status === 'launching') {
        setLaunchStatus(id, { state: 'launching' })
      } else if (state.status === 'cleanup') {
        setLaunchStatus(id, { state: 'cleanup' })
      }
    },
    [setLaunchStatus]
  )

  // Subscribe to Minecraft stdout/stderr log lines (D7) — feeds launchStore's
  // 500-line buffer consumed by LogConsole/GameConsole.
  useIpcEvent(
    (cb) => window.api.modpack.onLog(cb),
    (line: LaunchLogLine) => {
      useLaunchStore.getState().addLogLine({ ...line, timestamp: Date.now() })
    },
    []
  )

  // Subscribe to Java warning requests from the main process
  useIpcEvent(
    (cb) => window.api.java.onShowWarning(cb),
    (source: JavaWarningDialogResult['source']) => {
      setJavaWarning(source)
    },
    []
  )

  // Subscribe to window lifecycle errors (load failure / renderer crash)
  useIpcEvent(
    (cb) => window.api.app.onWindowError(cb),
    (payload: WindowErrorPayload) => {
      showToast({ message: payload.message, type: 'error' })
    },
    []
  )

  const isCreator = settings ? session?.username === settings.creatorUsername : false

  const modpackIds = useMemo(() => {
    const installedIds = modpacks.map((m) => m.meta.id)
    const pendingIds = pendingModpacks.map((m) => m.meta.id)
    return [...installedIds, ...pendingIds.filter((id) => !installedIds.includes(id))]
  }, [modpacks, pendingModpacks])

  // Instance icons for the sidebar: installed modpacks first, then pending
  // (code-added) modpacks so a not-yet-installed instance still shows its icon.
  const modpackIcons = useMemo(() => {
    const icons: Record<string, string | undefined> = {}
    for (const m of modpacks) icons[m.meta.id] = m.meta.icon
    for (const p of pendingModpacks) icons[p.meta.id] = p.meta.icon
    return icons
  }, [modpacks, pendingModpacks])

  const selectedEntry = useMemo(() => {
    if (!selectedModpackId) return null
    const installed = modpacks.find((m) => m.meta.id === selectedModpackId)
    const pending = installed
      ? undefined
      : pendingModpacks.find((m) => m.meta.id === selectedModpackId)
    const entry: ModpackEntry | null = installed ?? (pending
      ? {
          meta: pending.meta,
          status: 'not_downloaded' as const,
          installedVersion: null
        }
      : null)
    if (!entry) return null
    // Same override trick as ModpackGrid so the detail view fires ACTUALIZAR.
    // The guard keeps a stale store entry (user already updated) from showing a
    // bogus button; pending ids never appear in availableUpdates — defensive.
    const update = availableUpdates[selectedModpackId]
    if (
      update &&
      entry.status !== 'not_downloaded' &&
      update.latestVersion !== entry.meta.version
    ) {
      return mergeUpdateIntoEntry(entry, update)
    }
    return entry
  }, [modpacks, pendingModpacks, selectedModpackId, availableUpdates])

  const handleLogin = useCallback(
    (s: AuthSession) => {
      setSession(s)
      setPage('modpacks')
      refresh()
    },
    [refresh]
  )

  const handleLogout = useCallback(async () => {
    await window.api.auth.logout()
    setSession(null)
    setPage('login')
    setSelectedModpackId(null)
  }, [])

  const handleSelectModpack = useCallback((id: string) => {
    setSelectedModpackId(id)
    setPage('detail')
    // Refresh settings to ensure creator status is up to date
    window.api.settings.get().then(setSettings).catch(() => {})
  }, [])

  const handleShowGrid = useCallback(() => {
    setSelectedModpackId(null)
    setPage('modpacks')
    refresh()
  }, [refresh])

  const handlePlay = useCallback(async (id: string) => {
    const seq = ++launchSeqRef.current
    launchSeqByIdRef.current[id] = seq
    activeLaunchRef.current = id
    setLaunchStatus(id, { state: 'preparing' })
    setGameConsoleVisible(false)
    try {
      const s = await window.api.settings.get()
      await window.api.modpack.launch({
        modpackId: id,
        javaPath: s.javaPath || undefined,
        memory: s.memory,
        jvmArgs: s.jvmArgs,
        useRamDisk: s.useRamDisk
      })
    } catch (err: unknown) {
      // A newer launch attempt superseded this one — don't clobber its state.
      if (launchSeqByIdRef.current[id] !== launchSeqRef.current) return
      const message = err instanceof Error ? err.message : 'Launch failed'
      const canceled = message.includes('LAUNCH_CANCELED') || message.toLowerCase().includes('cancel')
      setLaunchStatus(id, canceled ? { state: 'idle' } : { state: 'error', progress: undefined })
      setGameConsoleVisible(false)
      console.error('Launch error:', message)
      activeLaunchRef.current = null
    }
  }, [setLaunchStatus])

  const handleInstall = useCallback(
    async (id: string) => {
      if (installingRef.current) return
      installingRef.current = id
      setLaunchStatus(id, { state: 'download', progress: { layer: 'download', progress: 0, message: 'Iniciando instalación...' } })
      try {
        // Check if this is a pending (code-based) modpack
        const pendingIdx = pendingModpacks.findIndex((m) => m.meta.id === id)
        if (pendingIdx !== -1) {
          const pending = pendingModpacks[pendingIdx]
          await window.api.modpack.installByCode(pending.code, pending.repoOwner, pending.repoName)
          setPendingModpacks((prev) => prev.filter((_, i) => i !== pendingIdx))
          removeLaunchStatus(id)
          await refresh()
          return
        }

        // Regular installed modpack (reinstall via obfuscation pipeline)
        const entry = modpacks.find((m) => m.meta.id === id)
        if (!entry) return
        await window.api.modpack.install(entry.meta)
        removeLaunchStatus(id)
        await refresh()
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Install failed'
        setLaunchStatus(id, { state: 'error', progress: undefined })
        console.error('Install error:', message)
      } finally {
        installingRef.current = null
      }
    },
    [modpacks, pendingModpacks, refresh, setLaunchStatus, removeLaunchStatus]
  )

  const handleUpdate = useCallback(
    async (id: string) => {
      if (installingRef.current) return
      try {
        const update = useModpackStore.getState().availableUpdates[id]
        if (!update) return
        installingRef.current = id
        setLaunchStatus(id, { state: 'download', progress: { layer: 'download', progress: 0, message: 'Iniciando actualización...' } })
        await window.api.modpack.updateByCode(id)
        useModpackStore.getState().clearUpdate(id)
        removeLaunchStatus(id)
        await refresh()
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Update failed'
        setLaunchStatus(id, { state: 'error', progress: undefined })
        console.error('Update error:', message)
      } finally {
        installingRef.current = null
      }
    },
    [refresh, setLaunchStatus, removeLaunchStatus]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await window.api.modpack.delete(id)
        removeLaunchStatus(id)
        refresh()
        if (selectedModpackId === id) {
          setSelectedModpackId(null)
          setPage('modpacks')
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Delete failed'
        console.error('Delete error:', message)
      }
    },
    [refresh, removeLaunchStatus, selectedModpackId]
  )

  const handleAcceptCode = useCallback(
    (manifest: ModpackMeta, code: string) => {
      const settingsVal = settings
      if (!settingsVal) return
      setPendingModpacks((prev) => {
        // Reemplazar si ya existe un pending con el mismo ID
        const idx = prev.findIndex((p) => p.meta.id === manifest.id)
        const entry = {
          meta: manifest,
          code,
          repoOwner: settingsVal.githubRepoOwner || '',
          repoName: settingsVal.githubRepoName || ''
        }
        if (idx !== -1) {
          const updated = [...prev]
          updated[idx] = entry
          return updated
        }
        return [...prev, entry]
      })
      setShowCodeDialog(false)
    },
    [settings]
  )

  const handleSaveManifest = useCallback(
    async (id: string, updates: Partial<ModpackMeta>) => {
      // Check if it's a pending modpack (in-memory)
      const pendingIdx = pendingModpacks.findIndex((m) => m.meta.id === id)
      if (pendingIdx !== -1) {
        setPendingModpacks((prev) =>
          prev.map((p, i) =>
            i === pendingIdx ? { ...p, meta: { ...p.meta, ...updates } } : p
          )
        )
        return
      }

      // Installed modpack — save to disk via IPC
      await window.api.modpack.saveLocalManifest(id, updates)
      await refresh()
    },
    [pendingModpacks, refresh]
  )

  const handleSkinSave = useCallback(
    async (skinSettings: Partial<AppSettings>) => {
      await window.api.settings.set(skinSettings)
      setSettings((prev) => (prev ? { ...prev, ...skinSettings } : prev))
      setShowSkinSelector(false)
    },
    []
  )

  const handleStopGame = useCallback(() => {
    window.api.modpack.cancel()
    setGameConsoleVisible(false)
    // activeLaunchRef se limpia cuando llega el evento LAUNCH_STATUS con status='idle'
  }, [])

  const handleJavaWarningResponse = useCallback((result: JavaWarningDialogResult) => {
    setJavaWarning(null)
    window.api.java.respondWarning(result).catch(() => {})
  }, [])

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        backgroundColor: '#0a0a0c',
        color: '#e8e8ed'
      }}
    >
      {/* ─── Sidebar (only when authenticated) ──────────────── */}
      {page !== 'login' && (
        <Sidebar
          modpackIds={modpackIds}
          activeModpackId={selectedModpackId}
          currentPage={page}
          onSelectModpack={handleSelectModpack}
          onShowGrid={handleShowGrid}
          onSettings={() => setPage('settings')}
          onSkin={() => setShowSkinSelector(true)}
          onLogout={handleLogout}
          onAddByCode={() => setShowCodeDialog(true)}
          isPremium={session?.provider === 'microsoft'}
          session={session}
          modpackIcons={modpackIcons}
        />
      )}

      {/* ─── Page Content ───────────────────────────────────── */}
      <main
        className="page-content"
        style={{
          flex: 1,
          overflow: 'auto',
          position: 'relative',
          marginLeft: page === 'login' ? 0 : undefined
        }}
      >
        {/* Update notification */}
        <UpdateNotification />

        {/* Login */}
        {page === 'login' && <LoginPage onLogin={handleLogin} />}

        {/* Modpacks grid */}
        {page === 'modpacks' && (
          <ModpackGrid
            isCreator={isCreator}
            onSelectModpack={handleSelectModpack}
            onAddModpack={() => setShowAddDialog(true)}
            onPlay={handlePlay}
            pendingModpacks={pendingModpacks}
            onRemovePending={(id) => setPendingModpacks((prev) => prev.filter((p) => p.meta.id !== id))}
            onInstallingRef={(id) => { installingRef.current = id }}
          />
        )}

        {/* Modpack detail */}
        {page === 'detail' && selectedEntry && (
          <ModpackDetail
            entry={selectedEntry}
            isCreator={isCreator}
            onPlay={handlePlay}
            onStop={handleStopGame}
            onInstall={handleInstall}
            onDelete={handleDelete}
            onUpdate={handleUpdate}
            onSaveManifest={handleSaveManifest}
            launchState={launchStatus[selectedEntry.meta.id]?.state}
            launchProgress={launchStatus[selectedEntry.meta.id]?.progress}
          />
        )}

        {/* Settings */}
        {page === 'settings' && (
          <SettingsPanel onClose={() => {
            setPage('modpacks')
            window.api.settings.get().then(setSettings).catch(() => {})
          }} />
        )}
      </main>

      {/* ─── Add Modpack Dialog ─────────────────────────────── */}
      {showAddDialog && (
        <ModpackAddDialog onClose={() => setShowAddDialog(false)} />
      )}

      {/* ─── Code Install Dialog ─────────────────────────── */}
      {showCodeDialog && settings && (
        <ModpackCodeDialog
          repoOwner={settings.githubRepoOwner || ''}
          repoName={settings.githubRepoName || ''}
          onAccept={handleAcceptCode}
          onClose={() => setShowCodeDialog(false)}
        />
      )}

      {/* ─── Skin Selector Modal ────────────────────────────── */}
      {showSkinSelector && settings && (
        <SkinSelector
          settings={settings}
          onSave={handleSkinSave}
          onClose={() => setShowSkinSelector(false)}
        />
      )}

      {/* ─── Java Warning Dialog ────────────────────────────── */}
      {javaWarning && (
        <JavaWarningDialog source={javaWarning} onClose={handleJavaWarningResponse} />
      )}

      {/* ─── Game Console overlay (visible while playing, gated by consoleEnabled) ── */}
      {shouldShowGameConsole(gameConsoleVisible, settings?.consoleEnabled) && (
        <GameConsole
          logs={launchLogLines.map((l) => l.line)}
          onStop={handleStopGame}
          onClose={() => setGameConsoleVisible(false)}
          visible={gameConsoleVisible}
        />
      )}

      {/* ─── Toast Container ────────────────────────────────── */}
      <ToastContainer />
    </div>
  )
}

export default App
