import { FileVideo, Music2, CirclePlay, MonitorUp } from 'lucide-react'
import { isTabCastSupported } from '../../lib/media/tabCast'
import { openCastSetup } from '../../lib/media/castSetupEvent'
import QuickReactions from './QuickReactions'
import { useRef, useState, type ReactNode } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { bucketFiles } from '../../lib/media/sourceDetect'
import DirectLinkStage from './DirectLinkStage'
import LocalMovieStage from './LocalMovieStage'
import MusicStage from './MusicStage'
import StreamStage from './StreamStage'
import SyncOverlays from './SyncOverlays'
import YouTubeStage from './YouTubeStage'

/**
 * The universal stage. Every source renders inside the same full-bleed box so
 * overlays (sync pills, reactions, facecams) and Phase 2 sources (Direct File
 * Stream, Tab Cast) slot in without layout changes.
 */
export default function MediaStage({ children }: { children?: ReactNode }) {
  const { ctl, snap, sendSubtitle, toast } = useRoomContext()
  const { source } = snap
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  const handleFiles = (list: FileList | File[]) => {
    const { videos, audios, subtitles, unknown } = bucketFiles(Array.from(list))
    // A subtitle dropped while watching someone else's stream can't attach to a player here: share it in chat instead.
    if (source?.kind === 'stream' && subtitles.length && !videos.length) {
      for (const s of subtitles) void ctl.sendChatFile(s).then((err) => toast(err ?? `Shared ${s.name} in chat`))
      return
    }
    if (videos[0]) ctl.loadLocalVideo(videos[0])
    if (audios.length) ctl.loadMusicFiles(audios)
    for (const s of subtitles) {
      if (!sendSubtitle(s)) toast('Load a local movie first, then drop subtitles on it.')
    }
    if (unknown.length && !videos.length && !audios.length && !subtitles.length) toast(`Unsupported file: ${unknown[0].name}`)
  }

  return (
    <div
      className={`relative h-full w-full overflow-hidden ${source ? 'bg-black' : 'bg-transparent'}`}
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        depth.current++
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        depth.current = 0
        setDragging(false)
        if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files)
      }}
    >
      {!source && <IdleDropzone onFiles={handleFiles} />}
      {source?.kind === 'local-video' && <LocalMovieStage source={source} />}
      {source?.kind === 'youtube' && <YouTubeStage source={source} />}
      {source?.kind === 'direct' && <DirectLinkStage source={source} />}
      {source?.kind === 'music' && <MusicStage />}
      {source?.kind === 'stream' && <StreamStage source={source} />}

      <SyncOverlays />
      {source && <QuickReactions />}
      {children}

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-cyan-300/70 bg-cyan-400/10 backdrop-blur-sm">
          <p className="text-lg font-semibold text-cyan-100">Drop movie, music or subtitles</p>
        </div>
      )}
    </div>
  )
}

function IdleDropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { focusMediaLink } = useRoomContext()
  const movieRef = useRef<HTMLInputElement>(null)
  const musicRef = useRef<HTMLInputElement>(null)
  const action =
    'group flex flex-col items-center gap-0.5 rounded-2xl border border-gold/25 bg-[#1a0d0f]/75 px-3 py-2.5 text-center backdrop-blur-md transition hover:border-gold/55 hover:bg-[#2a1316]/80 focus-visible:outline-2 focus-visible:outline-gold-bright sm:min-w-[9.5rem] sm:px-4 sm:py-3'
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-y-auto p-4 sm:p-5">
      {/* a soft spotlight on the empty screen */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,rgb(244_196_110/0.16),transparent_60%)]" />
      <div className="relative max-w-xl text-center animate-fade-in">
        <img
          src="/assets/auracinema/deco/cinema-cluster.webp"
          alt=""
          className="pointer-events-none mx-auto mb-2 w-[min(15rem,34vw)] drop-shadow-[0_16px_30px_rgb(0_0_0/0.7)] [@media(max-height:860px)]:hidden"
          loading="lazy"
          decoding="async"
        />
        <h2 className="font-display text-[clamp(1.35rem,3.4vw,2.4rem)] leading-tight font-semibold text-cream italic">
          Drop a movie, song, or paste a YouTube link
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-[13px] text-cream/70 sm:text-sm">
          Local files never leave your device — each friend plays their own copy in perfect sync.
        </p>
        {isTabCastSupported() && (
          <button
            className="group relative mx-auto mt-4 flex w-full max-w-md items-center gap-3 overflow-hidden rounded-2xl border border-gold/50 bg-gradient-to-r from-[#3a1d12]/90 via-[#2a1316]/90 to-[#1a0d0f]/90 px-4 py-3.5 text-left shadow-[0_10px_40px_-12px_rgb(244_196_110/0.45)] backdrop-blur-md transition hover:border-gold-bright hover:shadow-[0_14px_50px_-10px_rgb(244_196_110/0.6)] focus-visible:outline-2 focus-visible:outline-gold-bright"
            onClick={openCastSetup}
            data-haptic="select"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gold/15 ring-1 ring-gold/40 transition group-hover:bg-gold/25">
              <MonitorUp className="h-6 w-6 text-gold-bright" />
            </span>
            <span className="min-w-0">
              <span className="block text-base font-semibold text-cream sm:text-lg">Share your screen</span>
              <span className="block text-[12px] text-cream/65 sm:text-[13px]">
                Play anything in a tab and everyone watches it live, with sound. No downloads, no copies.
              </span>
            </span>
          </button>
        )}
        <div className="mt-4 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:justify-center sm:gap-2.5">
          <button className={action} onClick={() => movieRef.current?.click()}>
            <FileVideo className="h-5 w-5 text-gold" />
            <span className="text-[13px] font-medium text-cream sm:text-sm">Open Movie</span>
            <span className="hidden text-[11px] text-cream/55 sm:block">MKV, MP4, WebM, MOV</span>
          </button>
          <button className={action} onClick={() => musicRef.current?.click()}>
            <Music2 className="h-5 w-5 text-gold" />
            <span className="text-[13px] font-medium text-cream sm:text-sm">Add Music</span>
            <span className="hidden text-[11px] text-cream/55 sm:block">MP3, FLAC, M4A, WAV…</span>
          </button>
          <button className={action} onClick={focusMediaLink}>
            <CirclePlay className="h-5 w-5 text-rose-400" />
            <span className="text-[13px] font-medium text-cream sm:text-sm">Paste a Link</span>
            <span className="hidden text-[11px] text-cream/55 sm:block">YouTube, .mp4, .m3u8</span>
          </button>
        </div>
      </div>
      <input
        ref={movieRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files))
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
          if (e.target.files?.length) onFiles(Array.from(e.target.files))
          e.target.value = ''
        }}
      />
    </div>
  )
}
