/**
 * "Keep my seat": a refreshed or crashed theatre tab goes straight back into the same
 * room, with no curtain, invitation or setup screen in between. Kept in this tab's
 * sessionStorage only (gone when the tab closes); cleared when you leave on purpose.
 * Camera and mic come back OFF — nothing is switched on without a tap.
 */
const KEY = 'auracinema:seat'
const MAX_AGE_MS = 3 * 60 * 60 * 1000

type Seat = { roomId: string; name: string; at: number }

export const rememberSeat = (roomId: string, name: string) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ roomId, name, at: Date.now() } satisfies Seat))
  } catch {
    /* storage blocked */
  }
}

export const forgetSeat = () => {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

export const recallSeat = (roomId: string): Seat | null => {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Seat | null
    if (!s || s.roomId !== roomId || typeof s.name !== 'string' || Date.now() - s.at > MAX_AGE_MS) return null
    return s
  } catch {
    return null
  }
}
