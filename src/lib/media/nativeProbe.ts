/**
 * Can this browser play a local file with its own <video> element?
 *
 * Native playback is the fastest path by far: hardware decode, the file read
 * straight from disk through a blob: URL (no copying, no buffering), and audio and
 * video locked together by the browser's media clock. movi-player's WebAssembly
 * pipeline is kept for what the browser cannot decode (HEVC on many machines,
 * AC-3 / E-AC-3 / DTS audio, exotic containers) and for multi-audio switching.
 *
 * A container can "load" while one of its codecs silently fails — Chrome will
 * happily play an MKV's H.264 picture with its AC-3 soundtrack muted. So the probe
 * plays a hidden, muted element for a moment and checks that BOTH audio and video
 * bytes are actually being decoded.
 */

/** native: the <video> can show the picture. audio: who plays the sound ('native' or WASM 'hybrid'). */
export type ProbeResult = { native: boolean; audio: 'native' | 'hybrid'; reason: string | null }

type DecodeCounters = HTMLVideoElement & {
  webkitAudioDecodedByteCount?: number
  webkitVideoDecodedByteCount?: number
  mozHasAudio?: boolean
  audioTracks?: { length: number }
}

const cache = new WeakMap<File, Promise<ProbeResult>>()

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** true = audio is decoding, false = it is not, null = this browser can't tell us. */
const audioDecoding = (v: DecodeCounters): boolean | null => {
  if (typeof v.webkitAudioDecodedByteCount === 'number') return v.webkitAudioDecodedByteCount > 0
  if (typeof v.mozHasAudio === 'boolean') return v.mozHasAudio
  if (v.audioTracks && typeof v.audioTracks.length === 'number') return v.audioTracks.length > 0
  return null
}

const videoDecoding = (v: DecodeCounters): boolean | null => {
  if (typeof v.webkitVideoDecodedByteCount === 'number') return v.webkitVideoDecodedByteCount > 0
  return v.videoWidth > 0 ? true : null
}

/** 'ok' | 'error' (browser rejected the file) | 'timeout' (couldn't tell — e.g. hidden tab). */
const waitForMetadata = (v: HTMLVideoElement, timeoutMs: number) =>
  new Promise<'ok' | 'error' | 'timeout'>((resolve) => {
    const done = (r: 'ok' | 'error' | 'timeout') => {
      clearTimeout(timer)
      v.removeEventListener('loadedmetadata', onMeta)
      v.removeEventListener('error', onError)
      resolve(r)
    }
    const onMeta = () => done('ok')
    const onError = () => done('error')
    const timer = setTimeout(() => done('timeout'), timeoutMs)
    v.addEventListener('loadedmetadata', onMeta)
    v.addEventListener('error', onError)
  })

const run = async (file: File): Promise<ProbeResult> => {
  if (typeof document === 'undefined') return { native: false, audio: 'native', reason: 'no DOM' }
  const v = document.createElement('video') as DecodeCounters
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  const url = URL.createObjectURL(file)
  try {
    v.src = url
    const meta = await waitForMetadata(v, 8000)
    if (meta === 'error') return { native: false, audio: 'native', reason: 'Container or codec not supported by this browser' }
    // Can't tell (media deferred): the Fast engine gets the file, its runtime guard has the final say.
    if (meta === 'timeout') return { native: true, audio: 'native', reason: null }
    if (!v.videoWidth) return { native: false, audio: 'native', reason: 'Video codec not supported by this browser' }
    // Muted playback is always allowed; decode a little to prove both tracks work.
    // Never await play(): a hidden tab defers media and the promise may not settle.
    void v.play().catch(() => {})
    for (let waited = 0; waited < 2500; waited += 100) {
      await sleep(100)
      if (v.error) return { native: false, audio: 'native', reason: 'Decoder error' }
      if (audioDecoding(v) === true && videoDecoding(v) !== false) return { native: true, audio: 'native', reason: null }
    }
    // Only blame the audio when the picture demonstrably decoded meanwhile — otherwise the
    // browser simply didn't run the hidden element (background tab, power saving).
    const pictureRan = videoDecoding(v) === true && v.currentTime > 0.2
    if (!pictureRan) return { native: true, audio: 'native', reason: null }
    const audio = audioDecoding(v)
    // Picture plays natively, soundtrack doesn't (Dolby/DTS): GPU picture + WASM-decoded sound.
    if (audio === false) return { native: true, audio: 'hybrid', reason: 'Dolby/DTS audio is decoded in software' }
    // The browser can't report decode progress (older Safari): trust metadata.
    return { native: true, audio: 'native', reason: null }
  } catch {
    return { native: false, audio: 'native', reason: 'Container or codec not supported by this browser' }
  } finally {
    v.pause()
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

/** Cached per File object, so re-mounting the stage never probes twice. Never takes more than ~12s. */
export const probeNativePlayback = (file: File): Promise<ProbeResult> => {
  let p = cache.get(file)
  if (!p) {
    p = Promise.race([
      run(file),
      // Undecided after 12s → let the Fast engine try (it falls back on its own if it must).
      sleep(12_000).then((): ProbeResult => ({ native: true, audio: 'native', reason: null })),
    ])
    cache.set(file, p)
  }
  return p
}
