/**
 * Optional, quiet theatre sound for the entry experience. Off by default; turning it on is
 * itself the user gesture browsers require. Every cue is synthesised here with Web Audio
 * (original, no third-party recordings), so there's nothing to download or license.
 *
 * To use recorded assets later, drop files in public/assets/auracinema/audio/ and add them
 * to FILES — a file cue takes priority over the synthesised one.
 */
export type Cue = 'curtain' | 'chime' | 'tap' | 'success' | 'join'

const FILES: Partial<Record<Cue, string>> = {}
const KEY = 'auracinema:sound:v1'

let ctx: AudioContext | null = null
let master: GainNode | null = null
let ambience: { stop: () => void } | null = null
const buffers = new Map<Cue, AudioBuffer>()
const listeners = new Set<(on: boolean) => void>()

const stored = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}
let enabled = stored()

const audio = () => {
  if (!ctx) {
    ctx = new AudioContext()
    master = ctx.createGain()
    master.gain.value = 0.55
    master.connect(ctx.destination)
  }
  return { ctx, out: master! }
}

export const isSoundOn = () => enabled
export const onSoundChange = (fn: (on: boolean) => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Call from a click/tap handler. */
export const setSoundOn = (on: boolean) => {
  enabled = on
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
  if (on) void audio().ctx.resume()
  else stopAmbience()
  listeners.forEach((l) => l(on))
}

/** Plays only if sound is on and the browser already allows audio (never forces autoplay). */
export const play = (cue: Cue) => {
  if (!enabled) return
  const { ctx: c, out } = audio()
  if (c.state !== 'running') {
    // Not yet unlocked by a gesture: resume for next time, skip this cue.
    void c.resume().catch(() => {})
    return
  }
  const file = FILES[cue]
  if (file) return void playFile(cue, file, out)
  SYNTH[cue](c, out)
}

const playFile = async (cue: Cue, url: string, out: GainNode) => {
  const c = out.context as AudioContext
  let buf = buffers.get(cue)
  if (!buf) {
    buf = await c.decodeAudioData(await (await fetch(url)).arrayBuffer())
    buffers.set(cue, buf)
  }
  const s = c.createBufferSource()
  s.buffer = buf
  s.connect(out)
  s.start()
}

/** A barely-there room tone under the landing page while sound is on and the tab is visible. */
export const startAmbience = () => {
  if (!enabled || ambience) return
  const { ctx: c, out } = audio()
  if (c.state !== 'running') return
  const src = c.createBufferSource()
  src.buffer = noiseBuffer(c, 4)
  src.loop = true
  const lp = c.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 320
  const g = c.createGain()
  g.gain.value = 0
  g.gain.linearRampToValueAtTime(0.05, c.currentTime + 2.5)
  src.connect(lp).connect(g).connect(out)
  src.start()
  ambience = {
    stop: () => {
      g.gain.cancelScheduledValues(c.currentTime)
      g.gain.setTargetAtTime(0, c.currentTime, 0.3)
      src.stop(c.currentTime + 1.5)
    },
  }
}

export const stopAmbience = () => {
  ambience?.stop()
  ambience = null
}

// ───────────── synthesised cues ─────────────

const noiseBuffer = (c: BaseAudioContext, seconds: number) => {
  const b = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate)
  const d = b.getChannelData(0)
  let last = 0
  for (let i = 0; i < d.length; i++) {
    // brown-ish noise: soft, fabric-like
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02
    d[i] = last * 3.5
  }
  return b
}

const tone = (c: AudioContext, out: AudioNode, freq: number, at: number, dur: number, peak: number, type: OscillatorType = 'sine') => {
  const o = c.createOscillator()
  o.type = type
  o.frequency.value = freq
  const g = c.createGain()
  g.gain.setValueAtTime(0, at)
  g.gain.linearRampToValueAtTime(peak, at + 0.015)
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  o.connect(g).connect(out)
  o.start(at)
  o.stop(at + dur + 0.05)
}

const SYNTH: Record<Cue, (c: AudioContext, out: AudioNode) => void> = {
  // Heavy velvet sliding: filtered noise swelling and sweeping down.
  curtain: (c, out) => {
    const t = c.currentTime
    const src = c.createBufferSource()
    src.buffer = noiseBuffer(c, 2.6)
    const bp = c.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 0.7
    bp.frequency.setValueAtTime(900, t)
    bp.frequency.exponentialRampToValueAtTime(260, t + 2.4)
    const g = c.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.5, t + 0.45)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5)
    src.connect(bp).connect(g).connect(out)
    src.start(t)
  },
  // Logo reveal: a soft, bell-like major chord.
  chime: (c, out) => {
    const t = c.currentTime
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, out, f, t + i * 0.06, 2.2 - i * 0.2, 0.06))
  },
  tap: (c, out) => tone(c, out, 1320, c.currentTime, 0.09, 0.035, 'triangle'),
  success: (c, out) => {
    const t = c.currentTime
    tone(c, out, 659.25, t, 0.5, 0.06)
    tone(c, out, 987.77, t + 0.12, 0.8, 0.06)
  },
  join: (c, out) => {
    const t = c.currentTime
    tone(c, out, 880, t, 0.25, 0.05)
    tone(c, out, 1174.66, t + 0.1, 0.4, 0.05)
  },
}
