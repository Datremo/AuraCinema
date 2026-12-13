/**
 * PC Tab Cast via `navigator.mediaDevices.getDisplayMedia()` — for sites that
 * block iframe embedding (anime/streaming/news) or anything on the desktop.
 */

export type CastHint = 'motion' | 'detail'

export const isTabCastSupported = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'

type DisplayOptions = DisplayMediaStreamOptions & {
  systemAudio?: 'include' | 'exclude'
  selfBrowserSurface?: 'include' | 'exclude'
  surfaceSwitching?: 'include' | 'exclude'
}

/**
 * Asks the user to pick a tab/window/screen. Requests tab audio first and
 * retries video-only if the browser refuses audio capture. A user cancel
 * (NotAllowedError) is rethrown so callers can stay quiet.
 */
export const startTabCast = async (hint: CastHint): Promise<MediaStream> => {
  // Ask for the full picture: without a size hint some browsers capture a tab scaled down.
  const video: MediaTrackConstraints = { frameRate: { ideal: 30, max: 30 }, width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 } }
  const extras: Partial<DisplayOptions> = { selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video, audio: true, ...extras } as DisplayOptions)
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) throw err
    stream = await navigator.mediaDevices.getDisplayMedia({ video, audio: false } as DisplayOptions)
  }
  setCastHint(stream, hint)
  return stream
}

export const setCastHint = (stream: MediaStream, hint: CastHint) => {
  stream.getVideoTracks().forEach((t) => (t.contentHint = hint))
}

/** A human name for what's being shared (Chrome labels a tab "web-contents-media-stream://…"). */
export const castTitle = (track?: MediaStreamTrack): string => {
  const surface = (track?.getSettings() as (MediaTrackSettings & { displaySurface?: string }) | undefined)?.displaySurface
  const label = track?.label ?? ''
  if (surface === 'monitor') return 'Shared screen'
  if (!label || /^(web-contents-media-stream|screen:|window:)/i.test(label)) return surface === 'window' ? 'Shared window' : 'Shared tab'
  return label
}
