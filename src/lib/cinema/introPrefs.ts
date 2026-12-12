/**
 * When (and how long) to play the curtain intro. Remembered on this device only —
 * nothing is written anywhere else just to remember that the intro has played.
 */
export type IntroMode = 'full' | 'short' | 'none'

const SEEN = 'auracinema:intro:seen'
const SKIP = 'auracinema:intro:skip'

const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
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
 * First visit: the full ~6 s opening. Returning visits, invite links and low-power phones:
 * a short curtain pull. "Skip intro" is remembered. Reduced motion: a plain fade.
 */
export const pickIntroMode = (opts: { hasInvite: boolean }): IntroMode => {
  if (read(SKIP) === '1') return 'none'
  if (prefersReducedMotion()) return 'none'
  if (opts.hasInvite || read(SEEN) === '1' || isLowPowerDevice()) return 'short'
  return 'full'
}

const VISIT = 'auracinema:intro:visit'

/** The opening plays once per visit (tab session) — not again when you come back from a room. */
export const introPlayedThisVisit = () => {
  try {
    return sessionStorage.getItem(VISIT) === '1'
  } catch {
    return false
  }
}

export const markIntroSeen = () => {
  write(SEEN, '1')
  try {
    sessionStorage.setItem(VISIT, '1')
  } catch {
    /* ignore */
  }
}
export const rememberSkip = () => write(SKIP, '1')
/** "Replay intro" also forgets an earlier skip. */
export const forgetSkip = () => write(SKIP, null)
