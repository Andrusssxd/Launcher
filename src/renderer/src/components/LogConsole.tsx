import { useEffect, useRef, useCallback } from 'react'
import { useLaunchStore } from '../store/launchStore'

/**
 * Virtual-scrolled log console displaying Minecraft stdout/stderr.
 *
 * Features:
 * - Auto-scrolls to bottom on new lines
 * - Color-coded: stdout (white), stderr (yellow/red)
 * - Buffer limited to 500 lines (managed by launchStore)
 * - Collapsible via parent state
 *
 * Reads directly from `useLaunchStore` — the old `useLaunch` hook pulled a
 * dead `window.api.launch` namespace that does NOT exist in preload (D7).
 */
export function LogConsole(): JSX.Element {
  const logLines = useLaunchStore((s) => s.logLines)
  const containerRef = useRef<HTMLDivElement>(null)
  const autoScrollRef = useRef(true)

  // Auto-scroll to bottom on new lines
  useEffect(() => {
    if (autoScrollRef.current && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [logLines])

  const handleScroll = useCallback(() => {
    if (!containerRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current
    // Consider "near bottom" within 30px as auto-scroll territory
    autoScrollRef.current = scrollHeight - scrollTop - clientHeight < 30
  }, [])

  return (
    <div
      style={{
        borderTop: '1px solid #313244',
        backgroundColor: '#11111b',
        display: 'flex',
        flexDirection: 'column'
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          backgroundColor: '#181825',
          borderBottom: '1px solid #313244'
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: '#6c7086',
            textTransform: 'uppercase',
            letterSpacing: '0.5px'
          }}
        >
          Console
        </span>
        <span
          style={{
            fontSize: 11,
            color: '#6c7086'
          }}
        >
          {logLines.length} lines
        </span>
      </div>

      {/* Log content */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={{
          height: 200,
          overflowY: 'auto',
          padding: '8px 12px',
          fontFamily: "'Cascadia Code', 'Fira Code', 'JetBrains Mono', monospace",
          fontSize: 12,
          lineHeight: 1.5
        }}
      >
        {logLines.length === 0 ? (
          <span style={{ color: '#6c7086', fontStyle: 'italic' }}>
            Waiting for game output...
          </span>
        ) : (
          logLines.map((entry, i) => (
            <div
              key={i}
              style={{
                color:
                  entry.level === 'stderr'
                    ? entry.line.toLowerCase().includes('error')
                      ? '#f38ba8'
                      : '#fab387'
                    : '#cdd6f4',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all'
              }}
            >
              {entry.line}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
