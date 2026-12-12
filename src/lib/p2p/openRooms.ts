/**
 * Lets an invitation notice "you're already in this theatre in another tab" —
 * a heartbeat in this browser's localStorage only (nothing leaves the device).
 */
const key = (roomId: string) => `auracinema:open:${roomId}`
const BEAT_MS = 4000
const STALE_MS = 12000

export function markRoomOpen(roomId: string): () => void {
  const beat = () => {
    try {
      localStorage.setItem(key(roomId), String(Date.now()))
    } catch {
      /* ignore */
    }
  }
  beat()
  const t = setInterval(beat, BEAT_MS)
  const clear = () => {
    try {
      localStorage.removeItem(key(roomId))
    } catch {
      /* ignore */
    }
  }
  window.addEventListener('pagehide', clear)
  return () => {
    clearInterval(t)
    window.removeEventListener('pagehide', clear)
    clear()
  }
}

export function isRoomOpenElsewhere(roomId: string): boolean {
  try {
    const at = Number(localStorage.getItem(key(roomId)))
    return !!at && Date.now() - at < STALE_MS
  } catch {
    return false
  }
}
