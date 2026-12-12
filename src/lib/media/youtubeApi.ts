/**
 * Minimal typed loader for the official YouTube IFrame Player API
 * (https://www.youtube.com/iframe_api) — no API key required.
 */

export type YTPlayerState = -1 | 0 | 1 | 2 | 3 | 5
export const YT_STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const

export interface YTPlayer {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): YTPlayerState
  setVolume(volume: number): void
  getVolume(): number
  mute(): void
  unMute(): void
  isMuted(): boolean
  setPlaybackRate(rate: number): void
  getPlaybackRate(): number
  loadVideoById(opts: { videoId: string; startSeconds?: number }): void
  cueVideoById(opts: { videoId: string; startSeconds?: number }): void
  getVideoData?(): { title?: string; video_id?: string; author?: string }
  destroy(): void
}

export interface YTPlayerOptions {
  videoId?: string
  width?: string | number
  height?: string | number
  host?: string
  playerVars?: Record<string, string | number>
  events?: {
    onReady?: (e: { target: YTPlayer }) => void
    onStateChange?: (e: { data: YTPlayerState; target: YTPlayer }) => void
    onError?: (e: { data: number }) => void
    onAutoplayBlocked?: () => void
  }
}

interface YTNamespace {
  Player: new (el: HTMLElement | string, opts: YTPlayerOptions) => YTPlayer
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

let loader: Promise<YTNamespace> | null = null

export const loadYouTubeApi = (): Promise<YTNamespace> => {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (loader) return loader
  loader = new Promise<YTNamespace>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      if (window.YT) resolve(window.YT)
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    script.onerror = () => {
      loader = null
      reject(new Error('Could not load the YouTube player (blocked by an extension or offline?)'))
    }
    document.head.appendChild(script)
  })
  return loader
}

export const YT_ERROR_TEXT: Record<number, string> = {
  2: 'That YouTube link looks invalid.',
  5: 'This video cannot play in an embedded HTML5 player.',
  100: 'This video was removed or is private.',
  101: 'The owner does not allow this video to be embedded.',
  150: 'The owner does not allow this video to be embedded.',
}
