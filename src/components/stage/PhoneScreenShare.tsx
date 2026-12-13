import { FileVideo, MonitorUp, Square, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { isTabCastSupported } from '../../lib/media/tabCast'
import { openCastSetup } from '../../lib/media/castSetupEvent'

/**
 * "Share my screen" for phones and tablets.
 * Screen capture uses the browser's own picker, and the browser shows that something is
 * being shared for as long as it lasts. It goes over the room's encrypted peer-to-peer links
 * only, to the people in this theatre; nothing passes through a server.
 * Most phone browsers (Chrome on Android, Safari on iPhone) don't give websites screen
 * capture at all. There, this says so plainly and offers what does work from a phone.
 */
export default function PhoneScreenShare({
  onDone,
  onPickMovie,
  variant = 'button',
}: {
  onDone: () => void
  onPickMovie: (f: File) => void
  /** `row`: the Media tab's list style (icon, title, one-line explanation). */
  variant?: 'button' | 'row'
}) {
  const { ctl, snap } = useRoomContext()
  const [info, setInfo] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const cast = snap.outgoing.cast
  const supported = isTabCastSupported()

  if (cast)
    return (
      <button
        className="btn-ghost w-full text-rose-200"
        onClick={() => {
          ctl.stopTabCast()
          onDone()
        }}
      >
        <Square className="h-4 w-4" /> Stop sharing my screen
      </button>
    )

  return (
    <>
      <button
        className={
          variant === 'row'
            ? 'press flex w-full items-center gap-3.5 rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 py-3 text-left transition active:bg-white/[0.07]'
            : 'btn-ghost w-full'
        }
        data-haptic="select"
        onClick={() => {
          if (!supported) return setInfo(true)
          onDone()
          openCastSetup()
        }}
      >
        {variant === 'row' ? (
          <>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold/10 text-gold">
              <MonitorUp className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-cream">Share your screen</span>
              <span className="block text-[12px] text-muted">
                {supported ? 'A tab, window or screen, live with sound.' : 'Works from a computer browser. Tap to see what works on a phone.'}
              </span>
            </span>
          </>
        ) : (
          <>
            <MonitorUp className="h-4 w-4 text-cyan-300" /> Share my screen
          </>
        )}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v,.avi"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) {
            onPickMovie(f)
            setInfo(false)
            onDone()
          }
        }}
      />
      {info && (
        <div
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Screen sharing on this phone"
        >
          <div className="w-full max-w-sm rounded-3xl border border-gold/25 bg-panel p-5 shadow-2xl animate-sheet-up">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-cream">This browser can’t share a phone screen</p>
              <button className="icon-btn h-8 w-8 shrink-0" onClick={() => setInfo(false)} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-muted">
              Phone browsers (Chrome on Android, Safari on iPhone) don’t let any website capture the screen. It’s a browser rule, so no web app can do
              it. Screen sharing works from a computer’s Chrome, Edge, Firefox or Safari.
            </p>
            <p className="mt-3 text-sm text-cream/90">What works from this phone:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-muted">
              <li>
                <span className="text-cream/90">Play a video saved on this phone</span>: friends stream it from you in its original quality, with no
                re-encoding and nothing uploaded anywhere.
              </li>
              <li>Paste a YouTube or video link: everyone plays it in sync.</li>
            </ul>
            <button className="btn-gold mt-4 w-full py-3" onClick={() => fileRef.current?.click()}>
              <FileVideo className="h-4 w-4" /> Play a video from this phone
            </button>
          </div>
        </div>
      )}
    </>
  )
}
