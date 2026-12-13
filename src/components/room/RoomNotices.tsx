import { Loader2, Radio, RefreshCw, WifiOff, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { useIsDesktop } from '../../hooks/useMediaQuery'
import { haptic } from '../../lib/cinema/haptics'
import WatchChooser from '../stage/WatchChooser'
import { Sheet } from './TheatreChrome'

/**
 * Room-wide notices that float above the theatre:
 *  • the link banner (reconnecting / offline), with "Reconnect now"
 *  • host: "<friend> asked for a live stream" → start it in one tap
 *  • phones: the "How do you want to watch?" pop-up when a friend starts a movie
 */
export default function RoomNotices() {
  return (
    <>
      <LinkBanner />
      <StreamRequestCard />
      <WatchPrompt />
    </>
  )
}

function LinkBanner() {
  const { ctl, snap } = useRoomContext()
  const { link } = snap
  // Only after it has lasted a moment: a 1-second blip isn't worth a banner.
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (link !== 'reconnecting' && link !== 'offline') return
    const t = setTimeout(() => setShown(true), 1200)
    return () => {
      clearTimeout(t)
      setShown(false)
    }
  }, [link])
  if (!shown || (link !== 'reconnecting' && link !== 'offline')) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[88] flex justify-center px-3">
      <div className="glass pointer-events-auto flex items-center gap-2.5 rounded-full py-1.5 pr-1.5 pl-3.5 text-sm text-slate-100 shadow-2xl animate-fade-in" role="status">
        {link === 'offline' ? <WifiOff className="h-4 w-4 text-amber-300" /> : <Loader2 className="h-4 w-4 animate-spin text-gold-bright" />}
        <span>{link === 'offline' ? 'You’re offline — reconnecting when the network returns' : 'Reconnecting to your friends…'}</span>
        {link === 'reconnecting' && (
          <button className="press rounded-full bg-white/10 px-3 py-1 text-xs font-medium hover:bg-white/15" onClick={() => ctl.reconnectNow()} data-haptic="select">
            <RefreshCw className="mr-1 inline h-3 w-3" /> Now
          </button>
        )}
      </div>
    </div>
  )
}

function StreamRequestCard() {
  const { ctl, snap, toast } = useRoomContext()
  const req = snap.streamRequest
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (req) haptic('select')
  }, [req])
  if (!req || snap.outgoing.media) return null
  const start = async () => {
    setBusy(true)
    const err = await ctl.startDirectStream('auto')
    setBusy(false)
    ctl.dismissStreamRequest()
    toast(err ?? 'Live stream started')
  }
  return (
    <div className="fixed right-3 bottom-24 z-[86] w-[min(22rem,calc(100%-1.5rem))] animate-fade-in">
      <div className="glass rounded-2xl p-3.5 shadow-2xl">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-300">
            <Radio className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white">{req.name} asked for a live stream</p>
            <p className="mt-0.5 text-xs text-slate-400">Re-encodes your movie live and uses your upload. They can also stream or download your file in full quality.</p>
            <div className="mt-2.5 flex gap-2">
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void start()} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radio className="h-3.5 w-3.5" />} Start live stream
              </button>
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => ctl.dismissStreamRequest()}>
                Not now
              </button>
            </div>
          </div>
          <button className="rounded-lg p-1 text-slate-500 hover:bg-white/10" onClick={() => ctl.dismissStreamRequest()} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

/** Phones: a friend started a movie we don't have → ask how to watch it (once per movie). */
function WatchPrompt() {
  const { snap } = useRoomContext()
  const isDesktop = useIsDesktop()
  const src = snap.source
  const pending = src?.kind === 'local-video' && !src.file && !snap.download && !snap.watchChoice ? src : null
  const [dismissed, setDismissed] = useState<string | null>(null)
  const pendingTitle = pending?.title
  useEffect(() => {
    if (pendingTitle && !isDesktop) haptic('success')
  }, [pendingTitle, isDesktop])
  if (!pending || isDesktop || dismissed === pending.title) return null
  const close = () => setDismissed(pending.title)
  return (
    <Sheet title="How do you want to watch?" onClose={close}>
      <div className="px-4 pb-2">
        <WatchChooser source={pending} variant="sheet" onDone={close} />
      </div>
    </Sheet>
  )
}
