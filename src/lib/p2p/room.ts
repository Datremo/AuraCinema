import { probeNetwork, type NetworkProbe } from './natProbe'
import { getRelaySockets, joinRoom, type MessageAction, type RequestAction, type Room, type RoomError } from 'trystero'
import { probeRelays, refreshRelays, relaysUnhealthy, startHeartbeat, withTimeout } from './netwatch'
import { openDownloadSink, purgeOldDownloads, purgeDownloads } from '../media/movieDownload'
import { AppConfig } from '../../config/appConfig'
import { AdaptiveSender, qualityLabel, type AdaptiveState, type StreamQuality } from '../media/adaptiveDirectStream'
import { loadCinemaSound, restoreMediaRoute, saveCinemaSound } from '../call/cinemaAudio'
import { applyFacecamProfile, applySenderBitrate, getAudioTrack, getVideoTrack, stopStream, type FacingMode } from '../call/localMedia'
import { DirectStreamer, type AudioHealth, type CaptureTarget } from '../media/directStream'
import { detectSource, SUBTITLE_FILE_RE } from '../media/sourceDetect'
import { castTitle, setCastHint, startTabCast, type CastHint } from '../media/tabCast'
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
  type TrackChoice,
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
  /** Live path runs over IPv6. */
  ipv6: boolean | null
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
  /** This device's NAT type / IPv6, probed once per visit (null while checking). */
  network: NetworkProbe | null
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
  /** Screen share: when it went live (for the sender's timer). */
  startedAt?: number
  /** Screen share paused by the sender: viewers see a "paused" card, nothing is sent. */
  paused?: boolean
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

/** How this device is linked to the others right now (drives the reconnect banner). */
export type LinkState = 'connecting' | 'live' | 'alone' | 'reconnecting' | 'offline'

/** "Download, then watch in sync": the host's movie copied to this device over P2P. */
export type MovieDownload = {
  streamId: string
  title: string
  name: string
  size: number
  received: number
  /** bytes per second, smoothed */
  bps: number
  status: 'downloading' | 'waiting' | 'done' | 'error'
  error?: string
  file?: File
}

/** A shared subtitle / audio choice, as this device received or made it. */
export type SharedTrack = TrackChoice & { byName: string; mine: boolean; at: number }

/** What a viewer without the file chose for this movie. */
export type WatchChoice = { title: string; mode: 'stream' | 'download' | 'live' }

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
  link: LinkState
  /** Ids this device had before a rejoin (its own older chat messages stay "mine"). */
  formerSelfIds: string[]
  download: MovieDownload | null
  watchChoice: WatchChoice | null
  /** Host side: someone asked for a live Direct Stream. */
  streamRequest: { name: string; at: number } | null
  /** Host side: this device is sharing its movie file with the room. */
  sharingFile: { title: string; size: number; playable: boolean | undefined } | null
  /** Subtitles / audio track everyone follows for the current title. */
  roomSubs: SharedTrack | null
  roomAudio: SharedTrack | null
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
  /** Came straight back after a refresh (camera and mic start off). */
  rejoined?: boolean
}

const emptyDiag = (): PeerDiag => ({
  path: 'pending',
  rttMs: null,
  localType: null,
  remoteType: null,
  iceState: 'unknown',
  connectMs: null,
  protocol: null,
  ipv6: null,
})

const MAX_CHAT = 300

// ── reconnect timings (ported from the Connect bridge, where they were tuned on real phones) ──
/** Watchdog clock (worker-driven, so background tabs keep the pace). */
const TICK_MS = 3_000
/** Ping peers every this many ticks (9 s). */
const KEEPALIVE_TICKS = 3
/** Nostr relays Trystero uses at once (its default is 5). */
const RELAY_REDUNDANCY = 6
/** Alone: re-announce this often for the first 3 minutes (and after returning to the tab)… */
const WAIT_FAST_MS = 12_000
const WAIT_FAST_WINDOW_MS = 180_000
/** …then this often while visible, and this often while hidden. */
const WAIT_SLOW_MS = 30_000
const WAIT_HIDDEN_MS = 60_000
/** Lost everyone unexpectedly: rejoin quickly, backing off, for two minutes. */
const RECOVER_GAPS_MS = [1_500, 4_000, 8_000, 15_000]
const RECOVER_WINDOW_MS = 120_000
/** Check the signaling sockets this often while alone. */
const RELAY_CHECK_MS = 12_000
/** A handshake with a live device gets this long before a rejoin may cut it. */
const HANDSHAKE_GRACE_MS = 20_000
/** A phone that said it went to the background is not evicted for missing pings. */
const BACKGROUND_GRACE_MS = 15 * 60_000
/** A "disconnected" link this long is treated as gone, so the friend can reconnect at once. */
const LINK_DOWN_GRACE_MS = 7_000
/** Parallel 256 KB requests while downloading a movie from the host. */
/** A shared subtitle file travels as text over the data channel; real .srt files are far smaller. */
const MAX_SHARED_SUB_CHARS = 1_500_000
const stripShared = ({ title, kind, mode, index, lang, label, fileName, text }: SharedTrack): TrackChoice => ({ title, kind, mode, index, lang, label, fileName, text })
const DOWNLOAD_WINDOW = 6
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
  /** Screen / tab share in "Video" mode: same YouTube-style auto quality as Direct Stream. */
  private castAdaptive: AdaptiveSender | null = null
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
        network: null,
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
      link: 'connecting',
      formerSelfIds: [],
      download: null,
      watchChoice: null,
      streamRequest: null,
      roomSubs: null,
      roomAudio: null,
      sharingFile: null,
    }
    this.applyTrackEnabled()
    this.releaseMicIfMuted()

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
  private stopHeartbeat: (() => void) | null = null
  private connectStartedAt = 0
  private lastRejoin = 0
  private rejoining = false
  private hadPeers = false
  private lastPeerSeen = 0
  /** the last people left on purpose: nothing to recover, just wait */
  private aloneOnPurpose = false
  private recoverStep = 0
  private fastUntil = 0
  private connectRetries = 0
  private lastRelayCheck = 0
  private lastRelayRefresh = 0
  private ticks = 0
  private misses = new Map<string, number>()
  /** last time anything arrived from a peer (a busy link answers pings late) */
  private lastHeard = new Map<string, number>()
  /** peerId → when it said it went to the background */
  private backgrounded = new Map<string, number>()
  /** When each peer's link was first seen "disconnected" (cleared once it recovers). */
  private linkDownSince = new Map<string, number>()
  private lastProbe = 0

  start() {
    if (this.started || this.disposed) return
    this.started = true
    const { roomId, passcode } = this.snap
    void computeFingerprint(roomId, passcode).then((fingerprint) => this.set({ fingerprint }))
    // Metered free TURN (if set up in Settings): credentials join every new peer connection
    // as soon as they arrive — the room itself never waits for them.
    void prefetchMeteredIce().then((servers) => {
      if (servers.length && !this.disposed) this.set({ diagnostics: { ...this.snap.diagnostics, customIce: 'turn' } })
    })
    // Know this network's NAT type early, so a failed connection can explain itself.
    void probeNetwork().then((network) => {
      if (!this.disposed) this.set({ diagnostics: { ...this.snap.diagnostics, network } })
    })
    void purgeOldDownloads()

    this.connect()
    this.resumeLinkBookmark()

    window.addEventListener('online', this.onOnline)
    window.addEventListener('offline', this.onOffline)
    window.addEventListener('focus', this.onFocus)
    window.addEventListener('pagehide', this.onPageHide)
    window.addEventListener('pageshow', this.onPageShow)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.stopHeartbeat = startHeartbeat(this.tick, TICK_MS)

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

  /** Joins (or re-joins) the Trystero room and wires every action. Local state is kept. */
  private connect() {
    const { roomId, passcode } = this.snap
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
        // candidates go out as they are found, never after a gathering wait
        trickleIce: true,
        // one more signaling relay than the default: headroom when a public relay is down
        relayConfig: { redundancy: RELAY_REDUNDANCY },
        // 2 lean public STUN servers + any custom STUN/TURN the user saved in Settings;
        // a small pool starts gathering before the offer is even made.
        rtcConfig: { iceServers: [...AppConfig.iceServers, ...customIce], iceCandidatePoolSize: 4 },
        rtcPolyfill: InstrumentedPeerConnection,
        ...(AppConfig.turnServers.length ? { turnConfig: [...AppConfig.turnServers] } : {}),
      },
      roomId,
    )
    this.room = room
    this.connectStartedAt = Date.now()
    if (!this.fastUntil) this.fastUntil = Date.now() + WAIT_FAST_WINDOW_MS
    this.set({
      diagnostics: { ...this.snap.diagnostics, customIce: customIce.length ? (hasTurn(customIce) ? 'turn' : 'stun') : 'none' },
    })

    const oldSelf = this.snap.selfId
    void room.getSelf().then((self) => {
      if (this.room !== room || self.peerId === oldSelf) return
      // A rejoin may come with a new peer id: keep leading the movie, keep old chat "mine".
      if (oldSelf && this.snap.sync.authorityId === oldSelf) this.sync.setAuthority(self.peerId)
      this.set({ selfId: self.peerId, formerSelfIds: oldSelf ? [...this.snap.formerSelfIds, oldSelf] : this.snap.formerSelfIds })
    })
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
    this.p2pOfferAction.onMessage((offer, { peerId }) => {
      this.heard(peerId)
      this.onP2pOffer(offer, peerId)
    })
    this.p2pChunkAction.onRequest((req, ctx) => {
      if (ctx && typeof ctx === 'object' && 'peerId' in ctx) this.heard(String((ctx as { peerId: unknown }).peerId))
      return this.serveP2pChunk(req)
    })

    this.presenceAction.onMessage((p, { peerId }) => {
      this.heard(peerId)
      this.onPresence(p, peerId)
    })
    this.syncAction.onMessage((m, { peerId }) => {
      this.heard(peerId)
      this.onSync(m, peerId)
    })
    this.chatAction.onMessage((m, { peerId }) => {
      this.heard(peerId)
      this.pushChat(m)
      this.chatListeners.forEach((fn) => fn(m))
    })
    this.reactionAction.onMessage((r) => this.pushReaction(r))
    this.queueAction.onMessage((q) => this.onQueue(q))
    this.controlAction.onMessage((c, { peerId }) => this.onControl(c, peerId))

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
    this.statusAction.onMessage((st, { peerId }) => {
      this.heard(peerId)
      this.onStreamStatus(st, peerId)
    })
    // Refuse oversized files before a single byte is buffered.
    this.chatFileAction.onReceive((ctx) => ctx.byteLength <= CHAT_FILE_LIMITS.image)
    this.chatFileAction.onMessage((data, { metadata }) => this.onChatFile(data, metadata))
    room.onError((err) => this.onRoomError(err))

    this.publishLocalStream()
    this.refreshLink()
  }

  /**
   * Leaves and re-joins the room with all local state kept (movie, chat, queue). After
   * its first quick announcements Trystero only re-announces about once a minute, so a
   * device that missed them would wait that long; a rejoin restarts them at once.
   */
  async rejoin() {
    if (this.rejoining || this.disposed || !this.room) return
    this.rejoining = true
    this.lastRejoin = Date.now()
    const old = this.room
    this.room = null
    for (const id of Object.keys(this.snap.peers)) this.onPeerLeave(id, true)
    this.refreshLink()
    try {
      await withTimeout(old.leave(), 3000)
    } catch {
      /* gone already */
    }
    this.rejoining = false
    if (this.disposed) return
    this.connect()
  }

  /** "Reconnect now" from the banner. */
  reconnectNow() {
    this.recoverStep = 0
    this.fastUntil = Date.now() + WAIT_FAST_WINDOW_MS
    void this.rejoin()
  }

  private heard(peerId: string) {
    this.lastHeard.set(peerId, Date.now())
    this.misses.delete(peerId)
  }

  private refreshLink() {
    const now = Date.now()
    const peers = Object.keys(this.snap.peers).length
    const link: LinkState = !navigator.onLine
      ? 'offline'
      : peers > 0
        ? 'live'
        : this.hadPeers && !this.aloneOnPurpose && now - this.lastPeerSeen < RECOVER_WINDOW_MS
          ? 'reconnecting'
          : this.hadPeers || now - this.connectStartedAt > 8000
            ? 'alone'
            : 'connecting'
    if (link !== this.snap.link) this.set({ link })
  }

  /** A handshake with a device that answered is under way: never cut it off with a rejoin. */
  private handshaking() {
    const now = performance.now()
    return getConnectionRecords().some(
      (r) => !!r.pc.remoteDescription && (r.iceState === 'new' || r.iceState === 'checking') && now - r.createdAt < HANDSHAKE_GRACE_MS,
    )
  }

  /** Every TICK_MS from a worker clock (keeps its pace in background tabs). */
  private tick = () => {
    if (this.disposed || !this.room || this.rejoining) return
    this.ticks++
    const now = Date.now()
    const peers = Object.keys(this.snap.peers).length
    if (peers > 0) {
      this.lastPeerSeen = now
      this.recoverStep = 0
      this.dropBrokenLinks()
      if (this.ticks % KEEPALIVE_TICKS === 0) void this.keepalive()
    } else if (navigator.onLine && !this.handshaking()) {
      // Silently dead relay sockets never deliver the other device's join: check them.
      if (now - this.lastRelayCheck >= RELAY_CHECK_MS) {
        this.lastRelayCheck = now
        void this.checkRelays()
      }
      const recovering = this.hadPeers && !this.aloneOnPurpose && now - this.lastPeerSeen < RECOVER_WINDOW_MS
      const gap = recovering
        ? RECOVER_GAPS_MS[Math.min(this.recoverStep, RECOVER_GAPS_MS.length - 1)]
        : now < this.fastUntil
          ? WAIT_FAST_MS
          : document.visibilityState === 'visible'
            ? WAIT_SLOW_MS
            : WAIT_HIDDEN_MS
      if (now - Math.max(this.lastPeerSeen, this.lastRejoin, this.connectStartedAt, this.lastRelayRefresh) > gap) {
        if (recovering) this.recoverStep++
        void this.rejoin()
      }
    }
    this.refreshLink()
  }

  private async checkRelays() {
    const health = await probeRelays()
    if (this.disposed || Object.keys(this.snap.peers).length > 0 || !relaysUnhealthy(health)) return
    if (refreshRelays()) this.lastRelayRefresh = Date.now()
  }

  private ping(room: Room, peerId: string, ms: number): Promise<boolean> {
    return withTimeout(room.ping(peerId), ms).then(
      () => true,
      () => false,
    )
  }

  /**
   * Finds a friend whose link died without a goodbye (phone killed, network gone): after
   * two missed pings (three while this tab is hidden) the stale connection is closed, so
   * their reconnect is met as a fresh peer instead of waiting ~30 s for ICE to give up.
   */
  private async keepalive() {
    const room = this.room
    if (!room) return
    const limit = document.visibilityState === 'hidden' ? 3 : 2
    await Promise.all(
      Object.keys(this.snap.peers).map(async (id) => {
        if (Date.now() - (this.lastHeard.get(id) ?? 0) < 6000) return // traffic proves the link
        const ok = await this.ping(room, id, 5000)
        if (room !== this.room || !this.snap.peers[id]) return
        if (ok) return this.heard(id)
        if (this.isBackgrounded(id)) return // a paused phone can't answer; it isn't gone
        const n = (this.misses.get(id) ?? 0) + 1
        this.misses.set(id, n)
        if (n >= limit) this.evict(id)
      }),
    )
  }

  /**
   * A link the browser itself reports as broken is dropped at once, even for a friend whose
   * phone went to the background. Otherwise their reconnect would be ignored (Trystero
   * thinks they're still here) until somebody refreshed. "disconnected" gets a few seconds
   * to heal by itself first; "failed" / "closed" never heal.
   */
  private dropBrokenLinks() {
    const now = Date.now()
    const live = this.room?.getPeers() ?? {}
    for (const id of Object.keys(this.snap.peers)) {
      const pc = (live[id] as { connection?: RTCPeerConnection } | undefined)?.connection
      const state = pc?.connectionState
      const ice = pc?.iceConnectionState
      if (state === 'failed' || state === 'closed' || ice === 'failed' || ice === 'closed') {
        this.linkDownSince.delete(id)
        this.evict(id)
      } else if (state === 'disconnected' || ice === 'disconnected') {
        const since = this.linkDownSince.get(id) ?? now
        this.linkDownSince.set(id, since)
        if (now - since > LINK_DOWN_GRACE_MS) {
          this.linkDownSince.delete(id)
          this.evict(id)
        }
      } else this.linkDownSince.delete(id)
    }
  }

  private isBackgrounded(peerId: string) {
    const at = this.backgrounded.get(peerId)
    return at !== undefined && Date.now() - at < BACKGROUND_GRACE_MS
  }

  /** Drops a dead peer now; Trystero then accepts its next handshake at once. */
  private evict(peerId: string) {
    try {
      this.room?.getPeers()[peerId]?.connection?.close()
    } catch {
      /* already closed */
    }
    this.onPeerLeave(peerId)
  }

  /** Back in the foreground: check every link now instead of waiting for ICE to time out. */
  private async probePeers() {
    const room = this.room
    const now = Date.now()
    if (this.disposed || !room || this.rejoining || !navigator.onLine || now - this.lastProbe < 1500) return
    this.lastProbe = now
    const ids = Object.keys(this.snap.peers)
    if (ids.length === 0) {
      if (now - this.lastRejoin > 3000 && !this.handshaking()) void this.rejoin()
      return
    }
    const alive = await Promise.all(ids.map((id) => (now - (this.lastHeard.get(id) ?? 0) < 3000 ? true : this.ping(room, id, 2500))))
    if (room !== this.room) return
    const dead = ids.filter((id, i) => !alive[i] && !this.isBackgrounded(id))
    dead.forEach((id) => this.evict(id))
    if (dead.length && dead.length === ids.length) {
      this.recoverStep = 0
      void this.rejoin()
    }
  }

  private sendControl(c: RoomControlPayload, target?: string) {
    void this.controlAction?.send(c, target ? { target } : undefined).catch(() => {})
  }

  private onControl(c: RoomControlPayload, peerId: string) {
    this.heard(peerId)
    switch (c.type) {
      case 'end-room':
        void this.leave(`${c.actorName} ended the room for everyone.`)
        return
      case 'bye':
        this.byeFrom.add(peerId)
        return
      case 'bg':
        if (c.hidden) this.backgrounded.set(peerId, Date.now())
        else this.backgrounded.delete(peerId)
        return
      case 'stream-request':
        if (this.offered || this.captureTarget) this.set({ streamRequest: { name: c.actorName, at: Date.now() } })
        return
      case 'stream-resend':
        this.resendBroadcastTo(peerId)
        return
      case 'clear-stage':
        this.removeFromTheatreLocal(c.actorName)
        return
      case 'tracks':
        this.receiveTrackChoice(c.choice, c.actorName)
        return
    }
  }
  private byeFrom = new Set<string>()

  private onOnline = () => {
    // a network flip invalidates every ICE path: start over at once
    this.recoverStep = 0
    this.fastUntil = Date.now() + WAIT_FAST_WINDOW_MS
    void this.rejoin()
  }
  private onOffline = () => this.refreshLink()

  private onVisibility = () => {
    if (this.disposed) return
    const hidden = document.visibilityState === 'hidden'
    // tell the others first: a hidden phone may be paused and miss their pings
    if (Object.keys(this.snap.peers).length) this.sendControl({ type: 'bg', actorName: this.snap.displayName, hidden })
    if (hidden) return
    this.fastUntil = Date.now() + WAIT_FAST_WINDOW_MS
    void this.probePeers()
  }

  private onFocus = () => {
    if (document.visibilityState !== 'visible') return
    void this.probePeers()
  }

  /**
   * Tab closed / app swiped away. Mobile browsers often skip `beforeunload`, where Trystero
   * says goodbye, so say it here: the others drop this device at once and meet the
   * reopened tab as a fresh peer instead of waiting for a dead link to time out.
   */
  private onPageHide = (e: PageTransitionEvent) => {
    if (this.disposed || !this.room) return
    this.sendControl({ type: 'bye', actorName: this.snap.displayName })
    const room = this.room
    if (e.persisted) {
      // into the back/forward cache: leave now, rejoin on pageshow
      this.room = null
      for (const id of Object.keys(this.snap.peers)) this.onPeerLeave(id, true)
    }
    void room.leave().catch(() => undefined)
  }

  private onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted && !this.disposed && !this.room) this.connect()
  }

  async leave(reason: string | null = null) {
    if (this.disposed) return
    this.sendControl({ type: 'bye', actorName: this.snap.displayName })
    this.disposed = true
    this.timers.forEach(clearInterval)
    this.timers = []
    this.stopHeartbeat?.()
    this.stopHeartbeat = null
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('offline', this.onOffline)
    window.removeEventListener('focus', this.onFocus)
    window.removeEventListener('pagehide', this.onPageHide)
    window.removeEventListener('pageshow', this.onPageShow)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.cancelDownload(false)
    void purgeDownloads()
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
      download: null,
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
    this.hadPeers = true
    this.aloneOnPurpose = false
    this.connectRetries = 0
    this.recoverStep = 0
    this.lastPeerSeen = Date.now()
    this.heard(peerId)
    this.byeFrom.delete(peerId)
    this.patchPeer(peerId, {})
    this.refreshLink()
    this.broadcastPresence(peerId)
    this.publishLocalStream(peerId)
    if (this.isAuthority()) this.sendStateTo(peerId)
    if (this.offered) void this.p2pOfferAction.send(this.offered.offer, { target: peerId }).catch(() => {})
    // Late joiner: the subtitles / audio track this device set for everyone.
    for (const t of [this.snap.roomSubs, this.snap.roomAudio]) {
      if (t?.mine && this.isCurrentTitle(t.title)) this.sendControl({ type: 'tracks', actorName: this.snap.displayName, choice: stripShared(t) }, peerId)
    }
    // Late joiner: forward any live Direct Stream / Tab Cast + its status.
    for (const out of [this.snap.outgoing.media, this.snap.outgoing.cast]) {
      if (!out) continue
      void this.room?.addStream(out.stream, { target: peerId, metadata: this.broadcastMetadata(out) }).catch(() => {})
      void this.sendStreamStatus(out.kind, peerId)
    }
  }

  /** `ours`: we dropped the link ourselves (rejoin), so it says nothing about them leaving. */
  private onPeerLeave(peerId: string, ours = false) {
    if (!this.snap.peers[peerId] && !ours) return
    this.lastPeerSeen = Date.now()
    if (!ours && Object.keys(this.snap.peers).length === 1) this.aloneOnPurpose = this.byeFrom.has(peerId)
    this.byeFrom.delete(peerId)
    this.misses.delete(peerId)
    this.lastHeard.delete(peerId)
    this.backgrounded.delete(peerId)
    const peers = { ...this.snap.peers }
    delete peers[peerId]
    this.rtt.delete(peerId)
    const broadcasts = { ...this.snap.broadcasts }
    for (const [k, b] of Object.entries(broadcasts)) if (b.peerId === peerId) delete broadcasts[k]
    this.set({ peers, broadcasts, p2pOffer: this.snap.p2pOffer?.peerId === peerId ? null : this.snap.p2pOffer })
    this.applyBroadcastStage()
    if (this.snap.sync.authorityId === peerId) this.sync.reassignAuthority(Object.keys(peers))
    this.refreshLink()
  }

  // ───────────── Buffered P2P stream (zero re-encode) ─────────────

  /**
   * Host: share this movie file with friends who don't have it. They can stream its
   * original bytes (when browsers can play it) or download it and watch in perfect sync.
   * Idempotent per file; later calls only fill in duration / playability.
   */
  offerBufferedStream(file: File, title: string, duration: number, playable?: boolean) {
    const cur = this.offered
    if (cur?.file === file) {
      const next = {
        ...cur.offer,
        duration: duration && !cur.offer.duration && Number.isFinite(duration) ? duration : cur.offer.duration,
        playable: playable ?? cur.offer.playable,
      }
      if (next.duration !== cur.offer.duration || next.playable !== cur.offer.playable) {
        cur.offer = next
        this.set({ sharingFile: { title: next.title, size: next.size, playable: next.playable } })
        void this.p2pOfferAction?.send(next).catch(() => {})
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
      ...(playable !== undefined ? { playable } : {}),
    }
    this.offered = { offer, file }
    this.set({ sharingFile: { title, size: file.size, playable } })
    void this.p2pOfferAction?.send(offer).catch(() => {})
  }

  /** Engines report whether browsers can play the file as it streams in. */
  updateOfferInfo(file: File, info: { duration?: number; playable?: boolean }) {
    if (this.offered?.file !== file) return
    this.offerBufferedStream(file, this.offered.offer.title, info.duration ?? 0, info.playable)
  }

  revokeBufferedStream() {
    if (!this.offered) return
    const offer = { ...this.offered.offer, revoked: true }
    this.offered = null
    this.set({ sharingFile: null, streamRequest: null })
    void this.p2pOfferAction?.send(offer).catch(() => {})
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
    // a download that waited for the host to come back resumes on its own
    if (this.dl?.offer.streamId === offer.streamId) this.dl.wake?.()
  }

  /** Viewer: how to watch a movie we don't have (remembered for this title). */
  setWatchChoice(choice: WatchChoice | null) {
    this.set({ watchChoice: choice })
  }

  // ───────────── Download & Sync ─────────────

  private dl: { offer: BufferedOffer; ctrl: AbortController; wake?: () => void } | null = null

  /**
   * Copies the host's movie to this device over the encrypted P2P link (6 slices in
   * flight, written straight to on-device storage), then plays it from the local copy in
   * perfect sync. Survives the host reconnecting: it waits and picks up where it was.
   */
  async downloadMovie(): Promise<string | null> {
    const offer = this.snap.p2pOffer
    if (!offer) return 'The movie is not being shared right now.'
    if (this.dl?.offer.streamId === offer.streamId) return null
    this.cancelDownload(false)
    const ctrl = new AbortController()
    const dl = { offer, ctrl } as NonNullable<typeof this.dl>
    this.dl = dl
    const base: MovieDownload = {
      streamId: offer.streamId,
      title: offer.title,
      name: offer.name,
      size: offer.size,
      received: 0,
      bps: 0,
      status: 'downloading',
    }
    this.set({ download: base, watchChoice: { title: offer.title, mode: 'download' } })
    const fail = (error: string) => {
      if (this.dl !== dl) return
      this.dl = null
      this.set({ download: { ...(this.snap.download ?? base), status: 'error', error } })
    }

    const sink = await openDownloadSink(offer.streamId, offer.name, offer.mime, offer.size).catch((e: unknown) =>
      e instanceof Error ? e.message : 'This device has no room for the movie.',
    )
    if (typeof sink === 'string') return fail(sink), sink
    if (this.dl !== dl) return void sink.abort(), null

    const chunks = Math.ceil(offer.size / P2P_CHUNK_BYTES)
    let next = 0
    let received = 0
    let lastUi = 0
    let windowBytes = 0
    let windowAt = performance.now()
    let bps = 0
    const report = (force = false) => {
      const now = performance.now()
      if (now - windowAt > 1000) {
        const inst = (windowBytes * 1000) / (now - windowAt)
        bps = bps ? bps * 0.6 + inst * 0.4 : inst
        windowBytes = 0
        windowAt = now
      }
      if (!force && now - lastUi < 250) return
      lastUi = now
      if (this.dl === dl) this.set({ download: { ...base, received, bps, status: this.snap.p2pOffer?.streamId === offer.streamId ? 'downloading' : 'waiting' } })
    }

    /** One slice, retried across hiccups and host reconnects (up to 5 minutes without progress). */
    const fetchSlice = async (i: number): Promise<Uint8Array> => {
      let quietSince = Date.now()
      for (;;) {
        if (ctrl.signal.aborted) throw new Error('cancelled')
        const host = this.snap.p2pOffer
        if (host?.streamId === offer.streamId) {
          try {
            const data = await this.fetchP2pChunk(host.peerId, offer.streamId, i * P2P_CHUNK_BYTES, P2P_CHUNK_BYTES, ctrl.signal)
            this.heard(host.peerId)
            return data
          } catch {
            if (ctrl.signal.aborted) throw new Error('cancelled')
          }
        } else quietSince = Math.min(quietSince, Date.now())
        if (Date.now() - quietSince > 5 * 60_000) throw new Error('The host has been away for 5 minutes.')
        report(true)
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 1500)
          dl.wake = () => {
            clearTimeout(t)
            resolve()
          }
        })
      }
    }

    const worker = async () => {
      while (!ctrl.signal.aborted) {
        const i = next++
        if (i >= chunks) return
        const data = await fetchSlice(i)
        await sink.write(i * P2P_CHUNK_BYTES, data)
        received += data.byteLength
        windowBytes += data.byteLength
        report()
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(DOWNLOAD_WINDOW, chunks) }, worker))
      if (ctrl.signal.aborted || this.dl !== dl) {
        await sink.abort()
        return null
      }
      const file = await sink.close()
      if (file.size !== offer.size) {
        fail('The download came out incomplete — please try again.')
        return 'incomplete'
      }
      this.dl = null
      this.set({ download: { ...base, received: offer.size, bps, status: 'done', file } })
      // Play our own copy, in perfect sync with everyone.
      const src = this.snap.source
      if (src?.kind === 'local-video' && !src.file && normalizeTitle(src.title) === normalizeTitle(offer.title)) this.loadLocalVideo(file)
      return null
    } catch (e) {
      await sink.abort()
      if (ctrl.signal.aborted) return null
      const msg = e instanceof Error ? e.message : 'The download stopped.'
      fail(msg)
      return msg
    }
  }

  /** Stops the movie download (and forgets it unless `keep`). */
  cancelDownload(clear = true) {
    const dl = this.dl
    this.dl = null
    dl?.ctrl.abort()
    dl?.wake?.()
    if (clear && this.snap.download?.status !== 'done') this.set({ download: null })
  }

  /** Plays a finished download (e.g. after switching away and back). */
  playDownloaded() {
    const f = this.snap.download?.file
    if (f) this.loadLocalVideo(f)
  }

  /** Viewer → host: ask for a live Direct Stream (for files that can't stream as-is). */
  requestLiveStream(peerId: string) {
    this.sendControl({ type: 'stream-request', actorName: this.snap.displayName }, peerId)
  }

  dismissStreamRequest() {
    this.set({ streamRequest: null })
  }

  /** Viewer: the live stream arrived empty — ask the host to send it again. */
  requestStreamResend(peerId: string) {
    this.sendControl({ type: 'stream-resend', actorName: this.snap.displayName }, peerId)
  }

  /** Host: re-sends our live stream to one viewer whose copy came through empty. */
  private resendBroadcastTo(peerId: string) {
    const room = this.room
    for (const out of [this.snap.outgoing.media, this.snap.outgoing.cast]) {
      if (!out || !room) continue
      try {
        room.removeStream(out.stream, { target: peerId })
      } catch {
        /* not sent yet */
      }
      setTimeout(() => {
        if (this.room !== room) return
        void room.addStream(out.stream, { target: peerId, metadata: this.broadcastMetadata(out) }).catch(() => {})
        void this.sendStreamStatus(out.kind, peerId)
      }, 400)
    }
  }

  /** Subtitles / audio track for everyone watching this title (anyone can set them). */
  shareTrackChoice(choice: TrackChoice) {
    if (choice.text && choice.text.length > MAX_SHARED_SUB_CHARS) choice = { ...choice, text: undefined, mode: 'off' }
    const shared: SharedTrack = { ...choice, byName: this.snap.displayName, mine: true, at: Date.now() }
    this.set(choice.kind === 'subs' ? { roomSubs: shared } : { roomAudio: shared })
    this.sendControl({ type: 'tracks', actorName: this.snap.displayName, choice })
  }

  private receiveTrackChoice(choice: TrackChoice, byName: string) {
    if (!choice || (choice.kind !== 'subs' && choice.kind !== 'audio') || typeof choice.title !== 'string') return
    if (typeof choice.text === 'string' && choice.text.length > MAX_SHARED_SUB_CHARS) return
    const shared: SharedTrack = { ...choice, byName: String(byName).slice(0, 40), mine: false, at: Date.now() }
    this.set(choice.kind === 'subs' ? { roomSubs: shared } : { roomAudio: shared })
  }

  private isCurrentTitle(title: string) {
    const src = this.snap.source
    return src?.kind === 'local-video' && normalizeTitle(src.title) === normalizeTitle(title)
  }

  /** "Remove from theatre": clears the shared screen for everyone in the room. */
  removeFromTheatre() {
    this.sendControl({ type: 'clear-stage', actorName: this.snap.displayName })
    this.removeFromTheatreLocal(null)
  }

  private removeFromTheatreLocal(by: string | null) {
    this.stopTabCast()
    this.stopDirectStream()
    this.revokeBufferedStream()
    this.cancelDownload()
    this.sourceBeforeStream = null
    this.set({ watchChoice: null, p2pOffer: null })
    this.setSource(null)
    if (by) this.pushNotice(`${by} removed the movie from the theatre`)
  }

  /** Small system line in chat. */
  private pushNotice(text: string) {
    this.pushChat({ id: uid(), senderId: 'system', senderName: 'Theatre', text, timestampMs: Date.now() })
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
    // Our shared file is no longer what's on screen: stop sharing it.
    if (this.offered && source?.kind !== 'stream' && !(source?.kind === 'local-video' && source.file === this.offered.file)) this.revokeBufferedStream()
    const sameTitle = (t: string | undefined) => source?.kind === 'local-video' && !!t && normalizeTitle(source.title) === normalizeTitle(t)
    if (this.dl && source?.kind !== 'stream' && !sameTitle(this.dl.offer.title)) this.cancelDownload()
    const choice = this.snap.watchChoice
    if (choice && source?.kind !== 'stream' && !sameTitle(choice.title)) this.set({ watchChoice: null })
    // Shared subtitles / audio belong to one title.
    if (this.snap.roomSubs && source?.kind !== 'stream' && !sameTitle(this.snap.roomSubs.title)) this.set({ roomSubs: null })
    if (this.snap.roomAudio && source?.kind !== 'stream' && !sameTitle(this.snap.roomAudio.title)) this.set({ roomAudio: null })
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
    // Friends without the file can stream it or download it from us right away.
    this.offerBufferedStream(file, stripExtension(file.name), 0)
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
      let prev = this.sourceBeforeStream
      this.sourceBeforeStream = null
      // Joined while the live stream was already on: fall back to the host's shared file.
      const offer = this.snap.p2pOffer
      if (!prev && offer && offer.peerId === src.peerId)
        prev = { kind: 'local-video', title: offer.title, file: null, expectedDurationSec: offer.duration || undefined, announcedBy: this.snap.peers[offer.peerId]?.presence?.displayName }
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

  private micDeviceId: string | undefined

  /**
   * Cinema Sound: a muted mic is released completely (not just silenced), so phones
   * leave "call audio" (earpiece routing, call volume, Bluetooth hands-free mode) and the
   * movie plays on the real speakers at full quality.
   */
  private releaseMicIfMuted() {
    if (!this.snap.local.micMuted || !loadCinemaSound()) return
    const track = this.snap.local.stream.getAudioTracks()[0]
    if (!track || track.readyState === 'ended') return
    track.enabled = false
    track.stop() // stays in the stream as an ended track; unmute swaps a fresh one in
    restoreMediaRoute()
  }

  setCinemaSound(on: boolean) {
    saveCinemaSound(on)
    if (on) this.releaseMicIfMuted()
    this.patchLocal({})
  }

  async toggleMic() {
    const { stream, micMuted } = this.snap.local
    const current = stream.getAudioTracks()[0]
    if (micMuted && (!current || current.readyState === 'ended')) {
      const { track, error } = await getAudioTrack(this.micDeviceId)
      if (!track) {
        this.patchLocal({ audioError: error })
        return
      }
      if (this.disposed) {
        track.stop()
        return
      }
      if (current && this.room) {
        // Same sender, fresh track: no renegotiation, every peer hears it at once.
        await this.room.replaceTrack(current, track).catch(() => {})
        stream.removeTrack(current)
        stream.addTrack(track)
      } else {
        if (current) stream.removeTrack(current)
        stream.addTrack(track)
        this.publishLocalStream()
      }
      this.patchLocal({ micMuted: false, audioError: null })
      this.applyTrackEnabled()
    } else {
      this.patchLocal({ micMuted: !micMuted })
      this.applyTrackEnabled()
      this.releaseMicIfMuted()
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
    this.micDeviceId = deviceId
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
    this.releaseMicIfMuted()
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
    this.castAdaptive?.setMode(mode)
  }

  private sendersFor(track: MediaStreamTrack | undefined) {
    if (!track) return []
    return this.connections().flatMap((pc) => pc.getSenders().filter((s) => s.track === track))
  }

  stopDirectStream() {
    this.stopBroadcastInternal('media-stream', true)
  }

  async startTabCast(hint: CastHint, quality: StreamQuality = 'auto'): Promise<string | null> {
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
      title: castTitle(video),
      hint,
      hasAudio: stream.getAudioTracks().length > 0,
      hasVideo: !!video,
      audioHealth: stream.getAudioTracks().length > 0 ? 'ok' : 'none',
      width: settings?.width ?? 0,
      height: settings?.height ?? 0,
      kbps: null,
      startedAt: Date.now(),
    }
    // The host sees their own cast on stage (muted preview).
    if (this.snap.source?.kind !== 'stream') this.sourceBeforeStream = this.snap.source
    this.set({ outgoing: { ...this.snap.outgoing, cast: out }, source: { kind: 'stream', peerId: 'local', streamKind: 'tab-cast' } })
    try {
      await room.addStream(stream, { metadata: this.broadcastMetadata(out) })
    } catch {
      /* forwarded on join */
    }
    if (hint === 'motion') {
      this.startCastAdaptive(stream)
      if (quality !== 'auto') this.castAdaptive?.setMode(quality)
    }
    await this.sendStreamStatus('tab-cast')
    void this.applyBroadcastEncoding()
    return null
  }

  /** Video in a shared tab/screen: sharp picture, high bitrate, steps down only on real trouble. */
  private startCastAdaptive(stream: MediaStream) {
    this.castAdaptive?.stop()
    const track = stream.getVideoTracks()[0]
    const adaptive = new AdaptiveSender({
      getSenders: () => this.sendersFor(track),
      sourceHeight: () => track?.getSettings().height || this.snap.outgoing.cast?.height || 0,
      // A shared screen starts sharp (1080p, every frame) and climbs to Original when the link allows.
      startTier: '1080p',
      maxFramerate: 30,
      onChange: (q) => {
        this.patchOutgoing('tab-cast', { quality: q })
        void this.sendStreamStatus('tab-cast')
      },
    })
    this.castAdaptive = adaptive
    this.patchOutgoing('tab-cast', { quality: adaptive.state })
    adaptive.start()
  }

  setCastHint(hint: CastHint) {
    const out = this.snap.outgoing.cast
    if (!out) return
    setCastHint(out.stream, hint)
    this.patchOutgoing('tab-cast', { hint })
    if (hint === 'motion') this.startCastAdaptive(out.stream)
    else {
      this.castAdaptive?.stop()
      this.castAdaptive = null
      this.patchOutgoing('tab-cast', { quality: undefined })
    }
    void this.applyBroadcastEncoding()
  }

  /** Pause / resume a screen share: frames and sound stop at the source; viewers see "Paused". */
  pauseTabCast(paused: boolean) {
    const out = this.snap.outgoing.cast
    if (!out || !!out.paused === paused) return
    out.stream.getTracks().forEach((t) => (t.enabled = !paused))
    this.patchOutgoing('tab-cast', { paused })
    void this.sendStreamStatus('tab-cast')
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
    } else {
      this.castAdaptive?.stop()
      this.castAdaptive = null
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
    const playing = kind === 'tab-cast' ? !this.snap.outgoing.cast?.paused : this.snap.sync.isPlaying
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
    if (cast && this.castAdaptive) await this.castAdaptive.reapply()
    else if (cast) {
      // "Text" mode (slides, documents): full resolution, fewer frames.
      await applySenderBitrate(pcs, cast.stream.getVideoTracks()[0], { maxBitrate: 2_500_000, maxFramerate: 15 })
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
    // Found the other device but ICE failed: a fresh handshake often picks a path that
    // works (new candidates, a relay that warmed up). Two quick automatic retries.
    if (err.code === 'peer-connect-failed' && Object.keys(this.snap.peers).length === 0 && this.connectRetries < 2) {
      this.connectRetries++
      setTimeout(() => {
        if (!this.disposed && Object.keys(this.snap.peers).length === 0 && Date.now() - this.lastRejoin > 3000 && !this.handshaking())
          void this.rejoin()
      }, 1000 * this.connectRetries)
    }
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
          ipv6: stats.ipv6,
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
      network: this.snap.diagnostics.network,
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
