import { withLateIce } from '../storage/networkSettings'
/**
 * Live ICE / path diagnostics.
 *
 * Trystero 0.27 accepts `rtcPolyfill` (a drop-in RTCPeerConnection class). We
 * pass a thin subclass that registers every connection it creates so the
 * diagnostics drawer can observe real ICE state transitions, gathered
 * candidate types and exact time-to-connect — without touching the handshake.
 */

export type IceState = RTCIceConnectionState
export type CandidateType = 'host' | 'srflx' | 'prflx' | 'relay'

export type PathKind = 'pending' | 'direct-lan' | 'direct-stun' | 'relayed' | 'nat-blocked'

export const PATH_LABEL: Record<PathKind, string> = {
  pending: 'Negotiating…',
  'direct-lan': 'Direct LAN',
  'direct-stun': 'Direct P2P (STUN)',
  relayed: 'Relayed (TURN)',
  'nat-blocked': 'Carrier NAT blocked',
}

export type ConnectionRecord = {
  pc: RTCPeerConnection
  createdAt: number
  connectedAt: number | null
  iceState: IceState
  gathered: Set<CandidateType>
}

const records = new Set<ConnectionRecord>()
const byPc = new WeakMap<RTCPeerConnection, ConnectionRecord>()
const listeners = new Set<() => void>()

const notify = () => listeners.forEach((fn) => fn())

export const onConnectionRegistryChange = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const getConnectionRecords = (): ConnectionRecord[] => [...records]
export const getConnectionRecord = (pc: RTCPeerConnection | null | undefined) => (pc ? byPc.get(pc) : undefined)

export const clearConnectionRegistry = () => {
  records.clear()
  notify()
}

const candidateTypeOf = (candidate: string): CandidateType | null => {
  const m = candidate.match(/ typ (host|srflx|prflx|relay)/)
  return (m?.[1] as CandidateType | undefined) ?? null
}

/** RTCPeerConnection subclass passed as Trystero's `rtcPolyfill`. */
export class InstrumentedPeerConnection extends RTCPeerConnection {
  constructor(config?: RTCConfiguration) {
    // Metered TURN credentials fetched after joining still reach every new connection.
    super(withLateIce(config))
    const record: ConnectionRecord = {
      pc: this,
      createdAt: performance.now(),
      connectedAt: null,
      iceState: this.iceConnectionState,
      gathered: new Set(),
    }
    records.add(record)
    byPc.set(this, record)

    this.addEventListener('iceconnectionstatechange', () => {
      record.iceState = this.iceConnectionState
      if ((record.iceState === 'connected' || record.iceState === 'completed') && record.connectedAt == null) {
        record.connectedAt = performance.now()
      }
      notify()
    })
    this.addEventListener('icecandidate', (ev) => {
      const type = ev.candidate?.candidate ? candidateTypeOf(ev.candidate.candidate) : null
      if (type) {
        record.gathered.add(type)
        notify()
      }
    })
    this.addEventListener('connectionstatechange', () => {
      if (this.connectionState === 'closed') {
        records.delete(record)
        notify()
      }
    })
    notify()
  }

  override close() {
    const record = byPc.get(this)
    if (record) records.delete(record)
    super.close()
    notify()
  }
}

export type PathStats = {
  path: PathKind
  localType: CandidateType | null
  remoteType: CandidateType | null
  rttMs: number | null
  protocol: string | null
  /** The live path runs over IPv6 (no NAT in the way). */
  ipv6: boolean | null
}

type StatsRecord = Record<string, unknown> & { id: string; type: string }

/** Reads the selected candidate pair and classifies the active path. */
export const readPathStats = async (pc: RTCPeerConnection): Promise<PathStats> => {
  const empty: PathStats = { path: 'pending', localType: null, remoteType: null, rttMs: null, protocol: null, ipv6: null }
  let report: RTCStatsReport
  try {
    report = await pc.getStats()
  } catch {
    return empty
  }
  const all = new Map<string, StatsRecord>()
  report.forEach((s: StatsRecord) => all.set(s.id, s))

  let pair: StatsRecord | undefined
  for (const s of all.values()) {
    if (s.type === 'transport' && typeof s.selectedCandidatePairId === 'string') {
      pair = all.get(s.selectedCandidatePairId)
      if (pair) break
    }
  }
  if (!pair) {
    for (const s of all.values()) {
      if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) {
        pair = s
        break
      }
    }
  }
  if (!pair) return empty

  const local = all.get(String(pair.localCandidateId))
  const remote = all.get(String(pair.remoteCandidateId))
  const localType = (local?.candidateType as CandidateType | undefined) ?? null
  const remoteType = (remote?.candidateType as CandidateType | undefined) ?? null
  const rtt = typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : null

  let path: PathKind = 'direct-stun'
  if (localType === 'relay' || remoteType === 'relay') path = 'relayed'
  else if (localType === 'host' && remoteType === 'host') path = 'direct-lan'

  return {
    path,
    localType,
    remoteType,
    rttMs: rtt,
    protocol: typeof local?.protocol === 'string' ? local.protocol : null,
    ipv6: (() => {
      const addr = [remote?.address, remote?.ip, local?.address, local?.ip].find((a) => typeof a === 'string' && !a.endsWith('.local'))
      return typeof addr === 'string' ? addr.includes(':') : null
    })(),
  }
}
