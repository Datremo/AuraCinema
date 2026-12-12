import { Loader2, MicOff, Signal } from 'lucide-react'
import { useEffect, useRef } from 'react'

type Props = {
  stream: MediaStream | null
  /** Bumped when tracks are added/removed so the element re-binds. */
  version: number
  name: string
  isLocal?: boolean
  camOn: boolean
  micMuted: boolean
  className?: string
  /** Meet/Zoom-style ring while this person is talking. */
  speaking?: boolean
  compact?: boolean
  /** Remote link is (re)connecting. */
  reconnecting?: boolean
  rttMs?: number | null
  /** Extra controls (pin / expand) shown on the tile. */
  actions?: React.ReactNode
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?'

/** A single facecam tile (video only; local tile is mirrored). */
export default function VideoTile({ stream, version, name, isLocal, camOn, micMuted, className, compact, speaking, reconnecting, rttMs, actions }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (v.srcObject !== stream) v.srcObject = stream
    if (stream) void v.play().catch(() => {})
  }, [stream, version])

  const hasVideo = camOn && !!stream?.getVideoTracks().some((t) => t.readyState === 'live')

  return (
    <div className={`group/tile relative overflow-hidden bg-panel-2 ${className ?? ''}`}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        // Always muted: voice plays through <RemoteAudio/> so minimizing cams never cuts sound.
        muted
        className={`h-full w-full object-cover transition-opacity ${hasVideo ? 'opacity-100' : 'opacity-0'} ${isLocal ? '-scale-x-100' : ''}`}
      />
      {!hasVideo && (
        <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_50%_40%,#4a1520,#1a0f10_70%)]">
          <span
            className={`font-display flex items-center justify-center rounded-full border border-gold/40 bg-black/30 font-semibold text-gold-bright ${
              compact ? 'h-9 w-9 text-base' : 'h-14 w-14 text-2xl'
            }`}
          >
            {initials(name)}
          </span>
        </div>
      )}
      {reconnecting && !isLocal && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-black/55 text-[11px] text-cream/90">
          <Loader2 className="h-4 w-4 animate-spin text-gold" />
          {!compact && 'Reconnecting…'}
        </div>
      )}
      <div
        className={`pointer-events-none absolute inset-0 z-10 rounded-[inherit] transition-shadow duration-150 ${
          speaking ? 'shadow-[inset_0_0_0_2px_#f4d283,0_0_18px_rgb(244_210_131/0.45)]' : ''
        }`}
      />
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/70 to-transparent px-2 pt-4 pb-1">
        {micMuted && <MicOff className="h-3 w-3 shrink-0 text-rose-300" />}
        {!compact && <span className="truncate text-[11px] text-white/90">{isLocal ? `${name} (you)` : name}</span>}
        {!compact && !isLocal && rttMs != null && (
          <span
            className={`ml-auto flex shrink-0 items-center gap-0.5 text-[10px] ${rttMs < 150 ? 'text-emerald-300' : rttMs < 350 ? 'text-amber-300' : 'text-rose-300'}`}
            title={`Connection: ${Math.round(rttMs)} ms round trip`}
          >
            <Signal className="h-3 w-3" />
            <span className="sr-only">{Math.round(rttMs)} ms</span>
          </span>
        )}
      </div>
      {actions && (
        <div className="absolute top-1.5 right-1.5 z-20 flex gap-1 opacity-0 transition group-hover/tile:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          {actions}
        </div>
      )}
    </div>
  )
}
