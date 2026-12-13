import { AudioLines, Captions, ListVideo, Loader2, Sparkles, Maximize, Minimize, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, Settings, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useHtmlMediaSync } from '../../hooks/useHtmlMediaSync'
import { useRoomContext } from '../../hooks/useRoomContext'
import { autoChapters, chapterAt, FrameGrabber, readMediaMeta, type AudioTrackInfo, type Chapter } from '../../lib/media/chapters'
import { HybridAudio } from '../../lib/media/hybridAudio'
import { cuesAt, parseSubtitles, type Cue } from '../../lib/media/subtitles'
import { loadFlag, saveFlag } from '../../lib/storage/prefs'
import { clamp, cleanTrackLabel, formatTime, langName, normalizeTitle } from '../../lib/util'
import { clearPendingPanel, loadShareTracks, saveShareTracks, takePendingPanel, TRACKS_EVENT, type TracksPanel } from '../../lib/media/trackShare'
import type { TrackChoice } from '../../lib/p2p/protocol'
import ChapterSeekBar from './ChapterSeekBar'
import PlayerVolume from './PlayerVolume'
import { FileRevokedOverlay, Menu, MenuItem, MenuNote, ShareTracksToggle, SubtitleTools, type SubSize } from './StageMenus'

type SubTrack = { label: string; cues: Cue[]; text: string; fileName: string }

type Props = {
  file: File
  title: string
  onAdvanced: () => void
  /** Shared built-in-subtitle picks from before this time don't switch engines (the viewer chose Fast). */
  sharedSince?: number
  /** The browser couldn't really decode this file → hand over to the Advanced engine. */
  onUnsupported: (reason: string) => void
  /** Probe found the soundtrack undecodable natively (Dolby/DTS): decode it in WASM. */
  hybridAudio?: boolean
}

const CODEC_NAME: Record<string, string> = { eac3: 'Dolby Digital+', ac3: 'Dolby Digital', dts: 'DTS', truehd: 'Dolby TrueHD', aac: 'AAC', opus: 'Opus', mp3: 'MP3', flac: 'FLAC', vorbis: 'Vorbis' }
const channelName = (n: number) => (n >= 8 ? '7.1' : n >= 6 ? '5.1' : n === 2 ? 'Stereo' : n === 1 ? 'Mono' : `${n}ch`)

type DecodeCounters = HTMLVideoElement & { webkitAudioDecodedByteCount?: number; webkitVideoDecodedByteCount?: number }

/**
 * Blob URLs are revoked a moment AFTER cleanup, and a re-run of the same effect (React
 * dev double-mount, hot reload) cancels it — a URL can never die under a playing video.
 */
const revokeTimers = new Map<string, ReturnType<typeof setTimeout>>()
const keepUrl = (url: string) => {
  const t = revokeTimers.get(url)
  if (t) clearTimeout(t)
  revokeTimers.delete(url)
}
const releaseUrl = (url: string) => {
  keepUrl(url)
  revokeTimers.set(
    url,
    setTimeout(() => {
      revokeTimers.delete(url)
      URL.revokeObjectURL(url)
    }, 1500),
  )
}

const SUB_SCALE: Record<SubSize, number> = { S: 0.8, M: 1, L: 1.35 }
const SKIP_SEC = 10

/**
 * Fast engine: the browser's own <video>, reading the File straight from disk.
 * Hardware decode, zero network, zero buffering, and audio/video locked to the
 * browser's media clock — so lip-sync can't drift. Sync with friends is the same
 * SyncEngine every other stage uses.
 */
export default function NativeMovieStage({ file, title, onAdvanced, onUnsupported, hybridAudio = false, sharedSince = 0 }: Props) {
  const { ctl, snap, setSubtitleSink, toast, fullscreen, toggleFullscreen } = useRoomContext()
  const videoRef = useRef<HTMLVideoElement>(null)
  const unsupportedRef = useRef(onUnsupported)
  useEffect(() => {
    unsupportedRef.current = onUnsupported
  }, [onUnsupported])
  /** Bumped to re-open the file with a fresh URL after a read hiccup (self-healing). */
  const [gen, setGen] = useState(0)
  const url = useMemo(() => (gen >= 0 ? URL.createObjectURL(file) : ''), [file, gen])
  useEffect(() => {
    keepUrl(url)
    return () => releaseUrl(url)
  }, [url])
  const resumeRef = useRef<{ t: number; play: boolean } | null>(null)
  const recoveries = useRef(0)
  const playingRef = useRef(false)
  const glowRef = useRef<HTMLCanvasElement>(null)
  const [glow, setGlow] = useState(() => loadFlag('nativeGlow', true))
  const grabber = useMemo(() => new FrameGrabber(file), [file])
  useEffect(() => () => grabber.dispose(), [grabber])
  const [fileChapters, setFileChapters] = useState<Chapter[]>([])
  const [audioTracks, setAudioTracks] = useState<AudioTrackInfo[]>([])
  useEffect(() => {
    let alive = true
    let retry: ReturnType<typeof setTimeout> | null = null
    // Retries with backoff: the reader can lose a race with the audio decoder's start-up.
    const attempt = (n: number) => {
      void readMediaMeta(file).then((meta) => {
        if (!alive) return
        if (meta.chapters.length) setFileChapters(meta.chapters)
        if (meta.audio.length) setAudioTracks((cur) => (cur.length ? cur : meta.audio))
        if (!meta.audio.length && n < 4) retry = setTimeout(() => attempt(n + 1), [1500, 4000, 9000, 15000][n])
      })
    }
    attempt(0)
    return () => {
      alive = false
      if (retry) clearTimeout(retry)
    }
  }, [file])

  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  // File chapters, or even "Part 1…N" sections when the file has none.
  const chapters = useMemo(() => (fileChapters.length ? fileChapters : autoChapters(duration)), [fileChapters, duration])

  // ── Audio: 'native' = the <video> plays its default track; 'hybrid' = WASM decodes the
  // chosen track (Dolby/DTS, or another language) while the <video> keeps the picture.
  const [audioMode, setAudioMode] = useState<'native' | 'hybrid'>(hybridAudio ? 'hybrid' : 'native')
  const [nativeAudioOk, setNativeAudioOk] = useState(!hybridAudio)
  const [audioTrackId, setAudioTrackId] = useState<number | null>(null)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const hybridRef = useRef<HybridAudio | null>(null)
  const trackIdRef = useRef<number | null>(null)
  useEffect(() => {
    trackIdRef.current = audioTrackId
    // Language switch on the running decoder: no re-init, ~instant.
    const h = hybridRef.current
    if (h && audioTrackId != null && h.currentTrack !== audioTrackId) {
      h.selectTrack(audioTrackId).catch(() => unsupportedRef.current('This audio track can’t be decoded'))
    }
  }, [audioTrackId])
  useEffect(() => {
    const v = videoRef.current
    if (!v || audioMode !== 'hybrid') return
    const h = new HybridAudio(v, file)
    hybridRef.current = h
    h.onNeedsGesture = setSoundBlocked
    h.onError = (msg) => unsupportedRef.current(`Audio decoder stopped (${msg})`)
    h.init(trackIdRef.current ?? undefined)
      .then(() => {
        if (h.tracks.length) setAudioTracks((cur) => (cur.length ? cur : h.tracks.map((t) => ({ ...t }))))
      })
      .catch((e: unknown) =>
      unsupportedRef.current(e instanceof Error ? e.message : 'This soundtrack can’t be decoded'),
    )
    return () => {
      h.dispose()
      if (hybridRef.current === h) hybridRef.current = null
      v.muted = false
      setSoundBlocked(false)
    }
  }, [audioMode, file])

  // Hybrid mode: the <video> itself is soundless, and Chrome may suspend a soundless video
  // in a hidden tab. Never broadcast that as a room pause; resume when the tab is back.
  useEffect(() => {
    const v = videoRef.current
    if (!v || audioMode !== 'hybrid') return
    let wasPlaying = false
    let hold: ReturnType<typeof setInterval> | null = null
    const onVis = () => {
      if (document.hidden) {
        wasPlaying = !v.paused
        ctl.sync.holdLocal(1500)
        hold = setInterval(() => ctl.sync.holdLocal(1500), 1000)
        return
      }
      if (hold) clearInterval(hold)
      hold = null
      ctl.sync.holdLocal(2000)
      if (wasPlaying && v.paused && !ctl.sync.getUi().pausedBy) void v.play().catch(() => {})
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      if (hold) clearInterval(hold)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [audioMode, ctl])

  // Host side: the room already shares this file (see loadLocalVideo). Tell friends whether
  // their browsers can play it as it streams in — Dolby/DTS audio can't, so for those
  // files they download it instead (their own player decodes it).
  useEffect(() => {
    ctl.updateOfferInfo(file, { duration, playable: nativeAudioOk })
  }, [ctl, file, duration, nativeAudioOk])

  const pickAudio = (i: number, shareIt = true) => {
    const t = audioTracks[i]
    if (!t) return
    if (i === 0 && nativeAudioOk) {
      setAudioMode('native')
      setAudioTrackId(null)
    } else {
      setAudioMode('hybrid')
      setAudioTrackId(t.id)
    }
    if (shareIt) share({ kind: 'audio', mode: 'embedded', index: i, lang: t.language ?? undefined, label: cleanTrackLabel(t.label, t.language, `Track ${i + 1}`) })
    setPanel(null)
  }
  const activeAudio =
    audioMode === 'native' ? 0 : Math.max(0, audioTracks.findIndex((t) => t.id === (audioTrackId ?? audioTracks[0]?.id)))
  const [paused, setPaused] = useState(true)
  const [waiting, setWaiting] = useState(false)
  const [scrub, setScrub] = useState<number | null>(null)
  const [showUi, setShowUi] = useState(true)
  const [panel, setPanel] = useState<'audio' | 'subs' | 'chapters' | 'settings' | null>(takePendingPanel)
  const [revokedAt, setRevokedAt] = useState<number | null>(null)
  const [subs, setSubs] = useState<{ tracks: SubTrack[]; active: number | null }>({ tracks: [], active: null })
  const [shareTracks, setShareTracks] = useState(loadShareTracks)
  const share = (choice: Omit<TrackChoice, 'title'>) => {
    if (shareTracks) ctl.shareTrackChoice({ ...choice, title })
  }
  /** Adds a subtitle file's text as a track and turns it on. */
  const addSubText = (text: string, fileName: string, opts: { share: boolean }) => {
    const cues = parseSubtitles(text, fileName)
    if (!cues.length) {
      toast(`Couldn't read subtitles from ${fileName}`)
      return false
    }
    const label = fileName.replace(/\.[^.]+$/, '')
    setSubs((s) => {
      const existing = s.tracks.findIndex((t) => t.label === label)
      if (existing >= 0) return { ...s, active: existing }
      return { tracks: [...s.tracks, { label, cues, text, fileName }], active: s.tracks.length }
    })
    if (opts.share) share({ kind: 'subs', mode: 'file', fileName, label, text })
    return true
  }
  const pickSubIndex = (i: number | null) => {
    setSubs((s) => ({ ...s, active: i }))
    const t = i != null ? subs.tracks[i] : null
    share(t ? { kind: 'subs', mode: 'file', fileName: t.fileName, label: t.label, text: t.text } : { kind: 'subs', mode: 'off' })
  }

  // ── Shared subtitles / audio from someone in the room ──
  const roomSubs = snap.roomSubs && normalizeTitle(snap.roomSubs.title) === normalizeTitle(title) ? snap.roomSubs : null
  const roomAudio = snap.roomAudio && normalizeTitle(snap.roomAudio.title) === normalizeTitle(title) ? snap.roomAudio : null
  const appliedSubs = useRef(0)
  useEffect(() => {
    if (!roomSubs || appliedSubs.current === roomSubs.at) return
    appliedSubs.current = roomSubs.at
    if (roomSubs.mode === 'embedded') {
      if (roomSubs.at <= sharedSince) return
      // Built-in subtitles need the Advanced engine; it picks the same track on arrival.
      toast(`${roomSubs.mine ? 'Showing' : `${roomSubs.byName} turned on`} ${roomSubs.label || 'built-in subtitles'} — opening the Advanced engine`)
      onAdvanced()
      return
    }
    // Applying a choice made on another device (an external event), once per choice.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (roomSubs.mode === 'off') setSubs((s) => ({ ...s, active: null }))
    else if (roomSubs.text && roomSubs.fileName) addSubText(roomSubs.text, roomSubs.fileName, { share: false })
    if (!roomSubs.mine) toast(roomSubs.mode === 'off' ? `${roomSubs.byName} turned subtitles off for everyone` : `${roomSubs.byName} turned on ${roomSubs.label || 'subtitles'} for everyone`)
  }, [roomSubs]) // eslint-disable-line react-hooks/exhaustive-deps -- applies each shared choice once
  const appliedAudio = useRef(0)
  useEffect(() => {
    if (!roomAudio || !audioTracks.length || appliedAudio.current === roomAudio.at) return
    appliedAudio.current = roomAudio.at
    const byIndex = roomAudio.index != null ? audioTracks[roomAudio.index] : undefined
    let i = byIndex && (!roomAudio.lang || byIndex.language === roomAudio.lang) ? roomAudio.index! : -1
    if (i < 0) i = audioTracks.findIndex((t) => roomAudio.lang && t.language === roomAudio.lang)
    if (i < 0 && byIndex) i = roomAudio.index!
    if (i < 0) return
    pickAudio(i, false)
    if (!roomAudio.mine) toast(`${roomAudio.byName} switched the audio to ${roomAudio.label || 'another track'} for everyone`)
  }, [roomAudio, audioTracks]) // eslint-disable-line react-hooks/exhaustive-deps -- applies each shared choice once
  const addSubTextRef = useRef(addSubText)
  useEffect(() => {
    addSubTextRef.current = addSubText
  })
  // Phones: the bottom sheet's Subtitles / Audio buttons open these panels.
  useEffect(() => {
    const onOpen = (e: Event) => {
      clearPendingPanel()
      setPanel((e as CustomEvent<TracksPanel>).detail)
    }
    window.addEventListener(TRACKS_EVENT, onOpen)
    return () => window.removeEventListener(TRACKS_EVENT, onOpen)
  }, [])
  const [cue, setCue] = useState('')
  const [delayMs, setDelayMs] = useState(0)
  const [subSize, setSubSize] = useState<SubSize>('M')
  const [lift, setLift] = useState(0)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useHtmlMediaSync(videoRef, { kind: 'local-video', title, sourceKey: `${file.name}:${file.size}:${file.lastModified}` })

  // Direct Stream can capture this element (video via captureStream, audio via WebAudio).
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    ctl.setCaptureTarget({ type: 'media', el })
    return () => ctl.setCaptureTarget(null)
  }, [ctl])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    const onTime = () => setTime(v.currentTime)
    const onDur = () => setDuration(Number.isFinite(v.duration) ? v.duration : 0)
    const onPlay = () => {
      playingRef.current = true
      setPaused(false)
    }
    const onPause = () => {
      if (!resumeRef.current) playingRef.current = false
      setPaused(true)
    }
    // After a silent reconnect: same second, same play state, nothing broadcast.
    const onMeta = () => {
      const r = resumeRef.current
      if (!r) return
      resumeRef.current = null
      ctl.sync.holdLocal(2500)
      v.currentTime = r.t
      if (r.play) void v.play().catch(() => {})
    }
    const onWaiting = () => setWaiting(true)
    const onReady = () => setWaiting(false)
    // Mid-play read error: if the file is still readable, silently re-open it at the same
    // second (no pop-up, Direct Stream keeps going). Only a truly unreadable file asks the
    // user to re-pick it. An error before the first frame = browser can't open the format.
    const onError = () => {
      const at = resumeRef.current?.t ?? (v.currentTime || 0)
      const wasPlaying = resumeRef.current?.play ?? playingRef.current
      if (v.readyState < 1 && !resumeRef.current && recoveries.current === 0) {
        return unsupportedRef.current('This browser can’t open this file')
      }
      ctl.sync.holdLocal(4000)
      void file
        .slice(0, 16)
        .arrayBuffer()
        .then(
          () => {
            if (recoveries.current >= 4) return unsupportedRef.current('The browser’s decoder keeps stopping on this file')
            recoveries.current += 1
            resumeRef.current = { t: at, play: wasPlaying }
            setGen((g) => g + 1)
          },
          () => setRevokedAt(at),
        )
    }
    // Picture decoding but zero audio bytes = soundtrack codec the browser can't play
    // (AC-3 / E-AC-3 / DTS). Checked once, a few seconds into real playback.
    const audioGuard = setInterval(() => {
      const d = v as DecodeCounters
      if (v.paused || v.currentTime < 2.5 || typeof d.webkitAudioDecodedByteCount !== 'number') return
      clearInterval(audioGuard)
      if (d.webkitAudioDecodedByteCount === 0 && (d.webkitVideoDecodedByteCount ?? 1) > 0) {
        // Picture fine, soundtrack silent (Dolby/DTS) → keep the Fast picture, decode the sound in WASM.
        // Picture fine, soundtrack silent (Dolby/DTS) → keep the GPU picture, decode the sound in WASM.
        setNativeAudioOk(false)
        setAudioMode('hybrid')
      }
    }, 1000)
    const events: Array<[string, () => void]> = [
      ['timeupdate', onTime],
      ['seeked', onTime],
      ['durationchange', onDur],
      ['loadedmetadata', onDur],
      ['loadedmetadata', onMeta],
      ['play', onPlay],
      ['pause', onPause],
      ['waiting', onWaiting],
      ['playing', onReady],
      ['canplay', onReady],
      ['error', onError],
    ]
    events.forEach(([n, fn]) => v.addEventListener(n, fn))
    return () => {
      clearInterval(audioGuard)
      events.forEach(([n, fn]) => v.removeEventListener(n, fn))
    }
  }, [url, file, ctl])

  // Ambient glow: a 32×18 sample of the frame, blurred behind the picture (~free; off in Cool Mode).
  const glowOn = glow && !snap.coolMode
  useEffect(() => {
    const v = videoRef.current
    const c = glowRef.current
    if (!glowOn || !v || !c) return
    const ctx = c.getContext('2d', { alpha: false })
    if (!ctx) return
    const draw = () => {
      if (v.readyState >= 2) ctx.drawImage(v, 0, 0, c.width, c.height)
    }
    draw()
    const timer = setInterval(() => !v.paused && !document.hidden && draw(), 200)
    v.addEventListener('seeked', draw)
    v.addEventListener('loadeddata', draw)
    return () => {
      clearInterval(timer)
      v.removeEventListener('seeked', draw)
      v.removeEventListener('loadeddata', draw)
    }
  }, [glowOn, url])

  // Dropped / chat-shared .srt/.vtt/.ass land here.
  useEffect(() => {
    setSubtitleSink((sub) => {
      void sub.text().then((text) => {
        if (addSubTextRef.current(text, sub.name, { share: true })) toast(`Subtitles loaded: ${sub.name}`)
      })
    })
    return () => setSubtitleSink(null)
  }, [setSubtitleSink, toast])

  // Frame-accurate caption updates (state only changes when the visible line changes).
  useEffect(() => {
    const v = videoRef.current
    const cues = subs.active != null ? subs.tracks[subs.active]?.cues : undefined
    let last = '\u0000'
    let raf = 0
    const tick = () => {
      const text = v && cues ? cuesAt(cues, v.currentTime - delayMs / 1000) : ''
      if (text !== last) {
        last = text
        setCue(text)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [subs, delayMs])

  const poke = () => {
    setShowUi(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setShowUi(false), 2800)
  }
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current)
  }, [])

  const skip = (delta: number) => {
    const v = videoRef.current
    if (!v) return
    const end = duration || v.duration || 0
    ctl.sync.userSeek(clamp(v.currentTime + delta, 0, Math.max(0, end - 0.5)))
    poke()
  }

  const seekTo = (t: number) => {
    ctl.sync.userSeek(t)
    setTime(t)
  }

  const togglePip = async () => {
    const v = videoRef.current
    if (!v) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else await v.requestPictureInPicture()
    } catch {
      toast('Picture-in-picture is not available here')
    }
  }

  const visible = showUi || paused || panel !== null
  const shown = scrub ?? time
  const chapterIdx = chapters.length ? chapterAt(chapters, shown) : -1
  const countdown = snap.sync.countdown != null

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-black ${visible ? '' : 'cursor-none'}`}
      onPointerMove={poke}
      onPointerDown={poke}
    >
      {glowOn && (
        <canvas
          ref={glowRef}
          width={32}
          height={18}
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 opacity-60 blur-[60px] saturate-150"
        />
      )}
      <video
        ref={videoRef}
        src={url}
        playsInline
        preload="auto"
        className="relative h-full w-full object-contain"
        onClick={() => {
          setPanel(null)
          ctl.sync.togglePlay()
        }}
        onDoubleClick={toggleFullscreen}
      />

      {/* Captions */}
      {cue && (
        <div
          className="pointer-events-none absolute inset-x-0 z-10 flex justify-center px-6 transition-[bottom] duration-200"
          style={{ bottom: (visible ? 92 : 28) + lift }}
        >
          <p
            className="max-w-[90%] rounded-lg bg-black/65 px-3 py-1 text-center leading-snug font-medium whitespace-pre-line text-white"
            style={{ fontSize: `calc(clamp(15px, 2.3vw, 34px) * ${SUB_SCALE[subSize]})`, textShadow: '0 1px 3px #000' }}
          >
            {cue}
          </p>
        </div>
      )}

      {soundBlocked && (
        <button
          className="absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-full bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 shadow-2xl animate-fade-in hover:bg-cyan-300"
          onClick={() => hybridRef.current?.resumeFromGesture()}
        >
          🔊 Tap to turn on sound
        </button>
      )}

      {waiting && !paused && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-white/80" />
        </div>
      )}

      {paused && !countdown && !waiting && (
        <button
          className="absolute top-1/2 left-1/2 z-10 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur transition hover:scale-105 hover:bg-black/60"
          onClick={() => ctl.sync.togglePlay()}
          aria-label="Play"
        >
          <Play className="ml-1 h-9 w-9" />
        </button>
      )}

      {panel === 'chapters' && chapters.length > 0 && (
        <ChapterList
          chapters={chapters}
          current={chapterIdx}
          grabber={grabber}
          onPick={(c) => {
            seekTo(c.start)
            setPanel(null)
          }}
          onClose={() => setPanel(null)}
        />
      )}

      {/* Bottom control bar */}
      <div
        className={`absolute inset-x-0 bottom-0 ${panel ? 'z-40' : 'z-20'} bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-10 pb-2 transition-opacity duration-300 sm:px-4 ${
          visible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <ChapterSeekBar
          duration={duration}
          time={shown}
          buffered={duration}
          chapters={chapters}
          grabber={grabber}
          onScrub={setScrub}
          onSeek={seekTo}
        />
        <div className="mt-1.5 flex items-center gap-1 sm:gap-2">
          <button className="stage-btn" onClick={() => skip(-SKIP_SEC)} title="Back 10 seconds (←)" aria-label="Back 10 seconds" data-skip>
            <RotateCcw className="h-5 w-5" />
            <span className="stage-btn-num">10</span>
          </button>
          <button
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-cyan-300/80 bg-black/40 text-cyan-200 shadow-[0_0_22px_-4px] shadow-cyan-300/60 transition hover:scale-105 hover:bg-black/60 active:scale-95"
            onClick={() => ctl.sync.togglePlay()}
            title={paused ? 'Play (Space)' : 'Pause (Space)'}
            aria-label={paused ? 'Play' : 'Pause'}
            data-haptic="select"
          >
            {paused ? <Play className="ml-0.5 h-5 w-5" /> : <Pause className="h-5 w-5" />}
          </button>
          <button className="stage-btn" onClick={() => skip(SKIP_SEC)} title="Forward 10 seconds (→)" aria-label="Forward 10 seconds" data-skip>
            <RotateCw className="h-5 w-5" />
            <span className="stage-btn-num">10</span>
          </button>
          <PlayerVolume />
          <span className="ml-1 shrink-0 font-mono text-[11px] whitespace-nowrap text-slate-200 tabular-nums sm:text-sm">
            {formatTime(shown)} <span className="text-slate-500">/ {formatTime(duration)}</span>
          </span>
          {chapterIdx >= 0 && (
            <button
              className="hidden max-w-[16rem] truncate rounded-full px-2 py-1 text-xs text-slate-200 hover:bg-white/10 sm:block"
              onClick={() => setPanel(panel === 'chapters' ? null : 'chapters')}
              title="Chapters"
            >
              · {chapters[chapterIdx].title} ›
            </button>
          )}
          <span className="ml-auto" />
        {chapters.length > 0 && (
          <button
            className={`stage-btn ${panel === 'chapters' ? 'text-cyan-200' : ''}`}
            onClick={() => setPanel(panel === 'chapters' ? null : 'chapters')}
            title={`Chapters · ${chapters.length}`}
            aria-label={`Chapters (${chapters.length})`}
            aria-expanded={panel === 'chapters'}
          >
            <ListVideo className="h-5 w-5" />
          </button>
        )}
        <div className="relative">
          <button
            className={`stage-btn ${subs.active != null ? 'text-cyan-200' : ''}`}
            onClick={() => setPanel(panel === 'subs' ? null : 'subs')}
            title="Subtitles / CC"
            aria-label="Subtitles"
            aria-expanded={panel === 'subs'}
          >
            <Captions className="h-5 w-5" />
          </button>
          {panel === 'subs' && (
            <Menu align="right">
              <ShareTracksToggle on={shareTracks} onChange={(v) => { setShareTracks(v); saveShareTracks(v) }} />
              <MenuItem active={subs.active == null} onClick={() => pickSubIndex(null)}>
                Off
              </MenuItem>
              {subs.tracks.map((t, i) => (
                <MenuItem key={i} active={subs.active === i} onClick={() => pickSubIndex(i)}>
                  {t.label}
                </MenuItem>
              ))}
              <label className="mt-1 block w-full cursor-pointer rounded-lg border border-dashed border-white/15 px-3 py-2 text-left text-xs text-cyan-200 hover:bg-white/5">
                + Add .srt / .vtt / .ass file (or drop it on the screen)
                <input
                  type="file"
                  accept=".srt,.vtt,.ass,.ssa"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) {
                      void f.text().then((text) => addSubText(text, f.name, { share: true }))
                    }
                  }}
                />
              </label>
              <button className="mt-1 w-full rounded-lg px-3 py-2 text-left text-[11px] text-slate-400 hover:bg-white/5" onClick={onAdvanced}>
                Subtitles built into the file? Use Advanced engine →
              </button>
              <SubtitleTools
                delayMs={delayMs}
                onNudge={(d) => setDelayMs((cur) => (d === null ? 0 : clamp(cur + d, -10_000, 10_000)))}
                size={subSize}
                onSize={setSubSize}
                lift={lift}
                onLift={setLift}
              />
            </Menu>
          )}
        </div>
        <div className="relative">
          <button
            className={`stage-btn ${panel === 'audio' ? 'text-cyan-200' : ''}`}
            onClick={() => setPanel(panel === 'audio' ? null : 'audio')}
            title={audioTracks.length > 1 ? `Audio · ${langName(audioTracks[activeAudio]?.language) ?? `Track ${activeAudio + 1}`}` : 'Audio track'}
            aria-label="Audio track"
            aria-expanded={panel === 'audio'}
          >
            <AudioLines className="h-5 w-5" />
          </button>
          {panel === 'audio' && (
            <Menu align="right">
              <ShareTracksToggle on={shareTracks} onChange={(v) => { setShareTracks(v); saveShareTracks(v) }} />
              {audioTracks.length ? (
                audioTracks.map((t, i) => (
                  <MenuItem key={t.id} active={activeAudio === i} onClick={() => pickAudio(i)}>
                    {cleanTrackLabel(t.label, t.language, `Track ${i + 1}`)}
                    <span className="ml-1.5 text-[11px] text-slate-500">
                      {CODEC_NAME[t.codec] ?? t.codec.toUpperCase()} · {channelName(t.channels)}
                    </span>
                  </MenuItem>
                ))
              ) : (
                <MenuNote>Default audio track</MenuNote>
              )}
              <MenuNote>
                {audioMode === 'hybrid'
                  ? 'Sound decoded in software (Dolby / DTS / other language) while your GPU draws the picture — kept lip-synced.'
                  : 'Played by your browser’s hardware decoder.'}
              </MenuNote>
              <button className="w-full rounded-lg px-3 py-2 text-left text-[11px] text-slate-400 hover:bg-white/5" onClick={onAdvanced}>
                Problems? Use the Advanced engine →
              </button>
            </Menu>
          )}
        </div>
        <div className="relative">
          <button
            className={`stage-btn ${panel === 'settings' ? 'text-cyan-200' : ''}`}
            onClick={() => setPanel(panel === 'settings' ? null : 'settings')}
            title="Player settings"
            aria-label="Player settings"
            aria-expanded={panel === 'settings'}
          >
            <Settings className="h-5 w-5" />
          </button>
          {panel === 'settings' && (
            <Menu align="right">
              <MenuNote>
                <span className="flex items-center gap-1.5 text-emerald-200">
                  <Zap className="h-3.5 w-3.5" /> Fast engine{audioMode === 'hybrid' ? ' + HD audio' : ''}
                </span>
                Hardware-decoded by your browser: lowest CPU, no buffering, lip-synced.
              </MenuNote>
              {snap.coolMode ? (
                <MenuNote>Ambient glow is off while Cool Mode saves battery.</MenuNote>
              ) : (
                <MenuItem
                  active={glow}
                  onClick={() => {
                    saveFlag('nativeGlow', !glow)
                    setGlow(!glow)
                  }}
                >
                  <Sparkles className="mr-2 inline h-3.5 w-3.5" /> Ambient glow {glow ? 'on' : 'off'}
                </MenuItem>
              )}
              <button className="w-full rounded-lg px-3 py-2 text-left text-xs text-slate-300 hover:bg-white/5" onClick={onAdvanced}>
                Switch to the Advanced engine →
                <span className="block text-[11px] text-slate-500">For formats or built-in subtitles the browser can’t handle</span>
              </button>
            </Menu>
          )}
        </div>
          {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
            <button className="stage-btn" onClick={() => void togglePip()} title="Picture-in-picture" aria-label="Picture-in-picture">
              <PictureInPicture2 className="h-5 w-5" />
            </button>
          )}
          <button className="stage-btn" onClick={toggleFullscreen} title="Fullscreen (F)" aria-label="Fullscreen">
            {fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {revokedAt !== null && (
        <FileRevokedOverlay
          fileName={file.name}
          atLabel={formatTime(revokedAt)}
          onFile={(f) => {
            ctl.setPendingResume({ sourceType: 'local-video', urlOrFileName: f.name, title, timeSec: revokedAt })
            setRevokedAt(null)
            ctl.loadLocalVideo(f)
          }}
        />
      )}
    </div>
  )
}

/** Side panel of chapter tiles (thumbnail · title · start) — click to jump everyone there. */
function ChapterList({
  chapters,
  current,
  grabber,
  onPick,
  onClose,
}: {
  chapters: Chapter[]
  current: number
  grabber: FrameGrabber
  onPick: (c: Chapter) => void
  onClose: () => void
}) {
  const [thumbs, setThumbs] = useState<Record<number, string>>({})
  useEffect(() => {
    let alive = true
    chapters.forEach((c, i) => {
      const at = Math.min(c.start + Math.min(5, (c.end - c.start) / 3), c.end - 0.2)
      void grabber.frameAt(at).then((url) => {
        if (alive && url) setThumbs((m) => ({ ...m, [i]: url }))
      })
    })
    return () => {
      alive = false
    }
  }, [chapters, grabber])

  return (
    <div className="glass absolute top-14 right-3 bottom-24 z-30 flex w-72 flex-col overflow-hidden rounded-2xl shadow-2xl animate-fade-in">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <span className="text-sm font-semibold text-white">Chapters</span>
        <button className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-white/10" onClick={onClose}>
          Close
        </button>
      </div>
      <ol className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5 scrollbar-thin">
        {chapters.map((c, i) => (
          <li key={i}>
            <button
              className={`flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-white/10 ${
                i === current ? 'bg-cyan-400/10 ring-1 ring-cyan-300/40' : ''
              }`}
              onClick={() => onPick(c)}
            >
              <span className="aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-white/5">
                {thumbs[i] && <img src={thumbs[i]} alt="" className="h-full w-full object-cover" />}
              </span>
              <span className="min-w-0">
                <span className="line-clamp-2 block text-xs font-medium text-white">{c.title}</span>
                <span className="font-mono text-[11px] text-cyan-200 tabular-nums">{formatTime(c.start)}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
