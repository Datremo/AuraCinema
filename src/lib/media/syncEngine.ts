import { AppConfig } from '../../config/appConfig'
import type { MediaKind, SyncPayload } from '../p2p/protocol'
import type { LocalSyncEvent, PlayerAdapter } from './types'

/**
 * Butter-smooth sync state machine.
 *
 * - Loop prevention: every command applied from the network opens a short
 *   suppression window, so the player events it causes are never re-broadcast.
 * - Authority: whoever last issued play/pause/seek/source is the time
 *   authority and the only peer sending heartbeats (every 3s while playing).
 * - Soft drift correction: 0.3s–2.0s drift nudges playbackRate (1.03x/0.97x);
 *   only drift above 2.0s hard-seeks. Coarse-rate engines (YouTube) hard-seek
 *   above a lower threshold instead.
 * - "Who paused?" + optional 3-2-1 countdown on resume.
 */

export type SyncUiState = {
  pausedBy: string | null
  countdown: number | null
  countdownEnabled: boolean
  needsGesture: boolean
  nudging: 'fast' | 'slow' | null
  lastDriftSec: number | null
  isPlaying: boolean
  authorityId: string | null
}

export type SyncEngineDeps = {
  send: (msg: SyncPayload, target?: string) => void
  selfId: () => string
  selfName: () => string
  latencyMs: (peerId: string) => number
  onUi: (state: SyncUiState) => void
}

type MediaInfo = { kind: MediaKind; title: string; url?: string; durationSec: number }

type PendingState = { timeSec: number; paused: boolean; receivedAt: number }

const now = () => performance.now()
const cfg = AppConfig.sync

export class SyncEngine {
  private adapter: PlayerAdapter | null = null
  private info: MediaInfo | null = null
  private suppressUntil = 0
  private pausedAt: number | null = null
  private lastLocalPauseAt = 0
  private pendingPauseTimer: ReturnType<typeof setTimeout> | null = null
  private countdownTimer: ReturnType<typeof setInterval> | null = null
  /** Keeps the player frozen during 3-2-1 (engines with async play() can start anyway). */
  private holdTimer: ReturnType<typeof setInterval> | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private gestureCheck: ReturnType<typeof setTimeout> | null = null
  private tickCount = 0
  private expected: { timeSec: number; at: number } | null = null
  private pending: PendingState | null = null
  private mediaVolume = 1
  private ui: SyncUiState = {
    pausedBy: null,
    countdown: null,
    countdownEnabled: true,
    needsGesture: false,
    nudging: null,
    lastDriftSec: null,
    isPlaying: false,
    authorityId: null,
  }

  private readonly deps: SyncEngineDeps

  constructor(deps: SyncEngineDeps) {
    this.deps = deps
  }

  // ───────────────────────── lifecycle ─────────────────────────

  attach(adapter: PlayerAdapter, info: MediaInfo) {
    this.adapter = adapter
    this.info = info
    this.pausedAt = now()
    adapter.setVolume(this.mediaVolume)
    adapter.setPlaybackRate(1)
    this.startTicker()
    this.applyPending()
  }

  detach(adapter: PlayerAdapter) {
    if (this.adapter !== adapter) return
    this.adapter = null
    this.info = null
    this.expected = null
    this.stopTimers()
    this.patch({ countdown: null, nudging: null, isPlaying: false, needsGesture: false })
  }

  dispose() {
    this.adapter = null
    this.stopTimers()
  }

  updateInfo(partial: Partial<MediaInfo>) {
    if (this.info) this.info = { ...this.info, ...partial }
  }

  getAdapter() {
    return this.adapter
  }

  getUi() {
    return this.ui
  }

  setMediaVolume(volume01: number) {
    this.mediaVolume = volume01
    this.adapter?.setVolume(volume01)
  }

  setCountdownEnabled(enabled: boolean) {
    this.patch({ countdownEnabled: enabled })
  }

  setAuthority(peerId: string | null) {
    if (this.ui.authorityId !== peerId) this.patch({ authorityId: peerId })
  }

  /** Called when the authority leaves — the lowest remaining id takes over. */
  reassignAuthority(remainingPeerIds: string[]) {
    const ids = [...remainingPeerIds, this.deps.selfId()].sort()
    this.setAuthority(ids[0] ?? null)
  }

  /** Remember remote state that arrived before the local player was ready. */
  setPending(timeSec: number, paused: boolean) {
    this.pending = { timeSec, paused, receivedAt: now() }
    if (this.adapter) this.applyPending()
  }

  /** Current playback snapshot (sent to late joiners / peers who just loaded the file). */
  snapshot(): SyncPayload | null {
    if (!this.adapter || !this.info) return null
    return {
      type: 'heartbeat',
      mediaKind: this.info.kind,
      url: this.info.url,
      title: this.info.title,
      timeSec: this.adapter.getCurrentTime(),
      sentAtMs: Date.now(),
      actorName: this.deps.selfName(),
      paused: this.adapter.isPaused() || this.ui.countdown != null,
      durationSec: this.info.durationSec,
    }
  }

  // ───────────────────────── local player events ─────────────────────────

  localEvent(ev: LocalSyncEvent) {
    const adapter = this.adapter
    if (!adapter || !this.info) return
    if (now() < this.suppressUntil) return

    switch (ev) {
      case 'play': {
        if (this.pendingPauseTimer) {
          // A pause+play pair from a scrub — never broadcast the pause.
          clearTimeout(this.pendingPauseTimer)
          this.pendingPauseTimer = null
          return
        }
        if (this.ui.countdown != null) return
        const pausedFor = this.pausedAt != null ? now() - this.pausedAt : 0
        const t = adapter.getCurrentTime()
        this.claimAuthority()
        this.pausedAt = null
        this.patch({ pausedBy: null, needsGesture: false })
        if (this.ui.countdownEnabled && pausedFor > 1500) {
          this.suppress()
          adapter.pause()
          this.broadcast({ type: 'play', timeSec: t, countdown: cfg.countdownSec })
          this.runCountdown(cfg.countdownSec, () => this.doPlay(), t)
        } else {
          this.broadcast({ type: 'play', timeSec: t })
        }
        return
      }
      case 'pause': {
        if (this.pendingPauseTimer) clearTimeout(this.pendingPauseTimer)
        // Debounce: engines often emit pause→play around a scrub.
        this.pendingPauseTimer = setTimeout(() => {
          this.pendingPauseTimer = null
          const a = this.adapter
          if (!a || !a.isPaused() || now() < this.suppressUntil) return
          this.claimAuthority()
          this.pausedAt = now()
          this.lastLocalPauseAt = now()
          this.resetRate()
          this.broadcast({ type: 'pause', timeSec: a.getCurrentTime() })
          this.patch({ pausedBy: 'You' })
        }, 300)
        return
      }
      case 'seek': {
        this.claimAuthority()
        this.expected = null
        this.resetRate()
        this.broadcast({ type: 'seek', timeSec: adapter.getCurrentTime(), paused: adapter.isPaused() })
        return
      }
      case 'ended':
        return
    }
  }

  /** Silent local repair (e.g. reconnecting a file): the player's own pause/seek/play
   *  events in the next `ms` are NOT broadcast to the room. */
  holdLocal(ms: number) {
    this.suppressUntil = Math.max(this.suppressUntil, now() + ms)
  }

  /** User-initiated controls from our own UI (e.g. stage toolbar). */
  togglePlay() {
    const a = this.adapter
    if (!a) return
    if (this.ui.countdown != null) return
    if (a.isPaused()) {
      // Route through the same path as a native play so countdown applies.
      this.localEventFromUi('play')
      if (this.ui.countdown == null) void this.safePlay(false)
    } else {
      this.suppressUntil = 0
      a.pause()
    }
  }

  private localEventFromUi(ev: LocalSyncEvent) {
    this.suppressUntil = 0
    this.localEvent(ev)
  }

  /** Programmatic user-intended seek (e.g. resuming a bookmark) — applied and broadcast once. */
  userSeek(timeSec: number) {
    const a = this.adapter
    if (!a) return
    this.suppress()
    a.seek(timeSec)
    this.claimAuthority()
    this.expected = null
    this.broadcast({ type: 'seek', timeSec, paused: a.isPaused() })
  }

  /** Overlay tap: satisfies autoplay policy and jumps to the live position. */
  resolveGesture() {
    const a = this.adapter
    if (!a) return
    this.patch({ needsGesture: false })
    if (this.expected) {
      const target = this.expected.timeSec + (now() - this.expected.at) / 1000
      this.suppress()
      a.seek(target)
    }
    void this.safePlay(true)
  }

  // ───────────────────────── remote commands ─────────────────────────

  handleRemote(msg: SyncPayload, peerId: string) {
    if (msg.type === 'source') {
      this.setAuthority(peerId)
      this.patch({ pausedBy: null })
      this.setPending(msg.timeSec, msg.paused ?? true)
      return
    }

    const adapter = this.adapter
    const lat = this.deps.latencyMs(peerId) / 1000
    // Music tracks share a kind, so a different queue title means "not loaded yet".
    const otherTrack = msg.mediaKind === 'music' && !!msg.title && msg.title !== this.info?.title
    if (!adapter || !this.info || msg.mediaKind !== this.info.kind || otherTrack) {
      if (msg.type !== 'heartbeat' || peerId === this.ui.authorityId) {
        const paused = msg.type === 'play' ? false : msg.type === 'pause' ? true : !!msg.paused
        this.setPending(msg.timeSec + (paused ? 0 : lat), paused)
      }
      if (msg.type !== 'heartbeat') this.setAuthority(peerId)
      return
    }

    switch (msg.type) {
      case 'play': {
        this.setAuthority(msg.remoteControl ? this.deps.selfId() : peerId)
        this.pausedAt = null
        this.patch({ pausedBy: null })
        if (msg.remoteControl) {
          // A Direct Stream viewer asked us to resume — we are the source of truth, never seek.
          this.clearCountdown()
          this.doPlay()
          this.broadcast({ type: 'play', timeSec: adapter.getCurrentTime() })
        } else if (msg.countdown && msg.countdown > 0) {
          this.suppress()
          adapter.pause()
          this.seekIfNeeded(msg.timeSec, 0.25)
          this.runCountdown(msg.countdown, () => this.doPlay(), msg.timeSec)
        } else {
          this.clearCountdown()
          this.seekIfNeeded(msg.timeSec + lat, 0.5)
          this.doPlay()
        }
        return
      }
      case 'pause': {
        this.setAuthority(msg.remoteControl ? this.deps.selfId() : peerId)
        this.clearCountdown()
        this.expected = null
        this.resetRate()
        this.suppress()
        adapter.pause()
        if (msg.remoteControl) this.broadcast({ type: 'pause', timeSec: adapter.getCurrentTime(), actorName: msg.actorName })
        else this.seekIfNeeded(msg.timeSec, 0.3)
        this.pausedAt = now()
        this.patch({ pausedBy: msg.actorName, needsGesture: false })
        return
      }
      case 'seek': {
        this.setAuthority(peerId)
        this.expected = null
        this.resetRate()
        const target = msg.timeSec + (msg.paused ? 0 : lat)
        this.suppress()
        adapter.seek(target)
        if (msg.paused === true && !adapter.isPaused()) adapter.pause()
        return
      }
      case 'heartbeat': {
        if (this.ui.authorityId && peerId !== this.ui.authorityId) return
        if (!this.ui.authorityId) this.setAuthority(peerId)
        this.onHeartbeat(msg, lat)
        return
      }
    }
  }

  // ───────────────────────── internals ─────────────────────────

  private onHeartbeat(msg: SyncPayload, lat: number) {
    const a = this.adapter
    if (!a || this.ui.countdown != null) return
    if (msg.paused) {
      if (!a.isPaused()) {
        this.suppress()
        a.pause()
      }
      this.seekIfNeeded(msg.timeSec, 0.5)
      this.expected = null
      return
    }
    this.expected = { timeSec: msg.timeSec + lat, at: now() }
    if (a.isPaused()) {
      // Respect a pause this user just made (their pause message is in flight).
      if (now() - this.lastLocalPauseAt < 2500) return
      this.seekIfNeeded(this.expected.timeSec, 0.5)
      this.doPlay()
      return
    }
    this.evaluateDrift()
  }

  private evaluateDrift() {
    const a = this.adapter
    if (!a || !this.expected) return
    const age = now() - this.expected.at
    if (age > cfg.heartbeatMs * 3) {
      this.expected = null
      this.resetRate()
      return
    }
    const expectedNow = this.expected.timeSec + age / 1000
    const drift = a.getCurrentTime() - expectedNow // + means we're ahead
    const abs = Math.abs(drift)
    const hardLimit = a.supportsFineRate ? cfg.hardSeekSec : cfg.coarseHardSeekSec

    if (abs > hardLimit) {
      this.suppress()
      a.seek(expectedNow)
      this.resetRate()
      this.patch({ lastDriftSec: drift })
      return
    }
    if (a.supportsFineRate && abs > cfg.softDriftMinSec) {
      const mode = drift > 0 ? 'slow' : 'fast'
      a.setPlaybackRate(mode === 'slow' ? cfg.nudgeSlowRate : cfg.nudgeFastRate)
      this.patch({ nudging: mode, lastDriftSec: drift })
      return
    }
    if (this.ui.nudging && abs < 0.08) this.resetRate()
    if (this.ui.lastDriftSec == null || Math.abs(this.ui.lastDriftSec - drift) > 0.05) this.patch({ lastDriftSec: drift })
  }

  private startTicker() {
    if (this.ticker) return
    this.tickCount = 0
    this.ticker = setInterval(() => {
      const a = this.adapter
      if (!a) return
      this.tickCount++
      const playing = !a.isPaused()
      if (playing !== this.ui.isPlaying) this.patch({ isPlaying: playing })
      if (playing && this.pausedAt != null && this.ui.countdown == null) this.pausedAt = null
      if (!playing && this.pausedAt == null) this.pausedAt = now()
      // Drift loop (every 500ms) while a nudge is in progress.
      if (this.ui.nudging && this.expected) this.evaluateDrift()
      // Heartbeat (every 3s) — only the authority sends, only while playing.
      const ticksPerBeat = Math.round(cfg.heartbeatMs / 500)
      if (this.tickCount % ticksPerBeat === 0 && playing && this.ui.authorityId === this.deps.selfId()) {
        this.broadcast({ type: 'heartbeat', timeSec: a.getCurrentTime(), paused: false })
      }
    }, 500)
  }

  private stopTimers() {
    if (this.ticker) clearInterval(this.ticker)
    this.ticker = null
    if (this.pendingPauseTimer) clearTimeout(this.pendingPauseTimer)
    this.pendingPauseTimer = null
    if (this.gestureCheck) clearTimeout(this.gestureCheck)
    this.gestureCheck = null
    this.clearCountdown()
  }

  private applyPending() {
    const a = this.adapter
    const p = this.pending
    if (!a || !p) return
    this.pending = null
    const elapsed = p.paused ? 0 : (now() - p.receivedAt) / 1000
    const target = p.timeSec + elapsed
    if (target > 0.5) {
      this.suppress()
      a.seek(target)
    }
    if (!p.paused) {
      this.expected = { timeSec: target, at: now() }
      this.doPlay()
    }
  }

  private doPlay() {
    void this.safePlay(false)
  }

  private async safePlay(fromGesture: boolean) {
    const a = this.adapter
    if (!a) return
    this.suppress()
    try {
      await a.play()
    } catch {
      this.patch({ needsGesture: true })
      return
    }
    if (fromGesture) return
    // Some engines (YouTube) never reject — verify playback actually started.
    if (this.gestureCheck) clearTimeout(this.gestureCheck)
    this.gestureCheck = setTimeout(() => {
      this.gestureCheck = null
      const cur = this.adapter
      if (cur && cur.isPaused() && this.ui.pausedBy == null && this.ui.countdown == null) {
        this.patch({ needsGesture: true })
      }
    }, 2500)
  }

  private runCountdown(seconds: number, done: () => void, holdAt?: number) {
    this.clearCountdown()
    let left = seconds
    this.patch({ countdown: left })
    // Hold the frame: if the player started on its own (its own play button, an async
    // play() resolving late), pause it again and rewind to the frozen frame.
    this.holdTimer = setInterval(() => {
      const a = this.adapter
      if (!a || a.isPaused()) return
      this.suppress()
      a.pause()
      if (holdAt != null && Math.abs(a.getCurrentTime() - holdAt) > 0.15) a.seek(holdAt)
    }, 80)
    this.countdownTimer = setInterval(() => {
      left -= 1
      if (left <= 0) {
        this.clearCountdown()
        done()
      } else {
        this.patch({ countdown: left })
      }
    }, 1000)
  }

  private clearCountdown() {
    if (this.countdownTimer) clearInterval(this.countdownTimer)
    this.countdownTimer = null
    if (this.holdTimer) clearInterval(this.holdTimer)
    this.holdTimer = null
    if (this.ui.countdown != null) this.patch({ countdown: null })
  }

  private seekIfNeeded(target: number, tolerance: number) {
    const a = this.adapter
    if (!a) return
    if (Math.abs(a.getCurrentTime() - target) > tolerance) {
      this.suppress()
      a.seek(Math.max(0, target))
    }
  }

  private resetRate() {
    this.adapter?.setPlaybackRate(1)
    if (this.ui.nudging) this.patch({ nudging: null })
  }

  private suppress() {
    this.suppressUntil = now() + cfg.suppressMs
  }

  private claimAuthority() {
    this.setAuthority(this.deps.selfId())
  }

  private broadcast(partial: Pick<SyncPayload, 'type' | 'timeSec'> & Partial<SyncPayload>) {
    if (!this.info) return
    this.deps.send({
      mediaKind: this.info.kind,
      url: this.info.url,
      title: this.info.title,
      sentAtMs: Date.now(),
      actorName: this.deps.selfName(),
      durationSec: this.info.durationSec,
      ...partial,
    })
  }

  private patch(partial: Partial<SyncUiState>) {
    this.ui = { ...this.ui, ...partial }
    this.deps.onUi(this.ui)
  }
}
