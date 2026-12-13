import { SmilePlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AppConfig } from '../../config/appConfig'
import { useRoomContext } from '../../hooks/useRoomContext'

/**
 * A small, quiet emoji button that floats on the screen's left edge, on every source,
 * in the theatre, in Cinema view and in fullscreen (it lives inside the fullscreen element).
 * One tap opens the emojis; they stay open for quick repeat taps and fold away by themselves.
 */
export default function QuickReactions() {
  const { ctl } = useRoomContext()
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const keepOpen = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(false), 4000)
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return (
    <div
      className="pointer-events-none absolute top-1/2 left-2 z-[35] flex -translate-y-1/2 flex-col items-center gap-1.5 sm:left-3 lg:top-auto lg:bottom-24 lg:translate-y-0"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {open && (
        <div className="pointer-events-auto flex flex-col gap-1 rounded-full border border-white/10 bg-black/45 p-1 backdrop-blur-md animate-pop-in">
          {AppConfig.reactions.map((emoji) => (
            <button
              key={emoji}
              className="flex h-11 w-11 items-center justify-center rounded-full text-2xl transition hover:scale-110 hover:bg-white/10 active:scale-90"
              onClick={() => {
                ctl.sendReaction(emoji)
                keepOpen()
              }}
              aria-label={`React ${emoji}`}
              data-haptic="tap"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      <button
        className={`pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/10 backdrop-blur-md transition ${
          open ? 'bg-gold/25 text-gold-bright opacity-100' : 'bg-black/30 text-cream/80 opacity-55 hover:opacity-100 focus-visible:opacity-100'
        }`}
        onClick={() => {
          const next = !open
          setOpen(next)
          if (next) keepOpen()
        }}
        aria-label={open ? 'Close reactions' : 'React with an emoji'}
        aria-expanded={open}
        title="React"
        data-haptic="tap"
      >
        <SmilePlus className="h-5 w-5" />
      </button>
    </div>
  )
}
