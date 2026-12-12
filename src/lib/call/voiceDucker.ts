import { AppConfig } from '../../config/appConfig'

export type VoiceEntry = {
  /** peerId, or 'self' for the local mic. */
  id: string
  stream: MediaStream
  /** Whether this voice should dip the movie (own mic only with "Also when I talk"). */
  ducks: boolean
}

type Watched = {
  stream: MediaStream
  ducks: boolean
  src: MediaStreamAudioSourceNode
  analyser: AnalyserNode
  buf: Float32Array<ArrayBuffer>
  /** Last time this voice was above the speech threshold. */
  lastLoudAt: number
}

/**
 * One analyser per voice (fftSize 256), polled every 100ms — no per-frame loops.
 *
 *  • Voice Auto-Ducking: speech must persist ~150ms to engage (no clicks) and the
 *    duck holds ~900ms after the last word so volume doesn't pump between words.
 *    The output is a smoothed multiplier (1 → 0.65) that the room applies on top of
 *    the user's own Movie volume, so it never unmutes or overrides a manual drag.
 *  • Speaking indicators (Meet/Zoom-style rings): the set of ids talking right now.
 */
export class VoiceDucker {
  private ctx: AudioContext | null = null
  private watched = new Map<string, Watched>()
  private timer: ReturnType<typeof setInterval> | null = null
  private speakingSince: number | null = null
  private lastSpeechAt = 0
  private ducked = false
  private gain = 1
  private enabled = true
  private speakingKey = ''
  private readonly onGain: (gain: number, ducking: boolean) => void
  private readonly onSpeaking: (ids: string[]) => void

  constructor(onGain: (gain: number, ducking: boolean) => void, onSpeaking: (ids: string[]) => void = () => {}) {
    this.onGain = onGain
    this.onSpeaking = onSpeaking
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
    if (!enabled && this.gain !== 1) {
      this.ducked = false
      this.gain = 1
      this.onGain(1, false)
    }
  }

  /** Replace the set of voices being watched. */
  setVoices(entries: VoiceEntry[]) {
    const live = entries.filter((e) => e.stream.getAudioTracks().some((t) => t.readyState === 'live'))
    const wanted = new Map(live.map((e) => [e.id, e]))
    for (const [id, w] of this.watched) {
      const next = wanted.get(id)
      if (!next || next.stream !== w.stream) {
        w.src.disconnect()
        this.watched.delete(id)
      } else w.ducks = next.ducks
    }
    if (wanted.size === 0) {
      this.stopLoop()
      return
    }
    const ctx = this.ensureCtx()
    for (const e of wanted.values()) {
      if (this.watched.has(e.id)) continue
      try {
        const src = ctx.createMediaStreamSource(e.stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        src.connect(analyser) // analysis only — never routed to speakers
        this.watched.set(e.id, {
          stream: e.stream,
          ducks: e.ducks,
          src,
          analyser,
          buf: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
          lastLoudAt: 0,
        })
      } catch {
        /* stream without a usable audio track */
      }
    }
    this.startLoop()
  }

  /** Browsers start AudioContexts suspended until a gesture. */
  resume() {
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }

  dispose() {
    this.stopLoop()
    this.watched.forEach((w) => w.src.disconnect())
    this.watched.clear()
    void this.ctx?.close().catch(() => {})
    this.ctx = null
  }

  private ensureCtx() {
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.resume()
    return this.ctx
  }

  private startLoop() {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), AppConfig.ducking.pollMs)
  }

  private stopLoop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.gain !== 1) {
      this.gain = 1
      this.ducked = false
      this.onGain(1, false)
    }
    if (this.speakingKey) {
      this.speakingKey = ''
      this.onSpeaking([])
    }
  }

  private tick() {
    const cfg = AppConfig.ducking
    const now = performance.now()
    let duckSpeech = false
    const speaking: string[] = []
    for (const [id, w] of this.watched) {
      w.analyser.getFloatTimeDomainData(w.buf)
      let sum = 0
      for (let i = 0; i < w.buf.length; i++) sum += w.buf[i] * w.buf[i]
      if (Math.sqrt(sum / w.buf.length) > cfg.speechRms) {
        w.lastLoudAt = now
        if (w.ducks) duckSpeech = true
      }
      // Ring stays lit briefly between syllables so it doesn't flicker.
      if (now - w.lastLoudAt < 400) speaking.push(id)
    }

    const key = speaking.sort().join(',')
    if (key !== this.speakingKey) {
      this.speakingKey = key
      this.onSpeaking(speaking)
    }

    if (duckSpeech) {
      this.lastSpeechAt = now
      this.speakingSince ??= now
      if (!this.ducked && now - this.speakingSince >= cfg.attackMs) this.ducked = true
    } else {
      this.speakingSince = null
      if (this.ducked && now - this.lastSpeechAt >= cfg.releaseMs) this.ducked = false
    }

    const target = this.enabled && this.ducked ? cfg.duckedGain : 1
    // Glide: ~0.4s down, ~0.9s back up.
    const step = target < this.gain ? 0.09 : 0.04
    const next = Math.abs(target - this.gain) <= step ? target : this.gain + Math.sign(target - this.gain) * step
    if (next !== this.gain) {
      this.gain = Math.round(next * 1000) / 1000
      this.onGain(this.gain, this.ducked)
    }
  }
}
