import { Film, Type } from 'lucide-react'
import { useRoomContext } from '../../hooks/useRoomContext'

/** Motion (video, smooth frames) vs Sharp Text (browsing, crisp detail) for an active Tab Cast. */
export default function CastHintToggle() {
  const { ctl, snap } = useRoomContext()
  const hint = snap.outgoing.cast?.hint ?? 'motion'
  return (
    <div className="glass flex rounded-full p-0.5 text-[11px]" role="radiogroup" aria-label="Cast optimisation">
      <button
        role="radio"
        aria-checked={hint === 'motion'}
        className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${hint === 'motion' ? 'bg-white/15 text-white' : 'text-slate-400'}`}
        onClick={() => ctl.setCastHint('motion')}
        title="Smooth frames for video"
      >
        <Film className="h-3 w-3" /> Motion
      </button>
      <button
        role="radio"
        aria-checked={hint === 'detail'}
        className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${hint === 'detail' ? 'bg-white/15 text-white' : 'text-slate-400'}`}
        onClick={() => ctl.setCastHint('detail')}
        title="Crisp text for browsing"
      >
        <Type className="h-3 w-3" /> Sharp Text
      </button>
    </div>
  )
}
