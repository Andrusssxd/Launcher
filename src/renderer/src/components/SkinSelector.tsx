import { useEffect, useRef, useState } from 'react'
import type { AppSettings } from '../../../shared/types'

interface SkinSelectorProps {
  settings: AppSettings
  onSave: (settings: Partial<AppSettings>) => Promise<void>
  onClose: () => void
}

const SCALE = 3
const PREVIEW_3D_SIZE = 96

/**
 * Minimal structural handle on the skinview3d SkinViewer instance used by the
 * 3D preview. Cape visibility in skinview3d v3 is controlled via
 * `playerObject.backEquipment` ('cape' | 'elytra' | null) — the 2.x
 * `playerObject.cape.visible` API no longer exists. Verified 2026-08 against
 * bs-community/skinview3d docs via context7.
 */
interface SkinViewerHandle {
  playerObject: { backEquipment: string | null }
  autoRotate: boolean
  dispose: () => void
}

/** Draw a Minecraft skin as a 2D front-facing character on a canvas. */
function drawSkinCharacter(ctx: CanvasRenderingContext2D, img: HTMLImageElement): void {
  const s = SCALE
  const cw = 16 * s // 48
  const ch = 32 * s // 96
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

  const cx = cw / 2 // center x = 40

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
    part(36, 48, 4, 12, cx - 8 * s, 8 * s) // LArm from overlay
    part(20, 48, 4, 12, cx - 4 * s, 20 * s) // LLeg from overlay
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
  const [capePath, setCapePath] = useState<string | null>(settings.capePath)
  const [capeUrl, setCapeUrl] = useState<string | null>(null)
  const [showCape, setShowCape] = useState<boolean>(!!settings.capePath)
  const [saving, setSaving] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const preview3dRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const viewerRef = useRef<SkinViewerHandle | null>(null)
  const showCapeRef = useRef<boolean>(showCape)

  // Keep the live toggle state readable inside the 3D effect without
  // re-creating the viewer on every toggle (re-creation would reset rotation).
  useEffect(() => {
    showCapeRef.current = showCape
  }, [showCape])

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
      window.api.skin
        .readBase64(settings.skinPath)
        .then(setPreviewUrl)
        .catch(() => setPreviewUrl(null))
    }
  }, [settings.skinPath])

  // Load initial cape preview if capePath exists
  useEffect(() => {
    if (settings.capePath) {
      window.api.skin
        .readBase64(settings.capePath)
        .then(setCapeUrl)
        .catch(() => setCapeUrl(null))
    }
  }, [settings.capePath])

  // 3D rotating preview via skinview3d (dynamic import keeps it out of the
  // initial bundle). The cape is passed through the constructor option and the
  // toggle mutates playerObject.backEquipment on the live viewer.
  useEffect(() => {
    if (!previewUrl) return
    let cancelled = false
    let viewer: SkinViewerHandle | null = null

    ;(async () => {
      const skinview3d = await import('skinview3d')
      if (cancelled || !preview3dRef.current) return
      viewer = new skinview3d.SkinViewer({
        canvas: preview3dRef.current,
        width: PREVIEW_3D_SIZE,
        height: PREVIEW_3D_SIZE,
        skin: previewUrl,
        model: skinModel === 'slim' ? 'slim' : 'default',
        ...(capeUrl ? { cape: capeUrl } : {})
      })
      viewer.autoRotate = true
      // Cape visibility lives on playerObject.backEquipment in v3
      // ('cape' | 'elytra' | null); the 2.x playerObject.cape.visible is gone.
      viewer.playerObject.backEquipment = capeUrl && showCapeRef.current ? 'cape' : null
      viewerRef.current = viewer
    })()

    return () => {
      cancelled = true
      viewer?.dispose()
      viewerRef.current = null
    }
  }, [previewUrl, capeUrl, skinModel])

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

  const handleSelectCape = async () => {
    const path = await window.api.skin.selectFile()
    if (path) {
      setCapePath(path)
      setShowCape(true)
      showCapeRef.current = true
      try {
        const dataUrl = await window.api.skin.readBase64(path)
        setCapeUrl(dataUrl)
      } catch {
        setCapeUrl(null)
      }
    }
  }

  const handleToggleCape = () => {
    const next = !showCape
    setShowCape(next)
    showCapeRef.current = next
    // Mutate the live viewer so the toggle never re-creates the 3D scene.
    if (viewerRef.current) {
      viewerRef.current.playerObject.backEquipment = next ? 'cape' : null
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave({ skinPath, skinModel, capePath })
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
      <div className="skin-selector-modal" onClick={(e) => e.stopPropagation()}>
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

        {/* Preview — 3D rotating (skinview3d) + 2D character render */}
        <div style={{ marginBottom: 20, textAlign: 'center' }}>
          {previewUrl ? (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: 16,
                alignItems: 'flex-start'
              }}
            >
              <canvas
                ref={preview3dRef}
                width={PREVIEW_3D_SIZE}
                height={PREVIEW_3D_SIZE}
                className="skin-preview-3d"
              />
              <canvas
                ref={canvasRef}
                width={16 * SCALE}
                height={32 * SCALE}
                className="skin-preview"
              />
            </div>
          ) : (
            <div className="skin-preview-empty" style={{ width: 48, height: 96 }}>
              <span>Sin skin</span>
            </div>
          )}
          <p style={{ fontSize: 11, color: '#4a4a52', marginTop: 6 }}>
            {skinPath ? skinPath.split('\\').pop() : 'Ningún archivo seleccionado'}
          </p>
        </div>

        {/* Select file button */}
        <button onClick={handleSelectFile} className="skin-select-btn">
          Seleccionar PNG
        </button>

        {/* Cape selector */}
        <div style={{ marginTop: 16, textAlign: 'center' }}>
          <button onClick={handleSelectCape} className="skin-select-btn">
            Seleccionar Capa
          </button>
          <p style={{ fontSize: 11, color: '#4a4a52', marginTop: 6 }}>
            {capePath ? capePath.split('\\').pop() : 'Ninguna capa seleccionada'}
          </p>
          {capeUrl && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                cursor: 'pointer',
                marginTop: 10,
                fontSize: 13,
                color: '#7a7a8a'
              }}
            >
              <input
                type="checkbox"
                checked={showCape}
                onChange={handleToggleCape}
                style={{ accentColor: '#e8e8ed', cursor: 'pointer' }}
              />
              Mostrar capa
            </label>
          )}
        </div>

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
          <button onClick={onClose} className="skin-cancel-btn">
            Cancelar
          </button>
          <button onClick={handleSave} disabled={saving} className="skin-save-btn">
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}
