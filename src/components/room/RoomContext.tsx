import { createContext } from 'react'
import type { RoomController, RoomSnapshot } from '../../lib/p2p/room'

export type SubtitleSink = (file: File) => void

export type DuckingState = {
  enabled: boolean
  /** Also duck when *I* speak (off by default: speakers bleeding into the mic would self-duck). */
  includeSelf: boolean
  /** Someone is talking right now and media is dipped. */
  active: boolean
  /** Current multiplier applied on top of the Media slider (1 → 0.65). */
  gain: number
}

export type RoomContextValue = {
  ctl: RoomController
  snap: RoomSnapshot
  /** The user's own Media slider (0..1). */
  mediaVolume: number
  /** What players actually use: slider × voice ducking. */
  effectiveMediaVolume: number
  voiceVolume: number
  setMediaVolume: (v: number) => void
  setVoiceVolume: (v: number) => void
  ducking: DuckingState
  setDucking: (patch: Partial<Pick<DuckingState, 'enabled' | 'includeSelf'>>) => void
  /** The local-movie stage registers a sink so dropped .srt/.vtt files reach movi-player. */
  setSubtitleSink: (sink: SubtitleSink | null) => void
  sendSubtitle: (file: File) => boolean
  toast: (text: string) => void
  openSettings: () => void
  /** True in real fullscreen AND in the fill-the-window fallback. */
  fullscreen: boolean
  toggleFullscreen: () => void
  /** peerIds (and 'self') talking right now — Meet/Zoom-style speaking rings. */
  speaking: ReadonlySet<string>
  /** Opens the media station and focuses its link field. */
  focusMediaLink: () => void
  /** Pinned participant id ('local' for yourself) — shown first and largest. */
  pinned: string | null
  setPinned: (id: string | null) => void
  /** Opens one participant's camera large. */
  expandParticipant: (id: string) => void
}

export const RoomContext = createContext<RoomContextValue | null>(null)
