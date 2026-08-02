import { useState, useEffect, useCallback } from 'react'
import type { AppSettings, LibraryVerifyResult } from '../../../shared/types'

export function SettingsPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [javaStatus, setJavaStatus] = useState<{
    path: string | null
    version: number | null
    vendor: string | null
  } | null>(null)
  const [scanningJava, setScanningJava] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState<LibraryVerifyResult | null>(null)

  // Cargar configuración
  useEffect(() => {
    window.api.settings
      .get()
      .then((s) => {
        setSettings(s)
        // Show Java status if a path is configured
        if (s.javaPath || s.detectedJavaPath) {
          setJavaStatus({
            path: s.javaPath || s.detectedJavaPath,
            version: null,
            vendor: null,
          })
        }
      })
      .catch(() => {
        /* error manejado por la UI */
      })
      .finally(() => setLoading(false))
  }, [])

  const updateField = useCallback(
    <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      setSettings((prev) => (prev ? { ...prev, [key]: value } : prev))
      setDirty(true)
    },
    []
  )

  const handleSave = useCallback(async () => {
    if (!settings) return
    setSaving(true)
    try {
      await window.api.settings.set(settings)
      setDirty(false)
    } catch (err: unknown) {
      console.error('Error al guardar configuración:', err)
    } finally {
      setSaving(false)
    }
  }, [settings])

  // Java actions
  const handleBrowseJava = useCallback(async () => {
    try {
      const path = await window.api.java.selectJavaPath()
      if (path) {
        updateField('javaPath', path)
        setJavaStatus({ path, version: null, vendor: null })
      }
    } catch {
      // User cancelled or error
    }
  }, [updateField])

  const handleRescanJava = useCallback(async () => {
    setScanningJava(true)
    try {
      const result = await window.api.java.rescanJava()
      if (result) {
        setJavaStatus({ path: result.path, version: result.version, vendor: result.vendor })
        // If no manual path is set, use the detected path
        if (!settings?.javaPath) {
          updateField('javaPath', result.path)
        }
      } else {
        setJavaStatus(null)
      }
    } catch {
      setJavaStatus(null)
    } finally {
      setScanningJava(false)
    }
  }, [settings, updateField])

  const handleClearCache = useCallback(async () => {
    try {
      await window.api.java.clearJavaCache()
      setJavaStatus(null)
    } catch {
      // ignore
    }
  }, [])

  const handleVerifyFiles = useCallback(async () => {
    setVerifying(true)
    setVerifyResult(null)
    try {
      const result = await window.api.libraries.verifyFiles()
      setVerifyResult(result)
    } catch {
      setVerifyResult({ verified: 0, redownloaded: 0, failed: 0 })
    } finally {
      setVerifying(false)
    }
  }, [])

  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          fontSize: 14,
          color: '#7a7a8a'
        }}
      >
        Cargando configuración...
      </div>
    )
  }

  if (!settings) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          fontSize: 14,
          color: '#7a7a8a'
        }}
      >
        Error al cargar configuración.
      </div>
    )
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

  const labelStyle: React.CSSProperties = {
    fontSize: 11,
    color: '#7a7a8a',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.5px'
  }

  return (
    <div
      className="fade-in"
      style={{
        padding: 32,
        maxWidth: 560,
        margin: '0 auto',
        height: '100%',
        overflowY: 'auto'
      }}
    >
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
          Configuración
        </h2>
        <button
          onClick={onClose}
          style={{
            padding: '6px 14px',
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
          Volver
        </button>
      </div>

      {/* ─── Creador ────────────────────────────────────────── */}
      <h3
        style={{
          margin: '20px 0 10px',
          fontSize: 12,
          fontWeight: 700,
          color: '#4a4a52',
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}
      >
        Creador
      </h3>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 16 }}>
        <label style={labelStyle}>Nombre de creador</label>
        <input
          type="text"
          value={settings.creatorUsername}
          onChange={(e) => updateField('creatorUsername', e.target.value)}
          placeholder="Dejar vacío para desactivar modo creador"
          style={inputStyle}
          onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
          onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
        />
        <span style={{ fontSize: 10, color: '#4a4a52' }}>
          Solo este usuario puede añadir/eliminar modpacks.
        </span>
      </div>

      {/* ─── Modpacks ───────────────────────────────────────── */}
      <h3
        style={{
          margin: '20px 0 10px',
          fontSize: 12,
          fontWeight: 700,
          color: '#4a4a52',
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}
      >
        Modpacks
      </h3>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 16
        }}
      >
        <label
          style={{
            ...labelStyle,
            marginBottom: 0,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <input
            type="checkbox"
            checked={settings.autoCleanup}
            onChange={(e) => updateField('autoCleanup', e.target.checked)}
            style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#e8e8ed' }}
          />
          Auto-limpiar archivos temporales
        </label>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 16
        }}
      >
        <label
          style={{
            ...labelStyle,
            marginBottom: 0,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <input
            type="checkbox"
            checked={settings.consoleEnabled}
            onChange={(e) => updateField('consoleEnabled', e.target.checked)}
            style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#e8e8ed' }}
          />
          Mostrar consola del juego al jugar
        </label>
      </div>

      {/* ─── Java ───────────────────────────────────────────── */}
      <h3
        style={{
          margin: '20px 0 10px',
          fontSize: 12,
          fontWeight: 700,
          color: '#4a4a52',
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}
      >
        Java
      </h3>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
        <label style={labelStyle}>Ruta de Java (opcional)</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={settings.javaPath || ''}
            onChange={(e) => updateField('javaPath', e.target.value || null)}
            placeholder="Auto-detectar (dejar vacío)"
            style={{ ...inputStyle, flex: 1 }}
            onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
            onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
          />
          <button
            onClick={handleBrowseJava}
            style={{
              padding: '8px 14px',
              borderRadius: 4,
              border: '1px solid #1a5a8c',
              backgroundColor: '#1a5a8c',
              color: '#fff',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              transition: 'opacity 0.15s',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.opacity = '0.85' }}
            onMouseLeave={(e) => { e.currentTarget.style.opacity = '1' }}
          >
            Browse...
          </button>
        </div>
      </div>

      {/* Java status display */}
      {javaStatus && javaStatus.path && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            borderRadius: 4,
            border: '1px solid #1e1e24',
            backgroundColor: '#0a0a0c',
            fontSize: 11,
          }}
        >
          <div style={{ color: '#7a7a8a', fontWeight: 600, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            Detection Status
          </div>
          <div style={{ color: '#e8e8ed', wordBreak: 'break-all', marginBottom: 4 }}>
            {javaStatus.path}
          </div>
          {javaStatus.version && (
            <div style={{ color: '#7a7a8a', fontSize: 10 }}>
              Java {javaStatus.version}
              {javaStatus.vendor ? ` - ${javaStatus.vendor}` : ''}
            </div>
          )}
        </div>
      )}

      {/* Java actions */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button
          onClick={handleRescanJava}
          disabled={scanningJava}
          style={{
            padding: '6px 12px',
            borderRadius: 4,
            border: '1px solid #2a2a32',
            backgroundColor: 'transparent',
            color: scanningJava ? '#4a4a52' : '#e8e8ed',
            cursor: scanningJava ? 'not-allowed' : 'pointer',
            fontSize: 11,
            fontWeight: 600,
            transition: 'background-color 0.15s',
          }}
          onMouseEnter={(e) => {
            if (!scanningJava) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent'
          }}
        >
          {scanningJava ? 'Scanning...' : 'Rescan'}
        </button>
        <button
          onClick={handleClearCache}
          style={{
            padding: '6px 12px',
            borderRadius: 4,
            border: '1px solid #2a2a32',
            backgroundColor: 'transparent',
            color: '#7a7a8a',
            cursor: 'pointer',
            fontSize: 11,
            fontWeight: 600,
            transition: 'background-color 0.15s',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)' }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent' }}
        >
          Clear Cache
        </button>
      </div>

      {/* ─── Verify Files ────────────────────────────────────── */}
      <h3
        style={{
          margin: '20px 0 10px',
          fontSize: 12,
          fontWeight: 700,
          color: '#4a4a52',
          textTransform: 'uppercase',
          letterSpacing: '0.5px'
        }}
      >
        Archivos
      </h3>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={handleVerifyFiles}
            disabled={verifying}
            style={{
              padding: '8px 14px',
              borderRadius: 4,
              border: '1px solid #1a5a8c',
              backgroundColor: '#1a5a8c',
              color: verifying ? '#8ab4d8' : '#fff',
              cursor: verifying ? 'not-allowed' : 'pointer',
              fontSize: 12,
              fontWeight: 600,
              transition: 'opacity 0.15s',
            }}
            onMouseEnter={(e) => {
              if (!verifying) e.currentTarget.style.opacity = '0.85'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = '1'
            }}
          >
            {verifying ? 'Verificando...' : 'Verificar archivos'}
          </button>
        </div>

        {verifyResult && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 4,
              border: '1px solid #1e1e24',
              backgroundColor: '#0a0a0c',
              fontSize: 11,
            }}
          >
            <div style={{ color: '#7a7a8a', fontWeight: 600, marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Resultado
            </div>
            <div style={{ color: '#7a7a8a', fontSize: 10 }}>
              {verifyResult.verified} verificados
              {verifyResult.redownloaded > 0 && (
                <span style={{ color: '#5a8a5a' }}> &middot; {verifyResult.redownloaded} re-descargados</span>
              )}
              {verifyResult.failed > 0 && (
                <span style={{ color: '#8a4a4a' }}> &middot; {verifyResult.failed} fallidos</span>
              )}
            </div>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }}>
        <label style={labelStyle}>Memoria Java (MB)</label>
        <input
          type="number"
          value={settings.memory}
          onChange={(e) => updateField('memory', Math.max(512, Number(e.target.value)))}
          min={512}
          max={65536}
          step={512}
          style={inputStyle}
          onFocus={(e) => { e.currentTarget.style.borderColor = '#2a2a32' }}
          onBlur={(e) => { e.currentTarget.style.borderColor = '#1e1e24' }}
        />
        <span style={{ fontSize: 10, color: '#4a4a52' }}>
          RAM asignada al proceso Java ({(settings.memory / 1024).toFixed(1)} GB). Recomendado: 4096-8192 MB.
        </span>
      </div>

      {/* ─── Guardar ────────────────────────────────────────── */}
      <div style={{ marginTop: 24 }}>
        <button
          onClick={handleSave}
          disabled={!dirty || saving}
          style={{
            padding: '8px 24px',
            borderRadius: 4,
            border: '1px solid #e8e8ed',
            backgroundColor: !dirty || saving ? '#121214' : 'transparent',
            color: !dirty || saving ? '#4a4a52' : '#e8e8ed',
            cursor: !dirty || saving ? 'not-allowed' : 'pointer',
            fontSize: 13,
            fontWeight: 600,
            transition: 'background-color 0.15s',
            opacity: !dirty || saving ? 0.5 : 1
          }}
          onMouseEnter={(e) => {
            if (dirty && !saving) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
          }}
          onMouseLeave={(e) => {
            if (dirty && !saving) e.currentTarget.style.backgroundColor = 'transparent'
          }}
        >
          {saving ? 'Guardando...' : dirty ? 'Guardar cambios' : 'Guardado'}
        </button>
      </div>
    </div>
  )
}
