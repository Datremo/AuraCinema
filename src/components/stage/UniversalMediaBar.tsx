import { Bookmark, BookmarkCheck, CheckCircle2, FileVideo, Link2, MonitorX, Music2, Subtitles, Timer, TriangleAlert, X } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { haptic } from '../../lib/cinema/haptics'
import { useRoomContext } from '../../hooks/useRoomContext'
import { bucketFiles, detectSource } from '../../lib/media/sourceDetect'
import { formatTime } from '../../lib/util'
import BroadcastControls from './BroadcastControls'
import PhoneScreenShare from './PhoneScreenShare'

export type MediaBarHandle = { focusLink: () => void }

/** One bar for everything: drop/pick a file, paste a YouTube / .mp4 / .m3u8 / website link. */
/** `sheet`: the phone's Media tab — every way to share, spelled out, then what's playing now. */
const UniversalMediaBar = forwardRef<MediaBarHandle, { variant?: 'bar' | 'sheet'; onDone?: () => void }>(function UniversalMediaBar(
  { variant = 'bar', onDone },
  ref,
) {
  const { ctl, snap, sendSubtitle, toast } = useRoomContext()
  const [link, setLink] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const movieRef = useRef<HTMLInputElement>(null)
  const musicRef = useRef<HTMLInputElement>(null)
  const subRef = useRef<HTMLInputElement>(null)

  useImperativeHandle(ref, () => ({ focusLink: () => inputRef.current?.focus() }), [])

  const { source } = snap
  const musicMode = source?.kind === 'music'

  const submit = () => {
    const d = detectSource(link)
    setHint(null)
    switch (d.kind) {
      case 'youtube':
        if (musicMode) {
          ctl.addYouTubeToQueue(d.url, `YouTube · ${d.videoId}`)
          toast('Added to the shared queue')
        } else ctl.loadYouTube(d.videoId, d.url, d.listId)
        break
      case 'youtube-playlist':
        ctl.loadYouTube('', d.url, d.listId)
        break
      case 'direct':
        ctl.loadDirect(d.url, d.title, d.isHls)
        break
      case 'website':
        ctl.postWebsiteCard(d.url, d.host)
        setHint('This site blocks direct embedding—posted it to chat as a link card.')
        break
      case 'invalid':
        setHint('Paste a YouTube link, a direct .mp4 / .m3u8 URL, or drop a file.')
        return
    }
    setLink('')
  }

  const bookmark = () => {
    if (ctl.saveCurrentBookmark()) {
      setSaved(true)
      toast('Saved to “Resume Tomorrow” on this device')
      setTimeout(() => setSaved(false), 2000)
    } else toast('Load something first')
  }

  const fileInputs = (
    <>
      <input
        ref={movieRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            ctl.loadLocalVideo(f)
            onDone?.()
          }
          e.target.value = ''
        }}
      />
      <input
        ref={musicRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.opus"
        className="hidden"
        onChange={(e) => {
          const files = bucketFiles(Array.from(e.target.files ?? [])).audios
          if (files.length) {
            ctl.loadMusicFiles(files)
            onDone?.()
          }
          e.target.value = ''
        }}
      />
      <input
        ref={subRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.ttml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f && !sendSubtitle(f)) toast('Load a local movie first.')
          e.target.value = ''
        }}
      />
    </>
  )

  if (variant === 'sheet') {
    const row =
      'press flex w-full items-center gap-3.5 rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 py-3 text-left transition active:bg-white/[0.07]'
    const icon = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold/10 text-gold'
    return (
      <div className="flex flex-col gap-2.5 px-2 pb-2">
        <p className="px-1 text-[11px] font-medium tracking-[0.16em] text-muted uppercase">Add to the screen</p>
        <button className={row} onClick={() => movieRef.current?.click()} data-haptic="select">
          <span className={icon}>
            <FileVideo className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-medium text-cream">Movie from this device</span>
            <span className="block text-[12px] text-muted">MKV, MP4, MOV… Friends stream it from you, or play their own copy in sync.</span>
          </span>
        </button>
        <button className={row} onClick={() => musicRef.current?.click()} data-haptic="select">
          <span className={icon}>
            <Music2 className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-medium text-cream">Music</span>
            <span className="block text-[12px] text-muted">Queue songs and host a listening party.</span>
          </span>
        </button>
        <div className={`${row} flex-col !items-stretch gap-2.5`}>
          <span className="flex items-center gap-3.5">
            <span className={icon}>
              <Link2 className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-medium text-cream">{musicMode ? 'Add a YouTube song' : 'Paste a link'}</span>
              <span className="block text-[12px] text-muted">YouTube videos & playlists, or a direct .mp4 / .m3u8 link. Plays in sync.</span>
            </span>
          </span>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!link.trim()) return
              submit()
              if (detectSource(link).kind !== 'invalid') onDone?.()
            }}
          >
            <input
              ref={inputRef}
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://…"
              className="field min-w-0 flex-1 py-2.5 text-[16px]"
              inputMode="url"
              autoComplete="off"
            />
            <button type="submit" className="btn-primary px-4" disabled={!link.trim()}>
              {musicMode ? 'Queue' : 'Play'}
            </button>
          </form>
          {hint && <span className="text-[12px] text-amber-300/90">{hint}</span>}
        </div>
        <PhoneScreenShare variant="row" onDone={() => onDone?.()} onPickMovie={(f) => ctl.loadLocalVideo(f)} />

        {source && (
          <>
            <p className="mt-3 px-1 text-[11px] font-medium tracking-[0.16em] text-muted uppercase">Playing now</p>
            <div className="rounded-2xl border border-white/8 bg-white/[0.03] p-3">
              <div className="flex min-h-5 flex-wrap items-center gap-2 text-[13px]">
                <NowShowing />
                <FileMatchBadge />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {source.kind === 'local-video' && source.file && (
                  <button className="btn-ghost justify-center py-2.5 text-[13px]" onClick={() => subRef.current?.click()}>
                    <Subtitles className="h-4 w-4" /> Add subtitles
                  </button>
                )}
                <button
                  className={`btn-ghost justify-center py-2.5 text-[13px] ${snap.sync.countdownEnabled ? 'text-cyan-200' : ''}`}
                  onClick={() => ctl.sync.setCountdownEnabled(!snap.sync.countdownEnabled)}
                >
                  <Timer className="h-4 w-4" /> 3-2-1 countdown {snap.sync.countdownEnabled ? 'on' : 'off'}
                </button>
                <button className="btn-ghost justify-center py-2.5 text-[13px]" onClick={bookmark}>
                  {saved ? <BookmarkCheck className="h-4 w-4 text-emerald-300" /> : <Bookmark className="h-4 w-4" />} Save my spot
                </button>
                <button className="btn-ghost justify-center py-2.5 text-[13px] text-slate-300" onClick={() => ctl.clearSource()}>
                  <X className="h-4 w-4" /> Close (only me)
                </button>
              </div>
              <div className="mt-2">
                <RemoveFromTheatre wide />
              </div>
            </div>
            <BroadcastControls />
          </>
        )}
        {fileInputs}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 border-b border-white/5 bg-obsidian/80 px-3 py-2 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative flex min-w-[220px] flex-1 items-center"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <Link2 className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500" />
          <input
            ref={inputRef}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder={musicMode ? 'Paste a YouTube song to queue…' : 'Paste YouTube, .mp4 or .m3u8 link…'}
            className="field py-2 pr-20 pl-9"
            inputMode="url"
            autoComplete="off"
          />
          <button type="submit" className="btn-primary absolute right-1 px-3 py-1.5 text-xs" disabled={!link.trim()}>
            {musicMode ? 'Queue' : 'Play'}
          </button>
        </form>

        <div className="flex items-center gap-1.5">
          {/* With nothing playing, the screen itself offers Movie / Music; here they switch what's on. */}
          {source && (
            <>
              <button className="btn-ghost px-2.5 py-2" onClick={() => movieRef.current?.click()} title="Open a local movie">
                <FileVideo className="h-4 w-4 text-cyan-300" />
                <span className="hidden md:inline">Movie</span>
              </button>
              <button className="btn-ghost px-2.5 py-2" onClick={() => musicRef.current?.click()} title="Add local music">
                <Music2 className="h-4 w-4 text-indigo-300" />
                <span className="hidden md:inline">Music</span>
              </button>
            </>
          )}
          {source?.kind === 'local-video' && source.file && (
            <button className="btn-ghost px-2.5 py-2" onClick={() => subRef.current?.click()} title="Add .srt/.vtt subtitles">
              <Subtitles className="h-4 w-4" />
              <span className="hidden md:inline">Subs</span>
            </button>
          )}
          <button
            className={`btn-ghost px-2.5 py-2 ${snap.sync.countdownEnabled ? 'text-cyan-200' : 'text-slate-500'}`}
            onClick={() => ctl.sync.setCountdownEnabled(!snap.sync.countdownEnabled)}
            title="3-2-1 countdown when resuming"
          >
            <Timer className="h-4 w-4" />
            <span className="hidden lg:inline">3-2-1 {snap.sync.countdownEnabled ? 'on' : 'off'}</span>
          </button>
          <button className="btn-ghost px-2.5 py-2" onClick={bookmark} disabled={!source} title="Resume Tomorrow bookmark">
            {saved ? <BookmarkCheck className="h-4 w-4 text-emerald-300" /> : <Bookmark className="h-4 w-4" />}
            <span className="hidden lg:inline">Bookmark</span>
          </button>
          {source && (
            <button
              className="btn-ghost px-2.5 py-2 text-slate-400"
              onClick={() => ctl.clearSource()}
              title="Close media (only for me)"
              aria-label="Close media for me"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {source && <RemoveFromTheatre />}
        </div>
      </div>

      <BroadcastControls />

      <div className="flex min-h-5 flex-wrap items-center gap-2 text-xs">
        <NowShowing />
        <FileMatchBadge />
        {hint && <span className="text-amber-300/90">{hint}</span>}
      </div>

      {fileInputs}
    </div>
  )
})

export default UniversalMediaBar

function NowShowing() {
  const { snap } = useRoomContext()
  const { source, loadedMedia, queue } = snap
  if (!source) return <span className="text-slate-500">Nothing playing yet</span>
  const label =
    source.kind === 'music'
      ? `♪ ${queue.items[queue.activeIndex]?.title ?? 'Music'}`
      : source.kind === 'youtube'
        ? `YouTube · ${source.title}`
        : source.kind === 'direct'
          ? `Link · ${source.title}`
          : source.kind === 'stream'
            ? source.peerId === 'local'
              ? 'Casting your screen'
              : `Live · ${snap.broadcasts[`${source.peerId}:${source.streamKind}`]?.status?.title ?? 'stream'}`
            : `Movie · ${source.title}`
  return (
    <span className="max-w-[50ch] truncate text-slate-400">
      {label}
      {loadedMedia?.durationSec ? <span className="text-slate-600"> · {formatTime(loadedMedia.durationSec)}</span> : null}
    </span>
  )
}

/** Green "Matched file ready" when every peer's local copy has the same duration. */
function FileMatchBadge() {
  const { snap } = useRoomContext()
  const { source, loadedMedia, peers } = snap
  const status = useMemo(() => {
    if (source?.kind !== 'local-video') return null
    const others = Object.values(peers).filter((p) => p.presence)
    if (!others.length) return null
    if (!loadedMedia) return { tone: 'idle' as const, text: 'Load your copy to sync' }
    const waiting: string[] = []
    const mismatched: string[] = []
    for (const p of others) {
      const lm = p.presence!.loadedMedia
      if (!lm || lm.kind !== 'local-video') waiting.push(p.presence!.displayName)
      else if (lm.durationSec && loadedMedia.durationSec && Math.abs(lm.durationSec - loadedMedia.durationSec) > 2)
        mismatched.push(`${p.presence!.displayName} (${formatTime(lm.durationSec)})`)
    }
    if (mismatched.length) return { tone: 'warn' as const, text: `Different file length: ${mismatched.join(', ')}` }
    if (waiting.length) return { tone: 'idle' as const, text: `Waiting for ${waiting.join(', ')} to load their copy` }
    return { tone: 'ok' as const, text: 'Matched file ready' }
  }, [source, loadedMedia, peers])

  if (!status) return null
  if (status.tone === 'ok')
    return (
      <span className="pill border-emerald-400/30 bg-emerald-400/10 text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" /> {status.text}
      </span>
    )
  if (status.tone === 'warn')
    return (
      <span className="pill border-amber-400/30 bg-amber-400/10 text-amber-200">
        <TriangleAlert className="h-3.5 w-3.5" /> {status.text}
      </span>
    )
  return <span className="pill text-slate-400">{status.text}</span>
}

/** Clears the shared screen for everyone (two taps, so it never happens by accident). */
export function RemoveFromTheatre({ wide = false }: { wide?: boolean }) {
  const { ctl, toast } = useRoomContext()
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      className={`btn-ghost px-2.5 py-2 ${wide ? 'w-full' : ''} ${armed ? 'border-rose-400/50 bg-rose-500/20 text-rose-100' : 'text-rose-200/80'}`}
      onClick={() => {
        if (!armed) {
          setArmed(true)
          haptic('warn')
          return
        }
        setArmed(false)
        haptic('success')
        ctl.removeFromTheatre()
        toast('Removed from the theatre for everyone')
      }}
      title="Remove what's playing from the screen for everyone"
      aria-label={armed ? 'Tap again to remove it for everyone' : 'Remove from theatre for everyone'}
    >
      <MonitorX className="h-4 w-4" />
      <span className={wide ? 'inline' : 'hidden lg:inline'}>{armed ? 'Tap again — remove for everyone' : 'Remove from theatre'}</span>
    </button>
  )
}
