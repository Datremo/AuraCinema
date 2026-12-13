import type { MoviElement } from 'movi-player/element'
import { AppConfig } from '../../config/appConfig'
import type { StreamPreset } from '../p2p/protocol'

/**
 * Direct File Stream capture engine (host → room when only one person has the file).
 *
 * VIDEO — movi-player draws decoded frames on a WebGL canvas (preserveDrawingBuffer),
 *   captured with `MoviElement.captureStream(fps)` (= canvas.captureStream). The
 *   track gets `contentHint = 'detail'`; resolution/bitrate caps are applied on the
 *   RTCRtpSender by the room controller (`applyBroadcastEncoding`).
 *
 * AUDIO — movi-player mixes decoded audio in WebAudio and it is NOT part of the
 *   canvas stream. Its AudioRenderer graph is
 *     sources → inputNode → [compressor] → gainNode → ctx.destination
 *   We hang a MediaStreamAudioDestinationNode off `inputNode` (before the host's
 *   volume/mute, so the host's own slider or Voice Auto-Ducking never changes what
 *   viewers hear). movi re-wires its graph with a bare `disconnect()` (e.g. when
 *   Stable Audio toggles), so the tap is re-asserted every second — `connect()` on
 *   an existing edge is a no-op in WebAudio, so this is idempotent and self-healing.
 *   A parallel analyser detects digital silence while playing; if nothing arrives the
 *   health flips to `blocked` and the UI offers Tab Cast instead of streaming mute video.
 *
 * LOCAL AUDIO FILES (music) — `<audio>` → createMediaElementSource → bus Gain →
 *   (ctx.destination AND MediaStreamAudioDestinationNode). The bus survives track
 *   changes, so the outgoing audio track never changes mid-stream.
 */

export type CaptureTarget = { type: 'movi'; el: MoviElement } | { type: 'media'; el: HTMLMediaElement }

export type AudioHealth = 'pending' | 'ok' | 'blocked' | 'none'

export type StreamerHealth = { audio: AudioHealth; width: number; height: number }

type MoviAudioInternals = { audioContext?: AudioContext | null; inputNode?: AudioNode | null }

/** Reads movi-player's private AudioRenderer nodes (runtime fields, not in its public types). */
const moviAudio = (el: MoviElement): MoviAudioInternals | null => {
  const player = el.player as unknown as { audioRenderer?: MoviAudioInternals } | null
  return player?.audioRenderer ?? null
}

// One shared context for <audio>/<video> element capture. A MediaElementSourceNode
// can only be created once per element, and the element's sound is routed through
// it forever after — so the context and node outlive individual stream sessions.
let mediaCtx: AudioContext | null = null
let mediaBus: GainNode | null = null
const elementSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()

/** Shared media AudioContext + bus: everything on it is heard locally AND captured by Direct Stream. */
export const getMediaBus = () => {
  if (!mediaCtx) {
    mediaCtx = new AudioContext({ latencyHint: 'playback' })
    mediaBus = mediaCtx.createGain()
    mediaBus.connect(mediaCtx.destination) // host keeps hearing it
  }
  if (mediaCtx.state === 'suspended') void mediaCtx.resume()
  return { ctx: mediaCtx, bus: mediaBus! }
}

export class DirectStreamer {
  readonly stream = new MediaStream()
  private target: CaptureTarget | null = null
  private preset: StreamPreset
  private videoTrack: MediaStreamTrack | null = null
  private audioTrack: MediaStreamTrack | null = null
  private moviCtx: AudioContext | null = null
  private moviDest: MediaStreamAudioDestinationNode | null = null
  private analyser: AnalyserNode | null = null
  private mediaDest: MediaStreamAudioDestinationNode | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private silentMs = 0
  private noTapMs = 0
  private health: StreamerHealth = { audio: 'pending', width: 0, height: 0 }
  private stopped = false

  /** Fired when a track is swapped (new fps, new AudioContext) so the room can `replaceTrack`. */
  onTrackReplaced: (oldTrack: MediaStreamTrack, newTrack: MediaStreamTrack) => void = () => {}
  /** Fired when a track appears where there was none (needs re-publish). */
  onTrackAdded: () => void = () => {}
  onHealth: (h: StreamerHealth) => void = () => {}

  constructor(preset: StreamPreset) {
    this.preset = preset
  }

  get hasVideo() {
    return !!this.videoTrack
  }

  get hasAudio() {
    return !!this.audioTrack
  }

  getVideoTrack() {
    return this.videoTrack
  }

  getHealth() {
    return this.health
  }

  start(target: CaptureTarget): MediaStream {
    this.target = target
    this.captureVideo()
    this.captureAudio()
    this.timer = setInterval(() => this.tick(), 500)
    return this.stream
  }

  /** New element for the same session (e.g. the next music track). Audio track stays the same. */
  retarget(target: CaptureTarget) {
    if (this.stopped) return
    this.target = target
    if (target.type === 'media') this.attachMediaElement(target.el)
    else {
      this.captureVideo()
      this.captureAudio()
    }
  }

  setPreset(preset: StreamPreset) {
    if (preset === this.preset) return
    this.preset = preset
    // canvas.captureStream fixes fps at creation — make a fresh track and swap it in.
    if (this.target?.type === 'movi') this.captureVideo()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      const internals = this.target?.type === 'movi' ? moviAudio(this.target.el) : null
      if (internals?.inputNode && this.moviDest) internals.inputNode.disconnect(this.moviDest)
      if (internals?.inputNode && this.analyser) internals.inputNode.disconnect(this.analyser)
    } catch {
      /* node already rewired */
    }
    try {
      if (mediaBus && this.mediaDest) mediaBus.disconnect(this.mediaDest)
    } catch {
      /* not connected */
    }
    this.stream.getTracks().forEach((t) => {
      t.stop()
      this.stream.removeTrack(t)
    })
    this.videoTrack = null
    this.audioTrack = null
  }

  // ───────────── video ─────────────

  private captureVideo() {
    const t = this.target
    if (!t) return
    const fps = AppConfig.streamPresets[this.preset].fps
    let next: MediaStreamTrack | null = null
    if (t.type === 'movi') {
      next = t.el.captureStream(fps)?.getVideoTracks()[0] ?? null
    } else if (t.el instanceof HTMLVideoElement) {
      const capture = (t.el as HTMLVideoElement & { captureStream?: (fps?: number) => MediaStream }).captureStream
      next = capture?.call(t.el, fps)?.getVideoTracks()[0] ?? null
    }
    if (!next) return
    next.contentHint = 'detail' // film: keep the picture sharp; our tiers lower the frame budget when needed
    // A media element's captured track ends when its source is re-opened (self-healing
    // reconnect) — grab the new one so viewers' picture never freezes.
    const captured = next
    captured.addEventListener('ended', () => {
      if (this.videoTrack === captured && this.target) setTimeout(() => this.videoTrack === captured && this.captureVideo(), 300)
    })
    const old = this.videoTrack
    this.videoTrack = next
    this.stream.addTrack(next)
    if (old) {
      this.stream.removeTrack(old)
      this.onTrackReplaced(old, next)
      old.stop()
    } else {
      this.onTrackAdded()
    }
  }

  // ───────────── audio ─────────────

  private captureAudio() {
    const t = this.target
    if (!t) return
    if (t.type === 'media') this.attachMediaElement(t.el)
    else this.tapMovi()
  }

  private setAudioTrack(next: MediaStreamTrack) {
    const old = this.audioTrack
    if (old === next) return
    this.audioTrack = next
    this.stream.addTrack(next)
    if (old) {
      this.stream.removeTrack(old)
      this.onTrackReplaced(old, next)
      old.stop()
    } else {
      this.onTrackAdded()
    }
  }

  /** (Re)asserts the tap on movi-player's internal audio graph. */
  private tapMovi(): boolean {
    if (this.target?.type !== 'movi') return false
    const internals = moviAudio(this.target.el)
    const ctx = internals?.audioContext
    const input = internals?.inputNode
    if (!ctx || !input || ctx.state === 'closed') return false
    if (ctx !== this.moviCtx) {
      this.moviCtx = ctx
      this.moviDest = ctx.createMediaStreamDestination()
      this.analyser = ctx.createAnalyser()
      this.analyser.fftSize = 256
      this.setAudioTrack(this.moviDest.stream.getAudioTracks()[0])
    }
    try {
      input.connect(this.moviDest!)
      input.connect(this.analyser!)
    } catch {
      return false
    }
    return true
  }

  private attachMediaElement(el: HTMLMediaElement) {
    const { ctx, bus } = getMediaBus()
    let src = elementSources.get(el)
    if (!src) {
      try {
        src = ctx.createMediaElementSource(el)
        elementSources.set(el, src)
        src.connect(bus)
      } catch {
        this.setHealth({ audio: 'blocked' })
        return
      }
    }
    if (!this.mediaDest) {
      this.mediaDest = ctx.createMediaStreamDestination()
      this.analyser = ctx.createAnalyser()
      this.analyser.fftSize = 256
      bus.connect(this.mediaDest)
      bus.connect(this.analyser)
      this.setAudioTrack(this.mediaDest.stream.getAudioTracks()[0])
    }
  }

  // ───────────── health loop ─────────────

  private tick() {
    const t = this.target
    if (!t || this.stopped) return
    let width = 0
    let height = 0
    if (t.type === 'movi') {
      const canvas = t.el.getCanvas?.()
      width = canvas?.width ?? 0
      height = canvas?.height ?? 0
      if (!this.tapMovi()) this.noTapMs += 500
      else this.noTapMs = 0
    } else if (t.el instanceof HTMLVideoElement) {
      width = t.el.videoWidth
      height = t.el.videoHeight
    }

    const playing = !t.el.paused
    let audio = this.health.audio
    if (t.type === 'movi' && this.noTapMs >= 3000 && playing) audio = 'blocked'
    else if (this.analyser && playing) {
      const buf = new Uint8Array(this.analyser.fftSize)
      this.analyser.getByteTimeDomainData(buf)
      const silent = buf.every((v) => v === 128)
      this.silentMs = silent ? this.silentMs + 500 : 0
      if (!silent) audio = 'ok'
      else if (this.silentMs >= 8000) audio = 'blocked'
    }
    this.setHealth({ audio, width, height })
  }

  private setHealth(partial: Partial<StreamerHealth>) {
    const next = { ...this.health, ...partial }
    if (next.audio === this.health.audio && next.width === this.health.width && next.height === this.health.height) return
    this.health = next
    this.onHealth(next)
  }
}
