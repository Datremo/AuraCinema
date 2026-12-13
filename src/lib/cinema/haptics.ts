/**
 * Light haptic feedback for key moments (play/pause, mic, reactions, joining).
 *
 * Android: the Vibration API with short, soft patterns.
 * iPhone (iOS 18+): Safari has no Vibration API, but toggling a native `<input switch>`
 * plays the system's selection tick, so a hidden one is clicked for us.
 * Off with a setting, and silent wherever neither exists (desktops).
 */

const KEY = 'auracinema:haptics'

export type HapticKind = 'tap' | 'select' | 'success' | 'warn' | 'tick'

const PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  select: 12,
  tick: 6,
  success: [10, 40, 14],
  warn: [18, 50, 18],
}

let enabled: boolean | null = null

export const hapticsEnabled = (): boolean => {
  if (enabled === null) {
    try {
      enabled = localStorage.getItem(KEY) !== 'off'
    } catch {
      enabled = true
    }
  }
  return enabled
}

export const setHapticsEnabled = (on: boolean) => {
  enabled = on
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    /* storage blocked */
  }
  if (on) haptic('select')
}

const canVibrate = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
const isIos = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent)

let iosSwitch: HTMLLabelElement | null = null
const iosTick = () => {
  if (!iosSwitch) {
    const label = document.createElement('label')
    label.setAttribute('aria-hidden', 'true')
    label.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.tabIndex = -1
    label.appendChild(input)
    document.body.appendChild(label)
    iosSwitch = label
  }
  iosSwitch.click()
}

export const haptic = (kind: HapticKind = 'tap') => {
  if (!hapticsEnabled()) return
  try {
    // Browsers refuse vibration until the person has tapped the page once (and log an error).
    const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true
    if (canVibrate() && active) navigator.vibrate(PATTERNS[kind])
    else if (isIos()) iosTick()
  } catch {
    /* blocked until the first user gesture */
  }
}

/** Whether this device can give haptic feedback at all (to show the setting). */
export const hapticsSupported = () => canVibrate() || isIos()

/**
 * One delegated listener: any element with `data-haptic` (or `data-haptic="success"`)
 * taps on click, so buttons opt in with an attribute instead of extra handlers.
 */
export const installHapticDelegate = () => {
  if (typeof document === 'undefined') return
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as HTMLElement | null)?.closest?.('[data-haptic]')
      if (!el || (el as HTMLButtonElement).disabled) return
      const kind = (el.getAttribute('data-haptic') || 'tap') as HapticKind
      haptic(kind in PATTERNS ? kind : 'tap')
    },
    { capture: true, passive: true },
  )
}
