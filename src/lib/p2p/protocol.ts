/**
 * Typed wire envelopes for every Trystero action. All payloads are plain JSON
 * (type aliases, not interfaces, so they satisfy Trystero's JsonSerializable).
 */

export type MediaKind = 'local-video' | 'youtube' | 'music' | 'direct'

export type LoadedMedia = {
  kind: MediaKind
  title: string
  durationSec: number
}

export type PresencePayload = {
  deviceId: string
  displayName: string
  micMuted: boolean
  camEnabled: boolean
  loadedMedia: LoadedMedia | null
}

export type SyncType = 'play' | 'pause' | 'seek' | 'source' | 'heartbeat'

export type SyncPayload = {
  type: SyncType
  mediaKind: MediaKind
  url?: string
  title?: string
  timeSec: number
  sentAtMs: number
  actorName: string
  countdown?: number
  /** Extra state carried by `source` and `heartbeat` snapshots. */
  paused?: boolean
  durationSec?: number
  /** Sent by a Direct Stream viewer asking the host to play/pause — host must not seek. */
  remoteControl?: boolean
}

export type LinkPreview = {
  url: string
  host: string
  note: string
}

export type ChatPayload = {
  id: string
  senderId: string
  senderName: string
  text: string
  timestampMs: number
  linkPreview?: LinkPreview
}

export type ReactionPayload = {
  id: string
  emoji: string
  senderName: string
  sentAtMs: number
}

export type MusicQueueItem = {
  id: string
  title: string
  durationSec?: number
  sourceType: 'local' | 'youtube'
  url?: string
}

export type MusicQueuePayload = {
  items: MusicQueueItem[]
  activeIndex: number
}

export type BroadcastKind = 'media-stream' | 'tab-cast'
export type StreamPreset = '720p-smooth' | '1080p-crisp'

/** Lightweight live status for a Direct Stream / Tab Cast (separate from the WebRTC media itself). */
export type StreamStatusPayload = {
  kind: BroadcastKind
  status: 'streaming' | 'paused' | 'stopped'
  title: string
  hostName: string
  preset?: StreamPreset
  /** "Auto · 720p" / "1080p" — Direct Stream quality as the host sees it. */
  quality?: string
  hasAudio: boolean
  hasVideo: boolean
  width?: number
  height?: number
  kbps?: number
  /** Host's media kind + position, so viewers can ask the host to pause/play. */
  mediaKind?: MediaKind
  timeSec?: number
  pausedBy?: string | null
}

/** Metadata riding alongside a binary `chatFile` action payload. */
export type ChatFileMeta = {
  id: string
  kind: 'subtitle' | 'image'
  name: string
  mime: string
  size: number
  senderId: string
  senderName: string
  timestampMs: number
}

export const CHAT_FILE_LIMITS = { subtitle: 2 * 1024 * 1024, image: 5 * 1024 * 1024 } as const

/** Room-level control (3-tier exit). */
export type RoomControlPayload =
  | { type: 'end-room'; actorName: string }
  /** Leaving on purpose (not a dropped link): the others stop trying to recover it. */
  | { type: 'bye'; actorName: string }
  /** This device went to / came back from the background (phones pause hidden pages). */
  | { type: 'bg'; actorName: string; hidden: boolean }
  /** Viewer → host: "please start a live Direct Stream for me". */
  | { type: 'stream-request'; actorName: string }
  /** Viewer → host: "your live stream reaches me without picture/sound — send it again". */
  | { type: 'stream-resend'; actorName: string }
  /** "Remove from theatre": clear the shared screen for everyone. */
  | { type: 'clear-stage'; actorName: string }
  /** Subtitle / audio-track choice for everyone watching this title. */
  | { type: 'tracks'; actorName: string; choice: TrackChoice }

/**
 * One device picked subtitles or an audio track and shared it with the room. Embedded
 * tracks are matched by position + language + label; a subtitle FILE travels as its
 * text (small: a feature film's .srt is ~100 KB).
 */
export type TrackChoice = {
  title: string
  kind: 'subs' | 'audio'
  mode: 'off' | 'embedded' | 'file'
  index?: number
  lang?: string
  label?: string
  fileName?: string
  text?: string
}

/** Action namespaces (Trystero limit: 1–32 bytes each). */
export const ACTIONS = {
  presence: 'presence',
  sync: 'sync',
  chat: 'chat',
  reaction: 'reaction',
  musicQueue: 'musicQueue',
  roomControl: 'roomCtl',
  streamStatus: 'streamStatus',
  chatFile: 'chatFile',
  p2pOffer: 'p2pOffer',
  p2pChunk: 'p2pChunk',
} as const

/**
 * Buffered P2P stream: the host serves byte ranges of a browser-playable file straight
 * from disk (no re-encoding); viewers play it through a Service Worker range server.
 */
export type BufferedOffer = {
  streamId: string
  title: string
  name: string
  size: number
  mime: string
  /** seconds; 0 when unknown */
  duration: number
  revoked: boolean
  /** Ordinary browsers can play these bytes as they arrive (MP4/WebM with web codecs). */
  playable?: boolean
}

/** Viewer → host: "send me `n` bytes of stream `s` from offset `o`". */
export type ChunkRequest = { s: string; o: number; n: number }

/** Largest slice one request may ask for (keeps DataChannel messages small). */
export const P2P_CHUNK_BYTES = 256 * 1024
