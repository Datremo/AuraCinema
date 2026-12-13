import { Pause, Volume2 } from 'lucide-react'
import { useEffect } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { haptic } from '../../lib/cinema/haptics'

/** "Paused by …" pill, 3-2-1 countdown, autoplay gesture prompt and floating reactions. */
export default function SyncOverlays() {
  const { ctl, snap } = useRoomContext()
  const { sync, reactions, source } = snap
  // 3 · 2 · 1 — felt as well as seen.
  useEffect(() => {
    if (sync.countdown != null) haptic(sync.countdown === 1 ? 'success' : 'tick')
  }, [sync.countdown])

  return (
    <>
      {sync.pausedBy && source && !sync.countdown && (
        <div className="pointer-events-none absolute top-14 left-1/2 z-30 -translate-x-1/2 animate-fade-in">
          <div className="glass flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-slate-200 shadow-lg">
            <Pause className="h-3.5 w-3.5 text-amber-300" />
            Paused by <span className="font-semibold text-white">{sync.pausedBy}</span>
          </div>
        </div>
      )}

      {sync.countdown != null && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-[2px]">
          <span
            key={sync.countdown}
            className="animate-pop bg-gradient-to-br from-cyan-300 to-indigo-400 bg-clip-text text-[9rem] leading-none font-black text-transparent drop-shadow-[0_0_40px_rgba(34,211,238,0.45)]"
          >
            {sync.countdown}
          </span>
        </div>
      )}

      {sync.needsGesture && source && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-sm">
          <button className="btn-primary px-6 py-3 text-base" onClick={() => ctl.sync.resolveGesture()}>
            <Volume2 className="h-5 w-5" /> Tap to Sync & Unmute
          </button>
        </div>
      )}

      <div className="pointer-events-none absolute right-0 bottom-0 z-30 h-full w-24 overflow-hidden sm:w-32" aria-hidden>
        {reactions.map((r) => (
          <span
            key={r.id}
            className="absolute bottom-16 animate-float-up text-4xl drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
            style={{ left: `${10 + r.x * 55}%`, ['--drift' as string]: `${(r.x - 0.5) * 50}px` }}
            title={r.senderName}
          >
            {r.emoji}
          </span>
        ))}
      </div>
    </>
  )
}
