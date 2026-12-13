/**
 * How the floating video-call window sits over the movie, remembered on this device:
 * shown (camera bubbles) · min (a small pill) · hidden (tucked into a thin edge tab).
 */
export type CamsMode = 'shown' | 'min' | 'hidden'

const KEY = 'auracinema:cams'
const STRIP_KEY = 'auracinema:camStrip'

export const loadCamsMode = (): CamsMode => {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'min' || v === 'hidden' ? v : 'shown'
  } catch {
    return 'shown'
  }
}

export const saveCamsMode = (m: CamsMode) => {
  try {
    localStorage.setItem(KEY, m)
  } catch {
    /* storage blocked */
  }
}

/** Phone strip of cameras under the screen: collapsed or not. */
export const loadStripCollapsed = (): boolean => {
  try {
    return localStorage.getItem(STRIP_KEY) === '1'
  } catch {
    return false
  }
}

export const saveStripCollapsed = (v: boolean) => {
  try {
    localStorage.setItem(STRIP_KEY, v ? '1' : '0')
  } catch {
    /* storage blocked */
  }
}
