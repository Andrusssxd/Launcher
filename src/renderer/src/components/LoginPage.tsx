import { useState, useCallback, useEffect, useRef } from 'react'

interface LoginPageProps {
  onLogin: (session: import('../../../shared/types').AuthSession) => void
}

type LoginState = 'idle' | 'device_code' | 'polling' | 'authenticating' | 'error'

export function LoginPage({ onLogin }: LoginPageProps): JSX.Element {
  const [state, setState] = useState<LoginState>('idle')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [offlineUsername, setOfflineUsername] = useState('')
  const [deviceCode, setDeviceCode] = useState<{ userCode: string; verificationUri: string; expiresIn: number } | null>(null)
  const [authStep, setAuthStep] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const unsubscribersRef = useRef<Array<() => void>>([])

  // Cleanup event listeners on unmount
  useEffect(() => {
    return () => {
      unsubscribersRef.current.forEach((unsub) => unsub())
    }
  }, [])

  const cleanupListeners = useCallback(() => {
    unsubscribersRef.current.forEach((unsub) => unsub())
    unsubscribersRef.current = []
  }, [])

  const handleMicrosoftLogin = useCallback(async () => {
    setState('device_code')
    setErrorMessage(null)
    setDeviceCode(null)
    setAuthStep(null)
    cleanupListeners()

    // Subscribe to auth events
    const unsubDeviceCode = window.api.auth.onDeviceCode((data) => {
      setDeviceCode(data)
      setState('device_code')
    })

    const unsubPolling = window.api.auth.onPolling(() => {
      // Keep device code screen visible while polling
    })

    const unsubProgress = window.api.auth.onProgress((data) => {
      setAuthStep(data.step)
      setState('authenticating')
    })

    const unsubComplete = window.api.auth.onComplete((session) => {
      cleanupListeners()
      if (session) onLogin(session)
    })

    const unsubError = window.api.auth.onError((error) => {
      cleanupListeners()
      setErrorMessage(error.userMessage || 'Error de autenticación')
      setState('error')
    })

    unsubscribersRef.current = [unsubDeviceCode, unsubPolling, unsubProgress, unsubComplete, unsubError]

    try {
      // Start the login flow — returns null for Microsoft (async via events)
      await window.api.auth.login()
    } catch (err: unknown) {
      cleanupListeners()
      const message = err instanceof Error ? err.message : 'Error de autenticación'
      setErrorMessage(message)
      setState('error')
    }
  }, [onLogin, cleanupListeners])

  const handleCancel = useCallback(async () => {
    await window.api.auth.cancelLogin()
    cleanupListeners()
    setState('idle')
    setDeviceCode(null)
    setAuthStep(null)
  }, [cleanupListeners])

  const handleOfflineLogin = useCallback(() => {
    const name = offlineUsername.trim()
    if (!name) return
    setState('authenticating')
    window.api
      .auth
      .login(name)
      .then((session) => { if (session) onLogin(session) })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'Error al crear sesión sin conexión.'
        setErrorMessage(message)
        setState('error')
      })
  }, [offlineUsername, onLogin])

  const handleDismiss = useCallback(() => {
    setErrorMessage(null)
    setState('idle')
  }, [])

  // ─── Device Code — show code to user ────────────────────
  if (state === 'device_code' && deviceCode) {
    const copyCode = (): void => {
      navigator.clipboard.writeText(deviceCode.userCode).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }).catch(() => {})
    }

    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          height: '100%',
          padding: 24,
          backgroundColor: '#0a0a0c'
        }}
      >
        <div
          style={{
            backgroundColor: '#121214',
            borderRadius: 8,
            border: '1px solid #1e1e24',
            padding: 24,
            maxWidth: 400,
            width: '100%',
            textAlign: 'center'
          }}
        >
          <p style={{ margin: '0 0 8px', fontSize: 14, color: '#e8e8ed' }}>
            1. Abre en tu navegador:
          </p>
          <p style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700, color: '#e8e8ed' }}>
            {deviceCode.verificationUri}
          </p>
          <p style={{ margin: '0 0 8px', fontSize: 14, color: '#7a7a8a' }}>
            2. Ingrese este código:
          </p>
          <p
            onClick={copyCode}
            title="Clic para copiar"
            style={{
              margin: '0 0 4px',
              fontSize: 28,
              fontWeight: 700,
              color: '#e8e8ed',
              letterSpacing: 4,
              padding: '12px 0',
              backgroundColor: '#1a1a20',
              borderRadius: 6,
              border: copied ? '1px solid #4ade80' : '1px solid #2a2a32',
              fontFamily: 'monospace',
              cursor: 'pointer',
              transition: 'border-color 0.15s'
            }}
          >
            {deviceCode.userCode}
          </p>
          <p style={{ margin: '0 0 16px', fontSize: 11, color: copied ? '#4ade80' : '#4a4a52' }}>
            {copied ? 'Copiado!' : 'Clic para copiar'}
          </p>
          <p style={{ margin: '0 0 16px', fontSize: 12, color: '#4a4a52' }}>
            Esperando confirmación...
          </p>
          <button
            onClick={handleCancel}
            style={{
              padding: '6px 16px',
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
      </div>
    )
  }

  // ─── Waiting / Authenticating ──────────────────────────
  if (state === 'polling' || state === 'authenticating') {
    const stepLabels: Record<string, string> = {
      xbl: 'Conectando con Xbox Live...',
      xsts: 'Verificando XSTS...',
      mc: 'Autenticando con Minecraft...',
      profile: 'Obteniendo perfil...'
    }
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          height: '100%',
          padding: 24,
          backgroundColor: '#0a0a0c'
        }}
      >
        <div
          style={{
            width: 32,
            height: 32,
            border: '2px solid #1e1e24',
            borderTopColor: '#e8e8ed',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite'
          }}
        />
        <p style={{ margin: 0, fontSize: 14, color: '#e8e8ed' }}>
          {authStep ? stepLabels[authStep] || 'Autenticando...' : 'Esperando confirmación en el navegador...'}
        </p>
        <button
          onClick={handleCancel}
          style={{
            padding: '6px 16px',
            borderRadius: 4,
            border: '1px solid #1e1e24',
            backgroundColor: 'transparent',
            color: '#7a7a8a',
            cursor: 'pointer',
            fontSize: 12,
            marginTop: 8
          }}
        >
          Cancelar
        </button>
      </div>
    )
  }

  // ─── Error ────────────────────────────────────────────
  if (state === 'error') {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          height: '100%',
          padding: 24,
          backgroundColor: '#0a0a0c'
        }}
      >
        <div
          style={{
            backgroundColor: '#121214',
            borderRadius: 8,
            border: '1px solid #1e1e24',
            padding: 24,
            maxWidth: 400,
            width: '100%',
            textAlign: 'center'
          }}
        >
          <p style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 600, color: '#e8e8ed' }}>
            Error de autenticación
          </p>
          <p style={{ margin: '0 0 16px', fontSize: 14, color: '#7a7a8a', lineHeight: 1.5 }}>
            {errorMessage}
          </p>
          <button
            onClick={handleDismiss}
            style={{
              padding: '8px 20px',
              borderRadius: 4,
              border: '1px solid #e8e8ed',
              backgroundColor: 'transparent',
              color: '#e8e8ed',
              cursor: 'pointer',
              fontSize: 14,
              fontWeight: 500,
              transition: 'background-color 0.15s'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent'
            }}
          >
            Cerrar
          </button>
        </div>
      </div>
    )
  }

  // ─── Idle — login screen ──────────────────────────────
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 24,
        height: '100%',
        padding: 24,
        backgroundColor: '#0a0a0c'
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: '#e8e8ed' }}>
          Bienvenido
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 14, color: '#7a7a8a' }}>
          Inicia sesión con tu cuenta de Microsoft para jugar
        </p>
      </div>

      <button
        onClick={handleMicrosoftLogin}
        style={{
          padding: '10px 28px',
          borderRadius: 4,
          border: '1px solid #e8e8ed',
          backgroundColor: 'transparent',
          color: '#e8e8ed',
          cursor: 'pointer',
          fontSize: 14,
          fontWeight: 600,
          transition: 'background-color 0.15s',
          width: '100%',
          maxWidth: 320
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = 'transparent'
        }}
      >
        Iniciar sesión con Microsoft
      </button>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          width: '100%',
          maxWidth: 320
        }}
      >
        <div style={{ flex: 1, height: 1, backgroundColor: '#1e1e24' }} />
        <span style={{ fontSize: 12, color: '#4a4a52' }}>o</span>
        <div style={{ flex: 1, height: 1, backgroundColor: '#1e1e24' }} />
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          width: '100%',
          maxWidth: 320
        }}
      >
        <input
          type="text"
          placeholder="Nombre de usuario"
          value={offlineUsername}
          onChange={(e) => setOfflineUsername(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && offlineUsername.trim()) handleOfflineLogin()
          }}
          style={{
            padding: '10px 14px',
            borderRadius: 4,
            border: '1px solid #1e1e24',
            backgroundColor: '#121214',
            color: '#e8e8ed',
            fontSize: 14,
            outline: 'none',
            transition: 'border-color 0.15s'
          }}
          onFocus={(e) => {
            e.currentTarget.style.borderColor = '#2a2a32'
          }}
          onBlur={(e) => {
            e.currentTarget.style.borderColor = '#1e1e24'
          }}
        />
        <button
          onClick={handleOfflineLogin}
          disabled={!offlineUsername.trim()}
          style={{
            padding: '10px 28px',
            borderRadius: 4,
            border: '1px solid #1e1e24',
            backgroundColor: offlineUsername.trim() ? 'transparent' : '#121214',
            color: offlineUsername.trim() ? '#e8e8ed' : '#4a4a52',
            cursor: offlineUsername.trim() ? 'pointer' : 'not-allowed',
            fontSize: 13,
            fontWeight: 600,
            transition: 'background-color 0.15s',
            opacity: offlineUsername.trim() ? 1 : 0.5
          }}
          onMouseEnter={(e) => {
            if (offlineUsername.trim()) e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)'
          }}
          onMouseLeave={(e) => {
            if (offlineUsername.trim()) e.currentTarget.style.backgroundColor = 'transparent'
          }}
        >
          Jugar sin conexión
        </button>
      </div>
    </div>
  )
}
