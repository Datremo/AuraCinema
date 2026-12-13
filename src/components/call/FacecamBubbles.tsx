import { ChevronLeft, EyeOff, Minimize2, PanelRight, Users, Video, X } from 'lucide-react'
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { useOrderedParticipants } from '../../hooks/useOrderedParticipants'
import { TileActions } from './ParticipantPanel'
import VideoTile from './VideoTile'
import { loadCamsMode, saveCamsMode, type CamsMode } from '../../lib/cinema/camsPref'

type Corner = 'tl' | 'tr' | 'bl' | 'br'

const cornerClass: Record<Corner, string> = {
  tl: 'top-4 left-3',
  tr: 'top-4 right-3',
  bl: 'bottom-24 left-3',
  br: 'bottom-24 right-3',
}

/**
 * Floating PiP facecams for Cinema / fullscreen / mobile. The stack is draggable
 * and snaps to the nearest corner; one tap minimizes it so subtitles stay clear.
 */
export default function FacecamBubbles({
  compact,
  startMinimized = false,
  onOpenPanel,
  topInset = 0,
}: {
  compact: boolean
  startMinimized?: boolean
  onOpenPanel?: () => void
  /** Pixels covered at the top right now (the auto-hiding top bar): bubbles step below it. */
  topInset?: number
}) {
  const participants = useOrderedParticipants()
  const { speaking } = useRoomContext()
  const [corner, setCorner] = useState<Corner>('tr')
  const [mode, setModeState] = useState<CamsMode>(() => {
    const saved = loadCamsMode()
    return saved === 'shown' && startMinimized ? 'min' : saved
  })
  const setMode = (m: CamsMode) => {
    setModeState(m)
    saveCamsMode(m)
  }
  const minimized = mode === 'min'
  const anyoneSpeaking = speaking.size > 0
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const onPointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    start.current = { x: e.clientX, y: e.clientY, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const s = start.current
    if (!s) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    if (!s.moved && Math.hypot(dx, dy) < 6) return
    s.moved = true
    setDrag({ dx, dy })
  }
  const onPointerUp = (e: ReactPointerEvent) => {
    const s = start.current
    start.current = null
    if (!s?.moved) return
    const box = boxRef.current
    const parent = box?.offsetParent as HTMLElement | null
    setDrag(null)
    if (!box || !parent) return
    const b = box.getBoundingClientRect()
    const p = parent.getBoundingClientRect()
    const cx = b.left + b.width / 2 - p.left
    const cy = b.top + b.height / 2 - p.top
    setCorner(`${cy < p.height / 2 ? 't' : 'b'}${cx < p.width / 2 ? 'l' : 'r'}` as Corner)
    e.preventDefault()
  }

  const size = compact ? 'h-20 w-20 rounded-full' : 'h-24 w-32 rounded-2xl'

  // Fully retracted: a slim tab on the screen edge (glows while someone talks).
  if (mode === 'hidden') {
    return (
      <button
        className={`press absolute top-1/2 right-0 z-30 flex h-14 w-6 -translate-y-1/2 items-center justify-center rounded-l-xl border border-r-0 border-white/10 bg-black/45 text-cream/70 backdrop-blur-md transition-all duration-300 hover:w-8 hover:bg-black/70 hover:text-cream ${
          anyoneSpeaking ? 'opacity-100 shadow-[0_0_18px_-2px] shadow-gold/60 ring-1 ring-gold/50' : 'opacity-50 hover:opacity-100'
        }`}
        onClick={() => setMode('min')}
        title={`Show the video call (${participants.length} in the theatre)`}
        aria-label={`Show the video call (${participants.length} in the theatre)`}
        data-haptic="tap"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
    )
  }

  return (
    <div
      ref={boxRef}
      className={`absolute z-30 touch-none select-none ${cornerClass[corner]} ${drag ? '' : 'transition-[top,left,right,bottom] duration-300'}`}
      style={{
        ...(drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}),
        ...(corner[0] === 't' ? { marginTop: topInset, transition: 'margin-top 300ms cubic-bezier(0.32, 0.72, 0, 1)' } : {}),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        start.current = null
        setDrag(null)
      }}
    >
      {minimized ? (
        <div className="flex items-center gap-1 animate-fade-in">
          <button
            className={`glass press flex items-center gap-2 rounded-full px-3 py-2 text-xs text-slate-200 shadow-xl ${anyoneSpeaking ? 'ring-1 ring-gold/60' : ''}`}
            onClick={() => setMode('shown')}
            title="Show cameras"
            aria-label={`Show cameras (${participants.length} in the theatre)`}
            data-haptic="tap"
          >
            <Video className="h-3.5 w-3.5 text-cyan-300" />
            <Users className="h-3.5 w-3.5" /> {participants.length}
          </button>
          <button
            className="glass press flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:text-white"
            onClick={() => setMode('hidden')}
            title="Hide the video call — tucked into the screen edge"
            aria-label="Hide the video call"
            data-haptic="tap"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        // Buttons sit on the side away from the screen edge, where a phone's top bar / system bar can't cover them.
        <div className={`flex gap-2 ${corner[0] === 'b' ? 'flex-col' : 'flex-col-reverse'} cursor-grab active:cursor-grabbing`}>
          <div className={`flex gap-1.5 ${corner[1] === 'l' ? 'self-start' : 'self-end'}`}>
            {onOpenPanel && (
              <button
                className="glass flex h-7 w-7 items-center justify-center rounded-full text-slate-300 hover:text-white"
                onClick={onOpenPanel}
                title="Dock cameras in the side panel"
                aria-label="Dock cameras in the side panel"
              >
                <PanelRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              className="glass press flex h-7 w-7 items-center justify-center rounded-full text-slate-300 hover:text-white"
              onClick={() => setMode('min')}
              title="Minimize cameras"
              aria-label="Minimize cameras"
              data-haptic="tap"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
            <button
              className="glass press flex h-7 w-7 items-center justify-center rounded-full text-slate-300 hover:text-white"
              onClick={() => setMode('hidden')}
              title="Hide the video call — watch without interruptions (voices keep playing)"
              aria-label="Hide the video call"
              data-haptic="tap"
            >
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          </div>
          {participants.map((p) => (
            <VideoTile
              key={p.id}
              stream={p.stream}
              version={p.version}
              name={p.name}
              isLocal={p.isLocal}
              camOn={p.camOn}
              micMuted={p.micMuted}
              speaking={speaking.has(p.isLocal ? 'self' : p.id)}
              compact={compact}
              reconnecting={p.reconnecting}
              actions={compact ? undefined : <TileActions id={p.id} name={p.name} />}
              className={`${size} border border-gold/25 shadow-xl shadow-black/50`}
            />
          ))}
        </div>
      )}
    </div>
  )
}
