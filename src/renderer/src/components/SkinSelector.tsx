import { useEffect, useRef, useState } from 'react'
import type { AppSettings } from '../../../shared/types'

interface SkinSelectorProps {
  settings: AppSettings
  onSave: (settings: Partial<AppSettings>) => Promise<void>
  onClose: () => void
}

const SCALE = 3

/** Draw a Minecraft skin as a 2D front-facing character on a canvas. */
function drawSkinCharacter(ctx: CanvasRenderingContext2D, img: HTMLImageElement): void {
  const s = SCALE
  const cw = 16 * s   // 48
  const ch = 32 * s   // 96
  ctx.clearRect(0, 0, cw, ch)
  ctx.imageSmoothingEnabled = false

  // ── helper: copy a rect from the skin texture to the canvas ──
  function part(sx: number, sy: number, w: number, h: number, dx: number, dy: number): void {
    ctx.drawImage(img, sx, sy, w, h, dx, dy, w * s, h * s)
  }

  // Texture coords (front face only — standard Minecraft 64×64 layout)
  //           sx   sy   w    h   dx             dy
  // Head:   (8,   8,   8,   8)  center-top
  // Body:   (20,  20,  8,  12)  below head
  // LArm:   (36,  48,  4,  12)  left of body (overlay layer)
  // RArm:   (44,  20,  4,  12)  right of body
  // LLeg:   (20,  48,  4,  12)  left below body (overlay layer)
  // RLeg:   (4,   20,  4,  12)  right below body

  const cx = cw / 2           // center x = 40

  // Head (base layer)
  part(8, 8, 8, 8, cx - 4 * s, 0)

  // Head overlay (hat) — on 64×64 skins at (40, 8)
  if (img.naturalHeight >= 64) {
    part(40, 8, 8, 8, cx - 4 * s, 0)
  }

  // Body
  part(20, 20, 8, 12, cx - 4 * s, 8 * s)

  // Left arm – mirror from right arm if texture is 64×32 (old format)
  // Try overlay first; if img is 64×32, the overlay coords will be clipped
  // to 0 and won't draw, so we fall back to mirroring the right arm.
  // We detect by checking if img.naturalHeight === 32 (old) or 64 (new).
  if (img.naturalHeight >= 64) {
    part(36, 48, 4, 12, cx - 8 * s, 8 * s)  // LArm from overlay
    part(20, 48, 4, 12, cx - 4 * s, 20 * s)  // LLeg from overlay
  } else {
    // Mirror right arm for left arm (flip horizontally)
    ctx.save()
    ctx.translate(cx + 4 * s, 8 * s)
    ctx.scale(-1, 1)
    ctx.drawImage(img, 44, 20, 4, 12, 0, 0, 4 * s, 12 * s)
    ctx.restore()
    // Mirror right leg for left leg
    ctx.save()
    ctx.translate(cx, 20 * s)
    ctx.scale(-1, 1)
    ctx.drawImage(img, 4, 20, 4, 12, 0, 0, 4 * s, 12 * s)
    ctx.restore()
  }

  // Right arm
  part(44, 20, 4, 12, cx + 4 * s, 8 * s)

  // Right leg
  part(4, 20, 4, 12, cx, 20 * s)
}

export function SkinSelector({ settings, onSave, onClose }: SkinSelectorProps): JSX.Element {
  const [skinPath, setSkinPath] = useState<string | null>(settings.skinPath)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [skinModel, setSkinModel] = useState<'wide' | 'slim'>(settings.skinModel)
  const [saving, setSaving] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  // Render character onto canvas whenever previewUrl changes
  useEffect(() => {
    if (!previewUrl || !canvasRef.current) return
    const img = new Image()
    img.onload = () => {
      imgRef.current = img
      const ctx = canvasRef.current!.getContext('2d')
      if (ctx) drawSkinCharacter(ctx, img)
    }
    img.src = previewUrl
  }, [previewUrl])

  // Load initial preview if skinPath exists
  useEffect(() => {
    if (settings.skinPath) {
      window.api.skin.readBase64(settings.skinPath).then(setPreviewUrl).catch(() => setPreviewUrl(null))
    }
  }, [settings.skinPath])

  const handleSelectFile = async () => {
    const path = await window.api.skin.selectFile()
    if (path) {
      setSkinPath(path)
      try {
        const dataUrl = await window.api.skin.readBase64(path)
        setPreviewUrl(dataUrl)
      } catch {
        setPreviewUrl(null)
      }
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave({ skinPath, skinModel })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="skin-selector-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 20
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 18,
              fontWeight: 700,
              color: '#e8e8ed'
            }}
          >
            Selector de Skin
          </h2>
          <button
            onClick={onClose}
            style={{
              width: 28,
              height: 28,
              borderRadius: 4,
              border: '1px solid #1e1e24',
              backgroundColor: 'transparent',
              color: '#7a7a8a',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              fontWeight: 600,
              transition: 'background-color 0.15s'
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = '#121214'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent'
            }}
          >
            ✕
          </button>
        </div>

        {/* Preview — 2D character render */}
        <div style={{ marginBottom: 20, textAlign: 'center' }}>
          {previewUrl ? (
            <canvas
              ref={canvasRef}
              width={16 * SCALE}
              height={32 * SCALE}
              className="skin-preview"
            />
          ) : (
            <div
              className="skin-preview-empty"
              style={{ width: 48, height: 96 }}
            >
              <span>Sin skin</span>
            </div>
          )}
          <p style={{ fontSize: 11, color: '#4a4a52', marginTop: 6 }}>
            {skinPath ? skinPath.split('\\').pop() : 'Ningún archivo seleccionado'}
          </p>
        </div>

        {/* Select file button */}
        <button
          onClick={handleSelectFile}
          className="skin-select-btn"
        >
          Seleccionar PNG
        </button>

        {/* Model selector */}
        <div style={{ marginTop: 16, textAlign: 'center' }}>
          <p
            style={{
              fontSize: 11,
              color: '#7a7a8a',
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              margin: '0 0 8px'
            }}
          >
            Modelo
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                fontSize: 13,
                color: skinModel === 'wide' ? '#e8e8ed' : '#7a7a8a'
              }}
            >
              <input
                type="radio"
                name="skinModel"
                value="wide"
                checked={skinModel === 'wide'}
                onChange={() => setSkinModel('wide')}
                style={{ accentColor: '#e8e8ed', cursor: 'pointer' }}
              />
              Wide (Steve)
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                fontSize: 13,
                color: skinModel === 'slim' ? '#e8e8ed' : '#7a7a8a'
              }}
            >
              <input
                type="radio"
                name="skinModel"
                value="slim"
                checked={skinModel === 'slim'}
                onChange={() => setSkinModel('slim')}
                style={{ accentColor: '#e8e8ed', cursor: 'pointer' }}
              />
              Slim (Alex)
            </label>
          </div>
        </div>

        {/* Actions */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 12,
            marginTop: 24
          }}
        >
          <button
            onClick={onClose}
            className="skin-cancel-btn"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="skin-save-btn"
          >
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}
