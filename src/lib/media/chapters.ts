/**
 * Chapters + timeline thumbnails for the Fast (native) engine.
 *  • readChapters: movi's demuxer parses the MKV/MP4 chapter atoms only — no decoding,
 *    lazy-loaded so it costs nothing for files without a native-engine stage.
 *  • FrameGrabber: a hidden second <video> on the same blob URL; seeks + draws a small
 *    JPEG. Hover previews are "latest wins" so fast scrubbing never piles up seeks.
 */

export type Chapter = { title: string; start: number; end: number; auto?: boolean }
export type AudioTrackInfo = { id: number; codec: string; language: string | null; label: string | null; channels: number }
export type MediaMeta = { chapters: Chapter[]; audio: AudioTrackInfo[] }

const EMPTY: MediaMeta = { chapters: [], audio: [] }
const metaCache = new WeakMap<File, Promise<MediaMeta>>()

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))])

/** Container metadata only (no decoding): chapter list + audio tracks. Cached per File. */
export const readMediaMeta = (file: File): Promise<MediaMeta> => {
  let p = metaCache.get(file)
  if (!p) {
    p = withTimeout(
      (async (): Promise<MediaMeta> => {
        try {
          const { Demuxer, createFileSource } = await import('movi-player/demuxer')
          const source = await createFileSource(file, null)
          const demuxer = new Demuxer(source, undefined, true)
          try {
            const info = await demuxer.open()
            const chapters = (info.chapters ?? [])
              .filter((c) => Number.isFinite(c.start))
              .sort((a, b) => a.start - b.start)
              .map((c, i, arr) => ({
                title: c.title?.trim() || `Chapter ${i + 1}`,
                start: Math.max(0, c.start),
                end: c.end > c.start ? c.end : (arr[i + 1]?.start ?? info.duration),
              }))
            const audio = demuxer.getAudioTracks().map((t) => ({
              id: t.id,
              codec: t.codec,
              language: t.language ?? null,
              label: t.label ?? null,
              channels: t.channels,
            }))
            return { chapters: chapters.length > 1 ? chapters : [], audio }
          } finally {
            demuxer.close()
          }
        } catch {
          // Loader hiccup (first-time module load, slow disk): don't remember "nothing".
          metaCache.delete(file)
          return EMPTY
        }
      })(),
      15_000,
      EMPTY,
    )
    metaCache.set(file, p)
  }
  return p
}

export const readChapters = async (file: File) => (await readMediaMeta(file)).chapters

/**
 * No chapters in the file? Cut the timeline into even parts (~10-15 min each) so the
 * bar still splits into sections with thumbnails you can jump between.
 */
export const autoChapters = (duration: number): Chapter[] => {
  if (!Number.isFinite(duration) || duration < 8 * 60) return []
  const n = Math.min(12, Math.max(4, Math.round(duration / 720)))
  const len = duration / n
  return Array.from({ length: n }, (_, i) => ({ title: `Part ${i + 1}`, start: i * len, end: (i + 1) * len, auto: true }))
}

export const chapterAt = (chapters: Chapter[], t: number) => {
  for (let i = chapters.length - 1; i >= 0; i--) if (t >= chapters[i].start) return i
  return chapters.length ? 0 : -1
}

type Job = { t: number; preview: boolean; resolve: (url: string | null) => void }

export class FrameGrabber {
  /** Created on first use, released by dispose() — a later request simply recreates it. */
  private v: HTMLVideoElement | null = null
  private canvas = document.createElement('canvas')
  private queue: Job[] = []
  private busy = false
  private cache = new Map<number, string>()
  private readonly file: File
  private url: string | null = null

  /** Owns its own blob URL, so it can never interfere with the main player's. */
  constructor(file: File) {
    this.file = file
  }

  private video() {
    if (!this.v) {
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.preload = 'auto'
      this.url = URL.createObjectURL(this.file)
      v.src = this.url
      this.v = v
    }
    return this.v
  }

  /** Hover preview: replaces any preview still waiting, jumps the queue. */
  preview(t: number) {
    return this.request(t, true)
  }

  /** Chapter tiles: queued in order. */
  frameAt(t: number) {
    return this.request(t, false)
  }

  dispose() {
    this.queue.forEach((j) => j.resolve(null))
    this.queue = []
    if (this.v) {
      this.v.removeAttribute('src')
      this.v.load()
      this.v = null
    }
    if (this.url) URL.revokeObjectURL(this.url)
    this.url = null
  }

  private key = (t: number) => Math.round(t / 2)

  private request(t: number, preview: boolean): Promise<string | null> {
    const hit = this.cache.get(this.key(t))
    if (hit) return Promise.resolve(hit)
    return new Promise((resolve) => {
      if (preview) {
        this.queue = this.queue.filter((j) => {
          if (j.preview) j.resolve(null)
          return !j.preview
        })
        this.queue.unshift({ t, preview, resolve })
      } else this.queue.push({ t, preview, resolve })
      void this.pump()
    })
  }

  private async pump() {
    if (this.busy) return
    const job = this.queue.shift()
    if (!job) return
    this.busy = true
    try {
      job.resolve(await this.grab(job.t))
    } catch {
      job.resolve(null)
    } finally {
      this.busy = false
      void this.pump()
    }
  }

  private async grab(t: number): Promise<string | null> {
    const v = this.video()
    if (v.readyState < 1) {
      await withTimeout(new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true })), 5000, null)
      if (v.readyState < 1) return null
    }
    const target = Math.min(Math.max(0, t), Math.max(0, (v.duration || t) - 0.1))
    await withTimeout(
      new Promise<void>((r) => {
        v.addEventListener('seeked', () => r(), { once: true })
        v.currentTime = target
      }),
      4000,
      undefined,
    )
    if (this.v !== v || !v.videoWidth) return null
    const w = 192
    const h = Math.round((w * v.videoHeight) / v.videoWidth) || 108
    this.canvas.width = w
    this.canvas.height = h
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, w, h)
    const url = this.canvas.toDataURL('image/jpeg', 0.72)
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value as number)
    this.cache.set(this.key(t), url)
    return url
  }
}
