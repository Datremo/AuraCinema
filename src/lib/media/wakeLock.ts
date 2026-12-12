/**
 * Screen Wake Lock while media is actively playing, so Android screens don't dim
 * mid-movie. Released on pause/leave; re-acquired after the tab becomes visible
 * again (the browser drops wake locks whenever a page is hidden).
 */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null
  private wanted = false
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && this.wanted) void this.acquire()
  }

  constructor() {
    document.addEventListener('visibilitychange', this.onVisible)
  }

  static get supported() {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator
  }

  get active() {
    return !!this.sentinel && !this.sentinel.released
  }

  set(wanted: boolean) {
    this.wanted = wanted
    if (wanted) void this.acquire()
    else void this.release()
  }

  dispose() {
    document.removeEventListener('visibilitychange', this.onVisible)
    this.wanted = false
    void this.release()
  }

  private async acquire() {
    if (!ScreenWakeLock.supported || this.active || document.visibilityState !== 'visible') return
    try {
      this.sentinel = await navigator.wakeLock.request('screen')
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null
      })
    } catch {
      this.sentinel = null // battery saver or permissions policy
    }
  }

  private async release() {
    const s = this.sentinel
    this.sentinel = null
    try {
      await s?.release()
    } catch {
      /* already released */
    }
  }
}

type BatteryManagerLike = EventTarget & { level: number; charging: boolean }

/** Resolves true once if the battery is under 20% and discharging (Chromium only). */
export const watchLowBattery = (onLow: () => void): (() => void) => {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }
  if (typeof nav.getBattery !== 'function') return () => {}
  let battery: BatteryManagerLike | null = null
  let fired = false
  const check = () => {
    if (!fired && battery && battery.level < 0.2 && !battery.charging) {
      fired = true
      onLow()
    }
  }
  void nav
    .getBattery()
    .then((b) => {
      battery = b
      b.addEventListener('levelchange', check)
      b.addEventListener('chargingchange', check)
      check()
    })
    .catch(() => {})
  return () => {
    battery?.removeEventListener('levelchange', check)
    battery?.removeEventListener('chargingchange', check)
  }
}
