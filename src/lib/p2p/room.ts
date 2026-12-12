import { getRelaySockets, joinRoom, type MessageAction, type RequestAction, type Room, type RoomError } from 'trystero'
import { AppConfig } from '../../config/appConfig'
import { AdaptiveSender, qualityLabel, type AdaptiveState, type StreamQuality } from '../media/adaptiveDirectStream'
import { applyFacecamProfile, applySenderBitrate, getAudioTrack, getVideoTrack, stopStream, type FacingMode } from '../call/localMedia'
import { DirectStreamer, type AudioHealth, type CaptureTarget } from '../media/directStream'
import { detectSource, SUBTITLE_FILE_RE } from '../media/sourceDetect'
import { setCastHint, startTabCast, type CastHint } from '../media/tabCast'
import { hasTurn, loadCustomIce, prefetchMeteredIce } from '../storage/networkSettings'
import { SyncEngine, type SyncUiState } from '../media/syncEngine'
import type { PlayerAdapter, StageSource } from '../media/types'
import { saveBookmark } from '../storage/bookmarks'
import { normalizeTitle, stripExtension, uid } from '../util'
import { computeFingerprint } from './fingerprint'
import type { RoomCredentials } from './invite'
import {
  ACTIONS,
  CHAT_FILE_LIMITS,
  type BroadcastKind,
  type ChatFileMeta,
  type ChatPayload,
  type LinkPreview,
  type LoadedMedia,
  type MediaKind,
  type MusicQueueItem,
  type MusicQueuePayload,
  type PresencePayload,
  type ReactionPayload,
  type RoomControlPayload,
  type StreamPreset,
  type StreamStatusPayload,
  type SyncPayload,
  P2P_CHUNK_BYTES,
  type BufferedOffer,
  type ChunkRequest,
} from './protocol'
import {
  clearConnectionRegistry,
  getConnectionRecord,
  getConnectionRecords,
  InstrumentedPeerConnection,
  readPathStats,
  type CandidateType,
  type IceState,
  type PathKind,
} from './webrtcStats'

// ───────────────────────── snapshot types ─────────────────────────

export type PeerDiag = {
  path: PathKind
  rttMs: number | null
  localType: CandidateType | null
  remoteType: CandidateType | null
  iceState: IceState | 'unknown'
  connectMs: number | null
  protocol: string | null
}

export type PeerView = {
  peerId: string
  presence: PresencePayload | null
  stream: MediaStream | null
  streamVersion: number
  diag: PeerDiag
}

export type RelayInfo = { url: string; state: 'open' | 'connecting' | 'closed' }

export type RoomIssue = { code: RoomError['code']; message: string; peerId?: string; at: number }

export type DiagnosticsState = {
  relays: RelayInfo[]
  discovery: 'searching' | 'handshaking' | 'connected'
  handshaking: number
  /** ms from joining the room to the first live peer connection. */
  connectMs: number | null
  natBlocked: boolean
  issues: RoomIssue[]
  /** Custom ICE servers from Settings (localStorage). */
  customIce: 'none' | 'stun' | 'turn'
}

export type FloatingReaction = ReactionPayload & { x: number }

/** A chat file (subtitle / image) — the bytes live only in a local blob: URL. */
export type ChatAttachment = { kind: ChatFileMeta['kind']; name: string; size: number; mime: string; url: string; file: File }
export type ChatEntry = ChatPayload & { attachment?: ChatAttachment }

/** An incoming Direct Stream / Tab Cast from a peer. */
export type BroadcastView = {
  key: string
  peerId: string
  kind: BroadcastKind
  stream: MediaStream | null
  streamVersion: number
  status: StreamStatusPayload | null
  since: number
}

/** What this device is broadcasting. */
export type OutgoingBroadcast = {
  kind: BroadcastKind
  stream: MediaStream
  title: string
  preset?: StreamPreset
  hint?: CastHint
  hasAudio: boolean
  hasVideo: boolean
  audioHealth: AudioHealth
  width: number
  height: number
  kbps: number | null
  /** Direct Stream auto-quality state (Auto · 720p, or a host-forced tier). */
  quality?: AdaptiveState
}

export type LocalMediaState = {
  stream: MediaStream
  version: number
  micMuted: boolean
  camEnabled: boolean
  facingMode: FacingMode
  videoError: string | null
  audioError: string | null
}

export type PendingResume = { sourceType: MediaKind; urlOrFileName: string; title: string; timeSec: number }

export type RoomSnapshot = {
  status: 'joining' | 'ready' | 'ended'
  endedReason: string | null
  roomId: string
  passcode: string
  fingerprint: string[]
  selfId: string
  displayName: string
  peers: Record<string, PeerView>
  chat: ChatEntry[]
  reactions: FloatingReaction[]
  source: StageSource | null
  broadcasts: Record<string, BroadcastView>
  outgoing: { media: OutgoingBroadcast | null; cast: OutgoingBroadcast | null }
  coolMode: boolean
  queue: MusicQueuePayload
  /** queue item id → this device's local File */
  musicFiles: Record<string, File>
  sync: SyncUiState
  diagnostics: DiagnosticsState
  local: LocalMediaState
  loadedMedia: LoadedMedia | null
  pendingResume: PendingResume | null
  /** A friend is offering their movie as a Buffered P2P stream (we don't have the file). */
  p2pOffer: (BufferedOffer & { peerId: string }) | null
}

export type RoomInit = {
  creds: RoomCredentials
  displayName: string
  deviceId: string
  stream: MediaStream
  micMuted: boolean
  camEnabled: boolean
  videoError: string | null
  audioError: string | null
  pendingResume?: PendingResume | null
}

const emptyDiag = (): PeerDiag => ({
  path: 'pending',
  rttMs: null,
  localType: null,
  remoteType: null,
  iceState: 'unknown',
  connectMs: null,
  protocol: null,
})

const MAX_CHAT = 300
/** Images allowed in chat drops (no SVG: it can carry script). */
const IMAGE_MIME_RE = /^image\/(png|jpeg|gif|webp)$/

// ───────────────────────── controller ─────────────────────────

/**
 * Owns the Trystero room, every action channel, the call stream, the sync
 * engine and live diagnostics. React reads it through `useSyncExternalStore`.
 */
export class RoomController {
  private room: Room | null = null
  private snap: RoomSnapshot
  private listeners = new Set<() => void>()
  private timers: Array<ReturnType<typeof setInterval>> = []
  private rtt = new Map<string, number>()
  private joinedAt = performance.now()
  private deviceId: string
  private disposed = false
  private lastDiagJson = ''

  private presenceAction!: MessageAction<PresencePayload>
  private syncAction!: MessageAction<SyncPayload>
  private chatAction!: MessageAction<ChatPayload>
  private reactionAction!: MessageAction<ReactionPayload>
  private queueAction!: MessageAction<MusicQueuePayload>
  private controlAction!: MessageAction<RoomControlPayload>
  private statusAction!: MessageAction<StreamStatusPayload>
  private chatFileAction!: MessageAction<Uint8Array>
  private p2pOfferAction!: MessageAction<BufferedOffer>
  private p2pChunkAction!: RequestAction<ChunkRequest, Uint8Array>
  /** The file we're serving as a Buffered P2P stream (host side). */
  private offered: { offer: BufferedOffer; file: File } | null = null

  private captureTarget: CaptureTarget | null = null
  private streamer: DirectStreamer | null = null
  private adaptive: AdaptiveSender | null = null
  private sourceBeforeStream: StageSource | null = null
  private dismissedBroadcasts = new Set<string>()
  private blobUrls: string[] = []
  private senderBytes = new WeakMap<RTCRtpSender, { bytes: number; at: number }>()
  private chatListeners = new Set<(msg: ChatEntry) => void>()

  readonly sync: SyncEngine

  constructor(init: RoomInit) {
    this.deviceId = init.deviceId
    this.snap = {
      status: 'joining',
      endedReason: null,
      roomId: init.creds.roomId,
      passcode: init.creds.passcode,
      fingerprint: [],
      selfId: '',
      displayName: init.displayName,
      peers: {},
      chat: [],
      reactions: [],
      source: null,
      broadcasts: {},
      outgoing: { media: null, cast: null },
      coolMode: false,
      queue: { items: [], activeIndex: -1 },
      musicFiles: {},
      sync: {
        pausedBy: null,
        countdown: null,
        countdownEnabled: true,
        needsGesture: false,
        nudging: null,
        lastDriftSec: null,
        isPlaying: false,
        authorityId: null,
      },
      diagnostics: {
        relays: [],
        discovery: 'searching',
        handshaking: 0,
        connectMs: null,
        natBlocked: false,
        issues: [],
        customIce: 'none',
      },
      local: {
        stream: init.stream,
        version: 0,
        micMuted: init.micMuted,
        camEnabled: init.camEnabled,
        facingMode: 'user',
        videoError: init.videoError,
        audioError: init.audioError,
      },
      loadedMedia: null,
      pendingResume: init.pendingResume ?? null,
      p2pOffer: null,
    }
    this.applyTrackEnabled()

    this.sync = new SyncEngine({
      send: (msg, target) => void this.syncAction?.send(msg, target ? { target } : undefined).catch(() => {}),
      selfId: () => this.snap.selfId,
      selfName: () => this.snap.displayName,
      latencyMs: (peerId) => (this.rtt.get(peerId) ?? 80) / 2,
      onUi: (ui) => {
        const wasPlaying = this.snap.sync.isPlaying
        this.set({ sync: ui })
        if (wasPlaying !== ui.isPlaying) {
          void this.applyAdaptiveFacecams(ui.isPlaying)
          if (this.snap.outgoing.media) void this.sendStreamStatus('media-stream')
        }
      },
    })
  }

  // ───────────── store plumbing ─────────────

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getSnapshot = () => this.snap

  private set(partial: Partial<RoomSnapshot>) {
    if (this.disposed && partial.status !== 'ended') return
    this.snap = { ...this.snap, ...partial }
    this.listeners.forEach((fn) => fn())
  }

  private patchPeer(peerId: string, partial: Partial<PeerView>) {
    const prev = this.snap.peers[peerId] ?? { peerId, presence: null, stream: null, streamVersion: 0, diag: emptyDiag() }
    this.set({ peers: { ...this.snap.peers, [peerId]: { ...prev, ...partial } } })
  }

  // ───────────── join / leave ─────────────

  private started = false

  start() {
    if (this.started || this.disposed) return
    this.started = true
    const { roomId, passcode } = this.snap
    void computeFingerprint(roomId, passcode).then((fingerprint) => this.set({ fingerprint }))
    const customIce = loadCustomIce()

    const room = joinRoom(
      {
        appId: AppConfig.appId,
        // AES-GCM encrypts every SDP offer/answer before it touches a public relay.
        password: passcode,
        // Ephemeral per-session identity: nothing persisted in IndexedDB (zero accounts),
        // and two tabs/devices on one browser profile never collide as the "same user".
        identity: 'none',
        maxUsers: AppConfig.maxUsers,
        trickleIce: true,
        // 2 lean public STUN servers + any custom STUN/TURN the user saved in Settings.
        rtcConfig: { iceServers: [...AppConfig.iceServers, ...customIce] },
        rtcPolyfill: InstrumentedPeerConnection,
        ...(AppConfig.turnServers.length ? { turnConfig: [...AppConfig.turnServers] } : {}),
      },
      roomId,
    )
    this.room = room
    this.joinedAt = performance.now()
    this.set({
      diagnostics: { ...this.snap.diagnostics, customIce: customIce.length ? (hasTurn(customIce) ? 'turn' : 'stun') : 'none' },
    })
    // Metered free TURN (if set up in Settings): credentials join every new peer connection
    // as soon as they arrive — the room itself never waits for them.
    void prefetchMeteredIce().then((servers) => {
      if (servers.length && !this.disposed) this.set({ diagnostics: { ...this.snap.diagnostics, customIce: 'turn' } })
    })

    void room.getSelf().then((self) => this.set({ selfId: self.peerId }))
    void room.ready.then(
      () => this.set({ status: 'ready' }),
      () => this.set({ status: 'ready' }),
    )

    this.presenceAction = room.makeAction<PresencePayload>(ACTIONS.presence)
    this.syncAction = room.makeAction<SyncPayload>(ACTIONS.sync)
    this.chatAction = room.makeAction<ChatPayload>(ACTIONS.chat)
    this.reactionAction = room.makeAction<ReactionPayload>(ACTIONS.reaction)
    this.queueAction = room.makeAction<MusicQueuePayload>(ACTIONS.musicQueue)
    this.controlAction = room.makeAction<RoomControlPayload>(ACTIONS.roomControl)
    this.statusAction = room.makeAction<StreamStatusPayload>(ACTIONS.streamStatus)
    this.chatFileAction = room.makeAction<Uint8Array>(ACTIONS.chatFile)
    this.p2pOfferAction = room.makeAction<BufferedOffer>(ACTIONS.p2pOffer)
    this.p2pChunkAction = room.makeAction<ChunkRequest, Uint8Array>(ACTIONS.p2pChunk, { kind: 'request' })
    this.p2pOfferAction.onMessage((offer, { peerId }) => this.onP2pOffer(offer, peerId))
    this.p2pChunkAction.onRequest((req) => this.serveP2pChunk(req))

    this.presenceAction.onMessage((p, { peerId }) => this.onPresence(p, peerId))
    this.syncAction.onMessage((m, { peerId }) => this.onSync(m, peerId))
    this.chatAction.onMessage((m) => {
      this.pushChat(m)
      this.chatListeners.forEach((fn) => fn(m))
    })
    this.reactionAction.onMessage((r) => this.pushReaction(r))
    this.queueAction.onMessage((q) => this.onQueue(q))
    this.controlAction.onMessage((c) => {
      if (c.type === 'end-room') void this.leave(`${c.actorName} ended the room for everyone.`)
    })

    room.onPeerJoin(({ peerId }) => this.onPeerJoin(peerId))
    room.onPeerLeave(({ peerId }) => this.onPeerLeave(peerId))
    // Camera, Direct Stream and Tab Cast are separate streams told apart by metadata.kind,
    // so a movie stream never overwrites a facecam (and vice versa).
    room.onPeerStream(
      (stream, { peerId, metadata }) => {
        const kind = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.kind : undefined
        if (kind === 'media-stream' || kind === 'tab-cast') {
          this.onBroadcastStream(peerId, kind, stream)
          return
        }
        const prev = this.snap.peers[peerId]
        this.patchPeer(peerId, { stream, streamVersion: (prev?.streamVersion ?? 0) + 1 })
        stream.addEventListener('removetrack', () => this.bumpPeerStream(peerId))
        stream.addEventListener('addtrack', () => this.bumpPeerStream(peerId))
      },
      { replay: true },
    )
    this.statusAction.onMessage((st, { peerId }) => this.onStreamStatus(st, peerId))
    // Refuse oversized files before a single byte is buffered.
    this.chatFileAction.onReceive((ctx) => ctx.byteLength <= CHAT_FILE_LIMITS.image)
    this.chatFileAction.onMessage((data, { metadata }) => this.onChatFile(data, metadata))
    room.onError((err) => this.onRoomError(err))

    this.publishLocalStream()
    this.resumeLinkBookmark()

    this.timers.push(setInterval(() => void this.pollDiagnostics(), 2000))
    this.timers.push(setInterval(() => void this.pollLatency(), 5000))
    this.timers.push(setInterval(() => void this.tickBroadcasts(), 3000))
    void this.pollDiagnostics()
  }

  /** "Resume Tomorrow" for link sources reloads them right away; local files wait for a drop. */
  private resumeLinkBookmark() {
    const r = this.snap.pendingResume
    if (!r) return
    const d = detectSource(r.urlOrFileName)
    if (r.sourceType === 'youtube' && d.kind === 'youtube') this.loadYouTube(d.videoId, d.url, d.listId)
    else if (r.sourceType === 'direct' && d.kind === 'direct') this.loadDirect(d.url, d.title, d.isHls)
    else if (r.sourceType === 'music' && d.kind === 'youtube') this.addYouTubeToQueue(d.url, r.title)
  }

  async leave(reason: string | null = null) {
    if (this.disposed) return
    this.disposed = true
    this.timers.forEach(clearInterval)
    this.timers = []
    this.sync.dispose()
    this.stopBroadcastInternal('media-stream', false)
    this.stopBroadcastInternal('tab-cast', false)
    this.revokeBufferedStream()
    stopStream(this.snap.local.stream)
    Object.values(this.snap.broadcasts).forEach((b) => b.stream?.getTracks().forEach((t) => t.stop()))
    this.blobUrls.forEach((u) => URL.revokeObjectURL(u))
    this.blobUrls = []
    Object.values(this.snap.peers).forEach((p) => p.stream?.getTracks().forEach((t) => t.stop()))
    const room = this.room
    this.room = null
    try {
      await room?.leave()
    } catch {
      /* already gone */
    }
    clearConnectionRegistry()
    // Ephemeral by design: wipe chat, reactions, peers and file handles.
    this.snap = {
      ...this.snap,
      status: 'ended',
      endedReason: reason,
      chat: [],
      reactions: [],
      peers: {},
      musicFiles: {},
      source: null,
      broadcasts: {},
      outgoing: { media: null, cast: null },
    }
    this.listeners.forEach((fn) => fn())
  }

  /** "End Room for All" — tells every peer to tear down, then leaves. */
  async endForAll() {
    try {
      await this.controlAction?.send({ type: 'end-room', actorName: this.snap.displayName })
    } catch {
      /* best effort */
    }
    await this.leave(null)
  }

  // ───────────── peers & presence ─────────────

  private presence(): PresencePayload {
    const { local, displayName, loadedMedia } = this.snap
    return {
      deviceId: this.deviceId,
      displayName,
      micMuted: local.micMuted,
      camEnabled: local.camEnabled,
      loadedMedia,
    }
  }

  private broadcastPresence(target?: string) {
    void this.presenceAction?.send(this.presence(), target ? { target } : undefined).catch(() => {})
  }

  private isAuthority() {
    const { authorityId } = this.snap.sync
    if (authorityId) return authorityId === this.snap.selfId
    if (!this.snap.source) return false
    const ids = [this.snap.selfId, ...Object.keys(this.snap.peers)].sort()
    return ids[0] === this.snap.selfId
  }

  private onPeerJoin(peerId: string) {
    this.patchPeer(peerId, {})
    this.broadcastPresence(peerId)
    this.publishLocalStream(peerId)
    if (this.isAuthority()) this.sendStateTo(peerId)
    if (this.offered) void this.p2pOfferAction.send(this.offered.offer, { target: peerId }).catch(() => {})
    // Late joiner: forward any live Direct Stream / Tab Cast + its status.
    for (const out of [this.snap.outgoing.media, this.snap.outgoing.cast]) {
      if (!out) continue
      void this.room?.addStream(out.stream, { target: peerId, metadata: this.broadcastMetadata(out) }).catch(() => {})
      void this.sendStreamStatus(out.kind, peerId)
    }
  }

  private onPeerLeave(peerId: string) {
    const peers = { ...this.snap.peers }
    delete peers[peerId]
    this.rtt.delete(peerId)
    const broadcasts = { ...this.snap.broadcasts }
    for (const [k, b] of Object.entries(broadcasts)) if (b.peerId === peerId) delete broadcasts[k]
    this.set({ peers, broadcasts, p2pOffer: this.snap.p2pOffer?.peerId === peerId ? null : this.snap.p2pOffer })
    this.applyBroadcastStage()
    if (this.snap.sync.authorityId === peerId) this.sync.reassignAuthority(Object.keys(peers))
  }

  // ───────────── Buffered P2P stream (zero re-encode) ─────────────

  /** Host: offer a browser-playable file to friends who don't have it. Idempotent per file. */
  offerBufferedStream(file: File, title: string, duration: number) {
    if (this.offered?.file === file) {
      if (duration && !this.offered.offer.duration) {
        this.offered.offer = { ...this.offered.offer, duration }
        void this.p2pOfferAction.send(this.offered.offer).catch(() => {})
      }
      return
    }
    this.revokeBufferedStream()
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    const mime =
      file.type ||
      ({ mkv: 'video/x-matroska', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' } as Record<string, string>)[ext] ||
      'video/mp4'
    const offer: BufferedOffer = {
      streamId: crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      title,
      name: file.name,
      size: file.size,
      mime,
      duration: Number.isFinite(duration) ? duration : 0,
      revoked: false,
    }
    this.offered = { offer, file }
    void this.p2pOfferAction.send(offer).catch(() => {})
  }

  revokeBufferedStream() {
    if (!this.offered) return
    const offer = { ...this.offered.offer, revoked: true }
    this.offered = null
    void this.p2pOfferAction.send(offer).catch(() => {})
  }

  /** Viewer: fetch one byte range of a friend's offered file. */
  fetchP2pChunk(peerId: string, streamId: string, offset: number, length: number, signal?: AbortSignal) {
    return this.p2pChunkAction.request({ s: streamId, o: offset, n: length }, { target: peerId, timeoutMs: 20_000, signal })
  }

  private onP2pOffer(offer: BufferedOffer, peerId: string) {
    if (offer.revoked) {
      if (this.snap.p2pOffer?.streamId === offer.streamId) this.set({ p2pOffer: null })
      return
    }
    this.set({ p2pOffer: { ...offer, peerId } })
  }

  private async serveP2pChunk(req: ChunkRequest): Promise<Uint8Array> {
    const o = this.offered
    if (!o || o.offer.streamId !== req.s) throw new Error('stream not offered')
    const start = Math.max(0, Math.floor(req.o))
    const end = Math.min(o.file.size, start + Math.min(P2P_CHUNK_BYTES, Math.max(0, Math.floor(req.n))))
    // Read only the requested slice from disk — never the whole file.
    return new Uint8Array(await o.file.slice(start, end).arrayBuffer())
  }

  private bumpPeerStream(peerId: string) {
    const p = this.snap.peers[peerId]
    if (p) this.patchPeer(peerId, { streamVersion: p.streamVersion + 1 })
  }

  private onPresence(p: PresencePayload, peerId: string) {
    const prev = this.snap.peers[peerId]?.presence
    this.patchPeer(peerId, { presence: p })
    const gotMedia =
      p.loadedMedia &&
      (!prev?.loadedMedia || prev.loadedMedia.title !== p.loadedMedia.title || prev.loadedMedia.kind !== p.loadedMedia.kind)
    // A friend just loaded their copy — hand them the live position.
    if (gotMedia && this.isAuthority()) {
      const snap = this.sync.snapshot()
      if (snap && snap.mediaKind === p.loadedMedia?.kind) void this.syncAction.send(snap, { target: peerId }).catch(() => {})
    }
  }

  /** Sends source + position (+ queue) to one late-joining peer. */
  private sendStateTo(peerId: string) {
    const src = this.snap.source
    if (!src) return
    if (src.kind === 'music') void this.queueAction.send(this.snap.queue, { target: peerId }).catch(() => {})
    const msg = this.sourceMessage(src)
    if (msg) void this.syncAction.send(msg, { target: peerId }).catch(() => {})
  }

  private sourceMessage(src: StageSource): SyncPayload | null {
    const snap = this.sync.snapshot()
    const base = {
      type: 'source' as const,
      sentAtMs: Date.now(),
      actorName: this.snap.displayName,
      timeSec: snap?.timeSec ?? 0,
      paused: snap?.paused ?? true,
      durationSec: snap?.durationSec ?? this.snap.loadedMedia?.durationSec,
    }
    switch (src.kind) {
      case 'youtube':
        return { ...base, mediaKind: 'youtube', url: src.url, title: src.title }
      case 'direct':
        return { ...base, mediaKind: 'direct', url: src.url, title: src.title }
      case 'local-video':
        return { ...base, mediaKind: 'local-video', title: src.title, durationSec: base.durationSec ?? src.expectedDurationSec }
      case 'music': {
        const item = this.snap.queue.items[this.snap.queue.activeIndex]
        return { ...base, mediaKind: 'music', title: item?.title, url: item?.url }
      }
      case 'stream':
        return null
    }
  }

  // ───────────── sync / source ─────────────

  private onSync(msg: SyncPayload, peerId: string) {
    // Watching this peer's Direct Stream: their file-sync chatter is for peers who own the file.
    const src = this.snap.source
    if (src?.kind === 'stream' && src.peerId === peerId && src.streamKind === 'media-stream') {
      if (msg.type === 'source' && msg.mediaKind !== 'music' && msg.mediaKind !== 'local-video') this.applyRemoteSource(msg)
      return
    }
    if (msg.type === 'source') this.applyRemoteSource(msg)
    this.sync.handleRemote(msg, peerId)
  }

  private applyRemoteSource(msg: SyncPayload) {
    const cur = this.snap.source
    switch (msg.mediaKind) {
      case 'youtube': {
        const d = msg.url ? detectSource(msg.url) : null
        if (d?.kind !== 'youtube' && d?.kind !== 'youtube-playlist') return
        const videoId = d.kind === 'youtube' ? d.videoId : ''
        if (cur?.kind === 'youtube' && cur.videoId === videoId && cur.listId === d.listId) return
        this.setSource({ kind: 'youtube', videoId, listId: d.listId, url: d.url, title: msg.title ?? 'YouTube' })
        return
      }
      case 'direct': {
        if (!msg.url) return
        if (cur?.kind === 'direct' && cur.url === msg.url) return
        const d = detectSource(msg.url)
        this.setSource({ kind: 'direct', url: msg.url, title: msg.title ?? msg.url, isHls: d.kind === 'direct' && d.isHls })
        return
      }
      case 'local-video': {
        const title = msg.title ?? 'Movie'
        if (cur?.kind === 'local-video' && cur.file) {
          const sameTitle = normalizeTitle(cur.file.name) === normalizeTitle(title)
          const myDur = this.snap.loadedMedia?.durationSec
          const sameDur = !!myDur && !!msg.durationSec && Math.abs(myDur - msg.durationSec) < 2
          if (sameTitle || sameDur) return
        }
        this.setSource({ kind: 'local-video', title, file: null, expectedDurationSec: msg.durationSec, announcedBy: msg.actorName })
        return
      }
      case 'music':
        if (cur?.kind !== 'music') this.setSource({ kind: 'music' })
        return
    }
  }

  private setSource(source: StageSource | null) {
    const keepsMedia = source?.kind === 'local-video' || source?.kind === 'music' || source?.kind === 'stream'
    if (this.snap.outgoing.media && !keepsMedia) this.stopDirectStream()
    this.set({ source, loadedMedia: null })
    this.broadcastPresence()
  }

  private announceSource() {
    const src = this.snap.source
    if (!src) return
    this.sync.setAuthority(this.snap.selfId)
    const msg = this.sourceMessage(src)
    if (msg) void this.syncAction.send({ ...msg, timeSec: 0, paused: true }).catch(() => {})
  }

  /** Stages call this once their player is ready to accept commands. */
  attachPlayer(adapter: PlayerAdapter, info: { title: string; url?: string; durationSec: number }) {
    this.sync.attach(adapter, { kind: adapter.kind, ...info })
    const loadedMedia: LoadedMedia = { kind: adapter.kind, title: info.title, durationSec: Math.round(info.durationSec || 0) }
    this.set({ loadedMedia })
    this.broadcastPresence()

    const resume = this.snap.pendingResume
    if (resume && resume.sourceType === adapter.kind) {
      const key = adapter.kind === 'local-video' || adapter.kind === 'music' ? normalizeTitle(resume.urlOrFileName) : resume.urlOrFileName
      const mine = adapter.kind === 'local-video' || adapter.kind === 'music' ? normalizeTitle(info.title) : info.url
      if (key === mine || (!!info.url && resume.urlOrFileName === info.url)) {
        this.set({ pendingResume: null })
        setTimeout(() => this.sync.userSeek(resume.timeSec), 400)
      }
    }
  }

  detachPlayer(adapter: PlayerAdapter) {
    this.sync.detach(adapter)
  }

  updateDuration(durationSec: number) {
    const lm = this.snap.loadedMedia
    if (!lm || Math.round(durationSec) === lm.durationSec) return
    this.sync.updateInfo({ durationSec })
    this.set({ loadedMedia: { ...lm, durationSec: Math.round(durationSec) } })
    this.broadcastPresence()
  }

  /** Resume point applied when a matching player attaches (bookmarks, file-access recovery). */
  setPendingResume(pendingResume: PendingResume | null) {
    this.set({ pendingResume })
  }

  loadLocalVideo(file: File) {
    const cur = this.snap.source
    // Joining someone else's movie with your own copy — don't re-announce.
    if (cur?.kind === 'local-video' && !cur.file) {
      this.set({ source: { ...cur, file } })
      return
    }
    this.setSource({ kind: 'local-video', title: stripExtension(file.name), file })
    this.announceSource()
  }

  loadYouTube(videoId: string, url: string, listId?: string) {
    this.setSource({ kind: 'youtube', videoId, url, listId, title: 'YouTube' })
    this.announceSource()
  }

  loadDirect(url: string, title: string, isHls: boolean) {
    this.setSource({ kind: 'direct', url, title, isHls })
    this.announceSource()
  }

  clearSource() {
    const src = this.snap.source
    if (src?.kind === 'stream') {
      if (src.peerId === 'local') {
        this.stopTabCast()
        return
      }
      // Viewer closed a stream: don't auto-switch back to it until it restarts.
      this.dismissedBroadcasts.add(`${src.peerId}:${src.streamKind}`)
      const prev = this.sourceBeforeStream
      this.sourceBeforeStream = null
      this.setSource(prev)
      return
    }
    this.setSource(null)
  }

  /** Lets the YouTube stage fill in the real title once the player knows it. */
  setSourceTitle(title: string) {
    const src = this.snap.source
    if (!src || src.kind === 'music' || src.kind === 'stream' || src.title === title) return
    this.set({ source: { ...src, title } })
    this.sync.updateInfo({ title })
  }

  // ───────────── music queue ─────────────

  loadMusicFiles(files: File[]) {
    const queue = { ...this.snap.queue, items: [...this.snap.queue.items] }
    const musicFiles = { ...this.snap.musicFiles }
    let firstId: string | null = null
    for (const f of files) {
      const title = stripExtension(f.name)
      const match = queue.items.find((i) => i.sourceType === 'local' && normalizeTitle(i.title) === normalizeTitle(title))
      if (match) {
        musicFiles[match.id] = f
        firstId ??= match.id
      } else {
        const item: MusicQueueItem = { id: uid(), title, sourceType: 'local' }
        queue.items.push(item)
        musicFiles[item.id] = f
        firstId ??= item.id
      }
    }
    const wasMusic = this.snap.source?.kind === 'music'
    if (!wasMusic || queue.activeIndex < 0) {
      queue.activeIndex = Math.max(0, queue.items.findIndex((i) => i.id === firstId))
    }
    this.set({ queue, musicFiles })
    void this.queueAction.send(queue).catch(() => {})
    if (!wasMusic) {
      this.setSource({ kind: 'music' })
      this.announceSource()
    }
  }

  addYouTubeToQueue(url: string, title: string) {
    const queue = {
      ...this.snap.queue,
      items: [...this.snap.queue.items, { id: uid(), title, sourceType: 'youtube' as const, url }],
    }
    if (queue.activeIndex < 0) queue.activeIndex = 0
    this.set({ queue })
    void this.queueAction.send(queue).catch(() => {})
    if (this.snap.source?.kind !== 'music') {
      this.setSource({ kind: 'music' })
      this.announceSource()
    }
  }

  playQueueIndex(index: number, autoplay = true) {
    const { queue } = this.snap
    if (index < 0 || index >= queue.items.length) return
    const next = { ...queue, activeIndex: index }
    this.set({ queue: next })
    this.sync.setAuthority(this.snap.selfId)
    void this.queueAction.send(next).catch(() => {})
    const item = next.items[index]
    const msg: SyncPayload = {
      type: autoplay ? 'play' : 'pause',
      mediaKind: 'music',
      title: item.title,
      url: item.url,
      timeSec: 0,
      sentAtMs: Date.now(),
      actorName: this.snap.displayName,
    }
    this.sync.setPending(0, !autoplay)
    void this.syncAction.send(msg).catch(() => {})
  }

  removeQueueItem(id: string) {
    const { queue } = this.snap
    const idx = queue.items.findIndex((i) => i.id === id)
    if (idx < 0) return
    const items = queue.items.filter((i) => i.id !== id)
    let activeIndex = queue.activeIndex
    if (idx < activeIndex) activeIndex -= 1
    if (activeIndex >= items.length) activeIndex = items.length - 1
    const next = { items, activeIndex }
    this.set({ queue: next })
    void this.queueAction.send(next).catch(() => {})
  }

  /** Drag-to-reorder: moves one queue item; the playing track keeps playing. */
  moveQueueItem(from: number, to: number) {
    const { queue } = this.snap
    if (from === to || from < 0 || to < 0 || from >= queue.items.length || to >= queue.items.length) return
    const items = [...queue.items]
    const [moved] = items.splice(from, 1)
    items.splice(to, 0, moved)
    const activeId = queue.items[queue.activeIndex]?.id
    const activeIndex = activeId ? items.findIndex((i) => i.id === activeId) : queue.activeIndex
    const next = { items, activeIndex }
    this.set({ queue: next })
    void this.queueAction.send(next).catch(() => {})
  }

  onMusicEnded() {
    if (!this.isAuthority()) return
    const { queue } = this.snap
    if (queue.activeIndex + 1 < queue.items.length) this.playQueueIndex(queue.activeIndex + 1)
  }

  private onQueue(q: MusicQueuePayload) {
    this.set({ queue: q })
    if (this.snap.source?.kind !== 'music') this.setSource({ kind: 'music' })
  }

  // ───────────── chat & reactions ─────────────

  sendChat(text: string, linkPreview?: LinkPreview) {
    const trimmed = text.trim().slice(0, 2000)
    if (!trimmed && !linkPreview) return
    const msg: ChatPayload = {
      id: uid(),
      senderId: this.snap.selfId,
      senderName: this.snap.displayName,
      text: trimmed,
      timestampMs: Date.now(),
      ...(linkPreview ? { linkPreview } : {}),
    }
    this.pushChat(msg)
    void this.chatAction.send(msg).catch(() => {})
  }

  postWebsiteCard(url: string, host: string) {
    this.sendChat('', {
      url,
      host,
      note: 'This site blocks direct embedding—open it in a tab (PC Tab Cast coming in Phase 2).',
    })
  }

  /** Fires for messages from OTHER people (chat pop-ups while the panel is hidden). */
  onIncomingChat(fn: (msg: ChatEntry) => void) {
    this.chatListeners.add(fn)
    return () => {
      this.chatListeners.delete(fn)
    }
  }

  private pushChat(msg: ChatEntry) {
    if (this.snap.chat.some((m) => m.id === msg.id)) return
    this.set({ chat: [...this.snap.chat, msg].slice(-MAX_CHAT) })
  }

  sendReaction(emoji: string) {
    const r: ReactionPayload = { id: uid(), emoji, senderName: this.snap.displayName, sentAtMs: Date.now() }
    this.pushReaction(r)
    void this.reactionAction.send(r).catch(() => {})
  }

  private pushReaction(r: ReactionPayload) {
    const fr: FloatingReaction = { ...r, x: Math.random() }
    this.set({ reactions: [...this.snap.reactions, fr].slice(-40) })
    setTimeout(() => {
      this.set({ reactions: this.snap.reactions.filter((x) => x.id !== r.id) })
    }, 3600)
  }

  // ───────────── local camera / mic ─────────────

  private streamMetadata() {
    return { kind: 'cam', deviceId: this.deviceId, displayName: this.snap.displayName }
  }

  /** (Re)publishes the call stream; Trystero diffs tracks for already-synced peers. */
  private publishLocalStream(target?: string) {
    const room = this.room
    const stream = this.snap.local.stream
    if (!room || stream.getTracks().length === 0) return
    void room.addStream(stream, { metadata: this.streamMetadata(), ...(target ? { target } : {}) }).catch(() => {})
  }

  private applyTrackEnabled() {
    const { stream, micMuted, camEnabled } = this.snap.local
    stream.getAudioTracks().forEach((t) => (t.enabled = !micMuted))
    stream.getVideoTracks().forEach((t) => (t.enabled = camEnabled))
  }

  private patchLocal(partial: Partial<LocalMediaState>) {
    this.set({ local: { ...this.snap.local, ...partial, version: this.snap.local.version + 1 } })
  }

  async toggleMic() {
    const { stream, micMuted } = this.snap.local
    if (micMuted && stream.getAudioTracks().length === 0) {
      const { track, error } = await getAudioTrack()
      if (!track) {
        this.patchLocal({ audioError: error })
        return
      }
      stream.addTrack(track)
      this.patchLocal({ micMuted: false, audioError: null })
      this.applyTrackEnabled()
      this.publishLocalStream()
    } else {
      this.patchLocal({ micMuted: !micMuted })
      this.applyTrackEnabled()
    }
    this.broadcastPresence()
  }

  async toggleCam() {
    const { stream, camEnabled } = this.snap.local
    if (camEnabled) {
      // Fully release the camera (light off, device cools down).
      stream.getVideoTracks().forEach((t) => {
        t.enabled = false
        t.stop()
      })
      this.patchLocal({ camEnabled: false })
      this.broadcastPresence()
      return
    }
    await this.swapVideoTrack({ facingMode: this.snap.local.facingMode })
  }

  /** Cool Mode: featherweight 320×180@15 facecam via replaceTrack (no renegotiation); glow/buffers handled by stages. */
  async setCoolMode(on: boolean) {
    if (this.snap.coolMode === on) return
    this.set({ coolMode: on })
    if (this.snap.local.camEnabled) await this.swapVideoTrack({ facingMode: this.snap.local.facingMode })
    else void this.applyAdaptiveFacecams(this.snap.sync.isPlaying)
  }

  /** Audio-Only Call: camera fully released (light off), mic stays. */
  async setAudioOnly(on: boolean) {
    if (on === !this.snap.local.camEnabled) return
    await this.toggleCam()
  }

  async flipCamera() {
    const facingMode: FacingMode = this.snap.local.facingMode === 'user' ? 'environment' : 'user'
    this.patchLocal({ facingMode })
    if (this.snap.local.camEnabled) await this.swapVideoTrack({ facingMode })
  }

  async selectCamera(deviceId: string) {
    await this.swapVideoTrack({ videoDeviceId: deviceId })
  }

  async selectMic(deviceId: string) {
    const { track, error } = await getAudioTrack(deviceId)
    if (!track) {
      this.patchLocal({ audioError: error })
      return
    }
    const { stream } = this.snap.local
    const old = stream.getAudioTracks()[0]
    if (old && this.room) {
      await this.room.replaceTrack(old, track).catch(() => {})
      stream.removeTrack(old)
      old.stop()
      stream.addTrack(track)
    } else {
      stream.addTrack(track)
      this.publishLocalStream()
    }
    this.patchLocal({ audioError: null })
    this.applyTrackEnabled()
  }

  private async swapVideoTrack(opts: { facingMode?: FacingMode; videoDeviceId?: string }) {
    const { track, error } = await getVideoTrack(opts, this.snap.coolMode ? AppConfig.call.coolVideo : undefined)
    if (!track || this.disposed) {
      track?.stop()
      this.patchLocal({ videoError: error })
      return
    }
    const { stream } = this.snap.local
    const old = stream.getVideoTracks()[0]
    if (old && this.room) {
      // Seamless swap: no renegotiation, late joiners get the new track.
      await this.room.replaceTrack(old, track).catch(() => {})
      stream.removeTrack(old)
      old.stop()
      stream.addTrack(track)
    } else {
      stream.addTrack(track)
      this.publishLocalStream()
    }
    this.patchLocal({ camEnabled: true, videoError: null })
    this.applyTrackEnabled()
    this.broadcastPresence()
    void this.applyAdaptiveFacecams(this.snap.sync.isPlaying)
  }

  private connections(): RTCPeerConnection[] {
    return Object.values(this.room?.getPeers() ?? {})
      .map((p) => p.connection)
      .filter((c): c is RTCPeerConnection => !!c)
  }

  private async applyAdaptiveFacecams(playing: boolean) {
    const cool = this.snap.coolMode
    await applyFacecamProfile(this.snap.local.stream, playing, cool)
    const maxBitrate = cool ? AppConfig.call.coolMaxBitrate : playing ? AppConfig.call.playingMaxBitrate : AppConfig.call.pausedMaxBitrate
    await applySenderBitrate(this.connections(), this.snap.local.stream.getVideoTracks()[0], { maxBitrate })
  }

  setDisplayName(name: string) {
    const displayName = name.trim().slice(0, 32)
    if (!displayName) return
    this.set({ displayName })
    this.broadcastPresence()
  }

  // ───────────── Direct File Stream & Tab Cast (host side) ─────────────

  /** Stages register what can be captured: the movi-player element or the music <audio>. */
  setCaptureTarget(target: CaptureTarget | null) {
    this.captureTarget = target
    if (target && this.streamer) this.streamer.retarget(target)
  }

  private currentTitle(): string {
    const src = this.snap.source
    if (src?.kind === 'music') return this.snap.queue.items[this.snap.queue.activeIndex]?.title ?? 'Music'
    if (src && src.kind !== 'stream') return src.title
    return this.snap.outgoing.media?.title ?? 'Live stream'
  }

  private broadcastMetadata(out: OutgoingBroadcast): Record<string, string | boolean> {
    return out.kind === 'media-stream'
      ? { kind: 'media-stream', title: out.title, preset: out.preset ?? '720p-smooth', hostName: this.snap.displayName }
      : { kind: 'tab-cast', hostName: this.snap.displayName, hasAudio: out.hasAudio }
  }

  private patchOutgoing(kind: BroadcastKind, partial: Partial<OutgoingBroadcast> | null) {
    const slot = kind === 'media-stream' ? 'media' : 'cast'
    const cur = this.snap.outgoing[slot]
    const next = partial === null || !cur ? null : { ...cur, ...partial }
    this.set({ outgoing: { ...this.snap.outgoing, [slot]: next } })
  }

  /** Starts streaming the loaded local movie/song to the room. Returns an error message or null. */
  async startDirectStream(mode: StreamQuality = 'auto'): Promise<string | null> {
    // Capture at a steady 24 fps; the adaptive sender picks resolution/bitrate per link.
    const preset: StreamPreset = '720p-smooth'
    const room = this.room
    const target = this.captureTarget
    if (!room) return 'Not connected yet.'
    if (!target) return 'Load a local movie or song first.'
    if (this.streamer) return null
    const streamer = new DirectStreamer(preset)
    this.streamer = streamer
    streamer.onTrackReplaced = (oldT, newT) => void room.replaceTrack(oldT, newT).catch(() => {})
    streamer.onTrackAdded = () => {
      const out = this.snap.outgoing.media
      if (!out) return
      // A track appeared later (e.g. audio context created on first play) — re-offer the stream.
      this.patchOutgoing('media-stream', { hasAudio: streamer.hasAudio, hasVideo: streamer.hasVideo })
      void room.addStream(out.stream, { metadata: this.broadcastMetadata(out) }).catch(() => {})
    }
    streamer.onHealth = (h) => this.patchOutgoing('media-stream', { audioHealth: h.audio, width: h.width, height: h.height })
    const stream = streamer.start(target)
    if (stream.getTracks().length === 0) {
      streamer.stop()
      this.streamer = null
      return 'Nothing to capture yet — press play once, then try again.'
    }
    const out: OutgoingBroadcast = {
      kind: 'media-stream',
      stream,
      title: this.currentTitle(),
      preset,
      hasAudio: streamer.hasAudio,
      hasVideo: streamer.hasVideo,
      audioHealth: streamer.hasAudio ? 'pending' : 'blocked',
      width: 0,
      height: 0,
      kbps: null,
    }
    this.set({ outgoing: { ...this.snap.outgoing, media: out } })
    try {
      await room.addStream(stream, { metadata: this.broadcastMetadata(out) })
    } catch {
      /* peers get it when they (re)join */
    }
    const adaptive = new AdaptiveSender({
      mode,
      getSenders: () => this.sendersFor(stream.getVideoTracks()[0]),
      sourceHeight: () => stream.getVideoTracks()[0]?.getSettings().height || this.snap.outgoing.media?.height || 0,
      onChange: (q) => {
        this.patchOutgoing('media-stream', { quality: q })
        void this.sendStreamStatus('media-stream')
      },
    })
    this.adaptive = adaptive
    this.patchOutgoing('media-stream', { quality: adaptive.state })
    adaptive.start()
    await this.sendStreamStatus('media-stream')
    void this.applyBroadcastEncoding()
    return null
  }

  /** Host override for Direct Stream quality: Auto (adaptive) or a fixed tier. */
  setStreamQuality(mode: StreamQuality) {
    this.adaptive?.setMode(mode)
  }

  private sendersFor(track: MediaStreamTrack | undefined) {
    if (!track) return []
    return this.connections().flatMap((pc) => pc.getSenders().filter((s) => s.track === track))
  }

  stopDirectStream() {
    this.stopBroadcastInternal('media-stream', true)
  }

  async startTabCast(hint: CastHint): Promise<string | null> {
    const room = this.room
    if (!room) return 'Not connected yet.'
    if (this.snap.outgoing.cast) return null
    let stream: MediaStream
    try {
      stream = await startTabCast(hint)
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) return null
      return err instanceof Error ? err.message : 'Screen capture failed.'
    }
    if (this.disposed) {
      stream.getTracks().forEach((t) => t.stop())
      return null
    }
    const video = stream.getVideoTracks()[0]
    // The browser's native "Stop sharing" bar ends the track — tear down cleanly.
    video?.addEventListener('ended', () => this.stopTabCast())
    const settings = video?.getSettings()
    const out: OutgoingBroadcast = {
      kind: 'tab-cast',
      stream,
      title: video?.label || 'Shared tab',
      hint,
      hasAudio: stream.getAudioTracks().length > 0,
      hasVideo: !!video,
      audioHealth: stream.getAudioTracks().length > 0 ? 'ok' : 'none',
      width: settings?.width ?? 0,
      height: settings?.height ?? 0,
      kbps: null,
    }
    // The host sees their own cast on stage (muted preview).
    if (this.snap.source?.kind !== 'stream') this.sourceBeforeStream = this.snap.source
    this.set({ outgoing: { ...this.snap.outgoing, cast: out }, source: { kind: 'stream', peerId: 'local', streamKind: 'tab-cast' } })
    try {
      await room.addStream(stream, { metadata: this.broadcastMetadata(out) })
    } catch {
      /* forwarded on join */
    }
    await this.sendStreamStatus('tab-cast')
    void this.applyBroadcastEncoding()
    return null
  }

  setCastHint(hint: CastHint) {
    const out = this.snap.outgoing.cast
    if (!out) return
    setCastHint(out.stream, hint)
    this.patchOutgoing('tab-cast', { hint })
    void this.applyBroadcastEncoding()
  }

  stopTabCast() {
    const wasCasting = !!this.snap.outgoing.cast
    this.stopBroadcastInternal('tab-cast', true)
    const src = this.snap.source
    if (wasCasting && src?.kind === 'stream' && src.peerId === 'local') {
      const prev = this.sourceBeforeStream
      this.sourceBeforeStream = null
      this.set({ source: prev })
      this.applyBroadcastStage()
    }
  }

  private stopBroadcastInternal(kind: BroadcastKind, notify: boolean) {
    const out = kind === 'media-stream' ? this.snap.outgoing.media : this.snap.outgoing.cast
    if (!out) return
    if (kind === 'media-stream') {
      this.streamer?.stop()
      this.streamer = null
      this.adaptive?.stop()
      this.adaptive = null
    }
    try {
      this.room?.removeStream(out.stream)
    } catch {
      /* room already gone */
    }
    out.stream.getTracks().forEach((t) => t.stop())
    if (notify) {
      void this.statusAction
        ?.send({ kind, status: 'stopped', title: out.title, hostName: this.snap.displayName, hasAudio: false, hasVideo: false })
        .catch(() => {})
    }
    this.patchOutgoing(kind, null)
  }

  private async sendStreamStatus(kind: BroadcastKind, target?: string) {
    const out = kind === 'media-stream' ? this.snap.outgoing.media : this.snap.outgoing.cast
    if (!out || !this.statusAction) return
    const adapter = this.sync.getAdapter()
    const playing = kind === 'tab-cast' || this.snap.sync.isPlaying
    const pausedBy = this.snap.sync.pausedBy
    const status: StreamStatusPayload = {
      kind,
      status: playing ? 'streaming' : 'paused',
      title: kind === 'media-stream' ? this.currentTitle() : out.title,
      hostName: this.snap.displayName,
      hasAudio: out.hasAudio && out.audioHealth !== 'blocked',
      hasVideo: out.hasVideo,
      ...(out.preset ? { preset: out.preset } : {}),
      ...(out.quality ? { quality: qualityLabel(out.quality) } : {}),
      ...(out.width ? { width: out.width, height: out.height } : {}),
      ...(out.kbps != null ? { kbps: out.kbps } : {}),
      ...(kind === 'media-stream' && adapter
        ? { mediaKind: adapter.kind, timeSec: adapter.getCurrentTime(), pausedBy: pausedBy === 'You' ? this.snap.displayName : pausedBy }
        : {}),
    }
    try {
      await this.statusAction.send(status, target ? { target } : undefined)
    } catch {
      /* peer gone */
    }
  }

  /** Caps resolution/bitrate/fps on broadcast senders only (facecams keep their own caps). */
  private async applyBroadcastEncoding() {
    const pcs = this.connections()
    // Direct Stream: the adaptive sender owns its caps (covers new viewers' senders too).
    if (this.snap.outgoing.media) await this.adaptive?.reapply()
    const cast = this.snap.outgoing.cast
    if (cast) {
      await applySenderBitrate(pcs, cast.stream.getVideoTracks()[0], {
        maxBitrate: cast.hint === 'detail' ? 2_500_000 : 3_000_000,
        maxFramerate: cast.hint === 'detail' ? 15 : 30,
      })
    }
  }

  /** Live send bitrate + encoded resolution for the status badge (max across peers). */
  private async measureKbps(track: MediaStreamTrack | undefined) {
    const best: { kbps: number | null; width?: number; height?: number } = { kbps: null }
    if (!track) return best
    for (const pc of this.connections()) {
      for (const sender of pc.getSenders()) {
        if (sender.track !== track) continue
        try {
          const report = await sender.getStats()
          report.forEach((st: { type: string; bytesSent?: number; frameWidth?: number; frameHeight?: number }) => {
            if (st.type !== 'outbound-rtp' || typeof st.bytesSent !== 'number') return
            const now = performance.now()
            const prev = this.senderBytes.get(sender)
            this.senderBytes.set(sender, { bytes: st.bytesSent, at: now })
            if (!prev || now <= prev.at) return
            const kbps = Math.max(0, Math.round(((st.bytesSent - prev.bytes) * 8) / (now - prev.at)))
            if (best.kbps == null || kbps > best.kbps) {
              best.kbps = kbps
              best.width = st.frameWidth
              best.height = st.frameHeight
            }
          })
        } catch {
          /* sender closing */
        }
      }
    }
    return best
  }

  private async tickBroadcasts() {
    for (const out of [this.snap.outgoing.media, this.snap.outgoing.cast]) {
      if (!out) continue
      const m = await this.measureKbps(out.stream.getVideoTracks()[0] ?? out.stream.getAudioTracks()[0])
      this.patchOutgoing(out.kind, {
        kbps: m.kbps,
        ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
        ...(out.kind === 'media-stream' ? { title: this.currentTitle() } : {}),
      })
      await this.sendStreamStatus(out.kind)
    }
    if (this.snap.outgoing.media || this.snap.outgoing.cast) await this.applyBroadcastEncoding()
  }

  // ───────────── Direct Stream / Tab Cast (viewer side) ─────────────

  private onBroadcastStream(peerId: string, kind: BroadcastKind, stream: MediaStream) {
    const key = `${peerId}:${kind}`
    const prev = this.snap.broadcasts[key]
    const bump = () => {
      const cur = this.snap.broadcasts[key]
      if (cur) this.set({ broadcasts: { ...this.snap.broadcasts, [key]: { ...cur, streamVersion: cur.streamVersion + 1 } } })
    }
    stream.addEventListener('addtrack', bump)
    stream.addEventListener('removetrack', bump)
    const view: BroadcastView = {
      key,
      peerId,
      kind,
      stream,
      streamVersion: (prev?.streamVersion ?? 0) + 1,
      status: prev?.status ?? null,
      since: prev?.since ?? Date.now(),
    }
    this.set({ broadcasts: { ...this.snap.broadcasts, [key]: view } })
    this.applyBroadcastStage()
  }

  private onStreamStatus(st: StreamStatusPayload, peerId: string) {
    const key = `${peerId}:${st.kind}`
    const broadcasts = { ...this.snap.broadcasts }
    if (st.status === 'stopped') {
      delete broadcasts[key]
      this.dismissedBroadcasts.delete(key)
    } else {
      const prev = broadcasts[key]
      broadcasts[key] = prev
        ? { ...prev, status: st }
        : { key, peerId, kind: st.kind, stream: null, streamVersion: 0, status: st, since: Date.now() }
    }
    this.set({ broadcasts })
    this.applyBroadcastStage()
  }

  /** Puts the newest live broadcast on stage; restores the previous stage when it ends. */
  private applyBroadcastStage() {
    const live = Object.values(this.snap.broadcasts)
      .filter((b) => !this.dismissedBroadcasts.has(b.key))
      .sort((a, b) => b.since - a.since)[0]
    const cur = this.snap.source
    if (cur?.kind === 'stream' && cur.peerId === 'local') return // host is casting
    if (live) {
      if (cur?.kind === 'stream' && cur.peerId === live.peerId && cur.streamKind === live.kind) return
      if (cur?.kind !== 'stream') this.sourceBeforeStream = cur
      this.set({ source: { kind: 'stream', peerId: live.peerId, streamKind: live.kind } })
      return
    }
    if (cur?.kind === 'stream') {
      const prev = this.sourceBeforeStream
      this.sourceBeforeStream = null
      this.set({ source: prev })
    }
  }

  /** Viewer → host: "pause/play for everyone" on a Direct Stream (the host never seeks). */
  requestHostToggle(key: string) {
    const b = this.snap.broadcasts[key]
    const st = b?.status
    if (!b || !st?.mediaKind) return
    void this.syncAction
      .send(
        {
          type: st.status === 'paused' ? 'play' : 'pause',
          mediaKind: st.mediaKind,
          timeSec: st.timeSec ?? 0,
          sentAtMs: Date.now(),
          actorName: this.snap.displayName,
          remoteControl: true,
        },
        { target: b.peerId },
      )
      .catch(() => {})
  }

  // ───────────── chat files (subtitles & images) ─────────────

  /** Sends a small .srt/.vtt (≤2 MB) or image (≤5 MB) over a binary Trystero action. */
  async sendChatFile(file: File): Promise<string | null> {
    const isSub = SUBTITLE_FILE_RE.test(file.name)
    const isImage = IMAGE_MIME_RE.test(file.type)
    if (!isSub && !isImage) return 'Only .srt / .vtt subtitles or PNG / JPEG / GIF / WebP images can be shared.'
    const kind: ChatFileMeta['kind'] = isSub ? 'subtitle' : 'image'
    const limit = CHAT_FILE_LIMITS[kind]
    if (file.size > limit) return `${file.name} is too large (max ${limit / 1024 / 1024} MB).`
    const meta: ChatFileMeta = {
      id: uid(),
      kind,
      name: file.name.slice(0, 120),
      mime: isSub ? 'text/plain' : file.type,
      size: file.size,
      senderId: this.snap.selfId,
      senderName: this.snap.displayName,
      timestampMs: Date.now(),
    }
    this.pushFileEntry(meta, file)
    try {
      await this.chatFileAction.send(new Uint8Array(await file.arrayBuffer()), { metadata: meta })
    } catch {
      return 'Could not send the file.'
    }
    return null
  }

  /** Trystero delivers binary payloads as Uint8Array views. */
  private onChatFile(data: Uint8Array, metadata: unknown) {
    if (!(data instanceof Uint8Array) || !metadata || typeof metadata !== 'object') return
    const m = metadata as Partial<ChatFileMeta>
    if (typeof m.id !== 'string' || typeof m.name !== 'string' || (m.kind !== 'subtitle' && m.kind !== 'image')) return
    if (data.byteLength > CHAT_FILE_LIMITS[m.kind]) return
    if (m.kind === 'subtitle' && !SUBTITLE_FILE_RE.test(m.name)) return
    if (m.kind === 'image' && !IMAGE_MIME_RE.test(String(m.mime))) return
    const meta: ChatFileMeta = {
      id: m.id,
      kind: m.kind,
      name: m.name.slice(0, 120),
      mime: m.kind === 'image' ? String(m.mime) : 'text/plain',
      size: data.byteLength,
      senderId: String(m.senderId ?? ''),
      senderName: String(m.senderName ?? 'Friend').slice(0, 32),
      timestampMs: typeof m.timestampMs === 'number' ? m.timestampMs : Date.now(),
    }
    const entry = this.pushFileEntry(meta, new File([data.slice()], meta.name, { type: meta.mime }))
    this.chatListeners.forEach((fn) => fn(entry))
  }

  private pushFileEntry(meta: ChatFileMeta, file: File): ChatEntry {
    const url = URL.createObjectURL(file)
    this.blobUrls.push(url)
    const entry: ChatEntry = {
      id: meta.id,
      senderId: meta.senderId,
      senderName: meta.senderName,
      text: '',
      timestampMs: meta.timestampMs,
      attachment: { kind: meta.kind, name: meta.name, size: meta.size, mime: meta.mime, url, file },
    }
    this.pushChat(entry)
    return entry
  }

  // ───────────── bookmarks ─────────────

  saveCurrentBookmark(): boolean {
    const adapter = this.sync.getAdapter()
    const src = this.snap.source
    if (!adapter || !src) return false
    const t = adapter.getCurrentTime()
    const durationSec = adapter.getDuration() || undefined
    switch (src.kind) {
      case 'local-video':
        if (!src.file) return false
        saveBookmark({ title: src.title, sourceType: 'local-video', urlOrFileName: src.file.name, timeSec: t, durationSec })
        return true
      case 'youtube':
        saveBookmark({ title: src.title, sourceType: 'youtube', urlOrFileName: src.url, timeSec: t, durationSec })
        return true
      case 'direct':
        saveBookmark({ title: src.title, sourceType: 'direct', urlOrFileName: src.url, timeSec: t, durationSec })
        return true
      case 'music': {
        const item = this.snap.queue.items[this.snap.queue.activeIndex]
        if (!item) return false
        saveBookmark({
          title: item.title,
          sourceType: 'music',
          urlOrFileName: item.sourceType === 'youtube' && item.url ? item.url : item.title,
          timeSec: t,
          durationSec,
        })
        return true
      }
      case 'stream':
        return false
    }
  }

  // ───────────── diagnostics ─────────────

  private onRoomError(err: RoomError) {
    const issue: RoomIssue = {
      code: err.code,
      message: describeRoomError(err),
      peerId: 'peerId' in err ? err.peerId : undefined,
      at: Date.now(),
    }
    const issues = [issue, ...this.snap.diagnostics.issues.filter((i) => !(i.code === issue.code && i.peerId === issue.peerId))].slice(0, 8)
    this.set({ diagnostics: { ...this.snap.diagnostics, issues } })
    void this.pollDiagnostics()
    // Every seat taken: the people inside refuse new connections. If nobody let us
    // in, leave with a clear reason instead of waiting in an empty room.
    if (err.code === 'room-full' && !this.fullCheck) {
      this.fullCheck = setTimeout(() => {
        this.fullCheck = null
        const room = this.room
        if (room && !this.disposed && Object.keys(room.getPeers()).length === 0) void this.leave(ROOM_FULL_NOTICE)
      }, 2500)
    }
  }
  private fullCheck: ReturnType<typeof setTimeout> | null = null

  private async pollLatency() {
    const room = this.room
    if (!room) return
    await Promise.all(
      Object.keys(this.snap.peers).map(async (id) => {
        try {
          this.rtt.set(id, await room.ping(id))
        } catch {
          /* peer busy */
        }
      }),
    )
  }

  private async pollDiagnostics() {
    const room = this.room
    if (!room) return

    let relays: RelayInfo[]
    try {
      relays = Object.entries(getRelaySockets()).map(([url, ws]) => ({
        url,
        state: ws.readyState === WebSocket.OPEN ? 'open' : ws.readyState === WebSocket.CONNECTING ? 'connecting' : 'closed',
      }))
    } catch {
      relays = []
    }

    const peerInfos = room.getPeers()
    const peerPcs = new Set<RTCPeerConnection>()
    const diags: Record<string, PeerDiag> = {}
    await Promise.all(
      Object.entries(peerInfos).map(async ([id, info]) => {
        const pc = info.connection
        if (!pc) {
          diags[id] = { ...emptyDiag(), path: 'relayed' }
          return
        }
        peerPcs.add(pc)
        const rec = getConnectionRecord(pc)
        const stats = await readPathStats(pc)
        diags[id] = {
          path: stats.path,
          rttMs: stats.rttMs ?? (this.rtt.has(id) ? Math.round(this.rtt.get(id)!) : null),
          localType: stats.localType,
          remoteType: stats.remoteType,
          iceState: rec?.iceState ?? pc.iceConnectionState,
          connectMs: rec?.connectedAt != null ? Math.round(rec.connectedAt - rec.createdAt) : null,
          protocol: stats.protocol,
        }
      }),
    )

    const records = getConnectionRecords()
    const handshaking = records.filter(
      (r) => !peerPcs.has(r.pc) && (r.iceState === 'new' || r.iceState === 'checking'),
    ).length
    const connectedAts = records.map((r) => r.connectedAt).filter((t): t is number => t != null)
    const prevConnect = this.snap.diagnostics.connectMs
    const connectMs = prevConnect ?? (connectedAts.length ? Math.round(Math.min(...connectedAts) - this.joinedAt) : null)
    const peerCount = Object.keys(peerInfos).length
    const recentNatFailure = this.snap.diagnostics.issues.some(
      (i) => (i.code === 'peer-connect-failed' || i.code === 'handshake-failed') && Date.now() - i.at < 90_000,
    )

    const diagnostics: DiagnosticsState = {
      relays,
      discovery: peerCount > 0 ? 'connected' : handshaking > 0 ? 'handshaking' : 'searching',
      handshaking,
      connectMs,
      natBlocked: recentNatFailure && peerCount === 0,
      issues: this.snap.diagnostics.issues,
      customIce: this.snap.diagnostics.customIce,
    }

    const json = JSON.stringify({ diagnostics, diags })
    if (json === this.lastDiagJson) return
    this.lastDiagJson = json

    const peers = { ...this.snap.peers }
    for (const [id, d] of Object.entries(diags)) {
      if (peers[id]) peers[id] = { ...peers[id], diag: d }
    }
    this.set({ diagnostics, peers })
  }
}

/** endedReason when every seat in the theatre was already taken. */
export const ROOM_FULL_NOTICE = `This theatre is full — all ${AppConfig.maxUsers} seats are taken.`

const describeRoomError = (err: RoomError): string => {
  switch (err.code) {
    case 'peer-connect-failed':
      return err.turnConfigured
        ? 'Encrypted offers were exchanged, but even the TURN relay could not connect. Check the TURN credentials.'
        : 'Encrypted offers were exchanged, but a strict carrier NAT (CGNAT) blocked the direct path. Try putting one device on Wi-Fi, turning off VPN, or add your own TURN relay in Settings → Advanced Network.'
    case 'handshake-failed':
      return 'A peer started connecting but the handshake did not finish. It will keep retrying quietly — no rejoin needed.'
    case 'decrypt-failed':
      return 'Someone tried to join with the wrong passcode — their signal could not be decrypted.'
    case 'relay-failed':
      return 'Could not reach the public signaling relays. Check your internet connection.'
    case 'room-full':
      return `This room is full (max ${AppConfig.maxUsers}).`
    case 'banned':
      return 'You were removed from this room.'
    default:
      return err.message
  }
}
