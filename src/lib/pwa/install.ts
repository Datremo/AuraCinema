/**
 * "Install AuraCinema": the app opens full-screen from the home screen, without the
 * browser's address bar. Chrome/Edge/Samsung offer a one-tap install prompt (captured
 * here as soon as the page loads); iPhone Safari installs via Share → Add to Home Screen.
 */

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let deferred: InstallPrompt | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())

export const captureInstallPrompt = () => {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // we show our own button instead of the mini-infobar
    deferred = e as InstallPrompt
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    notify()
  })
}

export const onInstallChange = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Already running as the installed app. */
export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches ||
  matchMedia('(display-mode: fullscreen)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

export const isIosSafari = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent)

export const canPromptInstall = () => !!deferred

/** Shows the browser's install dialog. Resolves true when the user accepted. */
export const promptInstall = async (): Promise<boolean> => {
  const d = deferred
  if (!d) return false
  deferred = null
  notify()
  await d.prompt()
  const choice = await d.userChoice.catch(() => ({ outcome: 'dismissed' as const }))
  return choice.outcome === 'accepted'
}
