import { randomToken } from '../util'

export type RoomCredentials = { roomId: string; passcode: string }

/**
 * Invite links keep credentials in the URL *fragment* only (`#room=…&key=…`).
 * Fragments are never sent to the server, so Vercel never sees room keys.
 */
export const buildInviteLink = ({ roomId, passcode }: RoomCredentials): string => {
  const base = `${window.location.origin}${window.location.pathname}`
  return `${base}#room=${encodeURIComponent(roomId)}&key=${encodeURIComponent(passcode)}`
}

export const parseHash = (hash: string): RoomCredentials | null => {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const roomId = params.get('room')?.trim()
  const passcode = params.get('key')?.trim()
  if (!roomId || !passcode) return null
  // Real invites are always plain letters/digits (randomToken); anything else is a damaged link.
  if (!/^[a-z0-9]{4,32}$/i.test(roomId) || !/^[a-z0-9]{6,64}$/i.test(passcode)) return null
  return { roomId, passcode }
}

/** Short shareable code form: `roomId-passcode`. */
export const toInviteCode = ({ roomId, passcode }: RoomCredentials) => `${roomId}-${passcode}`

/** Accepts a full invite link, a bare `#room=…&key=…` fragment, or a `roomId-passcode` code. */
export const parseInviteInput = (input: string): RoomCredentials | null => {
  const text = input.trim()
  if (!text) return null
  const hashIdx = text.indexOf('#')
  if (hashIdx >= 0) return parseHash(text.slice(hashIdx))
  const m = text.match(/^([a-z0-9]{4,32})[-:\s]([a-z0-9]{6,64})$/i)
  if (m) return { roomId: m[1].toLowerCase(), passcode: m[2].toLowerCase() }
  return null
}

export const createRoomCredentials = (): RoomCredentials => ({
  roomId: randomToken(8),
  passcode: randomToken(16),
})

export const setHashCredentials = (creds: RoomCredentials | null) => {
  const url = creds
    ? `${window.location.pathname}#room=${encodeURIComponent(creds.roomId)}&key=${encodeURIComponent(creds.passcode)}`
    : window.location.pathname
  window.history.replaceState(null, '', url)
}
