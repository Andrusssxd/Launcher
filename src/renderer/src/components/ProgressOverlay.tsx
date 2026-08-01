import { useLaunchStore } from '../store/launchStore'

/**
 * Modal progress overlay shown during download phases.
 *
 * Displays the current stage name, a progress bar, current file name,
 * and download speed. Only renders when progress events are active.
 * Progress UI updates are throttled naturally by React's batching.
 *
 * Reads `progress` directly from `useLaunchStore` — the old `useLaunch`
 * hook subscribed to a dead `window.api.launch` namespace (D7).
 */
export function ProgressOverlay(): JSX.Element | null {
  const progress = useLaunchStore((s) => s.progress)

  if (!progress) return null

  const { stage, progress: downloadProgress } = progress
  const percent =
    downloadProgress.total > 0
      ? Math.min(100, Math.round((downloadProgress.completed / downloadProgress.total) * 100))
      : 0

  const stageLabels: Record<string, string> = {
    assets: 'Downloading Assets',
    libraries: 'Installing Libraries',
    version: 'Preparing Version',
    java: 'Downloading Java Runtime',
    update: 'Checking for Updates'
  }

  const stageLabel = stageLabels[stage] || stage

  const formatSpeed = (bytesPerSec: number): string => {
    if (bytesPerSec === 0) return ''
    if (bytesPerSec >= 1_000_000) return `${(bytesPerSec / 1_000_000).toFixed(1)} MB/s`
    if (bytesPerSec >= 1_000) return `${(bytesPerSec / 1_000).toFixed(0)} KB/s`
    return `${bytesPerSec} B/s`
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(17, 17, 27, 0.85)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100
      }}
    >
      <div
        style={{
          backgroundColor: '#1e1e2e',
          borderRadius: 12,
          padding: 24,
          width: 400,
          maxWidth: '90vw',
          border: '1px solid #313244'
        }}
      >
        {/* Stage name */}
        <h3
          style={{
            margin: '0 0 16px',
            fontSize: 16,
            fontWeight: 600,
            color: '#cdd6f4',
            textAlign: 'center'
          }}
        >
          {stageLabel}
        </h3>

        {/* Progress bar */}
        <div
          style={{
            width: '100%',
            height: 8,
            backgroundColor: '#313244',
            borderRadius: 4,
            overflow: 'hidden',
            marginBottom: 8
          }}
        >
          <div
            style={{
              width: `${percent}%`,
              height: '100%',
              backgroundColor: '#89b4fa',
              borderRadius: 4,
              transition: 'width 0.1s linear'
            }}
          />
        </div>

        {/* Progress details */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 12,
            color: '#6c7086',
            marginBottom: 4
          }}
        >
          <span>
            {downloadProgress.completed} / {downloadProgress.total}
          </span>
          <span>{percent}%</span>
        </div>

        {/* Current file */}
        {downloadProgress.current && (
          <div
            style={{
              fontSize: 11,
              color: '#585b70',
              textAlign: 'center',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {downloadProgress.current}
          </div>
        )}

        {/* Speed */}
        {formatSpeed(downloadProgress.speedBytesPerSec) && (
          <div
            style={{
              fontSize: 11,
              color: '#585b70',
              textAlign: 'center',
              marginTop: 4
            }}
          >
            {formatSpeed(downloadProgress.speedBytesPerSec)}
          </div>
        )}
      </div>
    </div>
  )
}
