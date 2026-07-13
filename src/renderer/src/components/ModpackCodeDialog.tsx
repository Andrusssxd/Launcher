import { useState } from 'react'
import type { ModpackMeta } from '../../../shared/types'

interface ModpackCodeDialogProps {
  repoOwner: string
  repoName: string
  onAccept: (manifest: ModpackMeta, code: string) => void
  onClose: () => void
}

export function ModpackCodeDialog({ repoOwner, repoName, onAccept, onClose }: ModpackCodeDialogProps): JSX.Element {
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleAccept = async (): Promise<void> => {
    const trimmed = code.trim()
    if (!trimmed) {
      setError('Ingresá un código')
      return
    }

    setLoading(true)
    setError(null)

    try {
      const manifest = await window.api.modpack.fetchManifest(trimmed, repoOwner, repoName)
      onAccept(manifest, trimmed)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al buscar el modpack')
    } finally {
      setLoading(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    padding: '10px 14px',
    borderRadius: 6,
    border: '1px solid #1e1e24',
    backgroundColor: '#0a0a0c',
    color: '#e8e8ed',
    fontSize: 22,
    fontWeight: 700,
    fontFamily: 'Consolas, monospace',
    outline: 'none',
    width: '100%',
    textAlign: 'center',
    letterSpacing: '2px',
    boxSizing: 'border-box'
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0,0,0,0.7)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 300
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        style={{
          backgroundColor: '#121214',
          borderRadius: 12,
          border: '1px solid #1e1e24',
          padding: 28,
          width: 360,
          maxWidth: '90vw',
          display: 'flex',
          flexDirection: 'column',
          gap: 16
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 16,
            fontWeight: 700,
            color: '#e8e8ed',
            textAlign: 'center'
          }}
        >
          Añadir por código
        </h2>

        <p style={{ margin: 0, fontSize: 12, color: '#7a7a8a', textAlign: 'center' }}>
          {repoOwner && repoName ? `${repoOwner}/${repoName}` : 'Repositorio configurado por el creador'}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="pack1"
            style={inputStyle}
            disabled={loading}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
            onKeyDown={(e) => { if (e.key === 'Enter') handleAccept() }}
          />
        </div>

        {error && (
          <p style={{ margin: 0, fontSize: 12, color: '#e85a5a', textAlign: 'center' }}>
            {error}
          </p>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button
            onClick={onClose}
            disabled={loading}
            style={{
              padding: '8px 20px',
              borderRadius: 6,
              border: '1px solid #1e1e24',
              backgroundColor: 'transparent',
              color: '#7a7a8a',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: 13,
              fontWeight: 600
            }}
          >
            Cancelar
          </button>
          <button
            onClick={handleAccept}
            disabled={loading}
            style={{
              padding: '8px 24px',
              borderRadius: 6,
              border: '1px solid #e8e8ed',
              backgroundColor: loading ? '#121214' : 'transparent',
              color: loading ? '#4a4a52' : '#e8e8ed',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: 13,
              fontWeight: 600,
              transition: 'background-color 0.15s',
              opacity: loading ? 0.5 : 1
            }}
            onMouseEnter={(e) => {
              if (!loading) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
            }}
            onMouseLeave={(e) => {
              if (!loading) e.currentTarget.style.backgroundColor = 'transparent'
            }}
          >
            {loading ? 'Buscando...' : 'Aceptar'}
          </button>
        </div>
      </div>
    </div>
  )
}
