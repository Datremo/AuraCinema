/**
 * YouTube-style auto quality for live WebRTC broadcasts (Direct Stream, Tab Cast).
 *
 * Every 2 s the host reads its own video senders' stats — packet loss (from the
 * receivers' RTCP reports), round-trip time, the encoder's qualityLimitationReason and
 * the transport's available outgoing bitrate — for the WORST viewer, and moves between
 * three tiers. It steps down at once on real trouble, and only steps up after ~14 s of
 * clean stats, so quality never ping-pongs.
 */

export type QualityTier = 'source' | '1080p' | '720p' | '480p'
export type StreamQuality = 'auto' | QualityTier

type TierCaps = { height: number; maxFramerate: number; maxBitrate: number }

export const QUALITY_TIERS: Record<QualityTier, TierCaps> = {
  // "Original": the picture exactly as the sender sees it — no downscaling, every frame, lots of bits.
  source: { height: Infinity, maxFramerate: 30, maxBitrate: 12_000_000 },
  // Film needs more bits than a webcam: too little and the encoder smears detail into mush.
  '1080p': { height: 1080, maxFramerate: 24, maxBitrate: 6_000_000 },
  '720p': { height: 720, maxFramerate: 24, maxBitrate: 3_000_000 },
  '480p': { height: 480, maxFramerate: 24, maxBitrate: 1_300_000 },
}
const ORDER: QualityTier[] = ['source', '1080p', '720p', '480p']

export const tierName = (t: QualityTier) => (t === 'source' ? 'Original' : t)

const POLL_MS = 2000
const LOSS_DOWN = 0.03 // >3% packets lost → step down now
const CLEAN_LOSS = 0.01
const LIMITED_CHECKS = 2 // encoder limited by bandwidth/CPU for 4 s → step down
const CLEAN_CHECKS_UP = 7 // ~14 s clean → step up one tier
/** Polls ignored for 'limited' after start / a new viewer: WebRTC's bandwidth estimate ramps up from ~300 kbps. */
const WARMUP_CHECKS = 5

export type AdaptiveState = { mode: StreamQuality; tier: QualityTier }

export const qualityLabel = (s: AdaptiveState) => (s.mode === 'auto' ? `Auto · ${tierName(s.tier)}` : tierName(s.tier))

type Counters = { lost: number; sent: number }

export class AdaptiveSender {
  private mode: StreamQuality
  private tier: QualityTier
  private timer: ReturnType<typeof setInterval> | null = null
  private prev = new WeakMap<RTCRtpSender, Counters>()
  private baselineRtt = Infinity
  private limitedStreak = 0
  private cleanStreak = 0
  private settle = 0
  private warmup = WARMUP_CHECKS
  private senderCount = 0
  private polling = false
  private readonly getSenders: () => RTCRtpSender[]
  private readonly sourceHeight: () => number
  private readonly onChange: (s: AdaptiveState) => void
  private readonly fps: number | undefined

  constructor(opts: {
    getSenders: () => RTCRtpSender[]
    sourceHeight: () => number
    onChange: (s: AdaptiveState) => void
    mode?: StreamQuality
    /** Where Auto begins (it earns the tiers above from clean stats). */
    startTier?: QualityTier
    /** Send every frame the source has (screen share: 30) instead of the film-rate tier cap. */
    maxFramerate?: number
  }) {
    this.getSenders = opts.getSenders
    this.sourceHeight = opts.sourceHeight
    this.onChange = opts.onChange
    this.fps = opts.maxFramerate
    this.mode = opts.mode ?? 'auto'
    this.tier = this.mode === 'auto' ? (opts.startTier ?? '720p') : this.mode
  }

  get state(): AdaptiveState {
    return { mode: this.mode, tier: this.tier }
  }

  start() {
    if (this.timer) return
    this.warmup = WARMUP_CHECKS
    void this.apply()
    this.timer = setInterval(() => void this.poll(), POLL_MS)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  setMode(mode: StreamQuality) {
    this.mode = mode
    this.cleanStreak = 0
    this.limitedStreak = 0
    if (mode !== 'auto') this.tier = mode
    void this.apply()
    this.onChange(this.state)
  }

  /** Re-applies the current tier (new viewers' senders, renegotiation). */
  reapply() {
    return this.apply()
  }

  private async apply() {
    const caps = QUALITY_TIERS[this.tier]
    const h = this.sourceHeight()
    const scale = h > caps.height ? h / caps.height : 1
    await Promise.all(
      this.getSenders().map(async (sender) => {
        try {
          const params = sender.getParameters()
          if (!params.encodings?.length) params.encodings = [{}]
          params.encodings.forEach((e) => {
            e.maxBitrate = caps.maxBitrate
            e.maxFramerate = this.fps ?? caps.maxFramerate
            e.scaleResolutionDownBy = scale
          })
          // 'maintain-framerate' let WebRTC shrink a movie to ~240p the moment the encoder
          // got busy. 'balanced' trades a little of each; our tiers handle real shortages.
          ;(params as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = 'balanced'
          await sender.setParameters(params)
        } catch {
          /* sender not negotiated yet — reapplied on the next connection change */
        }
      }),
    )
  }

  private setTier(next: QualityTier) {
    if (next === this.tier) return
    this.tier = next
    this.cleanStreak = 0
    this.limitedStreak = 0
    this.settle = 1 // let one poll pass before judging the new tier
    void this.apply()
    this.onChange(this.state)
  }

  private async poll() {
    if (this.mode !== 'auto' || this.polling) return
    this.polling = true
    try {
      let worstLoss = 0
      let worstRtt = 0
      let bwLimited = false
      let cpuLimited = false
      let minAvail = Infinity
      const senders = this.getSenders()
      if (senders.length !== this.senderCount) {
        // A viewer joined/left: its link starts its own bandwidth ramp.
        if (senders.length > this.senderCount) this.warmup = WARMUP_CHECKS
        this.senderCount = senders.length
      }
      for (const sender of senders) {
        let lost = 0
        let sent = 0
        const report = await sender.getStats()
        report.forEach((st: Record<string, unknown>) => {
          if (st.type === 'outbound-rtp' && st.kind === 'video') {
            sent += Number(st.packetsSent ?? 0)
            const why = st.qualityLimitationReason
            if (why === 'bandwidth') bwLimited = true
            else if (why === 'cpu') cpuLimited = true
          } else if (st.type === 'remote-inbound-rtp' && st.kind === 'video') {
            lost += Number(st.packetsLost ?? 0)
            const rtt = Number(st.roundTripTime ?? 0)
            if (rtt > worstRtt) worstRtt = rtt
          } else if (st.type === 'candidate-pair' && st.nominated && typeof st.availableOutgoingBitrate === 'number') {
            minAvail = Math.min(minAvail, st.availableOutgoingBitrate)
          }
        })
        const prev = this.prev.get(sender)
        this.prev.set(sender, { lost, sent })
        if (prev) {
          const dLost = Math.max(0, lost - prev.lost)
          const dSent = Math.max(0, sent - prev.sent)
          if (dLost + dSent > 20) worstLoss = Math.max(worstLoss, dLost / (dLost + dSent))
        }
      }
      if (worstRtt > 0) this.baselineRtt = Math.min(this.baselineRtt, worstRtt)
      if (this.settle > 0) {
        this.settle -= 1
        return
      }
      const cap = QUALITY_TIERS[this.tier].maxBitrate
      // "Bandwidth-limited" only counts once the estimate has ramped up and really sits below this tier.
      const starved = bwLimited && this.warmup === 0 && (minAvail === Infinity || minAvail < cap * 0.85)
      const limited = starved || (cpuLimited && this.warmup === 0)
      if (this.warmup > 0) this.warmup -= 1
      const rttSpike = worstRtt > 0.3 && worstRtt > this.baselineRtt * 2.5
      this.limitedStreak = limited ? this.limitedStreak + 1 : 0
      const i = ORDER.indexOf(this.tier)

      if (worstLoss > LOSS_DOWN || rttSpike || this.limitedStreak >= LIMITED_CHECKS) {
        if (i < ORDER.length - 1) this.setTier(ORDER[i + 1])
        return
      }
      const clean = worstLoss < CLEAN_LOSS && !bwLimited && !cpuLimited && !rttSpike
      this.cleanStreak = clean ? this.cleanStreak + 1 : 0
      if (this.cleanStreak >= CLEAN_CHECKS_UP && i > 0) {
        const up = ORDER[i - 1]
        // Only climb when the link reports room for the higher bitrate (or doesn't say).
        if (minAvail === Infinity || minAvail > QUALITY_TIERS[up].maxBitrate * 1.15) this.setTier(up)
        else this.cleanStreak = 0
      }
    } catch {
      /* stats unavailable this round */
    } finally {
      this.polling = false
    }
  }
}
