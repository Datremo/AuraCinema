export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export const uid = (): string =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/** Random, unambiguous (no 0/o/1/l/i) lowercase token. */
export const randomToken = (length: number): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let out = ''
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

export const formatTime = (sec: number | null | undefined): string => {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec % 60)
  const m = Math.floor((sec / 60) % 60)
  const h = Math.floor(sec / 3600)
  const ss = s.toString().padStart(2, '0')
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export const formatClock = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
}

/** "The.Movie.2024.1080p.mkv" → "The Movie 2024 1080p" (for display + matching). */
export const stripExtension = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '')

export const normalizeTitle = (name: string) =>
  stripExtension(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

export const isTouchDevice = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

/** "720p · 2.1 Mbps" badge for live streams. */
export const formatStreamBadge = (height?: number, kbps?: number | null) => {
  const parts: string[] = []
  if (height) parts.push(`${height}p`)
  if (kbps != null) parts.push(kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`)
  return parts.join(' · ')
}

/** ISO language code → readable name in the viewer's language ("hin" → "Hindi"). */
export const langName = (code?: string | null) => {
  if (!code || code === 'und') return null
  try {
    return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * Track names come from inside the movie file. Download sites stamp their own name or
 * link there ("ProtonMovies", "www.x.com", "@channel"); show the language instead.
 */
const STAMP_RE = /(https?:\/\/|www\.|\.(com|net|org|in|me|to|cc|xyz|io|co|club|site|online|live|pro|vip|lol|mx|is)\b|t\.me\b|telegram|@\w|[a-z]{3,}(movies?|flix|hub|rips?|mkv)\b)/i
export const isSiteStamp = (text?: string | null) => !!text && STAMP_RE.test(text)
export const cleanTrackLabel = (label: string | null | undefined, lang: string | null | undefined, fallback: string) => {
  const l = (label ?? '').trim()
  if (!l || isSiteStamp(l)) return langName(lang) || fallback
  return l
}

/** 1.4 GB · 820 MB · 96 KB */
export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
