import { MOODS, type MoodId } from '../cinema/atmosphere'
import { buildInviteLink, type RoomCredentials } from './invite'

/**
 * What a ticket shows: the theatre's name, who is hosting, the atmosphere.
 *
 * It travels in the invite link's #fragment next to the room key, so — like the
 * key — it never reaches any server (browsers don't send fragments). There is no
 * server to sign it: it is exactly what the host typed, nothing more. The real
 * check happens when joining: only someone with the right key can complete the
 * encrypted handshake with the people in the room.
 */
export type InviteMeta = { theatre?: string; host?: string; mood?: MoodId }

const clip = (s: string | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || undefined

export const buildTicketLink = (creds: RoomCredentials, meta: InviteMeta): string => {
  const extra = new URLSearchParams()
  const theatre = clip(meta.theatre, 40)
  const host = clip(meta.host, 32)
  if (theatre) extra.set('n', theatre)
  if (host) extra.set('h', host)
  if (meta.mood) extra.set('m', meta.mood)
  const tail = extra.toString()
  return tail ? `${buildInviteLink(creds)}&${tail}` : buildInviteLink(creds)
}

export const parseInviteMeta = (hashOrLink: string): InviteMeta => {
  const i = hashOrLink.indexOf('#')
  const params = new URLSearchParams(i >= 0 ? hashOrLink.slice(i + 1) : '')
  const mood = params.get('m')
  return {
    theatre: clip(params.get('n') ?? undefined, 40),
    host: clip(params.get('h') ?? undefined, 32),
    mood: MOODS.some((m) => m.id === mood) ? (mood as MoodId) : undefined,
  }
}

/** Kept for this tab only, so the in-room invite ticket can show the same details. */
const key = (roomId: string) => `auracinema:ticket:${roomId}`
export const rememberInviteMeta = (roomId: string, meta: InviteMeta) => {
  try {
    sessionStorage.setItem(key(roomId), JSON.stringify(meta))
  } catch {
    /* ignore */
  }
}
export const recallInviteMeta = (roomId: string): InviteMeta => {
  try {
    return (JSON.parse(sessionStorage.getItem(key(roomId)) ?? 'null') as InviteMeta | null) ?? {}
  } catch {
    return {}
  }
}

/** The hash had invite fields, but not a usable room + key (a cut-off or edited link). */
export const looksLikeBrokenInvite = (hash: string) => /(^|[#&])(room|key)=/.test(hash)
