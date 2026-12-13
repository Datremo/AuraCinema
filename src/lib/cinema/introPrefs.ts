/**
 * When (and how long) to play the curtain intro. Remembered on this device only —
 * nothing is written anywhere else just to remember that the intro has played.
 */
export type IntroMode = 'full' | 'short' | 'none'

const SEEN = 'auracinema:intro:seen'
const SKIP = 'auracinema:intro:skip'

const write = (k: string, v: string | null) => {
  try {
    if (v == null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* ignore */
  }
}

export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Phones with few cores / little memory get the shorter cut. */
export const isLowPowerDevice = () => {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  return coarse && ((nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 3)
}

/**
 * Every fresh open of the site plays the curtain opening (Skip ends it for this time
 * only). Invite links and low-power phones get the short curtain pull, so the ticket
 * appears quickly. Reduced motion: no animated intro.
 */
export const pickIntroMode = (opts: { hasInvite: boolean }): IntroMode => {
  if (prefersReducedMotion()) return 'none'
  if (opts.hasInvite || isLowPowerDevice()) return 'short'
  return 'full'
}

/** Per page load: coming back from a room (same page) doesn't replay it; reopening the site does. */
let playedThisLoad = false

export const introPlayedThisVisit = () => playedThisLoad

export const markIntroSeen = () => {
  playedThisLoad = true
  write(SEEN, '1')
}
/** Old builds remembered "Skip" forever; the intro now always plays on a fresh open. */
export const rememberSkip = () => {
  playedThisLoad = true
}
write(SKIP, null)
/** "Replay intro" also forgets an earlier skip. */
export const forgetSkip = () => write(SKIP, null)
