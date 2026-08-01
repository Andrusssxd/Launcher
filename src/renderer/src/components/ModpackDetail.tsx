import { useState, useCallback, useRef } from 'react'
import type { ModpackEntry, ModpackMeta, ObfuscationProgress } from '../../../shared/types'
import { LogConsole } from './LogConsole'

interface ModpackDetailProps {
  entry: ModpackEntry
  isCreator: boolean
  onPlay: (id: string) => void
  onStop: () => void
  onInstall: (id: string) => void
  onDelete: (id: string) => void
  onUpdate: (id: string) => void
  onSaveManifest?: (id: string, updates: Partial<ModpackMeta>) => void
  launchState?: string
  launchProgress?: ObfuscationProgress
}

function hashName(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    const char = name.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash |= 0
  }
  return Math.abs(hash)
}

function hexColor(n: number, offset: number): string {
  const r = ((n + offset * 37) % 180) + 40
  const g = ((n + offset * 53 + 80) % 180) + 40
  const b = ((n + offset * 71 + 40) % 180) + 40
  return `rgb(${r}, ${g}, ${b})`
}

export function ModpackDetail({
  entry,
  isCreator,
  onPlay,
  onStop,
  onInstall,
  onDelete,
  onUpdate,
  onSaveManifest,
  launchState,
  launchProgress
}: ModpackDetailProps): JSX.Element {
  const { meta, status, error } = entry
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [videoOk, setVideoOk] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [editName, setEditName] = useState(meta.name)
  const [editDesc, setEditDesc] = useState(meta.description || '')
  const [editVersion, setEditVersion] = useState(meta.version)
  const [installing, setInstalling] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  const h = hashName(meta.name)
  const gradientFrom = hexColor(h, 0)
  const gradientTo = hexColor(h, 1)
  const gradientMid = hexColor(h, 2)

  const isReady = status === 'ready'
  const isInstalled = isReady || status === 'error'
  const isBusy =
    status === 'downloading' || status === 'decrypting' || status === 'extracting' || installing
  const isLaunching =
    launchState === 'preparing' ||
    launchState === 'preparing_modpack' ||
    launchState === 'checking_java' ||
    launchState === 'launching' ||
    launchState === 'obfuscating'
  const isRunning = launchState === 'playing'
  const needsUpdate =
    isReady && entry.installedVersion !== null && entry.installedVersion !== meta.version

  const statusConfig: Record<
    string,
    { label: string; color: string; bg: string }
  > = {
    not_downloaded: {
      label: 'No instalado',
      color: '#7a7a8a',
      bg: 'rgba(122, 122, 138, 0.12)'
    },
    downloading: {
      label: 'Descargando',
      color: '#7a7a8a',
      bg: 'rgba(122, 122, 138, 0.12)'
    },
    decrypting: {
      label: 'Descifrando',
      color: '#7a7a8a',
      bg: 'rgba(122, 122, 138, 0.12)'
    },
    extracting: {
      label: 'Extrayendo',
      color: '#7a7a8a',
      bg: 'rgba(122, 122, 138, 0.12)'
    },
    ready: {
      label: 'Listo',
      color: '#e8e8ed',
      bg: 'rgba(232, 232, 237, 0.08)'
    },
    error: {
      label: 'Error',
      color: '#e8e8ed',
      bg: '#3a1010'
    }
  }

  const sc = statusConfig[status] || statusConfig.error

  const handleInstallClick = useCallback(async () => {
    setInstalling(true)
    try {
      await onInstall(meta.id)
    } finally {
      setInstalling(false)
    }
  }, [meta.id, onInstall])

  const handleDeleteClick = useCallback(async () => {
    setDeleting(true)
    try {
      await onDelete(meta.id)
    } finally {
      setDeleting(false)
    }
  }, [meta.id, onDelete])

  const downloadIcon = (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
      <path
        d="M8 1v10M3 7l5 4 5-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M2 13h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )

  const updateIcon = (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
      <path
        d="M13 8A5 5 0 013 8M3 8a5 5 0 0110 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M3 5v3h3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )

  const playIcon = (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
      <path
        d="M5 3l8 5-8 5V3z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </svg>
  )

  return (
    <div className="fade-in" style={{ height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: '#0a0a0c' }}>
      {/* ─── Hero Section (Blizzard-style) ───────────────── */}
      <div
        className="modpack-detail-header"
        style={{
          background: `linear-gradient(135deg, ${gradientFrom}, ${gradientMid}, ${gradientTo}, #0a0a0c)`
        }}
      >
        {/* ─── Background video (MP4) ──────────────────── */}
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          onCanPlay={() => setVideoOk(true)}
          onError={() => setVideoOk(false)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: videoOk ? 1 : 0,
            transition: 'opacity 0.5s'
          }}
        >
          <source src="modpack-bg.mp4" type="video/mp4" />
        </video>

        {/* Dark overlay for readability */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(to right, rgba(10,10,12,0.92) 0%, rgba(10,10,12,0.4) 50%, rgba(10,10,12,0.7) 100%)',
            pointerEvents: 'none'
          }}
        />

        {/* Content */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            display: 'grid',
            gridTemplateColumns: '1fr auto',
            alignItems: 'start',
            width: '100%',
            padding: '0 80px 80px'
          }}
        >
          {/* Left: Title + info */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 50 }}>
            <h1
              style={{
                margin: 0,
                fontSize: 56,
                fontWeight: 700,
                color: '#e8e8ed',
                lineHeight: 1,
                letterSpacing: '-0.5px'
              }}
            >
              {meta.name}
            </h1>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 15, color: '#9a9aa2' }}>
              <span style={{ color: '#e8e8ed', fontWeight: 600 }}>v{meta.version}</span>
              <span style={{ color: '#4a4a52' }}>|</span>
              <span>MC {meta.mcVersion}</span>
            </div>
          </div>

          {/* Right: BIG action button + status + delete */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-end', paddingTop: 80 }}>
            {!isInstalled && (
              <button
                onClick={handleInstallClick}
                disabled={isBusy}
                style={{
                  padding: '16px 60px',
                  borderRadius: 8,
                  border: '2px solid #e8e8ed',
                  backgroundColor: 'rgba(232,232,237,0.08)',
                  color: '#e8e8ed',
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: '1px',
                  transition: 'background-color 0.2s, box-shadow 0.2s',
                  opacity: isBusy ? 0.5 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10
                }}
                onMouseEnter={(e) => {
                  if (!isBusy) {
                    e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.18)'
                    e.currentTarget.style.boxShadow = '0 0 30px rgba(232,232,237,0.15)'
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.08)'
                  e.currentTarget.style.boxShadow = 'none'
                }}
              >
                {downloadIcon}
                {installing ? 'INSTALANDO...' : 'INSTALAR'}
              </button>
            )}

            {needsUpdate && (
              <button
                onClick={() => onUpdate(meta.id)}
                disabled={isBusy}
                style={{
                  padding: '16px 60px',
                  borderRadius: 8,
                  border: '2px solid #e8e8ed',
                  backgroundColor: 'rgba(232,232,237,0.08)',
                  color: '#e8e8ed',
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: '1px',
                  transition: 'background-color 0.2s, box-shadow 0.2s',
                  opacity: isBusy ? 0.5 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10
                }}
                onMouseEnter={(e) => {
                  if (!isBusy) {
                    e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.18)'
                    e.currentTarget.style.boxShadow = '0 0 30px rgba(232,232,237,0.15)'
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.08)'
                  e.currentTarget.style.boxShadow = 'none'
                }}
              >
                {updateIcon}
                {isBusy ? 'TRABAJANDO...' : 'ACTUALIZAR'}
              </button>
            )}

            {isReady && !needsUpdate && !isRunning && (
              <button
                onClick={() => onPlay(meta.id)}
                disabled={isLaunching}
                style={{
                  padding: '16px 60px',
                  borderRadius: 8,
                  border: '2px solid #e8e8ed',
                  backgroundColor: 'rgba(232,232,237,0.08)',
                  color: '#e8e8ed',
                  cursor: isLaunching ? 'not-allowed' : 'pointer',
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: '1px',
                  transition: 'background-color 0.2s, box-shadow 0.2s',
                  opacity: isLaunching ? 0.5 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10
                }}
                onMouseEnter={(e) => {
                  if (!isLaunching) {
                    e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.18)'
                    e.currentTarget.style.boxShadow = '0 0 30px rgba(232,232,237,0.15)'
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.08)'
                  e.currentTarget.style.boxShadow = 'none'
                }}
              >
                {playIcon}
                {isLaunching ? 'INICIANDO...' : 'JUGAR'}
              </button>
            )}

            {isReady && !needsUpdate && isRunning && (
              <button
                onClick={onStop}
                style={{
                  padding: '16px 60px',
                  borderRadius: 8,
                  border: '2px solid #b06060',
                  backgroundColor: 'rgba(176,96,96,0.15)',
                  color: '#e8e8ed',
                  cursor: 'pointer',
                  fontSize: 18,
                  fontWeight: 700,
                  letterSpacing: '1px',
                  transition: 'background-color 0.2s, box-shadow 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(176,96,96,0.3)'
                  e.currentTarget.style.boxShadow = '0 0 30px rgba(176,96,96,0.15)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'rgba(176,96,96,0.15)'
                  e.currentTarget.style.boxShadow = 'none'
                }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
                  <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
                </svg>
                DETENER
              </button>
            )}

            {/* Desinstalar + badge (side by side, when installed) */}
            {isInstalled ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  onClick={handleDeleteClick}
                  disabled={deleting}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 4,
                    border: '1px solid #2a2a32',
                    backgroundColor: 'transparent',
                    color: '#b06060',
                    cursor: deleting ? 'not-allowed' : 'pointer',
                    fontSize: 12,
                    fontWeight: 600,
                    opacity: deleting ? 0.5 : 1,
                    transition: 'background-color 0.15s'
                  }}
                  onMouseEnter={(e) => {
                    if (!deleting) e.currentTarget.style.backgroundColor = 'rgba(176,96,96,0.12)'
                  }}
                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
                >
                  {deleting ? 'DESINSTALANDO...' : 'Desinstalar'}
                </button>

                <div
                  className="status-badge"
                  style={{
                    color: sc.color,
                    backgroundColor: sc.bg,
                    border: `1px solid ${status === 'error' ? '#5a2020' : 'transparent'}`
                  }}
                >
                  <span
                    className={`status-dot ${isBusy ? 'pulse' : ''}`}
                    style={{ backgroundColor: sc.color }}
                  />
                  {status === 'error' && error ? error : sc.label}
                </div>
              </div>
            ) : (
              /* Status badge alone (pending modpacks, etc.) */
              <div
                className="status-badge"
                style={{
                  color: sc.color,
                  backgroundColor: sc.bg
                }}
              >
                <span
                  className={`status-dot ${isBusy ? 'pulse' : ''}`}
                  style={{ backgroundColor: sc.color }}
                />
                {sc.label}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─── Body ───────────────────────────────────────────── */}
      <div
        style={{
          flex: 1,
          padding: '24px 60px 32px',
          marginTop: -40,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
          backgroundColor: '#0a0a0c',
          borderTopLeftRadius: 12,
          borderTopRightRadius: 12,
          position: 'relative',
          zIndex: 2
        }}
      >
        {/* Description */}
        {editing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, color: '#4a4a52', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Descripción
            </h3>
            <textarea
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              style={{
                padding: '10px 12px',
                borderRadius: 6,
                border: '1px solid #2a2a32',
                backgroundColor: '#0a0a0c',
                color: '#e8e8ed',
                fontSize: 13,
                lineHeight: 1.6,
                fontFamily: 'inherit',
                outline: 'none',
                resize: 'vertical',
                maxWidth: 640,
                minHeight: 80
              }}
            />
          </div>
        ) : meta.description ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, color: '#4a4a52', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Descripción
            </h3>
            <p style={{ margin: 0, fontSize: 14, color: '#7a7a8a', lineHeight: 1.6, maxWidth: 640 }}>
              {meta.description}
            </p>
          </div>
        ) : null}

        {/* Metadata */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, color: '#4a4a52', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Información
          </h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, fontSize: 13, color: '#7a7a8a' }}>
            {/* Name (editable) */}
            {editing ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Nombre</span>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 4,
                    border: '1px solid #2a2a32',
                    backgroundColor: '#0a0a0c',
                    color: '#e8e8ed',
                    fontSize: 13,
                    fontFamily: 'inherit',
                    outline: 'none',
                    width: 200
                  }}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Nombre</span>
                <span>{meta.name}</span>
              </div>
            )}

            {/* Version */}
            {editing ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Versión</span>
                <input
                  value={editVersion}
                  onChange={(e) => setEditVersion(e.target.value)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 4,
                    border: '1px solid #2a2a32',
                    backgroundColor: '#0a0a0c',
                    color: '#e8e8ed',
                    fontSize: 13,
                    fontFamily: 'inherit',
                    outline: 'none',
                    width: 120
                  }}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Versión</span>
                <span>v{meta.version}</span>
              </div>
            )}

            {meta.javaVersion > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Java</span>
                <span>{meta.javaVersion}</span>
              </div>
            )}
            {meta.minMemory > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Memoria mínima</span>
                <span>{(meta.minMemory / 1024).toFixed(0)} GB</span>
              </div>
            )}
            {entry.installedVersion && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: '#4a4a52', fontWeight: 600 }}>Versión instalada</span>
                <span>v{entry.installedVersion}</span>
              </div>
            )}
          </div>
        </div>

        {/* Progress bar — visible during launch OR install */}
        {launchState && launchProgress && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              maxWidth: 400
            }}
          >
            <div
              style={{
                width: '100%',
                height: 4,
                backgroundColor: '#1e1e24',
                borderRadius: 2,
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, launchProgress.progress))}%`,
                  height: '100%',
                  backgroundColor: '#e8e8ed',
                  borderRadius: 2,
                  transition: 'width 0.2s'
                }}
              />
            </div>
            {launchProgress.message && (
              <span style={{ fontSize: 12, color: '#7a7a8a' }}>
                {launchProgress.message}
              </span>
            )}
          </div>
        )}

        {/* Launch log console — live stdout/stderr while launching (D7) */}
        {launchState && <LogConsole />}

        {/* Error */}
        {status === 'error' && error && (
          <div
            style={{
              padding: 12,
              borderRadius: 6,
              border: '1px solid #5a2020',
              backgroundColor: '#3a1010',
              fontSize: 13,
              color: '#e8e8ed',
              maxWidth: 640
            }}
          >
            {error}
          </div>
        )}

        {/* ─── Creator: Edit Mode ─────────────────────────── */}
        {isCreator && editing && (
          <div>
            {saveError && (
              <div style={{ fontSize: 12, color: '#b06060', marginBottom: 8 }}>
                Error al guardar: {saveError}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, paddingTop: 8, borderTop: '1px solid #1e1e24' }}>
            <button
              disabled={saving}
              onClick={async () => {
                setSaveError(null)
                setSaving(true)
                try {
                  await onSaveManifest?.(meta.id, {
                    name: editName,
                    description: editDesc,
                    version: editVersion
                  })
                  setEditing(false)
                } catch (err) {
                  setSaveError(err instanceof Error ? err.message : 'Error desconocido')
                } finally {
                  setSaving(false)
                }
              }}
              style={{
                padding: '8px 24px',
                borderRadius: 4,
                border: '1px solid #e8e8ed',
                backgroundColor: 'transparent',
                color: '#e8e8ed',
                cursor: saving ? 'not-allowed' : 'pointer',
                fontSize: 12,
                fontWeight: 600,
                transition: 'background-color 0.15s',
                opacity: saving ? 0.5 : 1
              }}
              onMouseEnter={(e) => {
                if (!saving) e.currentTarget.style.backgroundColor = 'rgba(232,232,237,0.1)'
              }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
            >
              {saving ? 'GUARDANDO...' : 'Guardar cambios'}
            </button>
            <button
              onClick={() => {
                setEditName(meta.name)
                setEditDesc(meta.description || '')
                setEditVersion(meta.version)
                setEditing(false)
              }}
              style={{
                padding: '8px 18px',
                borderRadius: 4,
                border: '1px solid #1e1e24',
                backgroundColor: 'transparent',
                color: '#7a7a8a',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600
              }}
            >
              Cancelar
            </button>
          </div>
          </div>
        )}

        {/* ─── Creator: Actions (Edit / Delete) ──────────── */}
        {isCreator && !editing && !confirmDelete && (
          <div style={{ marginTop: 'auto', paddingTop: 16, display: 'flex', gap: 10 }}>
            <button
              onClick={() => setEditing(true)}
              style={{
                padding: '8px 18px',
                borderRadius: 4,
                border: '1px solid #2a2a32',
                backgroundColor: 'transparent',
                color: '#e8e8ed',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
                transition: 'background-color 0.15s'
              }}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#121214' }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
            >
              Editar
            </button>
            {isInstalled && (
              <button
                onClick={() => setConfirmDelete(true)}
                style={{
                  padding: '8px 18px',
                  borderRadius: 4,
                  border: '1px solid #5a2020',
                  backgroundColor: '#3a1010',
                  color: '#e8e8ed',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 600,
                  transition: 'background-color 0.15s'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#4a1515' }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#3a1010' }}
              >
                Eliminar modpack
              </button>
            )}
          </div>
        )}

        {confirmDelete && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              paddingTop: 16,
              borderTop: '1px solid #1e1e24'
            }}
          >
            <span style={{ fontSize: 13, color: '#7a7a8a' }}>
              ¿Eliminar {meta.name} permanentemente?
            </span>
            <button
              onClick={() => {
                onDelete(meta.id)
                setConfirmDelete(false)
              }}
              style={{
                padding: '6px 14px',
                borderRadius: 4,
                border: 'none',
                backgroundColor: '#4a1515',
                color: '#e8e8ed',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600
              }}
            >
              Confirmar
            </button>
            <button
              onClick={() => setConfirmDelete(false)}
              style={{
                padding: '6px 14px',
                borderRadius: 4,
                border: '1px solid #1e1e24',
                backgroundColor: 'transparent',
                color: '#7a7a8a',
                cursor: 'pointer',
                fontSize: 12
              }}
            >
              Cancelar
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
