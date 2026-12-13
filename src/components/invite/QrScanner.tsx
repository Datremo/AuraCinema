import { Camera, ImageUp, Loader2, ScanLine, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { parseInviteInput, type RoomCredentials } from '../../lib/p2p/invite'

/**
 * Scan an invite QR with the camera (or from a screenshot / photo of one).
 * Everything happens on this device: frames are decoded in the browser and never leave it.
 * The camera turns on only after the person taps "Scan QR", and off the moment this closes.
 */
type Props = { onResult: (creds: RoomCredentials, raw: string) => void; onClose: () => void }

type Detector = { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>> }

const nativeDetector = async (): Promise<Detector | null> => {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> } })
    .BarcodeDetector
  if (!BD) return null
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? ['qr_code']
    return formats.includes('qr_code') ? new BD({ formats: ['qr_code'] }) : null
  } catch {
    return null
  }
}

/** Decode one image: the browser's own detector when it has one, else jsQR (loaded on demand). */
const decode = async (src: HTMLVideoElement | HTMLImageElement, canvas: HTMLCanvasElement, native: Detector | null): Promise<string | null> => {
  if (native) {
    try {
      const found = await native.detect(src)
      if (found[0]?.rawValue) return found[0].rawValue
    } catch {
      /* fall through to jsQR */
    }
  }
  const w = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth
  const h = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight
  if (!w || !h) return null
  const scale = Math.min(1, 720 / Math.max(w, h))
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { default: jsQR } = await import('jsqr')
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

export default function QrScanner({ onResult, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)
  const [state, setState] = useState<'starting' | 'scanning' | 'nocam'>('starting')
  const [hint, setHint] = useState<string | null>(null)

  const handle = (raw: string | null) => {
    if (!raw || doneRef.current) return false
    const creds = parseInviteInput(raw)
    if (!creds) {
      setHint('That QR code isn’t an AuraCinema invite.')
      return false
    }
    doneRef.current = true
    navigator.vibrate?.(30)
    onResult(creds, raw)
    return true
  }

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let alive = true
    canvasRef.current ??= document.createElement('canvas')
    const run = async () => {
      const native = await nativeDetector()
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
      } catch {
        if (alive) setState('nocam')
        return
      }
      if (!alive) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      const v = videoRef.current
      if (!v) return
      v.srcObject = stream
      await v.play().catch(() => {})
      setState('scanning')
      const tick = async () => {
        if (!alive || doneRef.current) return
        const raw = await decode(v, canvasRef.current!, native).catch(() => null)
        if (handle(raw)) return
        timer = setTimeout(() => void tick(), 180)
      }
      void tick()
    }
    void run()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start the camera once per open
  }, [])

  // Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const fromImage = async (file: File) => {
    setHint(null)
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const raw = await decode(img, canvasRef.current ?? document.createElement('canvas'), await nativeDetector())
      if (!raw) setHint('No QR code found in that picture. Try a clearer, closer shot.')
      else handle(raw)
    } catch {
      setHint('Couldn’t read that picture.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fade-in" role="dialog" aria-modal="true" aria-label="Scan invite QR code">
      <div className="w-full max-w-sm rounded-3xl border border-gold/25 bg-panel p-4 shadow-2xl animate-sheet-up">
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-2 font-semibold text-cream">
            <ScanLine className="h-4 w-4 text-gold" /> Scan invite QR
          </p>
          <button type="button" className="icon-btn h-9 w-9" onClick={onClose} aria-label="Close scanner">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative aspect-square overflow-hidden rounded-2xl bg-black">
          <video ref={videoRef} playsInline muted className={`h-full w-full object-cover ${state === 'scanning' ? '' : 'invisible'}`} />
          {state === 'scanning' && (
            <div className="pointer-events-none absolute inset-[14%] rounded-2xl border-2 border-gold/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
              <div className="absolute inset-x-3 top-1/2 h-0.5 animate-pulse bg-gold/80" />
            </div>
          )}
          {state === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="h-6 w-6 animate-spin text-gold" /> Starting camera…
            </div>
          )}
          {state === 'nocam' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted">
              <Camera className="h-7 w-7 text-gold/70" />
              Camera not available. Allow camera access, or pick a screenshot or photo of the QR code below.
            </div>
          )}
        </div>

        <p className="mt-3 min-h-[1.25rem] text-center text-[13px] text-muted" aria-live="polite">
          {hint ?? (state === 'scanning' ? 'Point at the QR on your friend’s screen or ticket.' : '')}
        </p>

        <button type="button" className="btn-ghost mt-2 w-full justify-center py-2.5 text-sm" onClick={() => fileRef.current?.click()}>
          <ImageUp className="h-4 w-4" /> Scan from a photo or screenshot
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void fromImage(f)
          }}
        />
      </div>
    </div>
  )
}
