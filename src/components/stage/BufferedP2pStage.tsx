import { Captions, Download, Loader2, Maximize, Minimize, Pause, Play, RotateCcw, RotateCw, Wifi } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useHtmlMediaSync } from '../../hooks/useHtmlMediaSync'
import PlayerVolume from './PlayerVolume'
import { useRoomContext } from '../../hooks/useRoomContext'
import { BufferedP2pViewer, ensureP2pServiceWorker, p2pMediaUrl } from '../../lib/media/bufferedP2pStream'
import { autoChapters, chapterAt } from '../../lib/media/chapters'
import type { BufferedOffer } from '../../lib/p2p/protocol'
import { clamp, formatTime } from '../../lib/util'
import ChapterSeekBar from './ChapterSeekBar'
import { TRACKS_EVENT } from '../../lib/media/trackShare'

type Props = { offer: BufferedOffer & { peerId: string }; title: string; fallback: React.ReactNode; onAdvanced?: () => void }

/**
 * Viewer without the file: plays the host's original file bytes over the encrypted P2P
 * data channel (no re-encoding, host stays cool), through our Service Worker range
 * server, with ~60 s read-ahead in RAM. Sync is the normal Sync Mode engine.
 */
export default function BufferedP2pStage({ offer, title, fallback, onAdvanced }: Props) {
  const { ctl, snap, fullscreen, toggleFullscreen, toast } = useRoomContext()
  const dl = snap.download?.streamId === offer.streamId ? snap.download : null
  const videoRef = useRef<HTMLVideoElement>(null)
  const [sw, setSw] = useState<'pending' | 'ready' | 'unavailable'>('pending')
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(offer.duration || 0)
  const [paused, setPaused] = useState(true)
  const [waiting, setWaiting] = useState(false)
  const [scrub, setScrub] = useState<number | null>(null)
  const [aheadSec, setAheadSec] = useState(0)
  const [showUi, setShowUi] = useState(true)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let alive = true
    void ensureP2pServiceWorker().then((ok) => alive && setSw(ok ? 'ready' : 'unavailable'))
    return () => {
      alive = false
    }
  }, [])

  // Read-ahead cache fed by the host; torn down (in-flight requests aborted) on unmount/stop.
  const viewer = useMemo(
    () =>
      new BufferedP2pViewer(offer, (o, n, signal) => ctl.fetchP2pChunk(offer.peerId, offer.streamId, o, n, signal)),
    [offer, ctl],
  )
  useEffect(() => {
    viewer.attach()
    return () => viewer.dispose()
  }, [viewer])

  useHtmlMediaSync(videoRef, { kind: 'local-video', title, sourceKey: `p2p:${offer.streamId}`, enabled: sw === 'ready' })

  useEffect(() => {
    const v = videoRef.current
    if (!v || sw !== 'ready') return
    const onTime = () => setTime(v.currentTime)
    const onDur = () => setDuration(Number.isFinite(v.duration) ? v.duration : 0)
    const onPlay = () => setPaused(false)
    const onPause = () => setPaused(true)
    const onWaiting = () => setWaiting(true)
    const onReady = () => setWaiting(false)
    const events: Array<[string, () => void]> = [
      ['timeupdate', onTime],
      ['seeked', onTime],
      ['durationchange', onDur],
      ['loadedmetadata', onDur],
      ['play', onPlay],
      ['pause', onPause],
      ['waiting', onWaiting],
      ['playing', onReady],
      ['canplay', onReady],
    ]
    events.forEach(([n, fn]) => v.addEventListener(n, fn))
    // Buffer health: seconds the <video> holds ahead of the playhead.
    const timer = setInterval(() => {
      const b = v.buffered
      let ahead = 0
      for (let i = 0; i < b.length; i++) if (b.start(i) <= v.currentTime + 0.2 && b.end(i) > v.currentTime) ahead = b.end(i) - v.currentTime
      setAheadSec(ahead)
    }, 1000)
    return () => {
      clearInterval(timer)
      events.forEach(([n, fn]) => v.removeEventListener(n, fn))
      v.removeAttribute('src')
      v.load()
    }
  }, [sw])

  const chapters = useMemo(() => autoChapters(duration), [duration])

  // Phone sheet's Subtitles / Audio buttons: the Advanced engine has those panels (it opens them on arrival).
  useEffect(() => {
    if (!onAdvanced) return
    const go = () => onAdvanced()
    window.addEventListener(TRACKS_EVENT, go)
    return () => window.removeEventListener(TRACKS_EVENT, go)
  }, [onAdvanced])

  const poke = () => {
    setShowUi(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setShowUi(false), 2800)
  }
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
  }, [])

  if (sw === 'unavailable') return <>{fallback}</>

  const skip = (d: number) => {
    const v = videoRef.current
    if (!v) return
    ctl.sync.userSeek(clamp(v.currentTime + d, 0, Math.max(0, (duration || v.duration || 0) - 0.5)))
    poke()
  }
  const visible = showUi || paused
  const shown = scrub ?? time
  const idx = chapters.length ? chapterAt(chapters, shown) : -1

  return (
    <div className={`relative h-full w-full overflow-hidden bg-black ${visible ? '' : 'cursor-none'}`} onPointerMove={poke} onPointerDown={poke}>
      {sw === 'ready' ? (
        <video
          ref={videoRef}
          src={p2pMediaUrl(offer.streamId)}
          playsInline
          preload="auto"
          className="h-full w-full object-contain"
          onClick={() => ctl.sync.togglePlay()}
          onDoubleClick={toggleFullscreen}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-300">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-300" /> Preparing the P2P stream…
        </div>
      )}

      {waiting && !paused && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-white/80" />
        </div>
      )}

      <div className={`absolute top-3 left-3 z-20 flex flex-wrap gap-2 transition-opacity duration-300 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <span
          className="pill glass text-emerald-200"
          title={`Playing ${offer.name} straight from the host's disk over the encrypted peer-to-peer link — original quality, nothing re-encoded`}
        >
          <Wifi className="h-3.5 w-3.5" /> Streaming original
        </span>
        <span className={`pill glass ${aheadSec >= 8 ? 'text-slate-200' : 'text-amber-200'}`} title="Movie already downloaded ahead of the playhead">
          {Math.round(aheadSec)} s buffered
        </span>
        {dl ? (
          <span className="pill glass text-gold-bright tabular-nums" title="Downloading in the background — playback switches to your own copy when it's done">
            <Download className="h-3.5 w-3.5" /> {dl.status === 'error' ? 'Download stopped' : `Downloading ${Math.floor((dl.received / Math.max(1, dl.size)) * 100)}%`}
          </span>
        ) : (
          <button
            className="pill glass text-gold-bright hover:bg-white/10"
            onClick={() => void ctl.downloadMovie().then((e) => e && toast(e))}
            title="Copy the movie to this device in the background; playback switches to your copy when it's done (smoothest, perfect sync)"
          >
            <Download className="h-3.5 w-3.5" /> Download for smooth playback
          </button>
        )}
        {onAdvanced && (
          <button
            className="pill glass text-slate-200 hover:bg-white/10"
            onClick={onAdvanced}
            title="Built-in subtitles and other audio languages: plays the same stream in the Advanced engine"
            data-haptic="select"
          >
            <Captions className="h-3.5 w-3.5 text-cyan-300" /> Subtitles & audio
          </button>
        )}
        <button className="pill glass text-slate-300 hover:bg-white/10" onClick={() => ctl.setWatchChoice(null)} title="Choose another way to watch">
          Change
        </button>
      </div>

      {paused && !waiting && sw === 'ready' && (
        <button
          className="absolute top-1/2 left-1/2 z-10 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur transition hover:scale-105 hover:bg-black/60"
          onClick={() => ctl.sync.togglePlay()}
          aria-label="Play"
        >
          <Play className="ml-1 h-9 w-9" />
        </button>
      )}

      <div
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-10 pb-2 transition-opacity duration-300 sm:px-4 ${
          visible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <ChapterSeekBar
          duration={duration}
          time={shown}
          buffered={duration}
          chapters={chapters}
          grabber={null}
          onScrub={setScrub}
          onSeek={(t) => {
            ctl.sync.userSeek(t)
            setTime(t)
          }}
        />
        <div className="mt-1.5 flex items-center gap-1 sm:gap-2">
          <button className="stage-btn" onClick={() => skip(-10)} title="Back 10 seconds (←)" aria-label="Back 10 seconds" data-skip>
            <RotateCcw className="h-5 w-5" />
            <span className="stage-btn-num">10</span>
          </button>
          <button
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-cyan-300/80 bg-black/40 text-cyan-200 shadow-[0_0_22px_-4px] shadow-cyan-300/60 transition hover:scale-105 hover:bg-black/60 active:scale-95"
            onClick={() => ctl.sync.togglePlay()}
            aria-label={paused ? 'Play' : 'Pause'}
            data-haptic="select"
          >
            {paused ? <Play className="ml-0.5 h-5 w-5" /> : <Pause className="h-5 w-5" />}
          </button>
          <button className="stage-btn" onClick={() => skip(10)} title="Forward 10 seconds (→)" aria-label="Forward 10 seconds" data-skip>
            <RotateCw className="h-5 w-5" />
            <span className="stage-btn-num">10</span>
          </button>
          <PlayerVolume />
          <span className="ml-1 shrink-0 font-mono text-[11px] whitespace-nowrap text-slate-200 tabular-nums sm:text-sm">
            {formatTime(shown)} <span className="text-slate-500">/ {formatTime(duration)}</span>
          </span>
          {idx >= 0 && <span className="hidden text-xs text-slate-300 sm:inline">· {chapters[idx].title}</span>}
          <span className="ml-auto" />
          <button className="stage-btn" onClick={toggleFullscreen} title="Fullscreen (F)" aria-label="Fullscreen">
            {fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
        </div>
      </div>
    </div>
  )
}
