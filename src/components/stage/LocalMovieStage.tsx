import { AudioLines, Captions, Cpu, Leaf, Loader2, Sparkles, Zap } from 'lucide-react'
import type { MoviElement } from 'movi-player/element'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { probeNativePlayback, type ProbeResult } from '../../lib/media/nativeProbe'
import type { PlayerAdapter, StageSource } from '../../lib/media/types'
import { cleanTrackLabel, formatTime, normalizeTitle } from '../../lib/util'
import { BufferedP2pViewer, P2pMoviSource } from '../../lib/media/bufferedP2pStream'
import type { BufferedOffer, TrackChoice } from '../../lib/p2p/protocol'
import { clearPendingPanel, loadShareTracks, saveShareTracks, takePendingPanel, TRACKS_EVENT, type TracksPanel } from '../../lib/media/trackShare'
import { blockMoviWebFont } from '../../lib/media/moviPrivacy'
import BufferedP2pStage from './BufferedP2pStage'
import WatchChooser from './WatchChooser'
import NativeMovieStage from './NativeMovieStage'
import { FileRevokedOverlay, Menu, MenuItem, MenuNote, ShareTracksToggle, SubtitleTools, type SubSize } from './StageMenus'

type Props = { source: Extract<StageSource, { kind: 'local-video' }> }

type TrackOption = { id: number; label: string; lang?: string; active: boolean }

/** The movie the Advanced engine reads: a file on this device, or the host's file over P2P. */
type MoviMedia = { file: File } | { source: P2pMoviSource; key: string }

const SUB_SIZE: Record<SubSize, number> = { S: 0.8, M: 1, L: 1.35 }
/** movi-player's own default read-ahead for byte-range sources (MB). */
const DEFAULT_BUFFER_MB = 250
const COOL_BUFFER_MB = 32

type PaddingPatchable = { setSubtitleControlsPadding: (px: number) => void; __auraPadPatched?: boolean }


/**
 * Local movie = two engines:
 *  • Fast (default when possible): the browser's own <video> — hardware decode, no
 *    buffering, perfect lip-sync.
 *  • Advanced: movi-player (WebCodecs + FFmpeg WASM) for what browsers can't decode
 *    (HEVC on many PCs, AC-3/DTS audio) and for multi-audio / embedded subtitles.
 * A quick probe picks one; the viewer can switch any time and keeps their position.
 */
export default function LocalMovieStage({ source }: Props) {
  const { snap } = useRoomContext()
  if (!source.file) {
    // No copy here: stream the host's original bytes, download them, or pick our own copy.
    const offer = snap.p2pOffer && normalizeTitle(snap.p2pOffer.title) === normalizeTitle(source.title) ? snap.p2pOffer : null
    const choice = snap.watchChoice && normalizeTitle(snap.watchChoice.title) === normalizeTitle(source.title) ? snap.watchChoice.mode : null
    if (offer && choice === 'stream') return <StreamGate key={offer.streamId} offer={offer} title={source.title} source={source} />
    return <WatchChooser source={source} />
  }
  return <EngineGate key={`${source.file.name}:${source.file.size}`} file={source.file} title={source.title} />
}

/**
 * Streaming the host's original file. Files this browser plays by itself go through the
 * light <video> path; everything else — or anyone who wants built-in subtitles / other
 * audio languages — gets the Advanced engine, fed by the same P2P read-ahead.
 */
function StreamGate({ offer, title, source }: { offer: BufferedOffer & { peerId: string }; title: string; source: Props['source'] }) {
  const { ctl, snap, toast } = useRoomContext()
  const [advanced, setAdvanced] = useState(offer.playable === false)
  const sharedNeedsAdvanced = needsAdvanced(snap.roomSubs, title) || needsAdvanced(snap.roomAudio, title)
  const goAdvanced = advanced || sharedNeedsAdvanced
  const announced = useRef(false)
  useEffect(() => {
    if (sharedNeedsAdvanced && !advanced && !announced.current) {
      announced.current = true
      toast('Switched to the Advanced engine to show the shared subtitles / audio')
    }
  }, [sharedNeedsAdvanced, advanced, toast])
  const switchTo = (next: boolean) => {
    const t = ctl.sync.getAdapter()?.getCurrentTime() ?? 0
    if (t > 1) ctl.setPendingResume({ sourceType: 'local-video', urlOrFileName: offer.name, title, timeSec: t })
    setAdvanced(next)
  }
  if (!goAdvanced)
    return <BufferedP2pStage offer={offer} title={title} fallback={<WatchChooser source={source} />} onAdvanced={() => switchTo(true)} />
  return <StreamedMovi offer={offer} title={title} canFast={offer.playable !== false && !sharedNeedsAdvanced} onFast={() => switchTo(false)} />
}

function StreamedMovi({ offer, title, canFast, onFast }: { offer: BufferedOffer & { peerId: string }; title: string; canFast: boolean; onFast: () => void }) {
  const { ctl } = useRoomContext()
  const media = useMemo(() => {
    const viewer = new BufferedP2pViewer(offer, (o, n, signal) => ctl.fetchP2pChunk(offer.peerId, offer.streamId, o, n, signal))
    return { viewer, media: { source: new P2pMoviSource(viewer), key: `p2p:${offer.streamId}` } satisfies MoviMedia }
  }, [offer, ctl])
  useEffect(() => () => media.viewer.dispose(), [media])
  return (
    <MoviStage
      media={media.media}
      title={title}
      canFast={canFast}
      whyAdvanced={offer.playable === false ? 'Your browser can’t play this file by itself' : null}
      onFast={onFast}
      streamedFrom={offer.name}
    />
  )
}

/** A shared choice the light <video> path can't show (built-in subtitles, another audio language). */
const needsAdvanced = (t: { title: string; mode: string; kind: string; index?: number } | null, title: string) =>
  !!t && normalizeTitle(t.title) === normalizeTitle(title) && (t.kind === 'subs' ? t.mode === 'embedded' || t.mode === 'file' : t.mode === 'embedded' && (t.index ?? 0) > 0)

function EngineGate({ file, title }: { file: File; title: string }) {
  const { ctl, toast } = useRoomContext()
  const [probe, setProbe] = useState<{ file: File; result: ProbeResult } | null>(null)
  const [override, setOverride] = useState<'native' | 'movi' | null>(null)
  // Stable identity: a new object would make the player re-open the file on every render.
  const media = useMemo(() => ({ file }), [file])
  /** When the viewer last chose the Fast engine themselves: older shared picks don't pull them back. */
  const [fastSince, setFastSince] = useState(0)

  useEffect(() => {
    let alive = true
    void probeNativePlayback(file).then((result) => alive && setProbe({ file, result }))
    return () => {
      alive = false
    }
  }, [file])

  const result = probe?.file === file ? probe.result : null
  const switchTo = (engine: 'native' | 'movi') => {
    const t = ctl.sync.getAdapter()?.getCurrentTime() ?? 0
    if (t > 1) ctl.setPendingResume({ sourceType: 'local-video', urlOrFileName: file.name, title, timeSec: t })
    if (engine === 'native') setFastSince(Date.now())
    setOverride(engine)
  }

  if (!result && !override) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3 text-sm text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> Picking the fastest way to play “{title}”…
        </div>
      </div>
    )
  }
  const engine = override ?? (result?.native ? 'native' : 'movi')
  if (engine === 'native')
    return (
      <NativeMovieStage
        file={file}
        title={title}
        sharedSince={fastSince}
        hybridAudio={result?.audio === 'hybrid'}
        onAdvanced={() => switchTo('movi')}
        onUnsupported={(reason) => {
          toast(`${reason} — switched to the Advanced engine`)
          switchTo('movi')
        }}
      />
    )
  return (
    <MoviStage
      media={media}
      title={title}
      canFast={!!result?.native}
      whyAdvanced={result?.native ? null : (result?.reason ?? null)}
      onFast={() => switchTo('native')}
    />
  )
}

type MoviProps = { media: MoviMedia; title: string; canFast: boolean; whyAdvanced: string | null; onFast: () => void; streamedFrom?: string }

function MoviStage({ media, title, canFast, whyAdvanced, onFast, streamedFrom }: MoviProps) {
  const file = 'file' in media ? media.file : null
  const { ctl, snap, setSubtitleSink, toast } = useRoomContext()
  const cool = snap.coolMode
  const hostRef = useRef<HTMLDivElement>(null)
  const elRef = useRef<MoviElement | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [audioTracks, setAudioTracks] = useState<TrackOption[]>([])
  const [subTracks, setSubTracks] = useState<TrackOption[]>([])
  const [externalSubs, setExternalSubs] = useState<{ lang: string; label: string; active: boolean }[]>([])
  const [ambient, setAmbient] = useState(true)
  // Opened straight away when a phone's Subtitles / Audio button brought us here.
  const [panel, setPanel] = useState<'audio' | 'subs' | null>(takePendingPanel)
  const [readyTick, setReadyTick] = useState(0)
  const subInputRef = useRef<HTMLInputElement>(null)
  // Subtitle comfort: delay nudges, size, extra lift above movi's own control bar.
  const [subDelayMs, setSubDelayMs] = useState(0)
  const [subSize, setSubSize] = useState<SubSize>('M')
  const [subLift, setSubLift] = useState(0)
  const subPrefs = useRef({ delayMs: 0, size: 'M' as SubSize, lift: 0 })
  const padBase = useRef(0)
  const padOrig = useRef<((px: number) => void) | null>(null)
  // filerevoked recovery: position at the moment the browser dropped file access.
  const [revokedAt, setRevokedAt] = useState<number | null>(null)
  const addSubFileRef = useRef<(f: File) => Promise<void>>(async () => {})

  useEffect(() => {
    let cancelled = false
    let adapter: PlayerAdapter | null = null
    const cleanups: Array<() => void> = []
    const host = hostRef.current
    if (!host) return

    const refreshTracks = () => {
      const el = elRef.current
      const player = el?.player
      if (!el || !player) return
      const activeAudio = el.audioTracks.find((t) => t.enabled)?.trackId ?? null
      setAudioTracks(
        player.getAudioTracks().map((t, i) => ({
          id: t.id,
          label: cleanTrackLabel(t.label, t.language, `Track ${i + 1}`),
          lang: t.language,
          active: activeAudio === t.id,
        })),
      )
      setSubTracks((prev) =>
        player.getSubtitleTracks().map((t, i) => ({
          id: t.id,
          label: cleanTrackLabel(t.label, t.language, `Subtitle ${i + 1}`),
          lang: t.language,
          active: prev.find((p) => p.id === t.id)?.active ?? false,
        })),
      )
      setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
    }

    void (async () => {
      try {
        await import('movi-player/element') // registers <movi-player>; lazy so the lobby stays light
        blockMoviWebFont()
      } catch {
        if (!cancelled) setError('Could not load the movie engine.')
        return
      }
      if (cancelled) return
      const el = document.createElement('movi-player')
      el.setAttribute('controls', '')
      el.setAttribute('playsinline', '')
      el.setAttribute('theme', 'dark')
      el.setAttribute('themecolor', '#22d3ee #6366f1')
      el.setAttribute('subtitlepicker', '')
      el.setAttribute('fastseek', '') // ±10s buttons beside play, plus arrow keys / double-tap
      el.setAttribute('objectfit', 'contain')
      el.setAttribute('ambientmode', '')
      el.setAttribute('preload', 'auto')
      host.appendChild(el)
      elRef.current = el

      /**
       * movi recomputes subtitle padding whenever its control bar shows/hides and
       * would overwrite an external value — so wrap its setter and add our lift on top.
       */
      const patchPadding = () => {
        const player = el.player as unknown as PaddingPatchable | null
        if (!player || player.__auraPadPatched) return
        const orig = player.setSubtitleControlsPadding.bind(player)
        padOrig.current = orig
        player.setSubtitleControlsPadding = (px: number) => {
          padBase.current = px
          orig(px + subPrefs.current.lift)
        }
        player.__auraPadPatched = true
        orig(padBase.current + subPrefs.current.lift)
      }

      let attached = false
      const onReady = () => {
        refreshTracks()
        patchPadding()
        if (attached) return
        attached = true
        setLoading(false)
        el.setSubtitleDelay(subPrefs.current.delayMs / 1000)
        el.subtitleSize = SUB_SIZE[subPrefs.current.size]
        ctl.setCaptureTarget({ type: 'movi', el })
        if (file) ctl.updateOfferInfo(file, { duration: el.duration || 0 })
        setReadyTick((n) => n + 1)
        adapter = {
          kind: 'local-video',
          supportsFineRate: true,
          getCurrentTime: () => el.currentTime,
          getDuration: () => el.duration || 0,
          isPaused: () => el.paused,
          play: () => el.play(),
          pause: () => el.pause(),
          seek: (t) => {
            el.currentTime = t
          },
          setPlaybackRate: (r) => {
            if (el.playbackRate !== r) el.playbackRate = r
          },
          setVolume: (v) => {
            el.volume = v
          },
        }
        ctl.attachPlayer(adapter, { title, durationSec: el.duration || 0 })
      }

      const on = (name: string, fn: () => void) => {
        el.addEventListener(name, fn)
        cleanups.push(() => el.removeEventListener(name, fn))
      }
      on('loadedmetadata', onReady)
      on('loadeddata', onReady)
      on('canplay', onReady)
      on('play', () => ctl.sync.localEvent('play'))
      on('pause', () => ctl.sync.localEvent('pause'))
      on('seeked', () => ctl.sync.localEvent('seek'))
      on('ended', () => ctl.sync.localEvent('ended'))
      on('durationchange', () => ctl.updateDuration(el.duration || 0))
      on('trackschange', refreshTracks)
      on('audiotrackchange', refreshTracks)
      on('subtitletrackchange', refreshTracks)
      on('error', () => {
        if (!attached) setError(el.errorMessage || el.error?.message || 'This file could not be opened.')
      })
      // Android/OS reclaimed the file permission (backgrounded tab, storage pressure).
      on('filerevoked', () => {
        setRevokedAt(el.currentTime || 0)
        try {
          el.pause()
        } catch {
          /* already stalled */
        }
      })

      // Zero upload, zero RAM spike: movi-player reads the File (or the host's file over
      // P2P) in small slices on demand.
      if ('file' in media) el.setFile(media.file)
      else el.sourceAdapter = media.source
    })()

    setSubtitleSink((sub) => void addSubFileRef.current(sub))

    return () => {
      cancelled = true
      setSubtitleSink(null)
      ctl.setCaptureTarget(null)
      padOrig.current = null
      cleanups.forEach((fn) => fn())
      if (adapter) ctl.detachPlayer(adapter)
      const el = elRef.current
      elRef.current = null
      if (el) {
        try {
          el.pause()
          if ('file' in media) el.setFile(null)
          else el.sourceAdapter = null
        } catch {
          /* already torn down */
        }
        el.remove()
      }
    }
  }, [media, file, title, ctl, setSubtitleSink, toast])

  // Friends' browsers can stream this file as-is only if this browser could (Fast engine).
  useEffect(() => {
    if (!loading && file) ctl.updateOfferInfo(file, { playable: canFast })
  }, [ctl, file, canFast, loading])

  // ── Shared subtitles / audio: follow what someone set for everyone ──
  const [shareTracks, setShareTracks] = useState(loadShareTracks)
  const applied = useRef({ subs: 0, audio: 0 })
  const roomSubs = snap.roomSubs && normalizeTitle(snap.roomSubs.title) === normalizeTitle(title) ? snap.roomSubs : null
  const roomAudio = snap.roomAudio && normalizeTitle(snap.roomAudio.title) === normalizeTitle(title) ? snap.roomAudio : null
  useEffect(() => {
    const el = elRef.current
    const player = el?.player
    if (!el || !player || loading || !roomSubs || applied.current.subs === roomSubs.at) return
    applied.current.subs = roomSubs.at
    void (async () => {
      try {
        let activeId: number | null = null
        if (roomSubs.mode === 'off') {
          await el.selectSubtitleLang(null)
          await player.selectSubtitleTrack(null)
        } else if (roomSubs.mode === 'embedded') {
          const tracks = player.getSubtitleTracks()
          const byIndex = roomSubs.index != null ? tracks[roomSubs.index] : undefined
          const pick =
            (byIndex && (!roomSubs.lang || byIndex.language === roomSubs.lang) ? byIndex : undefined) ??
            tracks.find((t) => roomSubs.lang && t.language === roomSubs.lang) ??
            byIndex
          if (!pick) return
          await el.selectSubtitleLang(null)
          await player.selectSubtitleTrack(pick.id)
          activeId = pick.id
        } else if (roomSubs.text && roomSubs.fileName) {
          const label = roomSubs.label || roomSubs.fileName.replace(/\.[^.]+$/, '')
          let entry = el.getSubtitleLangs().find((s) => s.label === label)
          if (!entry) {
            await el.addSubtitleFile(new File([roomSubs.text], roomSubs.fileName), label)
            entry = el.getSubtitleLangs().find((s) => s.label === label)
          }
          if (!entry) return
          await player.selectSubtitleTrack(null)
          await el.selectSubtitleLang(entry.lang)
        }
        setSubTracks((ts) => ts.map((t) => ({ ...t, active: t.id === activeId })))
        setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
        if (!roomSubs.mine) toast(roomSubs.mode === 'off' ? `${roomSubs.byName} turned subtitles off for everyone` : `${roomSubs.byName} turned on ${roomSubs.label || 'subtitles'} for everyone`)
      } catch {
        /* track went away */
      }
    })()
  }, [roomSubs, loading, readyTick, toast])
  useEffect(() => {
    const el = elRef.current
    const player = el?.player
    if (!el || !player || loading || !roomAudio || applied.current.audio === roomAudio.at) return
    applied.current.audio = roomAudio.at
    const tracks = player.getAudioTracks()
    const byIndex = roomAudio.index != null ? tracks[roomAudio.index] : undefined
    const pick = (byIndex && (!roomAudio.lang || byIndex.language === roomAudio.lang) ? byIndex : undefined) ?? tracks.find((t) => roomAudio.lang && t.language === roomAudio.lang) ?? byIndex
    if (pick && player.selectAudioTrack(pick.id)) {
      setAudioTracks((ts) => ts.map((t) => ({ ...t, active: t.id === pick.id })))
      if (!roomAudio.mine) toast(`${roomAudio.byName} switched the audio to ${roomAudio.label || 'another track'} for everyone`)
    }
  }, [roomAudio, loading, readyTick, toast])

  /** Tell everyone (when "Same for everyone" is on). */
  const share = (choice: Omit<TrackChoice, 'title'>) => {
    if (shareTracks) ctl.shareTrackChoice({ ...choice, title })
  }
  // Phones: the Subtitles / Audio buttons in the bottom sheet open these panels.
  useEffect(() => {
    if (loading) return
    const onOpen = (e: Event) => {
      clearPendingPanel()
      setPanel((e as CustomEvent<TracksPanel>).detail)
    }
    window.addEventListener(TRACKS_EVENT, onOpen)
    return () => window.removeEventListener(TRACKS_EVENT, onOpen)
  }, [loading])

  // Cool Mode: no ambient glow, small read-ahead buffer. Restored when it turns off.
  useEffect(() => {
    const el = elRef.current
    if (!el || loading) return
    el.ambientMode = ambient && !cool
    try {
      el.player?.setMaxBufferSize(cool ? COOL_BUFFER_MB : DEFAULT_BUFFER_MB)
    } catch {
      /* ignored by File sources */
    }
  }, [cool, ambient, loading])

  const toggleAmbient = () => setAmbient((v) => !v)

  const nudgeSubs = (deltaMs: number | null) => {
    const next = deltaMs === null ? 0 : Math.max(-10_000, Math.min(10_000, subPrefs.current.delayMs + deltaMs))
    subPrefs.current.delayMs = next
    setSubDelayMs(next)
    elRef.current?.setSubtitleDelay(next / 1000)
  }

  const pickSubSize = (size: SubSize) => {
    subPrefs.current.size = size
    setSubSize(size)
    if (elRef.current) elRef.current.subtitleSize = SUB_SIZE[size]
  }

  const liftSubs = (px: number) => {
    subPrefs.current.lift = px
    setSubLift(px)
    padOrig.current?.(padBase.current + px)
  }

  const pickAudio = (id: number) => {
    const ok = elRef.current?.player?.selectAudioTrack(id)
    if (ok) {
      setAudioTracks((ts) => ts.map((t) => ({ ...t, active: t.id === id })))
      const i = audioTracks.findIndex((t) => t.id === id)
      share({ kind: 'audio', mode: 'embedded', index: i, lang: audioTracks[i]?.lang, label: audioTracks[i]?.label })
    }
    setPanel(null)
  }

  const pickSub = async (id: number | null) => {
    const el = elRef.current
    if (!el?.player) return
    if (externalSubs.some((s) => s.active)) await el.selectSubtitleLang(null)
    await el.player.selectSubtitleTrack(id)
    setSubTracks((ts) => ts.map((t) => ({ ...t, active: t.id === id })))
    setExternalSubs((s) => s.map((x) => ({ ...x, active: false })))
    const i = subTracks.findIndex((t) => t.id === id)
    share(id == null ? { kind: 'subs', mode: 'off' } : { kind: 'subs', mode: 'embedded', index: i, lang: subTracks[i]?.lang, label: subTracks[i]?.label })
    setPanel(null)
  }

  const pickExternal = async (lang: string) => {
    const el = elRef.current
    if (!el) return
    await el.player?.selectSubtitleTrack(null)
    await el.selectSubtitleLang(lang)
    setSubTracks((ts) => ts.map((t) => ({ ...t, active: false })))
    setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
    const f = subFiles.current.get(lang)
    if (f) share({ kind: 'subs', mode: 'file', fileName: f.name, label: f.label, text: f.text })
    setPanel(null)
  }

  /** Subtitle files added here, kept as text so they can be shared with everyone. */
  const subFiles = useRef(new Map<string, { name: string; label: string; text: string }>())
  const addSubFile = async (f: File) => {
    const el = elRef.current
    if (!el) return
    const label = f.name.replace(/\.[^.]+$/, '')
    const ok = await el.addSubtitleFile(f, label)
    toast(ok ? `Subtitles loaded: ${f.name}` : `Couldn't read ${f.name}`)
    const langs = el.getSubtitleLangs()
    setExternalSubs(langs.map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
    const entry = langs.find((s) => s.label === label)
    if (ok && entry) {
      const text = await f.text().catch(() => '')
      if (text) subFiles.current.set(entry.lang, { name: f.name, label, text })
      if (entry.active && text) share({ kind: 'subs', mode: 'file', fileName: f.name, label, text })
    }
  }
  useEffect(() => {
    addSubFileRef.current = addSubFile
  })

  return (
    <div className="relative h-full w-full">
      <div ref={hostRef} className="absolute inset-0" />

      {loading && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3 text-sm text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> Opening “{title}”…
          </div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="glass max-w-sm rounded-2xl p-5 text-center text-sm">
            <p className="font-semibold text-rose-300">Can't play this file</p>
            <p className="mt-1 text-slate-400">{error}</p>
          </div>
        </div>
      )}

      {/* Track + glow controls (top-left, clear of movi's own bottom bar) */}
      {!loading && !error && (
        <div className={`absolute top-3 left-3 flex flex-wrap items-start gap-2 ${panel ? 'z-40' : 'z-20'}`}>
          <div className="relative">
            <button className="pill glass hover:bg-white/10" onClick={() => setPanel(panel === 'audio' ? null : 'audio')}>
              <AudioLines className="h-3.5 w-3.5 text-cyan-300" /> Audio
              {audioTracks.length > 1 && <span className="text-slate-400">· {audioTracks.length}</span>}
            </button>
            {panel === 'audio' && (
              <Menu>
                {audioTracks.length === 0 && <MenuNote>Single audio track</MenuNote>}
                <ShareTracksToggle on={shareTracks} onChange={(v) => { setShareTracks(v); saveShareTracks(v) }} />
                {audioTracks.map((t) => (
                  <MenuItem key={t.id} active={t.active} onClick={() => pickAudio(t.id)}>
                    {t.label}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </div>
          <div className="relative">
            <button className="pill glass hover:bg-white/10" onClick={() => setPanel(panel === 'subs' ? null : 'subs')}>
              <Captions className="h-3.5 w-3.5 text-cyan-300" /> Subtitles
            </button>
            {panel === 'subs' && (
              <Menu>
                <ShareTracksToggle on={shareTracks} onChange={(v) => { setShareTracks(v); saveShareTracks(v) }} />
                <MenuItem active={![...subTracks, ...externalSubs].some((s) => s.active)} onClick={() => void pickSub(null)}>
                  Off
                </MenuItem>
                {subTracks.map((t) => (
                  <MenuItem key={`e${t.id}`} active={t.active} onClick={() => void pickSub(t.id)}>
                    {t.label} <span className="text-slate-500">· embedded</span>
                  </MenuItem>
                ))}
                {externalSubs.map((s) => (
                  <MenuItem key={`x${s.lang}`} active={s.active} onClick={() => void pickExternal(s.lang)}>
                    {s.label} <span className="text-slate-500">· file</span>
                  </MenuItem>
                ))}
                <button
                  className="mt-1 w-full rounded-lg border border-dashed border-white/15 px-3 py-2 text-left text-xs text-cyan-200 hover:bg-white/5"
                  onClick={() => subInputRef.current?.click()}
                >
                  + Add .srt / .vtt file (or drop it on the screen)
                </button>
                <SubtitleTools
                  delayMs={subDelayMs}
                  onNudge={nudgeSubs}
                  size={subSize}
                  onSize={pickSubSize}
                  lift={subLift}
                  onLift={liftSubs}
                />
              </Menu>
            )}
          </div>
          {streamedFrom && (
            <span className="pill glass text-emerald-200" title={`Streaming ${streamedFrom} from the host's device over the encrypted peer-to-peer link — original quality, nothing re-encoded`}>
              Streaming original
            </span>
          )}
          {canFast ? (
            <button
              className="pill glass text-slate-200 hover:bg-white/10"
              onClick={onFast}
              title="Your browser can play this file itself: hardware decode, no buffering, perfect lip-sync"
            >
              <Zap className="h-3.5 w-3.5 text-emerald-300" /> Switch to Fast engine
            </button>
          ) : (
            <span className="pill glass text-slate-300" title={whyAdvanced ?? 'Decoded by the Advanced engine'}>
              <Cpu className="h-3.5 w-3.5 text-indigo-300" /> Advanced engine
            </span>
          )}
          {cool ? (
            <span className="pill glass text-emerald-200" title="Cool Mode turns the ambient glow off to save battery">
              <Leaf className="h-3.5 w-3.5" /> Glow off · Cool
            </span>
          ) : (
            <button
              className={`pill glass hover:bg-white/10 ${ambient ? 'text-cyan-200' : 'text-slate-400'}`}
              onClick={toggleAmbient}
              title="Cinema ambient glow"
            >
              <Sparkles className="h-3.5 w-3.5" /> Glow {ambient ? 'on' : 'off'}
            </button>
          )}
          <input
            ref={subInputRef}
            type="file"
            accept=".srt,.vtt,.ass,.ssa,.ttml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void addSubFile(f)
              e.target.value = ''
              setPanel(null)
            }}
          />
        </div>
      )}

      {revokedAt !== null && file && (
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

