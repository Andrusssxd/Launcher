import { useEffect, useRef, useState } from 'react'

interface GameConsoleProps {
  logs: string[]
  onStop: () => void
  onClose: () => void
  visible: boolean
}

export function GameConsole({
  logs,
  onStop,
  onClose,
  visible
}: GameConsoleProps): JSX.Element | null {
  const containerRef = useRef<HTMLDivElement>(null)
  const [autoScroll, setAutoScroll] = useState(true)

  // Auto-scroll to bottom
  useEffect(() => {
    if (autoScroll && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [logs, autoScroll])

  if (!visible) return null

  return (
    <div
      className="game-console"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: '#0a0a0f',
        zIndex: 500,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', monospace"
      }}
    >
      {/* ─── Header ──────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 16px',
          backgroundColor: '#11111b',
          borderBottom: '1px solid #1e1e2e'
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: '#a6e3a1',
            textTransform: 'uppercase',
            letterSpacing: '0.5px'
          }}
        >
          Game Console
        </span>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => setAutoScroll(!autoScroll)}
            style={{
              padding: '4px 10px',
              borderRadius: 4,
              border: '1px solid #313244',
              backgroundColor: autoScroll ? 'rgba(166, 227, 161, 0.1)' : 'transparent',
              color: autoScroll ? '#a6e3a1' : '#6c7086',
              cursor: 'pointer',
              fontSize: 11,
              fontWeight: 500
            }}
            title="Toggle auto-scroll"
          >
            Auto-scroll {autoScroll ? 'ON' : 'OFF'}
          </button>

          <button
            onClick={onStop}
            style={{
              padding: '4px 14px',
              borderRadius: 4,
              border: 'none',
              backgroundColor: '#f38ba8',
              color: '#1e1e2e',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600
            }}
          >
            Stop
          </button>

          <button
            onClick={onClose}
            style={{
              padding: '4px 14px',
              borderRadius: 4,
              border: '1px solid #45475a',
              backgroundColor: 'transparent',
              color: '#cdd6f4',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 500
            }}
          >
            Close
          </button>
        </div>
      </div>

      {/* ─── Log content ─────────────────────────────────── */}
      <div
        ref={containerRef}
        onScroll={() => {
          if (!containerRef.current) return
          const { scrollTop, scrollHeight, clientHeight } = containerRef.current
          setAutoScroll(scrollHeight - scrollTop - clientHeight < 40)
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 16px',
          fontSize: 12,
          lineHeight: 1.6,
          color: '#a6e3a1'
        }}
      >
        {logs.length === 0 ? (
          <span style={{ color: '#6c7086', fontStyle: 'italic' }}>
            Waiting for game output...
          </span>
        ) : (
          logs.map((line, i) => (
            <div
              key={i}
              style={{
                color: line.toLowerCase().includes('error')
                  ? '#f38ba8'
                  : line.toLowerCase().includes('warn')
                    ? '#f9e2af'
                    : '#a6e3a1',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all'
              }}
            >
              {line}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
