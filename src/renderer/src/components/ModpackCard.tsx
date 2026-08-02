import { useState } from 'react'
import type { ModpackEntry } from '../../../shared/types'

interface ModpackCardProps {
  entry: ModpackEntry
  onPlay: (id: string) => void
  onInstall: (id: string) => void
  onDelete: (id: string) => void
  onUnlink: (id: string) => void
  launchState?: string
  launchProgress?: number
  launchMessage?: string
  isCreator: boolean
}

const STATUS_STYLES: Record<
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

const downloadIcon = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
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
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
    <path
      d="M13 8A5 5 0 013 8M3 8a5 5 0 0110 0"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path d="M3 5v3h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export function ModpackCard({
  entry,
  onPlay,
  onInstall,
  onDelete,
  onUnlink,
  launchState,
  launchProgress,
  launchMessage,
  isCreator: _isCreator
}: ModpackCardProps): JSX.Element {
  const { meta, status, error } = entry
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const statusStyle = STATUS_STYLES[status] || STATUS_STYLES.error
  const isReady = status === 'ready'
  const isInstalled = isReady || status === 'error'
  // Busy during install/update: either the entry status transitioned, or the
  // live launch status reports an install layer ('download'/'extract'/'cleanup').
  const isBusy =
    status === 'downloading' ||
    status === 'decrypting' ||
    status === 'extracting' ||
    launchState === 'download' ||
    launchState === 'extract' ||
    launchState === 'cleanup'
  const isLaunching =
    launchState === 'preparing' ||
    launchState === 'preparing_modpack' ||
    launchState === 'obfuscating' ||
    launchState === 'checking_java' ||
    launchState === 'launching' ||
    launchState === 'playing'
  const needsUpdate =
    isReady && entry.installedVersion !== null && entry.installedVersion !== meta.version

  return (
    <div
      className="modpack-card"
      style={{
        ...(isLaunching
          ? { borderColor: '#2a2a32', boxShadow: '0 0 16px rgba(232,232,237,0.06)' }
          : {})
      }}
    >
      {/* ─── 3-dot menu (top-right) — visible siempre ─────── */}
      {!confirmDelete && (
        <div style={{ position: 'relative' }}>
          <button
            className="modpack-card-menu"
            onClick={(e) => {
              e.stopPropagation()
              setMenuOpen((p) => !p)
            }}
            title="Opciones"
            style={{
              position: 'absolute',
              top: 6,
              right: 6,
              width: 24,
              height: 24,
              border: 'none',
              borderRadius: 4,
              background: 'rgba(255,255,255,0.08)',
              color: '#b0b0bc',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
              lineHeight: 1,
              zIndex: 10,
              opacity: menuOpen ? 1 : undefined
            }}
            onMouseEnter={(e) => {
              if (!menuOpen) e.currentTarget.style.background = 'rgba(255,255,255,0.14)'
            }}
            onMouseLeave={(e) => {
              if (!menuOpen) e.currentTarget.style.background = 'rgba(255,255,255,0.08)'
            }}
          >
            ⋮
          </button>

          {menuOpen && (
            <>
              <div
                style={{
                  position: 'fixed',
                  inset: 0,
                  zIndex: 15
                }}
                onClick={(e) => {
                  e.stopPropagation()
                  setMenuOpen(false)
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: 32,
                  right: 6,
                  zIndex: 20,
                  backgroundColor: '#1a1a20',
                  border: '1px solid #2a2a32',
                  borderRadius: 6,
                  overflow: 'hidden',
                  minWidth: 160,
                  boxShadow: '0 4px 16px rgba(0,0,0,0.4)'
                }}
              >
                {isInstalled ? (
                  <>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setMenuOpen(false)
                        onUnlink(meta.id)
                      }}
                      style={{
                        display: 'block',
                        width: '100%',
                        padding: '8px 14px',
                        border: 'none',
                        background: 'transparent',
                        color: '#e8e8ed',
                        cursor: 'pointer',
                        fontSize: 12,
                        textAlign: 'left'
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.06)' }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
                    >
                      Eliminar instancia
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setMenuOpen(false)
                        setConfirmDelete(true)
                      }}
                      style={{
                        display: 'block',
                        width: '100%',
                        padding: '8px 14px',
                        border: 'none',
                        background: 'transparent',
                        color: '#e06060',
                        cursor: 'pointer',
                        fontSize: 12,
                        textAlign: 'left'
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255,0,0,0.06)' }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
                    >
                      Desinstalar
                    </button>
                  </>
                ) : (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      setMenuOpen(false)
                      onDelete(meta.id)
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      padding: '8px 14px',
                      border: 'none',
                      background: 'transparent',
                      color: '#e8e8ed',
                      cursor: 'pointer',
                      fontSize: 12,
                      textAlign: 'left'
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.06)' }}
                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
                  >
                    Quitar de la lista
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {confirmDelete && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.85)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            zIndex: 20,
            borderRadius: 8,
            animation: 'fadeIn 0.15s ease-out'
          }}
        >
          <span style={{ fontSize: 11, color: '#e8e8ed', textAlign: 'center', padding: '0 8px' }}>
            ¿Eliminar?
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              onClick={(e) => {
                e.stopPropagation()
                onDelete(meta.id)
                setConfirmDelete(false)
              }}
              style={{
                padding: '4px 10px',
                borderRadius: 4,
                border: 'none',
                backgroundColor: '#4a1515',
                color: '#e8e8ed',
                cursor: 'pointer',
                fontSize: 10,
                fontWeight: 600
              }}
            >
              Confirmar
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                setConfirmDelete(false)
              }}
              style={{
                padding: '4px 10px',
                borderRadius: 4,
                border: '1px solid #1e1e24',
                backgroundColor: 'transparent',
                color: '#7a7a8a',
                cursor: 'pointer',
                fontSize: 10
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* ─── Icon Area ─────────────────────────────────────── */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          overflow: 'hidden'
        }}
      >
        <img
          src={meta.banner || 'banner.jpg'}
          alt={meta.name}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: 'center 40%'
          }}
        />
        {meta.icon && (
          <img
            src={meta.icon}
            alt={meta.name}
            style={{
              position: 'absolute',
              bottom: 4,
              left: 4,
              width: 44,
              height: 44,
              borderRadius: '50%',
              objectFit: 'cover',
              border: '2px solid #121214',
              backgroundColor: '#1e1e24'
            }}
          />
        )}
      </div>

      {/* ─── Content ───────────────────────────────────────── */}
      <div
        style={{
          padding: '0 12px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8
        }}
      >
        {/* Name + version */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <div
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: '#e8e8ed',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {meta.name}
          </div>
          <div
            style={{
              fontSize: 12,
              color: '#7a7a8a',
              display: 'flex',
              gap: 4,
              alignItems: 'center'
            }}
          >
            <span>MC {meta.mcVersion}</span>
            <span style={{ color: '#4a4a52' }}>·</span>
            <span>v{meta.version}</span>
          </div>
        </div>

        {/* ─── Status badge ────────────────────────────────── */}
        <div
          className="status-badge"
          style={{
            color: statusStyle.color,
            backgroundColor: statusStyle.bg,
            alignSelf: 'flex-start'
          }}
        >
          <span
            className={`status-dot ${isBusy ? 'pulse' : ''}`}
            style={{ backgroundColor: statusStyle.color }}
          />
          {status === 'error' && error ? error : statusStyle.label}
        </div>

        {/* ─── Description ─────────────────────────────────── */}
        {meta.description && (
          <p
            style={{
              margin: 0,
              fontSize: 11,
              color: '#4a4a52',
              lineHeight: 1.4,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden'
            }}
          >
            {meta.description}
          </p>
        )}

        {/* ─── Progress ────────────────────────────────────── */}
        {launchState && launchProgress !== undefined && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div
              style={{
                width: '100%',
                height: 3,
                backgroundColor: '#1e1e24',
                borderRadius: 2,
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, launchProgress))}%`,
                  height: '100%',
                  backgroundColor: '#e8e8ed',
                  borderRadius: 2,
                  transition: 'width 0.2s'
                }}
              />
            </div>
            {launchMessage && (
              <span style={{ fontSize: 10, color: '#7a7a8a' }}>
                {launchMessage}
              </span>
            )}
          </div>
        )}

        {/* ─── Actions ─────────────────────────────────────── */}
        <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
          {!isInstalled && (
            <button
              onClick={() => onInstall(meta.id)}
              disabled={isBusy}
              style={{
                flex: 1,
                padding: '6px 0',
                borderRadius: 4,
                border: '1px solid #e8e8ed',
                backgroundColor: isBusy ? '#121214' : 'transparent',
                color: isBusy ? '#4a4a52' : '#e8e8ed',
                cursor: isBusy ? 'not-allowed' : 'pointer',
                fontSize: 11,
                fontWeight: 600,
                transition: 'background-color 0.15s',
                opacity: isBusy ? 0.5 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4
              }}
              onMouseEnter={(e) => {
                if (!isBusy) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
              }}
              onMouseLeave={(e) => {
                if (!isBusy) e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              {downloadIcon}
              {isBusy ? 'Instalando...' : 'Instalar'}
            </button>
          )}

          {needsUpdate && (
            <button
              onClick={() => onInstall(meta.id)}
              disabled={isBusy}
              style={{
                flex: 1,
                padding: '6px 0',
                borderRadius: 4,
                border: '1px solid #e8e8ed',
                backgroundColor: isBusy ? '#121214' : 'transparent',
                color: isBusy ? '#4a4a52' : '#e8e8ed',
                cursor: isBusy ? 'not-allowed' : 'pointer',
                fontSize: 11,
                fontWeight: 600,
                transition: 'background-color 0.15s',
                opacity: isBusy ? 0.5 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4
              }}
              onMouseEnter={(e) => {
                if (!isBusy) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
              }}
              onMouseLeave={(e) => {
                if (!isBusy) e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              {updateIcon}
              {isBusy ? 'Actualizando...' : 'Actualizar'}
            </button>
          )}

          {isReady && !needsUpdate && (
            <button
              onClick={() => onPlay(meta.id)}
              disabled={isLaunching}
              style={{
                flex: 1,
                padding: '6px 0',
                borderRadius: 4,
                border: '1px solid #e8e8ed',
                backgroundColor: isLaunching ? '#121214' : 'transparent',
                color: isLaunching ? '#4a4a52' : '#e8e8ed',
                cursor: isLaunching ? 'not-allowed' : 'pointer',
                fontSize: 11,
                fontWeight: 600,
                transition: 'background-color 0.15s',
                opacity: isLaunching ? 0.5 : 1
              }}
              onMouseEnter={(e) => {
                if (!isLaunching) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
              }}
              onMouseLeave={(e) => {
                if (!isLaunching) e.currentTarget.style.backgroundColor = 'transparent'
              }}
            >
              {isLaunching ? 'Iniciando...' : 'Jugar'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
