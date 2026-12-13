import { Crop, Expand, Loader2, MonitorUp, Pause, Play, Radio, Shrink, Square, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import type { StageSource } from '../../lib/media/types'
import { clamp, formatStreamBadge as formatBadge } from '../../lib/util'
import CastHintToggle from './CastHintToggle'
import { cropTransform, detectContentBox, FULL_BOX, sameBox, type ContentBox } from '../../lib/media/autoCrop'

/** How the picture sits on this screen: trim black margins, fill (may crop edges), or show all. */
type FitMode = 'auto' | 'fill' | 'fit'
const FIT_KEY = 'auracinema:streamFit'
const loadFit = (): FitMode => {
  try {
    const v = localStorage.getItem(FIT_KEY)
    return v === 'fill' || v === 'fit' ? v : 'auto'
  } catch {
    return 'auto'
  }
}
const FIT_NEXT: Record<FitMode, FitMode> = { auto: 'fill', fill: 'fit', fit: 'auto' }
const FIT_LABEL: Record<FitMode, string> = { auto: 'Auto-crop', fill: 'Fill', fit: 'Fit' }

/** Chrome names a captured tab "web-contents-media-stream://…" — show something human. */
const humanTitle = (t: string) => (/^(web-contents-media-stream|screen:|window:)/i.test(t) ? 'Shared tab' : t)

type Props = { source: Extract<StageSource, { kind: 'stream' }> }

/** Live Direct File Stream / Tab Cast on the stage (viewer side, or the caster's own muted preview). */
export default function StreamStage({ source }: Props) {
  const { ctl, snap, effectiveMediaVolume, mediaVolume, setMediaVolume } = useRoomContext()
  const isLocal = source.peerId === 'local'
  const key = `${source.peerId}:${source.streamKind}`
  const b = isLocal ? null : snap.broadcasts[key]
  const cast = snap.outgoing.cast
  const stream = isLocal ? (cast?.stream ?? null) : (b?.stream ?? null)
  const version = isLocal ? 0 : (b?.streamVersion ?? 0)
  const status = b?.status ?? null
  const host = status?.hostName ?? snap.peers[source.peerId]?.presence?.displayName ?? 'Friend'
  const videoRef = useRef<HTMLVideoElement>(null)
  const [needsUnmute, setNeedsUnmute] = useState(false)
  // Re-evaluated on every snapshot (add/removetrack bumps streamVersion).
  const hasVideo = !stream || stream.getVideoTracks().length > 0
  const expectsVideo = status?.hasVideo ?? true
  // Picture actually arriving (a live stream can be "connected" yet carry nothing).
  const [flowing, setFlowing] = useState(false)
  const [stalled, setStalled] = useState(false)

  // ── Fit: trim the shared page's black margins so the movie fills the screen ──
  const boxRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<FitMode>(loadFit)
  const [crop, setCrop] = useState<ContentBox>(FULL_BOX)
  const [size, setSize] = useState({ cw: 0, ch: 0, vw: 0, vh: 0 })
  useEffect(() => {
    const box = boxRef.current
    const v = videoRef.current
    if (!box || !v) return
    const measure = () => setSize({ cw: box.clientWidth, ch: box.clientHeight, vw: v.videoWidth, vh: v.videoHeight })
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    v.addEventListener('resize', measure)
    v.addEventListener('loadedmetadata', measure)
    return () => {
      ro.disconnect()
      v.removeEventListener('resize', measure)
      v.removeEventListener('loadedmetadata', measure)
    }
  }, [])
  useEffect(() => {
    const v = videoRef.current
    if (!v || fit !== 'auto' || !flowing) return
    let pending: ContentBox | null = null
    const sample = () => {
      if (document.hidden) return
      const found = detectContentBox(v)
      if (!found) return
      // Change only when two samples agree: no jumping around on a dark or busy frame.
      if (pending && sameBox(pending, found)) setCrop((cur) => (sameBox(cur, found, 0.012) ? cur : found))
      pending = found
    }
    sample()
    const t = setInterval(sample, 1500)
    return () => clearInterval(t)
  }, [fit, flowing, stream, version])
  const cycleFit = () => {
    const next = FIT_NEXT[fit]
    setFit(next)
    try {
      localStorage.setItem(FIT_KEY, next)
    } catch {
      /* storage blocked */
    }
  }
  const transform = fit === 'auto' ? cropTransform(crop, size.vw, size.vh, size.cw, size.ch) : 'none'

  // ── Controls fade away while the movie plays; a tap brings them back ──
  const [showUi, setShowUi] = useState(true)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const poke = () => {
    setShowUi(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setShowUi(false), 3200)
  }
  useEffect(() => {
    hideTimer.current = setTimeout(() => setShowUi(false), 4000)
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current)
    }
  }, [])

  useEffect(() => {
    const v = videoRef.current
    if (!v || isLocal) return
    let resent = false
    setFlowing(false)
    setStalled(false)
    const startedAt = Date.now()
    const check = () => {
      const ok = v.videoWidth > 0 || (!expectsVideo && v.currentTime > 0)
      setFlowing(ok)
      if (ok) {
        setStalled(false)
        return
      }
      const waited = Date.now() - startedAt
      // Empty after 6 s: ask the host to send it again once; after 14 s offer other ways.
      if (waited > 6000 && !resent && source.peerId !== 'local') {
        resent = true
        ctl.requestStreamResend(source.peerId)
      }
      if (waited > 14000 && status?.status !== 'paused') setStalled(true)
    }
    const t = setInterval(check, 1000)
    v.addEventListener('resize', check)
    v.addEventListener('playing', check)
    return () => {
      clearInterval(t)
      v.removeEventListener('resize', check)
      v.removeEventListener('playing', check)
    }
  }, [stream, version, isLocal, expectsVideo, ctl, source.peerId, status?.status])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (v.srcObject !== stream) v.srcObject = stream
    if (!stream) return
    if (isLocal) {
      v.muted = true // the caster already hears their own tab
      void v.play().catch(() => {})
      return
    }
    v.muted = false
    v.play().then(
      () => setNeedsUnmute(false),
      () => {
        // Autoplay with sound was blocked: start muted, ask for one tap.
        v.muted = true
        setNeedsUnmute(true)
        void v.play().catch(() => {})
      },
    )
  }, [stream, version, isLocal])

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = clamp(effectiveMediaVolume, 0, 1)
  }, [effectiveMediaVolume])

  const unmute = () => {
    const v = videoRef.current
    if (!v) return
    v.muted = false
    void v.play().catch(() => {})
    setNeedsUnmute(false)
  }

  const paused = status?.status === 'paused'
  const isMedia = source.streamKind === 'media-stream'
  const title = humanTitle(isLocal ? (cast?.title ?? 'your screen') : (status?.title ?? (isMedia ? 'Live stream' : 'Shared tab')))
  const measured = isLocal ? formatBadge(cast?.height, cast?.kbps) : formatBadge(status?.height, status?.kbps)
  const badge = [!isLocal && status?.quality ? status.quality : null, status?.kbps === 0 ? null : measured].filter(Boolean).join(' · ')
  const uiVisible = showUi || !flowing || paused || isLocal
  const fade = `transition-opacity duration-500 ${uiVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`

  return (
    <div
      ref={boxRef}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-black ${uiVisible ? '' : 'cursor-none'}`}
      onPointerMove={poke}
      onPointerDown={poke}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        style={{ transform, transition: 'transform 700ms cubic-bezier(0.32, 0.72, 0, 1)' }}
        className={`h-full w-full ${fit === 'fill' ? 'object-cover' : 'object-contain'} ${hasVideo ? '' : 'invisible'}`}
      />

      {!isLocal && stream && expectsVideo && !flowing && !stalled && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3 text-sm text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> {paused ? `Paused by ${status?.pausedBy ?? host}` : `Tuning in to ${host}’s live stream…`}
          </div>
        </div>
      )}

      {stalled && !flowing && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-4">
          <div className="glass max-w-md rounded-3xl p-5 text-center animate-fade-in">
            <p className="font-semibold text-white">The live stream isn’t reaching you</p>
            <p className="mt-1.5 text-sm text-slate-400">
              A live stream is re-encoded on {host}’s device and squeezed through their upload, so it can be slow and soft. Streaming the
              original file, or downloading it, plays in full quality.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button className="btn-primary" onClick={() => ctl.clearSource()}>
                Watch another way
              </button>
              <button
                className="btn-ghost"
                onClick={() => {
                  setStalled(false)
                  ctl.requestStreamResend(source.peerId)
                }}
              >
                Try the live stream again
              </button>
            </div>
          </div>
        </div>
      )}

      {!hasVideo && !expectsVideo && stream && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-300">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400/20 to-indigo-500/20">
            <Radio className="h-9 w-9 text-cyan-300" />
          </div>
          <p className="max-w-sm truncate px-4 text-center text-sm">♪ {title}</p>
        </div>
      )}

      {!stream && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3 text-sm text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> Connecting to {host}’s stream…
          </div>
        </div>
      )}

      {/* Header: who's streaming what, at what quality */}
      <div className={`pointer-events-none absolute top-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 ${fade}`}>
        <span className="pill glass max-w-full text-slate-100">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
          </span>
          <span className="truncate">
            {isLocal ? (
              <>You’re casting · {title}</>
            ) : (
              <>
                Watching {host}’s {isMedia ? 'Live Stream' : 'Tab Cast'} · {title}
              </>
            )}
          </span>
        </span>
        {badge && <span className="pill glass font-mono text-[11px] text-cyan-200">{badge}</span>}
        {!isLocal && status && !status.hasAudio && flowing && (
          <span className="pill glass text-amber-200">{isMedia ? 'No audio in this stream' : 'Tab audio not shared'}</span>
        )}
        {isLocal && cast && !cast.hasAudio && (
          <span className="pill glass text-amber-200">Audio not shared — pick a Chrome tab and tick “Share tab audio”</span>
        )}
        {paused && (
          <span className="pill glass text-slate-200">
            <Pause className="h-3 w-3" /> Paused{status?.pausedBy ? ` by ${status.pausedBy}` : ''}
          </span>
        )}
      </div>

      {/* Bottom controls */}
      <div className={`absolute right-3 bottom-3 z-20 flex items-center gap-2 ${fade}`}>
        {isLocal && cast ? (
          <>
            <CastHintToggle />
            <button className="btn-ghost px-3 py-2 text-xs text-rose-200" onClick={() => ctl.stopTabCast()}>
              <Square className="h-3.5 w-3.5" /> Stop casting
            </button>
          </>
        ) : (
          <>
            {isMedia && status?.mediaKind && (
              <button className="btn-ghost px-3 py-2 text-xs" onClick={() => ctl.requestHostToggle(key)} title={`Ask ${host}’s player to ${paused ? 'resume' : 'pause'} for everyone`}>
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? 'Resume for all' : 'Pause for all'}
              </button>
            )}
            {hasVideo && (
              <button
                className="glass flex items-center gap-1.5 rounded-full px-3 py-2 text-[11px] text-slate-200"
                onClick={cycleFit}
                data-haptic="select"
                title="Auto-crop trims the shared page's black margins · Fill covers the screen · Fit shows everything"
                aria-label={`Picture: ${FIT_LABEL[fit]} (tap to change)`}
              >
                {fit === 'auto' ? <Crop className="h-3.5 w-3.5 text-cyan-300" /> : fit === 'fill' ? <Expand className="h-3.5 w-3.5 text-cyan-300" /> : <Shrink className="h-3.5 w-3.5 text-cyan-300" />}
                {FIT_LABEL[fit]}
              </button>
            )}
            <label className="glass flex items-center gap-2 rounded-full px-3 py-2 text-[11px] text-slate-300" title="Stream volume">
              {mediaVolume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-cyan-300" />}
              <span className="hidden sm:inline">Stream</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={mediaVolume}
                onChange={(e) => setMediaVolume(Number(e.target.value))}
                className="w-24"
                aria-label="Stream volume"
              />
            </label>
          </>
        )}
      </div>

      {needsUnmute && (
        <button className="absolute inset-0 z-30 flex items-center justify-center bg-black/40" onClick={unmute}>
          <span className="glass flex items-center gap-2 rounded-full px-5 py-3 text-sm font-medium text-white shadow-2xl animate-pop">
            <VolumeX className="h-4 w-4 text-cyan-300" /> Tap to Unmute Stream
          </span>
        </button>
      )}

      {isLocal && !cast && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">
          <MonitorUp className="mr-2 h-4 w-4" /> Cast ended
        </div>
      )}
    </div>
  )
}
