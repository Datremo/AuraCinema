import { Check, Film, Loader2, Lock, MonitorUp, Type, Volume2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { QUALITY_TIERS, type StreamQuality } from '../../lib/media/adaptiveDirectStream'
import { isTabCastSupported, type CastHint } from '../../lib/media/tabCast'
import { CAST_SETUP_EVENT as EVENT } from '../../lib/media/castSetupEvent'

/**
 * Screen sharing, set up in one sheet: what you're sharing (a movie vs. slides/text),
 * the quality, and what to tick in the browser's own picker. Opened from any
 * "Share your screen" button through a window event, so every entry point gets the same flow.
 */
const PREF_KEY = 'auracinema:castPrefs'

type Prefs = { hint: CastHint; quality: StreamQuality }
const loadPrefs = (): Prefs => {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null') as Partial<Prefs> | null
    return {
      hint: p?.hint === 'detail' ? 'detail' : 'motion',
      quality: p?.quality && (p.quality === 'auto' || p.quality in QUALITY_TIERS) ? p.quality : 'auto',
    }
  } catch {
    return { hint: 'motion', quality: 'auto' }
  }
}

const isChromium = () => /Chrome|Edg\//.test(navigator.userAgent) && !/Firefox/.test(navigator.userAgent)

export default function CastSetupHost() {
  const { ctl, snap, toast } = useRoomContext()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)

  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const viewers = Object.keys(snap.peers).length
  const supported = isTabCastSupported()

  const save = (p: Prefs) => {
    setPrefs(p)
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(p))
    } catch {
      /* storage blocked */
    }
  }

  const go = async () => {
    setBusy(true)
    const err = await ctl.startTabCast(prefs.hint, prefs.quality)
    setBusy(false)
    if (err) return toast(err)
    if (ctl.getSnapshot().outgoing.cast) {
      setOpen(false)
      toast(viewers ? `You're live · ${viewers} watching` : "You're live · friends see it as they join")
    }
  }

  const option = (active: boolean) =>
    `flex flex-1 flex-col items-start gap-1 rounded-2xl border p-3 text-left transition ${
      active ? 'border-gold/70 bg-gold/10 ring-1 ring-gold/40' : 'border-white/10 bg-black/25 hover:border-white/25'
    }`

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm animate-fade-in sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Share your screen"
      onClick={(e) => e.target === e.currentTarget && setOpen(false)}
    >
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-gold/25 bg-panel p-5 shadow-2xl animate-sheet-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-2xl font-semibold text-cream">Share your screen</p>
            <p className="mt-0.5 text-sm text-muted">Everyone in the theatre watches live, with sound. Nothing to download.</p>
          </div>
          <button className="icon-btn h-9 w-9 shrink-0" onClick={() => setOpen(false)} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!supported ? (
          <p className="mt-4 rounded-2xl border border-amber-300/25 bg-amber-300/10 p-3 text-sm text-amber-100">
            This browser doesn’t allow screen sharing. Phone browsers (Chrome on Android, Safari on iPhone) don’t give it to any website. Share
            from a computer’s Chrome, Edge, Firefox or Safari.
          </p>
        ) : (
          <>
            <p className="mt-5 text-xs font-medium tracking-wide text-muted uppercase">What are you sharing?</p>
            <div className="mt-2 flex gap-2" role="radiogroup" aria-label="What are you sharing">
              <button role="radio" aria-checked={prefs.hint === 'motion'} className={option(prefs.hint === 'motion')} onClick={() => save({ ...prefs, hint: 'motion' })}>
                <Film className="h-5 w-5 text-gold" />
                <span className="text-sm font-medium text-cream">Movie or video</span>
                <span className="text-[11px] text-muted">Smooth 30 fps, full size when the network allows</span>
              </button>
              <button role="radio" aria-checked={prefs.hint === 'detail'} className={option(prefs.hint === 'detail')} onClick={() => save({ ...prefs, hint: 'detail' })}>
                <Type className="h-5 w-5 text-cyan-300" />
                <span className="text-sm font-medium text-cream">Slides, docs, sites</span>
                <span className="text-[11px] text-muted">Crisp text at full size, fewer frames</span>
              </button>
            </div>

            {prefs.hint === 'motion' && (
              <>
                <p className="mt-4 text-xs font-medium tracking-wide text-muted uppercase">Quality</p>
                <div className="mt-2 grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Quality">
                  {(['auto', 'source', '1080p', '720p', '480p'] as StreamQuality[]).map((q) => (
                    <button
                      key={q}
                      role="radio"
                      aria-checked={prefs.quality === q}
                      className={`rounded-xl border py-2 text-xs ${prefs.quality === q ? 'border-gold/70 bg-gold/10 text-cream' : 'border-white/10 text-muted hover:border-white/25'}`}
                      onClick={() => save({ ...prefs, quality: q })}
                    >
                      {q === 'auto' ? 'Auto' : q === 'source' ? 'Original' : q}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-muted">
                  Auto starts at 1080p and climbs to <b className="text-cream/80">Original</b>, exactly the size and frame rate you see,
                  when the connection allows. It steps down briefly instead of freezing. Original asks for about 12 Mbps of upload
                  for each friend.
                </p>
              </>
            )}

            <div className="mt-4 space-y-2 rounded-2xl border border-white/10 bg-black/25 p-3 text-[13px] text-cream/85">
              <p className="flex gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                {isChromium() ? (
                  <span>
                    In the picker, open the <b>Chrome Tab</b> list and choose the tab playing your movie. A tab gives the sharpest picture.
                  </span>
                ) : (
                  <span>In the picker, choose the window or screen with your movie.</span>
                )}
              </p>
              <p className="flex gap-2">
                <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <span>
                  Keep <b>“Also share tab audio”</b> switched on, or friends get the picture without sound.
                </span>
              </p>
              <p className="flex gap-2">
                <MonitorUp className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <span>Put the movie’s player in fullscreen inside that tab, so friends get the film and not the web page around it.</span>
              </p>
            </div>

            <p className="mt-3 flex items-start gap-2 text-[11px] text-muted">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold/80" />
              Goes only to people in this theatre, over its encrypted peer-to-peer links (or your relay if the network needs one). Nothing is
              recorded or uploaded. Your browser shows a “sharing” bar the whole time, and you can stop at any moment.
            </p>

            {/* Always on screen, however short the phone. */}
            <div className="sticky -bottom-5 -mx-5 mt-3 -mb-5 bg-gradient-to-t from-panel via-panel to-panel/0 px-5 pt-4 pb-5">
              <button className="btn-gold w-full py-3.5 text-base" onClick={() => void go()} disabled={busy} data-haptic="success">
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <MonitorUp className="h-5 w-5" />}
                {busy ? 'Choose what to share…' : 'Choose what to share'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
