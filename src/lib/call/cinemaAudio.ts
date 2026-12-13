/**
 * Cinema Sound — keep the movie on the real speakers, at full quality.
 *
 * While a microphone is open, phones switch the whole page into "call audio": iPhones
 * may route sound to the earpiece, Android uses the call volume and voice processing,
 * and Bluetooth headphones drop to their low-quality hands-free profile. No web API
 * can pick the speaker while capturing, so Cinema Sound does the one thing that works:
 * when you mute, the microphone is released completely (not just silenced), and the
 * phone returns to normal media playback. Unmuting opens it again in about a second.
 */

const KEY = 'auracinema:cinemaSound'

export const loadCinemaSound = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export const saveCinemaSound = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    /* storage blocked */
  }
}

type AudioSessionNav = Navigator & { audioSession?: { type: string } }

/**
 * After the mic is released, nudge Safari's audio session back to media playback
 * (WebKit keeps the earpiece route otherwise). No-op where the API doesn't exist.
 */
export const restoreMediaRoute = () => {
  const session = (navigator as AudioSessionNav).audioSession
  if (!session) return
  try {
    session.type = 'playback'
    setTimeout(() => {
      try {
        session.type = 'auto'
      } catch {
        /* ignore */
      }
    }, 250)
  } catch {
    /* ignore */
  }
}

/** Phones and tablets: where call audio actually takes over the speaker. */
export const isPhoneLike = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false) && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
