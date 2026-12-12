/**
 * Buffered P2P stream — viewer side.
 *
 * The viewer's <video> plays `/p2p-media/<streamId>`; our Service Worker turns each
 * Range request into a message to this page. Here, a rolling read-ahead cache
 * (~20 s of movie, capped ~24 MB) is filled from the host over the WebRTC data
 * channel in 256 KB slices, so a short Wi-Fi / 4G hiccup plays straight out of RAM.
 * Seeking aborts stale prefetches and fetches the new spot first.
 */
import { P2P_CHUNK_BYTES, type BufferedOffer } from '../p2p/protocol'

const SW_URL = '/p2p-stream-sw.js'
const RESPONSE_MAX = 1024 * 1024 // bytes handed to the <video> per Range request
const MAX_INFLIGHT = 8 // parallel 256 KB slices in flight (~2 MB per round trip)
const BEHIND_KEEP = 8 // chunks kept behind the playhead for small rewinds

export type FetchChunk = (offset: number, length: number, signal: AbortSignal) => Promise<Uint8Array>

// ───────────── Service Worker ─────────────

let swReady: Promise<boolean> | null = null

/** Registers the range-server worker; resolves true once it controls this page. */
export const ensureP2pServiceWorker = (): Promise<boolean> => {
  if (swReady) return swReady
  swReady = (async () => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return false
    try {
      await navigator.serviceWorker.register(SW_URL, { scope: '/' })
      await navigator.serviceWorker.ready
      if (navigator.serviceWorker.controller) return true
      // First visit: the worker claims the page right after activating.
      return await new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(!!navigator.serviceWorker.controller), 4000)
        navigator.serviceWorker.addEventListener(
          'controllerchange',
          () => {
            clearTimeout(t)
            resolve(true)
          },
          { once: true },
        )
      })
    } catch {
      return false
    }
  })()
  return swReady
}

const viewers = new Map<string, BufferedP2pViewer>()
let bridgeInstalled = false

const installBridge = () => {
  if (bridgeInstalled || !('serviceWorker' in navigator)) return
  bridgeInstalled = true
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const msg = e.data as { type?: string; streamId?: string; start?: number; end?: number | null }
    const port = e.ports[0]
    if (msg?.type !== 'p2p-range' || !port) return
    const viewer = viewers.get(msg.streamId ?? '')
    if (!viewer) return port.postMessage({ ok: false, reason: 'unknown' })
    viewer.readRange(msg.start ?? 0, msg.end ?? null).then(
      (r) => {
        if (!r) return port.postMessage({ ok: false, reason: 'range', total: viewer.offer.size })
        port.postMessage({ ok: true, start: r.start, total: viewer.offer.size, mime: viewer.offer.mime, bytes: r.bytes.buffer }, [
          r.bytes.buffer,
        ])
      },
      () => port.postMessage({ ok: false, reason: 'error' }),
    )
  })
}

export const p2pMediaUrl = (streamId: string) => `/p2p-media/${encodeURIComponent(streamId)}`

// ───────────── read-ahead cache ─────────────

type Inflight = { promise: Promise<Uint8Array>; ctrl: AbortController; prefetch: boolean }

export class BufferedP2pViewer {
  readonly offer: BufferedOffer
  private fetchChunk: FetchChunk
  private cache = new Map<number, Uint8Array>()
  private inflight = new Map<number, Inflight>()
  private cursor = 0 // chunk index the <video> last read
  private aheadChunks: number
  private disposed = false
  private lastChunk: number

  constructor(offer: BufferedOffer, fetchChunk: FetchChunk) {
    this.offer = offer
    this.fetchChunk = fetchChunk
    this.lastChunk = Math.max(0, Math.ceil(offer.size / P2P_CHUNK_BYTES) - 1)
    // ~20 s of movie ahead (from the average bitrate), clamped to 6–20 MB.
    const bytesPerSec = offer.duration > 0 ? offer.size / offer.duration : 1_000_000
    const ahead = Math.min(20 * 1024 * 1024, Math.max(6 * 1024 * 1024, bytesPerSec * 20))
    this.aheadChunks = Math.ceil(ahead / P2P_CHUNK_BYTES)
  }

  /** Start answering the Service Worker for this stream (call from an effect). */
  attach() {
    this.disposed = false
    installBridge()
    viewers.set(this.offer.streamId, this)
  }

  /** Bytes already in RAM ahead of what the <video> last asked for. */
  get bufferedAheadBytes() {
    let n = 0
    for (let i = this.cursor; this.cache.has(i); i++) n += this.cache.get(i)!.byteLength
    return n
  }

  dispose() {
    this.disposed = true
    this.inflight.forEach((f) => f.ctrl.abort())
    this.inflight.clear()
    this.cache.clear()
    if (viewers.get(this.offer.streamId) === this) viewers.delete(this.offer.streamId)
  }

  /** Serves one Range request: waits only for the first chunk, adds whatever follows from RAM. */
  async readRange(start: number, end: number | null): Promise<{ start: number; bytes: Uint8Array } | null> {
    if (start >= this.offer.size) return null
    const first = Math.floor(start / P2P_CHUNK_BYTES)
    const jumped = Math.abs(first - this.cursor) > this.aheadChunks || first < this.cursor - BEHIND_KEEP
    this.cursor = first
    if (jumped) this.abortPrefetchOutsideWindow()
    const head = await this.getChunk(first, false)
    const parts: Uint8Array[] = [head.subarray(start - first * P2P_CHUNK_BYTES)]
    let total = parts[0].byteLength
    const limit = Math.min(RESPONSE_MAX, (end != null ? end + 1 : this.offer.size) - start)
    for (let i = first + 1; total < limit && this.cache.has(i); i++) {
      const c = this.cache.get(i)!
      parts.push(c)
      total += c.byteLength
    }
    this.prefetch()
    this.evict()
    const out = new Uint8Array(Math.min(total, limit))
    let off = 0
    for (const p of parts) {
      const take = Math.min(p.byteLength, out.byteLength - off)
      out.set(p.subarray(0, take), off)
      off += take
      if (off >= out.byteLength) break
    }
    return { start, bytes: out }
  }

  private getChunk(i: number, prefetch: boolean): Promise<Uint8Array> {
    const hit = this.cache.get(i)
    if (hit) {
      // LRU touch
      this.cache.delete(i)
      this.cache.set(i, hit)
      return Promise.resolve(hit)
    }
    const running = this.inflight.get(i)
    if (running) {
      if (!prefetch) running.prefetch = false
      return running.promise
    }
    const ctrl = new AbortController()
    const promise = (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const data = await this.fetchChunk(i * P2P_CHUNK_BYTES, P2P_CHUNK_BYTES, ctrl.signal)
          if (!this.disposed) this.cache.set(i, data)
          return data
        } catch (e) {
          if (ctrl.signal.aborted || this.disposed || attempt >= 3) throw e
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
        }
      }
    })().finally(() => {
      this.inflight.delete(i)
      if (!this.disposed) this.prefetch()
    })
    this.inflight.set(i, { promise, ctrl, prefetch })
    return promise
  }

  private prefetch() {
    if (this.disposed) return
    const stop = Math.min(this.lastChunk, this.cursor + this.aheadChunks)
    for (let i = this.cursor; i <= stop && this.inflight.size < MAX_INFLIGHT; i++) {
      if (!this.cache.has(i) && !this.inflight.has(i)) void this.getChunk(i, true).catch(() => {})
    }
  }

  private abortPrefetchOutsideWindow() {
    for (const [i, f] of this.inflight) {
      if (f.prefetch && (i < this.cursor || i > this.cursor + this.aheadChunks)) {
        f.ctrl.abort()
        this.inflight.delete(i)
      }
    }
  }

  /** Keep RAM flat: drop what's behind the playhead, then anything beyond the cap. */
  private evict() {
    const cap = this.aheadChunks + BEHIND_KEEP + 4
    for (const i of [...this.cache.keys()]) {
      if (i < this.cursor - BEHIND_KEEP || i > this.cursor + this.aheadChunks + 4) this.cache.delete(i)
    }
    while (this.cache.size > cap) this.cache.delete(this.cache.keys().next().value as number)
  }
}
