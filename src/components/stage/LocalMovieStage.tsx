import { AudioLines, Captions, Cpu, FileVideo, Leaf, Loader2, Sparkles, Upload, Zap } from 'lucide-react'
import type { MoviElement } from 'movi-player/element'
import { useEffect, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { probeNativePlayback, type ProbeResult } from '../../lib/media/nativeProbe'
import type { PlayerAdapter, StageSource } from '../../lib/media/types'
import { formatTime, langName } from '../../lib/util'
import BufferedP2pStage from './BufferedP2pStage'
import NativeMovieStage from './NativeMovieStage'
import { FileRevokedOverlay, Menu, MenuItem, MenuNote, SubtitleTools, type SubSize } from './StageMenus'

type Props = { source: Extract<StageSource, { kind: 'local-video' }> }

type TrackOption = { id: number; label: string; active: boolean }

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
    // No copy here, but the host offers theirs: play it over P2P, zero re-encode.
    const offer = snap.p2pOffer
    if (offer && offer.title === source.title) {
      return <BufferedP2pStage key={offer.streamId} offer={offer} title={source.title} fallback={<WaitingForCopy source={source} />} />
    }
    return <WaitingForCopy source={source} />
  }
  return <EngineGate key={`${source.file.name}:${source.file.size}`} file={source.file} title={source.title} />
}

function EngineGate({ file, title }: { file: File; title: string }) {
  const { ctl, toast } = useRoomContext()
  const [probe, setProbe] = useState<{ file: File; result: ProbeResult } | null>(null)
  const [override, setOverride] = useState<'native' | 'movi' | null>(null)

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
      file={file}
      title={title}
      canFast={!!result?.native}
      whyAdvanced={result?.native ? null : (result?.reason ?? null)}
      onFast={() => switchTo('native')}
    />
  )
}

function WaitingForCopy({ source }: Props) {
  const { ctl } = useRoomContext()
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="glass max-w-md rounded-3xl p-6 text-center animate-fade-in">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-300">
          <FileVideo className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-semibold text-white">{source.announcedBy ?? 'A friend'} is watching a local movie</h3>
        <p className="mt-1 truncate text-sm text-slate-300">“{source.title}”</p>
        {source.expectedDurationSec ? (
          <p className="mt-0.5 text-xs text-slate-500">Duration {formatTime(source.expectedDurationSec)}</p>
        ) : null}
        <p className="mt-4 text-sm text-slate-400">
          Sync Mode plays from your own copy — nothing is uploaded. Drop the same file here or pick it to join in.
        </p>
        <button className="btn-primary mt-5" onClick={() => inputRef.current?.click()}>
          <Upload className="h-4 w-4" /> Choose my copy
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) ctl.loadLocalVideo(f)
            e.target.value = ''
          }}
        />
      </div>
    </div>
  )
}

type MoviProps = { file: File; title: string; canFast: boolean; whyAdvanced: string | null; onFast: () => void }

function MoviStage({ file, title, canFast, whyAdvanced, onFast }: MoviProps) {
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
  const [panel, setPanel] = useState<'audio' | 'subs' | null>(null)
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
          label: t.label || langName(t.language) || `Track ${i + 1}`,
          active: activeAudio === t.id,
        })),
      )
      setSubTracks((prev) =>
        player.getSubtitleTracks().map((t, i) => ({
          id: t.id,
          label: t.label || langName(t.language) || `Subtitle ${i + 1}`,
          active: prev.find((p) => p.id === t.id)?.active ?? false,
        })),
      )
      setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
    }

    void (async () => {
      try {
        await import('movi-player/element') // registers <movi-player>; lazy so the lobby stays light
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

      // Zero upload, zero RAM spike: movi-player reads the File in small slices on demand.
      el.setFile(file)
    })()

    setSubtitleSink((sub) => {
      const el = elRef.current
      if (!el) return
      void el.addSubtitleFile(sub, sub.name.replace(/\.[^.]+$/, '')).then((ok) => {
        toast(ok ? `Subtitles loaded: ${sub.name}` : `Couldn't read ${sub.name}`)
        setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
      })
    })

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
          el.setFile(null)
        } catch {
          /* already torn down */
        }
        el.remove()
      }
    }
  }, [file, title, ctl, setSubtitleSink, toast])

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
    if (ok) setAudioTracks((ts) => ts.map((t) => ({ ...t, active: t.id === id })))
    setPanel(null)
  }

  const pickSub = async (id: number | null) => {
    const el = elRef.current
    if (!el?.player) return
    if (externalSubs.some((s) => s.active)) await el.selectSubtitleLang(null)
    await el.player.selectSubtitleTrack(id)
    setSubTracks((ts) => ts.map((t) => ({ ...t, active: t.id === id })))
    setExternalSubs((s) => s.map((x) => ({ ...x, active: false })))
    setPanel(null)
  }

  const pickExternal = async (lang: string) => {
    const el = elRef.current
    if (!el) return
    await el.player?.selectSubtitleTrack(null)
    await el.selectSubtitleLang(lang)
    setSubTracks((ts) => ts.map((t) => ({ ...t, active: false })))
    setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
    setPanel(null)
  }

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
        <div className="absolute top-3 left-3 z-20 flex flex-wrap items-start gap-2">
          <div className="relative">
            <button className="pill glass hover:bg-white/10" onClick={() => setPanel(panel === 'audio' ? null : 'audio')}>
              <AudioLines className="h-3.5 w-3.5 text-cyan-300" /> Audio
              {audioTracks.length > 1 && <span className="text-slate-400">· {audioTracks.length}</span>}
            </button>
            {panel === 'audio' && (
              <Menu>
                {audioTracks.length === 0 && <MenuNote>Single audio track</MenuNote>}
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
              const el = elRef.current
              if (f && el) {
                void el.addSubtitleFile(f, f.name.replace(/\.[^.]+$/, '')).then((ok) => {
                  toast(ok ? `Subtitles loaded: ${f.name}` : `Couldn't read ${f.name}`)
                  setExternalSubs(el.getSubtitleLangs().map((s) => ({ lang: s.lang, label: s.label, active: s.active })))
                })
              }
              e.target.value = ''
              setPanel(null)
            }}
          />
        </div>
      )}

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
