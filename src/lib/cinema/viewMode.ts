/** Desktop viewing layouts inside a theatre. Saved on this device only. */
export type ViewMode = 'cinema' | 'together' | 'conversation'

const VIEW_KEY = 'auracinema:view:v1'
export const loadViewMode = (): ViewMode => {
  try {
    const v = localStorage.getItem(VIEW_KEY)
    if (v === 'cinema' || v === 'together' || v === 'conversation') return v
  } catch {
    /* ignore */
  }
  return 'together'
}
export const saveViewMode = (v: ViewMode) => {
  try {
    localStorage.setItem(VIEW_KEY, v)
  } catch {
    /* ignore */
  }
}

export const VIEW_MODES: Array<{ id: ViewMode; label: string; hint: string }> = [
  { id: 'cinema', label: 'Cinema', hint: 'The movie fills the screen; cameras and chat tuck away' },
  { id: 'together', label: 'Together', hint: 'Movie first, with a slim strip of cameras' },
  { id: 'conversation', label: 'Conversation', hint: 'Bigger cameras and chat next to the movie' },
]
