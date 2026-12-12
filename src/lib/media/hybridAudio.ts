/**
 * Hybrid engine audio: the browser's hardware <video> draws the picture (smooth, no
 * frame drops) while THIS decodes the soundtrack in WebAssembly — for codecs Chrome
 * can't play (Dolby AC-3 / E-AC-3, DTS, TrueHD…) and for switching between a
 * file's audio languages.
 *
 * The <video> is the master clock. Decoded PCM is scheduled gaplessly on the shared
 * media AudioContext against that clock (output latency compensated), so lip-sync
 * holds; any drift beyond ~60 ms, a stall, a seek or a rate change re-anchors it.
 * Audio goes through the shared media bus, so Direct Stream carries it too.
 */
import { getMediaBus } from './directStream'

export type HybridTrack = { id: number; codec: string; language: string | null; label: string | null; channels: number }

type Frame = { start: number; end: number; buf: AudioBuffer; scheduled: boolean }

type DemuxerT = {
  open(): Promise<unknown>
  getAudioTracks(): Array<{ id: number; codec: string; channels: number; language?: string; label?: string }>
  seek(t: number): Promise<void>
  readPacket(): Promise<{ streamIndex: number; timestamp: number; duration: number; keyframe: boolean; data: Uint8Array } | null>
  getBindings(): unknown
  close(): void
}
type DecoderT = {
  setDownmix(on: boolean): void
  setOnData(cb: (f: { planes: Float32Array[]; numberOfFrames: number; numberOfChannels: number; sampleRate: number; timestamp: number }) => void): void
  setOnError(cb: (e: Error) => void): void
  configure(track: unknown): Promise<boolean>
  decode(data: Uint8Array, ts: number, key: boolean): void
  flush(): Promise<void>
  reset(): void
  close(): void
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const AHEAD_SEC = 4 // decoded audio kept ready ahead of the picture
const LOOKAHEAD_SEC = 1.2 // scheduled into the AudioContext ahead of now
const DRIFT_LIMIT = 0.045 // lip-sync tolerance (needs 2 consecutive readings — video clock jitters)
const DRIFT_HARD = 0.25 // beyond this, re-lock immediately

export class HybridAudio {
  readonly tracks: HybridTrack[] = []
  /** Called when sound is blocked until a user gesture (autoplay policy). */
  onNeedsGesture: (blocked: boolean) => void = () => {}
  onError: (msg: string) => void = () => {}

  private video: HTMLVideoElement
  private file: File
  private ctx: AudioContext
  private gain: GainNode
  private demuxer: DemuxerT | null = null
  private decoder: DecoderT | null = null
  private trackId = -1
  private trackMeta: unknown = null
  private queue: Frame[] = []
  private decodedEnd = 0
  private dropBefore = 0
  private eof = false
  private needSeek: number | null = null
  private pumping = false
  private disposed = false
  private running = false
  private anchor = { ctx: 0, media: 0, rate: 1 }
  private active = new Set<AudioBufferSourceNode>()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastDriftCheck = 0
  private driftStrikes = 0
  /** How many times audio was re-locked to the picture (diagnostics). */
  resyncs = 0
  private gestureBlocked = false
  private cleanup: Array<() => void> = []

  constructor(video: HTMLVideoElement, file: File) {
    this.video = video
    this.file = file
    const { ctx, bus } = getMediaBus()
    this.ctx = ctx
    this.gain = ctx.createGain()
    this.gain.connect(bus)
  }

  /** Opens the file's demuxer and lists audio tracks. Throws if nothing is decodable. */
  async init(preferredId?: number) {
    const m = await import('movi-player/demuxer')
    const source = await m.createFileSource(this.file, null)
    // Own WASM instance: never collides with an Advanced-engine player.
    const demuxer = new m.Demuxer(source, undefined, true) as unknown as DemuxerT
    await demuxer.open()
    if (this.disposed) return demuxer.close()
    this.demuxer = demuxer
    const list = demuxer.getAudioTracks()
    this.tracks.push(
      ...list.map((t) => ({ id: t.id, codec: t.codec, language: t.language ?? null, label: t.label ?? null, channels: t.channels })),
    )
    if (!list.length) throw new Error('No audio track in this file')
    const decoder = new m.SoftwareAudioDecoder(demuxer.getBindings() as never) as unknown as DecoderT
    decoder.setDownmix(true) // 5.1 / 7.1 → stereo for speakers & headphones
    decoder.setOnData((f) => this.onPcm(f))
    decoder.setOnError(() => {})
    this.decoder = decoder
    await this.selectTrack(preferredId ?? list[0].id)
    this.bindVideo()
    this.timer = setInterval(() => this.tick(), 100)
  }

  async selectTrack(id: number) {
    const d = this.demuxer
    const dec = this.decoder
    if (!d || !dec) return
    const track = d.getAudioTracks().find((t) => t.id === id)
    if (!track) return
    this.trackId = id
    this.trackMeta = track
    dec.reset()
    const ok = await dec.configure(track)
    if (!ok) throw new Error(`Can't decode ${track.codec} audio`)
    this.stopAll()
    this.queue = []
    this.needSeek = this.video.currentTime
    void this.pump()
    if (!this.video.paused) this.start()
  }

  get currentTrack() {
    return this.trackId
  }

  dispose() {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.stopAll()
    this.cleanup.forEach((fn) => fn())
    this.gain.disconnect()
    try {
      this.decoder?.close()
      this.demuxer?.close()
    } catch {
      /* already closed */
    }
    this.queue = []
  }

  /** Call from a click/tap when onNeedsGesture(true) fired. */
  resumeFromGesture() {
    void this.ctx.resume().then(() => {
      this.setGesture(false)
      if (!this.video.paused) this.start()
    })
  }

  // ───────────── video binding ─────────────

  private bindVideo() {
    const v = this.video
    v.muted = true // the element's own (undecodable / other-language) audio stays silent
    this.gain.gain.value = v.volume
    const on = (ev: string, fn: () => void) => {
      v.addEventListener(ev, fn)
      this.cleanup.push(() => v.removeEventListener(ev, fn))
    }
    on('playing', () => this.start())
    on('play', () => this.start())
    on('pause', () => this.stopAll())
    on('waiting', () => this.stopAll())
    on('seeking', () => this.stopAll())
    on('emptied', () => this.stopAll())
    on('seeked', () => {
      if (this.needsReposition(v.currentTime)) this.needSeek = v.currentTime
      void this.pump()
      if (!v.paused) this.start()
    })
    on('ratechange', () => {
      if (this.running) {
        this.stopAll()
        this.start()
      }
    })
    // The sync engine sets volume on the element; mirror it (the element itself stays muted).
    on('volumechange', () => {
      this.gain.gain.setTargetAtTime(v.volume, this.ctx.currentTime, 0.03)
      if (!v.muted) v.muted = true
    })
    // Back from another tab/app: re-lock the sound to wherever the picture is now.
    const onVis = () => {
      if (!document.hidden && !v.paused) this.start()
    }
    document.addEventListener('visibilitychange', onVis)
    this.cleanup.push(() => document.removeEventListener('visibilitychange', onVis))
    if (!v.paused) this.start()
  }

  /** Is the decoder positioned far from t (needs a demuxer seek) rather than just catching up? */
  private needsReposition(t: number) {
    const from = this.queue.length ? this.queue[0].start : this.dropBefore
    return t < from - 0.1 || t > this.decodedEnd + 1
  }

  // ───────────── playback ─────────────

  private start() {
    if (this.disposed || this.video.paused) return
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {})
      setTimeout(() => {
        if (this.ctx.state !== 'running' && !this.video.paused) this.setGesture(true)
      }, 400)
    }
    this.stopAll()
    const t = this.video.currentTime
    if (this.needSeek == null && this.needsReposition(t)) this.needSeek = t
    void this.pump()
    const latency = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0
    this.anchor = { ctx: this.ctx.currentTime - latency, media: t, rate: this.video.playbackRate || 1 }
    this.running = true
    this.lastDriftCheck = performance.now()
    this.driftStrikes = 0
    this.schedule()
  }

  private stopAll() {
    this.running = false
    this.active.forEach((s) => {
      try {
        s.stop()
      } catch {
        /* not started */
      }
      s.disconnect()
    })
    this.active.clear()
    this.queue.forEach((f) => (f.scheduled = false))
  }

  private setGesture(blocked: boolean) {
    if (blocked === this.gestureBlocked) return
    this.gestureBlocked = blocked
    this.onNeedsGesture(blocked)
  }

  private tick() {
    if (this.disposed) return
    const now = this.video.currentTime
    // Trim played audio (keep 1s behind for small rewinds).
    while (this.queue.length && this.queue[0].end < now - 1) this.queue.shift()
    if (this.decodedEnd - now < AHEAD_SEC) void this.pump()
    if (!this.running) return
    if (this.ctx.state === 'running' && this.gestureBlocked) this.setGesture(false)
    // Lip-sync guard: compare where the audio clock says we are with the picture.
    if (performance.now() - this.lastDriftCheck > 500) {
      this.lastDriftCheck = performance.now()
      const latency = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0
      const audioPos = this.anchor.media + (this.ctx.currentTime - latency - this.anchor.ctx) * this.anchor.rate
      const drift = Math.abs(audioPos - now)
      this.driftStrikes = drift > DRIFT_LIMIT ? this.driftStrikes + 1 : 0
      if (drift > DRIFT_HARD || this.driftStrikes >= 2) {
        this.resyncs += 1
        this.start()
        return
      }
    }
    this.schedule()
  }

  private schedule() {
    if (!this.running) return
    const { ctx } = this
    const horizon = this.video.currentTime + LOOKAHEAD_SEC
    const rate = this.anchor.rate
    for (const f of this.queue) {
      if (f.start > horizon) break
      if (f.scheduled || f.end <= this.anchor.media) continue
      let at = this.anchor.ctx + (f.start - this.anchor.media) / rate
      let offset = 0
      const earliest = ctx.currentTime + 0.005
      if (at < earliest) {
        offset = (earliest - at) * rate
        at = earliest
        if (offset >= f.buf.duration) {
          f.scheduled = true
          continue
        }
      }
      const src = ctx.createBufferSource()
      src.buffer = f.buf
      src.playbackRate.value = rate
      src.connect(this.gain)
      src.start(at, offset)
      src.onended = () => {
        this.active.delete(src)
        src.disconnect()
      }
      this.active.add(src)
      f.scheduled = true
    }
  }

  // ───────────── demux + decode ─────────────

  private onPcm(f: { planes: Float32Array[]; numberOfFrames: number; numberOfChannels: number; sampleRate: number; timestamp: number }) {
    if (!f.numberOfFrames) return
    const start = f.timestamp / 1e6
    const end = start + f.numberOfFrames / f.sampleRate
    if (end < this.dropBefore) return
    const buf = this.ctx.createBuffer(f.numberOfChannels, f.numberOfFrames, f.sampleRate)
    for (let c = 0; c < f.numberOfChannels; c++) {
      // A 5.1 → stereo downmix can overshoot full scale on loud scenes: clamp, never wrap.
      const plane = f.planes[c]
      for (let i = 0; i < plane.length; i++) {
        const x = plane[i]
        if (x > 1) plane[i] = 1
        else if (x < -1) plane[i] = -1
      }
      buf.copyToChannel(plane as Float32Array<ArrayBuffer>, c)
    }
    // Keep the queue time-ordered (decoder output is already in order in practice).
    const frame: Frame = { start, end, buf, scheduled: false }
    const last = this.queue[this.queue.length - 1]
    if (!last || last.start <= start) this.queue.push(frame)
    else {
      const i = this.queue.findIndex((q) => q.start > start)
      this.queue.splice(i, 0, frame)
    }
    if (end > this.decodedEnd) this.decodedEnd = end
    if (this.running) this.schedule()
  }

  private async pump() {
    if (this.pumping || this.disposed || !this.demuxer || !this.decoder) return
    this.pumping = true
    const d = this.demuxer
    const dec = this.decoder
    try {
      for (;;) {
        if (this.disposed) return
        if (this.needSeek != null) {
          const t = this.needSeek
          this.needSeek = null
          this.stopAll()
          this.queue = []
          this.decodedEnd = t
          this.dropBefore = t - 0.05
          this.eof = false
          await d.seek(Math.max(0, t - 0.3))
          dec.reset()
          await dec.configure(this.trackMeta)
          if (!this.video.paused) this.start()
          continue
        }
        if (this.eof || this.decodedEnd - this.video.currentTime > AHEAD_SEC) return
        // Read a batch, then yield so the page stays responsive.
        // Small batches + yields: decoding must never hold the main thread long enough to cost a frame.
        for (let i = 0; i < 32; i++) {
          const p = await d.readPacket()
          if (!p) {
            this.eof = true
            await dec.flush()
            break
          }
          if (p.streamIndex !== this.trackId || p.timestamp + p.duration < this.dropBefore - 0.5) continue
          dec.decode(p.data, p.timestamp, p.keyframe)
          if (this.needSeek != null) break
        }
        await sleep(4)
      }
    } catch (e) {
      this.onError(e instanceof Error ? e.message : 'Audio decoder failed')
    } finally {
      this.pumping = false
    }
  }
}
