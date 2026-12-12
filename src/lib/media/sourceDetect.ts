/**
 * Classifies anything pasted into the Universal Media Bar.
 */

export type DetectedSource =
  | { kind: 'youtube'; videoId: string; listId?: string; url: string; startSec?: number }
  | { kind: 'youtube-playlist'; listId: string; url: string }
  | { kind: 'direct'; url: string; isHls: boolean; isAudio: boolean; title: string }
  | { kind: 'website'; url: string; host: string }
  | { kind: 'invalid' }

const YT_ID = /^[A-Za-z0-9_-]{11}$/
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus)$/i
const HLS_EXT = /\.m3u8$/i

const parseStart = (v: string | null): number | undefined => {
  if (!v) return undefined
  if (/^\d+$/.test(v)) return Number(v)
  const m = v.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/)
  if (!m) return undefined
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  return sec || undefined
}

export const detectSource = (raw: string): DetectedSource => {
  const text = raw.trim()
  if (!text) return { kind: 'invalid' }
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { kind: 'invalid' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'invalid' }
  if (!url.hostname.includes('.')) return { kind: 'invalid' }

  const host = url.hostname.replace(/^(www|m|music)\./, '')
  const listId = url.searchParams.get('list') ?? undefined
  const startSec = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start'))

  if (host === 'youtu.be') {
    const id = url.pathname.split('/')[1]
    if (id && YT_ID.test(id)) return { kind: 'youtube', videoId: id, listId, url: url.href, startSec }
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v')
    if (v && YT_ID.test(v)) return { kind: 'youtube', videoId: v, listId, url: url.href, startSec }
    const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/)
    if (m) return { kind: 'youtube', videoId: m[1], listId, url: url.href, startSec }
    if (listId && url.pathname.startsWith('/playlist')) return { kind: 'youtube-playlist', listId, url: url.href }
  }

  const path = decodeURIComponent(url.pathname)
  const fileName = path.split('/').pop() || url.hostname
  if (HLS_EXT.test(path) || /\.m3u8(\?|$)/i.test(url.href)) {
    return { kind: 'direct', url: url.href, isHls: true, isAudio: false, title: fileName }
  }
  if (VIDEO_EXT.test(path)) return { kind: 'direct', url: url.href, isHls: false, isAudio: false, title: fileName }
  if (AUDIO_EXT.test(path)) return { kind: 'direct', url: url.href, isHls: false, isAudio: true, title: fileName }

  return { kind: 'website', url: url.href, host: url.hostname }
}

export const VIDEO_FILE_RE = /\.(mkv|mp4|m4v|webm|mov|avi|ts|m2ts)$/i
export const AUDIO_FILE_RE = /\.(mp3|flac|m4a|aac|wav|ogg|oga|opus)$/i
export const SUBTITLE_FILE_RE = /\.(srt|vtt|ass|ssa|ttml)$/i

export type FileBuckets = { videos: File[]; audios: File[]; subtitles: File[]; unknown: File[] }

export const bucketFiles = (files: Iterable<File>): FileBuckets => {
  const out: FileBuckets = { videos: [], audios: [], subtitles: [], unknown: [] }
  for (const f of files) {
    if (SUBTITLE_FILE_RE.test(f.name)) out.subtitles.push(f)
    else if (VIDEO_FILE_RE.test(f.name) || f.type.startsWith('video/')) out.videos.push(f)
    else if (AUDIO_FILE_RE.test(f.name) || f.type.startsWith('audio/')) out.audios.push(f)
    else out.unknown.push(f)
  }
  return out
}
