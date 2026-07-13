import type { JavaWarningDialogResult } from '../../../shared/types'

interface JavaWarningDialogProps {
  source: JavaWarningDialogResult['source']
  onClose: (result: JavaWarningDialogResult) => void
}

const overlayStyle: React.CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: 'rgba(0, 0, 0, 0.6)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
}

const dialogStyle: React.CSSProperties = {
  backgroundColor: '#141416',
  borderRadius: 8,
  border: '1px solid #2a2a32',
  padding: 28,
  maxWidth: 480,
  width: '90%',
  boxShadow: '0 8px 32px rgba(0, 0, 0, 0.4)',
}

const titleStyle: React.CSSProperties = {
  margin: '0 0 16px',
  fontSize: 18,
  fontWeight: 700,
  color: '#e8e8ed',
}

const detailRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  padding: '6px 0',
  fontSize: 13,
  borderBottom: '1px solid #1e1e24',
}

const labelStyle: React.CSSProperties = {
  color: '#7a7a8a',
  fontWeight: 600,
}

const valueStyle: React.CSSProperties = {
  color: '#e8e8ed',
  textAlign: 'right',
  fontFamily: 'monospace',
  fontSize: 12,
  maxWidth: '60%',
  wordBreak: 'break-all',
}

const buttonRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: 8,
  justifyContent: 'flex-end',
  marginTop: 20,
}

const buttonBase: React.CSSProperties = {
  padding: '8px 16px',
  borderRadius: 4,
  border: '1px solid #2a2a32',
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 600,
  transition: 'background-color 0.15s, opacity 0.15s',
}

function createButtonStyle(color: string): React.CSSProperties {
  return {
    ...buttonBase,
    backgroundColor: color,
    borderColor: color,
    color: '#ffffff',
  }
}

export function JavaWarningDialog({ source, onClose }: JavaWarningDialogProps): JSX.Element {
  const noJava = source.foundVersion === null

  const handleBrowse = async () => {
    try {
      const path = await window.api.java.selectJavaPath()
      if (path) {
        onClose({
          action: 'continue',
          source,
          manualSelection: path,
        })
      }
      // If user cancels the file dialog, stay on the warning dialog
    } catch {
      // Dialog error — stay on warning
    }
  }

  const handleContinueAnyway = () => {
    onClose({ action: 'continue', source })
  }

  const handleCancel = () => {
    onClose({ action: 'cancel', source })
  }

  return (
    <div style={overlayStyle}>
      <div style={dialogStyle} role="dialog" aria-label="Java warning">
        <h2 style={titleStyle}>
          {noJava ? 'No Java Installation Found' : 'Java Version Mismatch'}
        </h2>

        {noJava ? (
          <p style={{ fontSize: 13, color: '#7a7a8a', margin: '0 0 12px', lineHeight: 1.5 }}>
            No Java installation was found on your system. Browse to locate{' '}
            <code style={{ color: '#e8e8ed', fontSize: 12 }}>java.exe</code> manually.
          </p>
        ) : (
          <p style={{ fontSize: 13, color: '#7a7a8a', margin: '0 0 12px', lineHeight: 1.5 }}>
            The detected Java version does not meet the required version. You can
            continue anyway or select a different Java executable.
          </p>
        )}

        <div>
          <div style={detailRowStyle}>
            <span style={labelStyle}>Required</span>
            <span style={valueStyle}>Java {source.requiredVersion}</span>
          </div>

          {source.foundVersion !== null && (
            <div style={detailRowStyle}>
              <span style={labelStyle}>Found</span>
              <span style={valueStyle}>Java {source.foundVersion}</span>
            </div>
          )}

          {source.vendor && (
            <div style={detailRowStyle}>
              <span style={labelStyle}>Vendor</span>
              <span style={valueStyle}>{source.vendor}</span>
            </div>
          )}

          {source.detectionSource && source.detectionSource !== 'none' && (
            <div style={detailRowStyle}>
              <span style={labelStyle}>Source</span>
              <span style={valueStyle}>{source.detectionSource}</span>
            </div>
          )}

          {source.path && (
            <div style={detailRowStyle}>
              <span style={labelStyle}>Path</span>
              <span style={valueStyle}>{source.path}</span>
            </div>
          )}
        </div>

        <div style={buttonRowStyle}>
          {!noJava && (
            <button
              style={createButtonStyle('#2d7d46')}
              onClick={handleContinueAnyway}
              onMouseEnter={(e) => { e.currentTarget.style.opacity = '0.85' }}
              onMouseLeave={(e) => { e.currentTarget.style.opacity = '1' }}
            >
              Continue Anyway
            </button>
          )}

          <button
            style={createButtonStyle('#1a5a8c')}
            onClick={handleBrowse}
            onMouseEnter={(e) => { e.currentTarget.style.opacity = '0.85' }}
            onMouseLeave={(e) => { e.currentTarget.style.opacity = '1' }}
          >
            Browse...
          </button>

          <button
            style={{
              ...buttonBase,
              backgroundColor: 'transparent',
              color: '#7a7a8a',
            }}
            onClick={handleCancel}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#e8e8ed' }}
            onMouseLeave={(e) => { e.currentTarget.style.color = '#7a7a8a' }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
