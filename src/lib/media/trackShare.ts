/**
 * Subtitles / audio for everyone: a per-device "Same for everyone" preference, plus a
 * tiny event so the phone's bottom sheet can open whichever player is on screen at its
 * Subtitles or Audio panel.
 */
const KEY = 'auracinema:shareTracks'
export const TRACKS_EVENT = 'aura:tracks'
export type TracksPanel = 'subs' | 'audio'

export const loadShareTracks = () => {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}
export const saveShareTracks = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* storage blocked */
  }
}

// A player that mounts a moment later (e.g. after switching engines) picks this up.
let pendingPanel: { panel: TracksPanel; at: number } | null = null
export const takePendingPanel = (): TracksPanel | null => {
  const p = pendingPanel
  pendingPanel = null
  return p && Date.now() - p.at < 8000 ? p.panel : null
}

/** Opens the Subtitles / Audio panel of the player on screen. */
export const openTracksPanel = (panel: TracksPanel) => {
  pendingPanel = { panel, at: Date.now() }
  window.dispatchEvent(new CustomEvent<TracksPanel>(TRACKS_EVENT, { detail: panel }))
}
/** Called by a player that handled the request itself. */
export const clearPendingPanel = () => {
  pendingPanel = null
}
