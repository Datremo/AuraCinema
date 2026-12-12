/** Tiny SRT / WebVTT / ASS parser for the native-engine caption overlay. Text only, never HTML. */

export type Cue = { start: number; end: number; text: string }

const TIME_RE = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/

const toSec = (m: RegExpMatchArray) =>
  Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000

const clean = (t: string) =>
  t
    .replace(/\{[^}]*\}/g, '') // ASS override blocks / {\an8}
    .replace(/<[^>]+>/g, '') // <i>, <font …>, VTT voice tags
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()

const parseSrtVtt = (text: string): Cue[] => {
  const cues: Cue[] = []
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0) continue
    const [a, b] = lines[i].split('-->')
    const ma = a.match(TIME_RE)
    const mb = b?.match(TIME_RE)
    if (!ma || !mb) continue
    const body = clean(lines.slice(i + 1).join('\n'))
    if (body) cues.push({ start: toSec(ma), end: toSec(mb), text: body })
  }
  return cues
}

const parseAss = (text: string): Cue[] => {
  const cues: Cue[] = []
  let format: string[] = []
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim()
    if (line.startsWith('Format:') && format.length === 0 && /Start/i.test(line)) {
      format = line.slice(7).split(',').map((f) => f.trim().toLowerCase())
      continue
    }
    if (!line.startsWith('Dialogue:')) continue
    const fields = line.slice(9).split(',')
    const n = format.length || 10
    const parts = [...fields.slice(0, n - 1), fields.slice(n - 1).join(',')]
    const get = (name: string, fallback: number) => parts[format.length ? format.indexOf(name) : fallback] ?? ''
    const ms = get('start', 1).match(TIME_RE)
    const me = get('end', 2).match(TIME_RE)
    const body = clean(get('text', 9).replace(/\\N/gi, '\n').replace(/\\h/g, ' '))
    if (ms && me && body) cues.push({ start: toSec(ms), end: toSec(me), text: body })
  }
  return cues
}

export const parseSubtitles = (text: string, fileName: string): Cue[] => {
  const cues = /\.(ass|ssa)$/i.test(fileName) || /^\s*\[Script Info\]/i.test(text) ? parseAss(text) : parseSrtVtt(text)
  return cues.sort((x, y) => x.start - y.start)
}

/** Binary search for the cues showing at time t (overlapping cues are joined). */
export const cuesAt = (cues: Cue[], t: number): string => {
  let lo = 0
  let hi = cues.length - 1
  let first = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].start <= t) {
      first = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  const out: string[] = []
  for (let i = first; i >= 0 && i > first - 8; i--) {
    if (cues[i].start <= t && cues[i].end > t) out.unshift(cues[i].text)
  }
  return out.join('\n')
}
