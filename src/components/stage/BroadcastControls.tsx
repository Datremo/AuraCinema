import { CircleAlert, CircleCheck, Download, FolderOpen, Loader2, MonitorUp, Radio, RefreshCcw, Share2, Square, Zap } from 'lucide-react'
import { useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { isTabCastSupported } from '../../lib/media/tabCast'
import { qualityLabel, QUALITY_TIERS, type StreamQuality } from '../../lib/media/adaptiveDirectStream'
import { formatBytes, formatStreamBadge as formatBadge, isTouchDevice } from '../../lib/util'
import { DownloadProgress } from './WatchChooser'
import CastHintToggle from './CastHintToggle'

const QUALITY_OPTIONS: Array<[StreamQuality, string]> = [
  ['auto', 'Auto · adapts to each network'],
  ...(Object.entries(QUALITY_TIERS) as Array<[StreamQuality, (typeof QUALITY_TIERS)['720p']]>).map(
    ([id, t]): [StreamQuality, string] => [id, `${id} · ${t.maxFramerate}fps · ${(t.maxBitrate / 1_000_000).toFixed(1)} Mbps`],
  ),
]

/**
 * Host-side broadcast controls in the media bar:
 *   Sync Mode (everyone plays their own copy) ⟷ Direct Stream (stream my copy to the room)
 *   Cast Tab / Screen (desktop browsers with getDisplayMedia)
 */
export default function BroadcastControls() {
  const { ctl, snap, toast } = useRoomContext()
  const [busy, setBusy] = useState(false)
  const [quality, setQuality] = useState<StreamQuality>('auto')
  const media = snap.outgoing.media
  const cast = snap.outgoing.cast
  const src = snap.source
  const activeItem = snap.queue.items[snap.queue.activeIndex]
  const hasLocalMedia =
    (src?.kind === 'local-video' && !!src.file) || (src?.kind === 'music' && !!activeItem && !!snap.musicFiles[activeItem.id])
  const castSupported = isTabCastSupported()
  const touch = isTouchDevice()

  const startStream = async () => {
    setBusy(true)
    const err = await ctl.startDirectStream(quality)
    setBusy(false)
    if (err) toast(err)
    else toast('Streaming your copy to the room')
  }

  const startCast = async () => {
    setBusy(true)
    const err = await ctl.startTabCast('motion')
    setBusy(false)
    if (err) toast(err)
  }

  const viewerMovie = src?.kind === 'local-video' && !src.file
  if (viewerMovie || (src?.kind === 'stream' && src.streamKind === 'media-stream' && src.peerId !== 'local')) return <ViewerWatchMode />
  if (!hasLocalMedia && !media && !cast && !castSupported && touch) return null

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {snap.sharingFile && !media && (
        <span className="pill border-gold/25 bg-gold/[0.06] text-gold-bright" title="Friends without this movie can stream your original file or download it, then everyone plays in sync">
          <Share2 className="h-3 w-3" /> Sharing your file · {formatBytes(snap.sharingFile.size)}
          {snap.sharingFile.playable === false ? ' · friends download it' : ' · friends stream or download it'}
        </span>
      )}
      {(hasLocalMedia || media) && (
        <div className="glass flex rounded-full p-0.5" role="radiogroup" aria-label="Sharing mode">
          <button
            role="radio"
            aria-checked={!media}
            aria-label="Sync: everyone plays the file"
            className={`rounded-full px-3 py-1 ${!media ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            onClick={() => media && ctl.stopDirectStream()}
            title="Everyone plays the real file in perfect sync — their own copy, or yours streamed/downloaded as-is (best quality)"
            data-haptic="select"
          >
            <RefreshCcw className="mr-1 inline h-3 w-3" />
            Sync <span className="hidden text-slate-400 sm:inline">· original quality</span>
          </button>
          <button
            role="radio"
            aria-checked={!!media}
            aria-label="Live stream (re-encoded)"
            className={`rounded-full px-3 py-1 ${media ? 'bg-rose-500/80 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            onClick={() => !media && !busy && void startStream()}
            disabled={busy || !hasLocalMedia}
            title="Re-encode the picture live and push it to everyone. Lower quality and uses your upload — only for files friends can't play at all"
            data-haptic="select"
          >
            {busy && !media ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : <Radio className="mr-1 inline h-3 w-3" />}
            Live stream <span className="hidden text-rose-100/70 sm:inline">· re-encoded</span>
          </button>
        </div>
      )}

      {media && (
        <select
          className="glass rounded-full border-0 bg-transparent px-3 py-1 text-xs text-slate-200 outline-none"
          value={media?.quality?.mode ?? quality}
          onChange={(e) => {
            const q = e.target.value as StreamQuality
            setQuality(q)
            if (media) ctl.setStreamQuality(q)
          }}
          aria-label="Direct Stream quality"
          title="Direct Stream quality — Auto steps down on a weak network and back up when it's clean"
        >
          {QUALITY_OPTIONS.map(([id, label]) => (
            <option key={id} value={id} className="bg-panel">
              {label}
            </option>
          ))}
        </select>
      )}

      {media && (
        <>
          <span className="pill border-rose-400/30 bg-rose-500/10 font-mono text-[11px] text-rose-100">
            LIVE{media.quality ? ` · ${qualityLabel(media.quality)}` : ''}
            {formatBadge(undefined, media.kbps) ? ` · ${formatBadge(undefined, media.kbps)}` : ''}
          </span>
          {media.audioHealth === 'blocked' && (
            <span className="pill border-amber-400/30 bg-amber-400/10 text-amber-200">
              <CircleAlert className="h-3 w-3" /> Audio capture blocked — use Tab Cast with audio
            </span>
          )}
          {media.audioHealth === 'pending' && (
            <span className="pill text-slate-400">
              <Loader2 className="h-3 w-3 animate-spin" /> Checking audio… (press play)
            </span>
          )}
          {media.audioHealth === 'ok' && (
            <span className="pill text-emerald-300">
              <CircleCheck className="h-3 w-3" /> Audio
            </span>
          )}
        </>
      )}

      {castSupported ? (
        cast ? (
          <>
            <CastHintToggle />
            <button className="btn-ghost px-2.5 py-1 text-xs text-rose-200" onClick={() => ctl.stopTabCast()}>
              <Square className="h-3 w-3" /> Stop cast
            </button>
          </>
        ) : (
          <button
            className="btn-ghost px-2.5 py-1 text-xs"
            onClick={() => void startCast()}
            disabled={busy}
            title="Share a browser tab (with its audio), a window or your screen with the room"
          >
            <MonitorUp className="h-3.5 w-3.5 text-cyan-300" /> Cast Tab / Screen
          </button>
        )
      ) : (
        !touch && (
          <span
            className="pill cursor-help text-slate-500"
            title="Tab casting needs a desktop browser with screen capture (Chrome, Edge, Firefox, Safari 13+)."
          >
            <MonitorUp className="h-3 w-3" /> Cast unavailable
          </span>
        )
      )}
    </div>
  )
}

/** Viewer side: how I'm watching the host's movie, and a one-tap switch to another way. */
function ViewerWatchMode() {
  const { ctl, snap, toast } = useRoomContext()
  const src = snap.source
  const offer = snap.p2pOffer
  const live = src?.kind === 'stream'
  const dl = snap.download
  const mode = live ? 'live' : snap.watchChoice?.mode ?? null
  const pick = (f: File | undefined) => f && ctl.loadLocalVideo(f)
  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-slate-400">How you watch:</span>
        <div className="glass flex flex-wrap rounded-full p-0.5" role="radiogroup" aria-label="How you watch this movie">
          <button
            role="radio"
            aria-checked={mode === 'stream'}
            disabled={!offer || offer.playable === false}
            className={`rounded-full px-3 py-1 disabled:opacity-40 ${mode === 'stream' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            onClick={() => {
              if (live) ctl.clearSource()
              if (offer) ctl.setWatchChoice({ title: offer.title, mode: 'stream' })
            }}
            title="Play the host's original file as it arrives (full quality)"
            data-haptic="select"
          >
            <Zap className="mr-1 inline h-3 w-3" /> Stream original
          </button>
          <button
            role="radio"
            aria-checked={mode === 'download'}
            disabled={!offer}
            className={`rounded-full px-3 py-1 disabled:opacity-40 ${mode === 'download' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'}`}
            onClick={() => {
              if (live) ctl.clearSource()
              void ctl.downloadMovie().then((e) => e && toast(e))
            }}
            title="Copy the movie to this device, then play it in perfect sync"
            data-haptic="select"
          >
            <Download className="mr-1 inline h-3 w-3" /> Download & sync
          </button>
          {live && (
            <span role="radio" aria-checked className="rounded-full bg-rose-500/80 px-3 py-1 text-white">
              <Radio className="mr-1 inline h-3 w-3" /> Live stream
            </span>
          )}
          <label className="cursor-pointer rounded-full px-3 py-1 text-slate-400 hover:text-slate-200" title="Use your own copy of the movie">
            <FolderOpen className="mr-1 inline h-3 w-3" /> My copy
            <input type="file" accept="video/*,.mkv,.mp4,.webm,.mov,.m4v" className="hidden" onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />
          </label>
        </div>
      </div>
      {dl && <DownloadProgress compact />}
    </div>
  )
}
