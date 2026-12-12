import { AlertTriangle, ExternalLink, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import type { MediaKind } from '../../lib/p2p/protocol'
import type { PlayerAdapter, StageSource } from '../../lib/media/types'
import { loadYouTubeApi, YT_ERROR_TEXT, YT_STATE, type YTPlayer } from '../../lib/media/youtubeApi'

type Props = { source: Extract<StageSource, { kind: 'youtube' }> }

export default function YouTubeStage({ source }: Props) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-black">
      <YouTubePlayerView
        key={`${source.videoId}:${source.listId ?? ''}`}
        videoId={source.videoId}
        listId={source.listId}
        url={source.url}
        mediaKind="youtube"
        syncTitle={null}
        className="aspect-video max-h-full w-full"
      />
    </div>
  )
}

type ViewProps = {
  videoId: string
  listId?: string
  url: string
  mediaKind: MediaKind
  /** For music-queue items the queue title is the sync identity; null = use the video's own title. */
  syncTitle: string | null
  className?: string
  onEnded?: () => void
}

/** Official YouTube IFrame Player API wrapped as a sync adapter. */
export function YouTubePlayerView({ videoId, listId, url, mediaKind, syncTitle, className, onEnded }: ViewProps) {
  const { ctl } = useRoomContext()
  const mountRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const onEndedRef = useRef(onEnded)

  useEffect(() => {
    onEndedRef.current = onEnded
  }, [onEnded])

  useEffect(() => {
    let disposed = false
    let player: YTPlayer | null = null
    let adapter: PlayerAdapter | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    const mount = mountRef.current
    if (!mount) return
    const target = document.createElement('div')
    mount.appendChild(target)

    loadYouTubeApi()
      .then((YT) => {
        if (disposed) return
        let wasPlaying = false
        let lastT = 0
        let lastAt = performance.now()

        player = new YT.Player(target, {
          width: '100%',
          height: '100%',
          ...(videoId ? { videoId } : {}),
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            ...(listId ? { list: listId, ...(videoId ? {} : { listType: 'playlist' }) } : {}),
          },
          events: {
            onReady: (e) => {
              if (disposed) return
              const p = e.target
              setLoading(false)
              adapter = {
                kind: mediaKind,
                supportsFineRate: false,
                getCurrentTime: () => p.getCurrentTime() || 0,
                getDuration: () => p.getDuration() || 0,
                isPaused: () => {
                  const s = p.getPlayerState()
                  return s !== YT_STATE.PLAYING && s !== YT_STATE.BUFFERING
                },
                play: async () => {
                  if (p.isMuted()) p.unMute()
                  p.playVideo()
                },
                pause: () => p.pauseVideo(),
                seek: (t) => {
                  p.seekTo(t, true)
                  lastT = t
                  lastAt = performance.now()
                },
                setPlaybackRate: (r) => {
                  if (r === 1 && p.getPlaybackRate() !== 1) p.setPlaybackRate(1)
                },
                setVolume: (v) => p.setVolume(Math.round(v * 100)),
              }
              const title = p.getVideoData?.().title || 'YouTube'
              if (mediaKind === 'youtube') ctl.setSourceTitle(title)
              ctl.attachPlayer(adapter, { title: syncTitle ?? title, url, durationSec: p.getDuration() || 0 })

              // YouTube has no "seeked" event — detect scrubs by watching for time jumps.
              poll = setInterval(() => {
                const now = performance.now()
                const t = p.getCurrentTime() || 0
                const playing = p.getPlayerState() === YT_STATE.PLAYING
                const expected = lastT + (playing ? ((now - lastAt) / 1000) * (p.getPlaybackRate() || 1) : 0)
                if (Math.abs(t - expected) > 1.5) ctl.sync.localEvent('seek')
                lastT = t
                lastAt = now
                const d = p.getDuration()
                if (d) ctl.updateDuration(d)
              }, 500)
            },
            onStateChange: (e) => {
              if (disposed) return
              switch (e.data) {
                case YT_STATE.PLAYING:
                  if (!wasPlaying) ctl.sync.localEvent('play')
                  wasPlaying = true
                  break
                case YT_STATE.PAUSED:
                  if (wasPlaying) ctl.sync.localEvent('pause')
                  wasPlaying = false
                  break
                case YT_STATE.ENDED:
                  wasPlaying = false
                  ctl.sync.localEvent('ended')
                  onEndedRef.current?.()
                  break
              }
            },
            onError: (e) => {
              if (!disposed) setError(YT_ERROR_TEXT[e.data] ?? `YouTube error ${e.data}`)
            },
          },
        })
      })
      .catch((err: unknown) => {
        if (!disposed) {
          setLoading(false)
          setError(err instanceof Error ? err.message : 'Could not load YouTube.')
        }
      })

    return () => {
      disposed = true
      if (poll) clearInterval(poll)
      if (adapter) ctl.detachPlayer(adapter)
      try {
        player?.destroy()
      } catch {
        /* iframe already gone */
      }
      mount.replaceChildren()
    }
  }, [videoId, listId, url, mediaKind, syncTitle, ctl])

  return (
    <div className={`relative overflow-hidden bg-black ${className ?? ''}`}>
      <div ref={mountRef} className="absolute inset-0 [&>div]:h-full [&>iframe]:h-full [&>iframe]:w-full" />
      {loading && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-300" /> Loading YouTube…
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6">
          <div className="glass max-w-sm rounded-2xl p-5 text-center text-sm">
            <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-amber-300" />
            <p className="font-medium text-slate-100">{error}</p>
            <a className="btn-ghost mt-4" href={url} target="_blank" rel="noreferrer noopener">
              <ExternalLink className="h-4 w-4" /> Open on YouTube
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
