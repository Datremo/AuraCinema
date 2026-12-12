import type { MediaKind } from '../p2p/protocol'

/** Local-only "Resume Tomorrow" bookmarks (never leave this device). */
export type Bookmark = {
  id: string
  title: string
  sourceType: MediaKind
  /** URL for youtube/direct, file name for local files. */
  urlOrFileName: string
  timeSec: number
  durationSec?: number
  savedAt: number
}

const KEY = 'auracinema:bookmarks:v1'
const MAX = 30

const read = (): Bookmark[] => {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as Bookmark[]) : []
  } catch {
    return []
  }
}

const listeners = new Set<() => void>()
let cache: Bookmark[] | null = null

export const getBookmarks = (): Bookmark[] => (cache ??= read())

const write = (list: Bookmark[]) => {
  cache = list
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* storage full / private mode — keep in memory */
  }
  listeners.forEach((fn) => fn())
}

export const subscribeBookmarks = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Saves (or updates) the bookmark for this title+source. */
export const saveBookmark = (b: Omit<Bookmark, 'id' | 'savedAt'>): Bookmark => {
  const existing = getBookmarks().filter((x) => !(x.urlOrFileName === b.urlOrFileName && x.sourceType === b.sourceType))
  const entry: Bookmark = { ...b, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, savedAt: Date.now() }
  write([entry, ...existing].slice(0, MAX))
  return entry
}

export const removeBookmark = (id: string) => write(getBookmarks().filter((b) => b.id !== id))
