import { CheckCircle2, CircleAlert, Download, FolderOpen, HardDriveDownload, Radio, Wifi, X, Zap } from 'lucide-react'
import { useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { haptic } from '../../lib/cinema/haptics'
import { saveFileToDevice } from '../../lib/media/movieDownload'
import type { StageSource } from '../../lib/media/types'
import { formatBytes, formatTime, normalizeTitle } from '../../lib/util'

type Source = Extract<StageSource, { kind: 'local-video' }>

/**
 * "How do you want to watch?" — shown to everyone who doesn't have the movie file:
 *   • Stream now        — the host's original file, played as it arrives (no re-encode)
 *   • Download & sync   — copy the file to this device first, then play it in perfect sync
 *   • I have the file   — pick your own copy
 *   • Live stream       — ask the host to stream it live (last resort: lower quality)
 * `variant="sheet"` is the pop-up that greets a viewer when a movie starts.
 */
export default function WatchChooser({ source, variant = 'stage', onDone }: { source: Source; variant?: 'stage' | 'sheet'; onDone?: () => void }) {
  const { ctl, snap, toast } = useRoomContext()
  const inputRef = useRef<HTMLInputElement>(null)
  const [asked, setAsked] = useState(false)
  const offer = snap.p2pOffer && normalizeTitle(snap.p2pOffer.title) === normalizeTitle(source.title) ? snap.p2pOffer : null
  const dl = snap.download && offer && snap.download.streamId === offer.streamId ? snap.download : null
  const host = source.announcedBy ?? (offer ? snap.peers[offer.peerId]?.presence?.displayName : null) ?? 'A friend'
  // Every format streams now: files this browser can't play as-is go to the Advanced engine.
  const canStream = !!offer
  const heavy = offer?.playable === false
  const liveOn = Object.values(snap.broadcasts).some((b) => b.kind === 'media-stream' && b.status?.status !== 'stopped')

  const choose = (mode: 'stream' | 'download') => {
    haptic('select')
    if (mode === 'stream') ctl.setWatchChoice({ title: source.title, mode: 'stream' })
    else
      void ctl.downloadMovie().then((err) => {
        if (err) toast(err)
      })
    onDone?.()
  }

  const askLive = () => {
    if (!offer) return
    haptic('select')
    ctl.requestLiveStream(offer.peerId)
    setAsked(true)
    toast(`Asked ${host} to start a live stream`)
  }

  const sheet = variant === 'sheet'

  return (
    <div className={sheet ? '' : 'absolute inset-0 overflow-y-auto overscroll-contain'}>
      <div className={sheet ? '' : 'flex min-h-full items-center justify-center p-3 sm:p-6'}>
        <div className={`w-full max-w-xl ${sheet ? '' : 'glass rounded-3xl p-4 animate-fade-in sm:p-6'}`}>
          <p className="eyebrow text-gold/80">Now showing</p>
          <h3 className="font-display mt-0.5 truncate text-2xl text-cream sm:text-3xl">{source.title}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {host} started it
            {source.expectedDurationSec ? ` · ${formatTime(source.expectedDurationSec)}` : ''}
            {offer ? ` · ${formatBytes(offer.size)}` : ''}
          </p>

          {dl ? (
            <DownloadProgress />
          ) : (
            <>
              {variant !== 'sheet' && <p className="mt-4 mb-2 text-sm font-medium text-slate-200">How do you want to watch?</p>}
              <div className={`grid gap-2 ${variant === 'sheet' ? 'mt-4' : ''}`}>
                <Option
                  icon={<Zap className="h-5 w-5" />}
                  tone="cyan"
                  title="Stream now"
                  badge={canStream ? 'Starts in seconds' : undefined}
                  body={
                    !offer
                      ? `Waiting for ${host} to share the file…`
                      : heavy
                        ? `Plays ${host}'s original file as it arrives, in the Advanced engine (this format needs it) — exactly their quality, built-in subtitles and audio languages. Uses no storage on this device.`
                        : `Plays ${host}'s original file as it arrives — exactly their quality, nothing re-encoded. Uses no storage on this device.`
                  }
                  disabled={!canStream}
                  recommended={canStream}
                  onClick={() => choose('stream')}
                />
                <Option
                  icon={<HardDriveDownload className="h-5 w-5" />}
                  tone="gold"
                  title="Download, then watch in sync"
                  badge={offer ? formatBytes(offer.size) : undefined}
                  body="Copies the movie to this device first, then plays it in perfect sync — smoothest on weak networks, works for every format. Deleted when you leave."
                  disabled={!offer}
                  recommended={!!offer && !canStream}
                  onClick={() => choose('download')}
                />
                <Option
                  icon={<FolderOpen className="h-5 w-5" />}
                  tone="slate"
                  title="I already have this movie"
                  body="Pick your own copy. Nothing is transferred."
                  onClick={() => inputRef.current?.click()}
                />
              </div>
              {offer && !liveOn && (
                <button
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs text-slate-400 transition hover:bg-white/5 hover:text-slate-200 disabled:opacity-50"
                  onClick={askLive}
                  disabled={asked}
                >
                  <Radio className="h-3.5 w-3.5" />
                  {asked ? `Asked ${host} for a live stream` : `Or ask ${host} for a live stream (lower quality, uses their upload)`}
                </button>
              )}
            </>
          )}

          <input
            ref={inputRef}
            type="file"
            accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) {
                haptic('success')
                ctl.loadLocalVideo(f)
                onDone?.()
              }
              e.target.value = ''
            }}
          />
        </div>
      </div>
    </div>
  )
}

const TONES = {
  cyan: 'bg-cyan-400/12 text-cyan-300',
  gold: 'bg-gold/15 text-gold-bright',
  slate: 'bg-white/8 text-slate-300',
} as const

function Option(props: {
  icon: React.ReactNode
  tone: keyof typeof TONES
  title: string
  body: string
  badge?: string
  recommended?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      className={`press group flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition sm:p-3.5 ${
        props.recommended ? 'border-gold/45 bg-gold/[0.07] hover:bg-gold/[0.12]' : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
      } disabled:cursor-not-allowed disabled:opacity-45`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${TONES[props.tone]}`}>{props.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-semibold text-white">{props.title}</span>
          {props.recommended && <span className="rounded-full bg-gold/20 px-1.5 py-px text-[10px] font-semibold tracking-wide text-gold-bright uppercase">Best</span>}
          {props.badge && <span className="text-[11px] text-slate-400">· {props.badge}</span>}
        </span>
        <span className="mt-0.5 block text-xs leading-snug text-slate-400">{props.body}</span>
      </span>
    </button>
  )
}

/** Live progress of the movie download (shared by the chooser and the media panel). */
export function DownloadProgress({ compact = false }: { compact?: boolean }) {
  const { ctl, snap } = useRoomContext()
  const dl = snap.download
  if (!dl) return null
  const pct = dl.size ? Math.min(100, (dl.received / dl.size) * 100) : 0
  const eta = dl.bps > 0 && dl.status === 'downloading' ? (dl.size - dl.received) / dl.bps : null
  const canStream = snap.p2pOffer?.streamId === dl.streamId
  return (
    <div className={`${compact ? '' : 'mt-4'} rounded-2xl border border-gold/25 bg-black/30 p-3.5`}>
      <div className="flex items-center gap-2 text-sm">
        {dl.status === 'done' ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-300" />
        ) : dl.status === 'error' ? (
          <CircleAlert className="h-4 w-4 text-rose-300" />
        ) : dl.status === 'waiting' ? (
          <Wifi className="h-4 w-4 animate-pulse text-amber-300" />
        ) : (
          <Download className="h-4 w-4 text-gold-bright" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium text-slate-100">
          {dl.status === 'done'
            ? 'Downloaded — playing your copy in sync'
            : dl.status === 'error'
              ? dl.error
              : dl.status === 'waiting'
                ? 'Waiting for the host to reconnect…'
                : `Downloading ${dl.title}`}
        </span>
        {dl.status !== 'done' && dl.status !== 'error' && (
          <button className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white" onClick={() => ctl.cancelDownload()} aria-label="Cancel download" title="Cancel download">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-gradient-to-r from-gold to-amber transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 text-[11px] text-slate-400 tabular-nums">
        <span>
          {Math.floor(pct)}% · {formatBytes(dl.received)} of {formatBytes(dl.size)}
        </span>
        {dl.status === 'downloading' && (
          <span>
            {dl.bps > 0 ? `${formatBytes(dl.bps)}/s` : 'Starting…'}
            {eta != null && eta < 360_000 ? ` · ${formatTime(eta)} left` : ''}
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {dl.status === 'error' && (
          <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void ctl.downloadMovie()}>
            <Download className="h-3.5 w-3.5" /> Try again
          </button>
        )}
        {dl.status !== 'done' && dl.status !== 'error' && canStream && snap.watchChoice?.mode !== 'stream' && (
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => ctl.setWatchChoice({ title: dl.title, mode: 'stream' })}>
            <Zap className="h-3.5 w-3.5 text-cyan-300" /> Stream while it downloads
          </button>
        )}
        {dl.status === 'done' && dl.file && (
          <>
            {snap.source?.kind === 'local-video' && snap.source.file !== dl.file && (
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => ctl.playDownloaded()}>
                Play my copy
              </button>
            )}
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => saveFileToDevice(dl.file!)} title="Keep a copy in your Downloads folder">
              <Download className="h-3.5 w-3.5" /> Save to device
            </button>
          </>
        )}
      </div>
    </div>
  )
}
