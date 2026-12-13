/**
 * "Keep my seat": closing the app, the tab or the browser — or a refresh or crash —
 * never takes you out of the theatre. Opening AuraCinema again (even from the home
 * screen icon, with no invite link) goes straight back into the same room.
 * Only pressing Leave (or being removed / the room ending) gives the seat up.
 *
 * The room key is kept in this device's localStorage only: it is never sent to any
 * server, exactly like the `#room=…&key=…` fragment of an invite link.
 * Camera and mic come back OFF — nothing is switched on without a tap.
 */
import type { RoomCredentials } from './invite'

const KEY = 'auracinema:seat'
/** A seat nobody has sat in for this long is let go (an abandoned room a week later). */
const MAX_IDLE_MS = 7 * 24 * 60 * 60 * 1000

type Seat = { roomId: string; passcode: string; name: string; at: number }

const read = (): Seat | null => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Seat | null
    if (!s || typeof s.roomId !== 'string' || typeof s.passcode !== 'string' || typeof s.name !== 'string') return null
    if (Date.now() - s.at > MAX_IDLE_MS) return null
    return s
  } catch {
    return null
  }
}

export const rememberSeat = (creds: RoomCredentials, name: string) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...creds, name, at: Date.now() } satisfies Seat))
    sessionStorage.removeItem(KEY) // older builds kept it per tab
  } catch {
    /* storage blocked */
  }
}

export const forgetSeat = () => {
  try {
    localStorage.removeItem(KEY)
    sessionStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

/**
 * The seat to go back to. With an invite in the address bar, only that room's seat counts
 * (opening a different invite never drops you somewhere else); with none, your last seat.
 */
export const recallSeat = (invite: RoomCredentials | null): { creds: RoomCredentials; name: string } | null => {
  const s = read()
  if (!s) return null
  if (invite && (invite.roomId !== s.roomId || invite.passcode !== s.passcode)) return null
  return { creds: { roomId: s.roomId, passcode: s.passcode }, name: s.name }
}
