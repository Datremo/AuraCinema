/**
 * Single source of truth for app-wide constants. Rename the product here.
 */
export const AppConfig = {
  appName: 'AuraCinema',
  tagline: 'Watch & listen together. Peer-to-peer, invite-only, zero accounts.',
  /** Trystero app namespace — changing it isolates rooms from older builds. */
  appId: 'auracinema-p2p-v1',

  /**
   * Lean ICE list: two fast, globally anycast STUN servers. Fewer servers means
   * faster candidate gathering on slow mobile links.
   */
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ] satisfies RTCIceServer[],

  /**
   * Optional TURN relays for strict carrier CGNAT. Empty by default (zero
   * servers). Add `{ urls, username, credential }` entries here to enable a
   * relayed fallback path.
   */
  turnServers: [] as { urls: string | string[]; username?: string; credential?: string }[],

  /** Max users per room (WebRTC full mesh). */
  maxUsers: 8,

  sync: {
    heartbeatMs: 3000,
    /** Below this drift (s) we leave playback alone. */
    softDriftMinSec: 0.3,
    /** Above this drift (s) we hard-seek instead of nudging. */
    hardSeekSec: 2.0,
    /** Hard-seek threshold for players without fine playback-rate control (YouTube). */
    coarseHardSeekSec: 1.2,
    nudgeFastRate: 1.03,
    nudgeSlowRate: 0.97,
    /** Window (ms) during which local player events are attributed to a remote command. */
    suppressMs: 1200,
    countdownSec: 3,
  },

  call: {
    /** Gentle default capture — keeps laptops quiet and phones cool. */
    defaultVideo: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 24 } },
    /** While media is playing, facecams drop to this profile. */
    playingVideo: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 } },
    /** While paused (intermission chat), facecams scale back up. */
    pausedVideo: { width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 24 } },
    /** Cool Mode featherweight facecam. */
    coolVideo: { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: { ideal: 15, max: 15 } },
    coolMaxBitrate: 150_000,
    playingMaxBitrate: 350_000,
    pausedMaxBitrate: 750_000,
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  },

  reactions: ['😂', '😭', '🤯', '❤️', '🔥'] as const,

  /** Direct File Stream presets (host → room when only one person has the file). */
  streamPresets: {
    '720p-smooth': { label: '720p Smooth', fps: 24, maxBitrate: 2_200_000, maxHeight: 720 },
    '1080p-crisp': { label: '1080p Crisp', fps: 30, maxBitrate: 4_500_000, maxHeight: 1080 },
  },

  ducking: {
    /** Media volume multiplier while someone talks (35% dip). */
    duckedGain: 0.65,
    pollMs: 100,
    /** RMS (0..1) above which a voice frame counts as speech. */
    speechRms: 0.035,
    attackMs: 150,
    releaseMs: 900,
  },

  chatFiles: { subtitleMaxBytes: 2 * 1024 * 1024, imageMaxBytes: 5 * 1024 * 1024 },
} as const
