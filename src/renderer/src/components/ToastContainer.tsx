import { useState, useEffect, useCallback, useRef } from 'react'

export interface Toast {
  id: string
  message: string
  type: 'info' | 'success' | 'error' | 'warning'
  duration?: number
}

// ─── Global toast state (simple module-level store) ─────

let addToastFn: ((toast: Omit<Toast, 'id'>) => void) | null = null

/**
 * Imperative toast trigger — call from anywhere in the renderer.
 */
export function showToast(toast: Omit<Toast, 'id'>): void {
  addToastFn?.(toast)
}

/**
 * Toast notification container.
 *
 * Positioned fixed at the top-right corner.
 * Auto-dismisses after a configurable duration.
 */
export function ToastContainer(): JSX.Element {
  const [toasts, setToasts] = useState<Toast[]>([])
  const counterRef = useRef(0)

  // ─── Expose addToast globally ─────────────────────────
  useEffect(() => {
    addToastFn = (toast: Omit<Toast, 'id'>) => {
      counterRef.current++
      const id = `toast-${counterRef.current}`
      setToasts((prev) => [...prev, { ...toast, id }])

      // Auto-dismiss
      const duration = toast.duration ?? 5000
      if (duration > 0) {
        setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id))
        }, duration)
      }
    }

    return () => {
      addToastFn = null
    }
  }, [])

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  if (toasts.length === 0) return <></>

  const typeColors: Record<Toast['type'], { bg: string; border: string; text: string }> = {
    info: {
      bg: 'rgba(137, 180, 250, 0.1)',
      border: '#89b4fa',
      text: '#89b4fa'
    },
    success: {
      bg: 'rgba(166, 227, 161, 0.1)',
      border: '#a6e3a1',
      text: '#a6e3a1'
    },
    error: {
      bg: 'rgba(243, 139, 168, 0.1)',
      border: '#f38ba8',
      text: '#f38ba8'
    },
    warning: {
      bg: 'rgba(249, 226, 175, 0.1)',
      border: '#f9e2af',
      text: '#f9e2af'
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        top: 12,
        right: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        zIndex: 200,
        maxWidth: 360
      }}
    >
      {toasts.map((toast) => {
        const colors = typeColors[toast.type]
        return (
          <div
            key={toast.id}
            style={{
              padding: '10px 14px',
              backgroundColor: colors.bg,
              border: `1px solid ${colors.border}`,
              borderRadius: 8,
              color: colors.text,
              fontSize: 13,
              lineHeight: 1.4,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              animation: 'slideIn 0.2s ease-out',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)'
            }}
          >
            <span style={{ flex: 1 }}>{toast.message}</span>
            <button
              onClick={() => dismiss(toast.id)}
              style={{
                padding: 0,
                border: 'none',
                backgroundColor: 'transparent',
                color: colors.text,
                cursor: 'pointer',
                fontSize: 16,
                lineHeight: 1,
                opacity: 0.7
              }}
            >
              ×
            </button>
          </div>
        )
      })}
      <style>{`
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
      `}</style>
    </div>
  )
}
