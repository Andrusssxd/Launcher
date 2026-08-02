import { useState } from 'react'
import { useModpackStore } from '../store/modpackStore'

interface ModpackAddDialogProps {
  onClose: () => void
}

export function ModpackAddDialog({ onClose }: ModpackAddDialogProps): JSX.Element | null {
  const [name, setName] = useState('')
  const [mcVersion, setMcVersion] = useState('')
  const [javaVersion, setJavaVersion] = useState(21)
  const [mainClass, setMainClass] = useState('net.minecraft.client.main.Main')
  const [zipUrl, setZipUrl] = useState('')
  const [sha256, setSha256] = useState('')
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refresh = useModpackStore((s) => s.refresh)

  const handleAdd = async (): Promise<void> => {
    if (!name.trim() || !mcVersion.trim() || !zipUrl.trim() || !sha256.trim()) {
      setError('Todos los campos son obligatorios.')
      return
    }

    setInstalling(true)
    setError(null)

    try {
      const id = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')

      await window.api.modpack.install({
        id,
        name: name.trim(),
        version: '1.0.0',
        mcVersion: mcVersion.trim(),
        mainClass: mainClass.trim() || 'net.minecraft.client.main.Main',
        javaVersion,
        minMemory: 4096,
        assetsDir: 'assets',
        icon: '',
        description: '',
        fileSize: 0,
        sha256: sha256.trim()
      })

      await refresh()
      onClose()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Instalación fallida'
      setError(message)
    } finally {
      setInstalling(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    padding: '8px 12px',
    borderRadius: 4,
    border: '1px solid #1e1e24',
    backgroundColor: '#0a0a0c',
    color: '#e8e8ed',
    fontSize: 13,
    outline: 'none',
    width: '100%',
    boxSizing: 'border-box',
    transition: 'border-color 0.15s'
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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        style={{
          backgroundColor: '#121214',
          borderRadius: 8,
          border: '1px solid #1e1e24',
          padding: 24,
          width: 420,
          maxWidth: '90vw',
          display: 'flex',
          flexDirection: 'column',
          gap: 14
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: 16,
            fontWeight: 700,
            color: '#e8e8ed'
          }}
        >
          Añadir Pack
        </h2>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            Nombre
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej: Mi Super Pack"
            style={inputStyle}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            Versión de Minecraft
          </label>
          <input
            type="text"
            value={mcVersion}
            onChange={(e) => setMcVersion(e.target.value)}
            placeholder="Ej: 1.21"
            style={inputStyle}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            Versión de Java
          </label>
          <select
            value={javaVersion}
            onChange={(e) => setJavaVersion(Number(e.target.value))}
            style={{ ...inputStyle, cursor: 'pointer' }}
          >
            {[8, 11, 16, 17, 21, 25].map((v) => (
              <option key={v} value={v}>
                Java {v}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            Clase principal
          </label>
          <input
            type="text"
            value={mainClass}
            onChange={(e) => setMainClass(e.target.value)}
            placeholder="net.minecraft.client.main.Main"
            style={inputStyle}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            URL del ZIP encriptado
          </label>
          <input
            type="text"
            value={zipUrl}
            onChange={(e) => setZipUrl(e.target.value)}
            placeholder="https://ejemplo.com/pack.zip.enc"
            style={inputStyle}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}
          >
            SHA-256
          </label>
          <input
            type="text"
            value={sha256}
            onChange={(e) => setSha256(e.target.value)}
            placeholder="64 caracteres hexadecimales"
            style={{ ...inputStyle, fontFamily: 'Consolas, monospace' }}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
        </div>

        {error && (
          <p
            style={{
              margin: 0,
              fontSize: 12,
              color: '#e8e8ed'
            }}
          >
            {error}
          </p>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
          <button
            onClick={onClose}
            disabled={installing}
            style={{
              padding: '7px 16px',
              borderRadius: 4,
              border: '1px solid #1e1e24',
              backgroundColor: 'transparent',
              color: '#7a7a8a',
              cursor: installing ? 'not-allowed' : 'pointer',
              fontSize: 12,
              fontWeight: 500
            }}
          >
            Cancelar
          </button>
          <button
            onClick={handleAdd}
            disabled={installing}
            style={{
              padding: '7px 16px',
              borderRadius: 4,
              border: '1px solid #e8e8ed',
              backgroundColor: installing ? '#121214' : 'transparent',
              color: installing ? '#4a4a52' : '#e8e8ed',
              cursor: installing ? 'not-allowed' : 'pointer',
              fontSize: 12,
              fontWeight: 600,
              transition: 'background-color 0.15s',
              opacity: installing ? 0.5 : 1
            }}
            onMouseEnter={(e) => {
              if (!installing) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
            }}
            onMouseLeave={(e) => {
              if (!installing) e.currentTarget.style.backgroundColor = 'transparent'
            }}
          >
            {installing ? 'Instalando...' : 'Añadir'}
          </button>
        </div>
      </div>
    </div>
  )
}
