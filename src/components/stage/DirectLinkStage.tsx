import type Hls from 'hls.js'
import { AlertTriangle, ExternalLink, Loader2, MessageSquarePlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useHtmlMediaSync } from '../../hooks/useHtmlMediaSync'
import { useRoomContext } from '../../hooks/useRoomContext'
import type { StageSource } from '../../lib/media/types'

type Props = { source: Extract<StageSource, { kind: 'direct' }> }

/** Direct .mp4 / .m3u8 links — native <video>, with hls.js where HLS isn't native. */
export default function DirectLinkStage({ source }: Props) {
  return <DirectPlayer key={source.url} source={source} />
}

function DirectPlayer({ source }: Props) {
  const { ctl } = useRoomContext()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [posted, setPosted] = useState(false)

  useHtmlMediaSync(videoRef, { kind: 'direct', title: source.title, url: source.url, sourceKey: source.url })

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let hls: Hls | null = null
    let cancelled = false

    const fail = (why: string) => {
      if (!cancelled) {
        setFailed(why)
        setLoading(false)
      }
    }
    const onError = () => fail('The host refused cross-origin playback, or the format is not supported by this browser.')
    const onLoaded = () => setLoading(false)
    video.addEventListener('error', onError)
    video.addEventListener('loadeddata', onLoaded)

    const nativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== ''
    if (source.isHls && !nativeHls) {
      void import('hls.js').then(({ default: HlsCtor }) => {
        if (cancelled) return
        if (!HlsCtor.isSupported()) {
          fail('HLS playback is not supported in this browser.')
          return
        }
        hls = new HlsCtor({ enableWorker: true, lowLatencyMode: false, backBufferLength: 30 })
        hls.on(HlsCtor.Events.ERROR, (_evt, data) => {
          if (data.fatal) fail(`Stream blocked or unreachable (${data.details}). The host may block CORS.`)
        })
        hls.loadSource(source.url)
        hls.attachMedia(video)
      })
    } else {
      video.src = source.url
    }

    return () => {
      cancelled = true
      video.removeEventListener('error', onError)
      video.removeEventListener('loadeddata', onLoaded)
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [source.url, source.isHls])

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-black">
      <video ref={videoRef} className="h-full w-full object-contain" controls playsInline preload="auto" />
      {loading && !failed && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-300" /> Connecting to stream…
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-6">
          <div className="glass max-w-md rounded-2xl p-6 text-center">
            <AlertTriangle className="mx-auto mb-3 h-7 w-7 text-amber-300" />
            <p className="font-semibold text-white">This link can't play inside the theater</p>
            <p className="mt-1 text-sm text-slate-400">{failed}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <a className="btn-ghost" href={source.url} target="_blank" rel="noreferrer noopener">
                <ExternalLink className="h-4 w-4" /> Open in a tab
              </a>
              <button
                className="btn-ghost"
                disabled={posted}
                onClick={() => {
                  ctl.postWebsiteCard(source.url, new URL(source.url).hostname)
                  setPosted(true)
                }}
              >
                <MessageSquarePlus className="h-4 w-4" /> {posted ? 'Shared in chat' : 'Share link in chat'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
