import { getRelaySockets, setRelayConnectivity } from 'trystero'

/*
 * Connection watchers Trystero 0.27 does not provide itself (ported from the Connect
 * bridge, where they fixed the same "devices never find each other" problem):
 *
 *  - Relay liveness. Trystero never pings its signaling WebSockets, so a socket that an
 *    office proxy or a carrier NAT dropped silently stays "open" while every message on
 *    it is lost — the other device's join is never heard. probeRelays() asks each relay
 *    a no-op question; refreshRelays() swaps the sockets for fresh ones, which
 *    resubscribes and replays this room's announcement at once.
 *  - A heartbeat clock in a dedicated worker: Chrome throttles main-thread timers in
 *    background tabs to one wake-up a minute, so reconnect checks would stall there.
 */

export type RelayHealth = {
  total: number
  open: number
  /** open sockets that answered the last probe */
  alive: number
  /** open sockets that missed two probes in a row: silently dead */
  silent: number
  rttMs: number | null
  checkedAt: number
}

const ZERO_ID = '0'.repeat(64)
const PROBE_TIMEOUT_MS = 6_000
const REFRESH_MIN_GAP_MS = 20_000

let probing: Promise<RelayHealth> | null = null
let lastRefresh = 0
let refreshGap = REFRESH_MIN_GAP_MS
const misses = new WeakMap<WebSocket, number>()

const sockets = (): WebSocket[] => {
  try {
    return Object.values(getRelaySockets())
  } catch {
    return []
  }
}

/** Asks every open relay for an event id that cannot exist (answered with EOSE at once). Publishes nothing. */
export function probeRelays(): Promise<RelayHealth> {
  if (probing) return probing
  probing = (async () => {
    const list = sockets()
    const open = list.filter((ws) => ws.readyState === WebSocket.OPEN)
    const answers = await Promise.all(open.map(probeOne))
    let silent = 0
    open.forEach((ws, i) => {
      const n = answers[i] === null ? (misses.get(ws) ?? 0) + 1 : 0
      misses.set(ws, n)
      if (n >= 2) silent++
    })
    const rtts = answers.filter((v): v is number => v !== null)
    return {
      total: list.length,
      open: open.length,
      alive: rtts.length,
      silent,
      rttMs: rtts.length ? Math.round(Math.min(...rtts)) : null,
      checkedAt: Date.now(),
    }
  })().finally(() => {
    probing = null
  })
  return probing
}

function probeOne(ws: WebSocket): Promise<number | null> {
  return new Promise((resolve) => {
    const sub = `probe-${Math.random().toString(36).slice(2, 10)}`
    const t0 = performance.now()
    const done = (ms: number | null) => {
      clearTimeout(timer)
      ws.removeEventListener('message', onMessage)
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(['CLOSE', sub]))
      } catch {
        /* closing */
      }
      resolve(ms)
    }
    const onMessage = () => done(performance.now() - t0)
    const timer = setTimeout(() => done(null), PROBE_TIMEOUT_MS)
    ws.addEventListener('message', onMessage)
    try {
      ws.send(JSON.stringify(['REQ', sub, { ids: [ZERO_ID], limit: 1 }]))
    } catch {
      done(null)
    }
  })
}

/** An open socket went silent, or none is open (a socket merely reconnecting is left to Trystero). */
export const relaysUnhealthy = (h: RelayHealth) => h.total > 0 && (h.open === 0 || h.silent > 0)

/**
 * Replaces every relay socket right away (no wait for a dead TCP connection to time out).
 * Backs off to 5 min if refreshing keeps not helping (a relay simply blocked here).
 */
export function refreshRelays(): boolean {
  const now = Date.now()
  if (!navigator.onLine || now - lastRefresh < refreshGap) return false
  refreshGap = now - lastRefresh < refreshGap * 3 ? Math.min(refreshGap * 2, 300_000) : REFRESH_MIN_GAP_MS
  lastRefresh = now
  setRelayConnectivity('offline')
  setRelayConnectivity('auto')
  return true
}

/** A steady tick that keeps its pace in background tabs (worker timers aren't throttled). */
export function startHeartbeat(onTick: () => void, ms: number): () => void {
  try {
    const worker = new Worker(new URL('./heartbeat.worker.ts', import.meta.url), { type: 'module', name: 'auracinema-heartbeat' })
    worker.onmessage = () => onTick()
    worker.onerror = () => undefined
    worker.postMessage({ ms })
    return () => {
      worker.postMessage('stop')
      worker.terminate()
    }
  } catch {
    const t = setInterval(onTick, ms)
    return () => clearInterval(t)
  }
}

/** Resolves with the value, or rejects after `ms`. */
export const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(t)
        reject(e instanceof Error ? e : new Error(String(e)))
      },
    )
  })
