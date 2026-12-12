/**
 * Optional custom ICE/TURN servers — stored ONLY in this browser's localStorage.
 * Zero backend, zero hardcoded secrets.
 */
const KEY = 'auracinema:customIce:v1'

export type IceEntry = { urls: string | string[]; username?: string; credential?: string }

const isUrl = (u: unknown): u is string => typeof u === 'string' && /^(stun|stuns|turn|turns):/i.test(u.trim())

/** Validates a pasted JSON array (or single object) of RTCIceServer entries. */
export const parseIceJson = (text: string): { ok: true; servers: IceEntry[] } | { ok: false; error: string } => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'Not valid JSON.' }
  }
  const list = Array.isArray(raw) ? raw : [raw]
  const servers: IceEntry[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') return { ok: false, error: 'Each entry must be an object.' }
    const { urls, username, credential } = item as Record<string, unknown>
    const ok = Array.isArray(urls) ? urls.length > 0 && urls.every(isUrl) : isUrl(urls)
    if (!ok) return { ok: false, error: 'Each entry needs "urls" starting with stun:, turn: or turns:.' }
    if (username !== undefined && typeof username !== 'string') return { ok: false, error: '"username" must be a string.' }
    if (credential !== undefined && typeof credential !== 'string') return { ok: false, error: '"credential" must be a string.' }
    servers.push({
      urls: Array.isArray(urls) ? (urls as string[]).map((u) => u.trim()) : (urls as string).trim(),
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    })
  }
  if (!servers.length) return { ok: false, error: 'The list is empty.' }
  return { ok: true, servers }
}

export const loadCustomIce = (): IceEntry[] => {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = parseIceJson(raw)
    return parsed.ok ? parsed.servers : []
  } catch {
    return []
  }
}

export const saveCustomIce = (servers: IceEntry[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(servers))
  } catch {
    /* storage unavailable */
  }
}

export const clearCustomIce = () => {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

export const hasTurn = (servers: IceEntry[]) =>
  servers.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/i.test(u)))

// ───────────── Metered free TURN (20 GB/month, no card) ─────────────
// The user's own Metered app domain + API key live only in this browser's localStorage.
// On room join we fetch short-lived TURN credentials straight from Metered (no backend
// of ours in between) and cache them for this browser session.

const METERED_KEY = 'auracinema:meteredTurn:v1'
const METERED_CACHE = 'auracinema:meteredIce:session'
const METERED_TTL_MS = 6 * 60 * 60 * 1000

export type MeteredConfig = { domain: string; apiKey: string }

/** "myapp.metered.live" (also accepts a pasted https://… URL). */
export const normalizeMeteredDomain = (raw: string) =>
  raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase()

const validDomain = (d: string) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)

export const loadMetered = (): MeteredConfig | null => {
  try {
    const raw = localStorage.getItem(METERED_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<MeteredConfig>
    return typeof v.domain === 'string' && typeof v.apiKey === 'string' && validDomain(v.domain) && v.apiKey ? (v as MeteredConfig) : null
  } catch {
    return null
  }
}

export const saveMetered = (cfg: MeteredConfig): string | null => {
  const domain = normalizeMeteredDomain(cfg.domain)
  const apiKey = cfg.apiKey.trim()
  if (!validDomain(domain)) return 'Enter your Metered app domain, e.g. myapp.metered.live'
  if (!/^[\w-]{8,}$/.test(apiKey)) return 'That API key looks incomplete.'
  try {
    localStorage.setItem(METERED_KEY, JSON.stringify({ domain, apiKey }))
    sessionStorage.removeItem(METERED_CACHE)
  } catch {
    return 'This browser blocked local storage.'
  }
  meteredServers = []
  meteredPromise = null
  return null
}

export const clearMetered = () => {
  try {
    localStorage.removeItem(METERED_KEY)
    sessionStorage.removeItem(METERED_CACHE)
  } catch {
    /* ignore */
  }
  meteredServers = []
  meteredPromise = null
}

let meteredServers: IceEntry[] = []
let meteredPromise: Promise<IceEntry[]> | null = null

/** Fetches TURN credentials from the user's Metered app. Throws a readable message. */
export const fetchMeteredIce = async (cfg: MeteredConfig, timeoutMs = 6000): Promise<IceEntry[]> => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`https://${cfg.domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(cfg.apiKey)}`, {
      signal: ctrl.signal,
      credentials: 'omit',
      cache: 'no-store',
    })
    if (res.status === 401 || res.status === 403) throw new Error('Metered rejected the API key.')
    if (!res.ok) throw new Error(`Metered answered ${res.status}.`)
    const parsed = parseIceJson(JSON.stringify(await res.json()))
    if (!parsed.ok) throw new Error('Metered returned no usable servers.')
    return parsed.servers
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error('Metered did not answer in time.', { cause: e })
    // A network/DNS/CORS failure surfaces as a bare TypeError ("Failed to fetch").
    if (e instanceof TypeError) throw new Error(`Could not reach ${cfg.domain} — check the domain.`, { cause: e })
    throw e instanceof Error ? e : new Error('Could not reach Metered.', { cause: e })
  } finally {
    clearTimeout(timer)
  }
}

/** Starts (once per session) loading Metered TURN credentials, if the user set them up. */
export const prefetchMeteredIce = (): Promise<IceEntry[]> => {
  if (meteredPromise) return meteredPromise
  const cfg = loadMetered()
  if (!cfg) return Promise.resolve([])
  try {
    const cached = JSON.parse(sessionStorage.getItem(METERED_CACHE) ?? 'null') as { at: number; domain: string; servers: IceEntry[] } | null
    if (cached && cached.domain === cfg.domain && Date.now() - cached.at < METERED_TTL_MS && cached.servers?.length) {
      meteredServers = cached.servers
      meteredPromise = Promise.resolve(cached.servers)
      return meteredPromise
    }
  } catch {
    /* no cache */
  }
  meteredPromise = fetchMeteredIce(cfg).then(
    (servers) => {
      meteredServers = servers
      try {
        sessionStorage.setItem(METERED_CACHE, JSON.stringify({ at: Date.now(), domain: cfg.domain, servers }))
      } catch {
        /* ignore */
      }
      return servers
    },
    () => {
      meteredPromise = null // retry on the next join
      return []
    },
  )
  return meteredPromise
}

/** Metered servers already fetched this session (added to every new peer connection). */
export const getMeteredIce = () => meteredServers

/** Appends late-arriving ICE servers (Metered) to a peer connection's config, without duplicates. */
export const withLateIce = (config?: RTCConfiguration): RTCConfiguration | undefined => {
  const extra = meteredServers
  if (!extra.length) return config
  const have = new Set((config?.iceServers ?? []).flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls])))
  const add = extra.filter((s) => !(Array.isArray(s.urls) ? s.urls : [s.urls]).every((u) => have.has(u)))
  return add.length ? { ...config, iceServers: [...(config?.iceServers ?? []), ...add] } : config
}

// ───────────── "Test TURN / STUN" ─────────────

export type IceTestResult = { host: number; srflx: number; relay: number; ms: number; publicIp: string | null }

/** Gathers ICE candidates locally for up to `ms` (no peer needed) and counts what each server produced. */
export const testIceServers = async (servers: RTCIceServer[], ms = 3000): Promise<IceTestResult> => {
  const started = performance.now()
  const pc = new RTCPeerConnection({ iceServers: servers })
  const out: IceTestResult = { host: 0, srflx: 0, relay: 0, ms: 0, publicIp: null }
  try {
    pc.createDataChannel('ice-test')
    await new Promise<void>((resolve) => {
      const done = setTimeout(resolve, ms)
      pc.addEventListener('icecandidate', (e) => {
        if (!e.candidate) {
          clearTimeout(done)
          resolve()
          return
        }
        const m = / typ (host|srflx|prflx|relay)/.exec(e.candidate.candidate)
        const type = m?.[1]
        if (type === 'host') out.host++
        else if (type === 'srflx' || type === 'prflx') {
          out.srflx++
          out.publicIp ??= e.candidate.address ?? null
        } else if (type === 'relay') out.relay++
      })
      void pc.createOffer().then((o) => pc.setLocalDescription(o))
    })
  } finally {
    pc.close()
  }
  out.ms = Math.round(performance.now() - started)
  return out
}
