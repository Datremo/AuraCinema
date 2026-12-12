import type { BroadcastKind, MediaKind } from '../p2p/protocol'

/**
 * Every stage (movi-player, YouTube, music, direct link) exposes this one
 * adapter so the sync engine never cares which engine is rendering.
 */
export interface PlayerAdapter {
  readonly kind: MediaKind
  getCurrentTime(): number
  getDuration(): number
  isPaused(): boolean
  play(): Promise<void>
  pause(): void
  seek(timeSec: number): void
  setPlaybackRate(rate: number): void
  setVolume(volume01: number): void
  /** False for engines that only accept coarse rates (YouTube) — sync hard-seeks instead. */
  readonly supportsFineRate: boolean
}

/** What the stage is currently showing. */
export type StageSource =
  | {
      kind: 'local-video'
      title: string
      /** Null until this peer drops their own copy of the file. */
      file: File | null
      expectedDurationSec?: number
      announcedBy?: string
    }
  | { kind: 'youtube'; videoId: string; url: string; title: string; listId?: string }
  | { kind: 'direct'; url: string; title: string; isHls: boolean }
  | { kind: 'music' }
  /** A live Direct File Stream or Tab Cast. `peerId === 'local'` is the host's own cast preview. */
  | { kind: 'stream'; peerId: string; streamKind: BroadcastKind }

export type LocalSyncEvent = 'play' | 'pause' | 'seek' | 'ended'
