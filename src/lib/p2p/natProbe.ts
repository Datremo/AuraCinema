/**
 * One-off look at this device's network, so a failed connection can say *why*.
 *
 * We ask two different public STUN servers what our public address is:
 *  - same public port from both  → "open" NAT: direct peer-to-peer works with most networks.
 *  - different ports              → "strict" (symmetric) NAT: each destination gets a new
 *    port, so hole-punching fails against most other NATs. Typical of phone hotspots and
 *    mobile data behind carrier-grade NAT. Only a TURN relay (or IPv6) gets through.
 *  - a public IPv6 address        → direct paths usually work regardless of the IPv4 NAT.
 *  - no answer at all             → UDP is blocked (some office / hotel networks).
 *
 * Runs entirely in the browser against the same public STUN servers the app already uses.
 */
export type NatKind = 'open' | 'strict' | 'udp-blocked' | 'unknown'
export type NetworkProbe = { nat: NatKind; ipv6: boolean }

const PROBE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }]

let cached: Promise<NetworkProbe> | null = null

export const probeNetwork = (): Promise<NetworkProbe> => (cached ??= runProbe())

async function runProbe(timeoutMs = 4000): Promise<NetworkProbe> {
  let pc: RTCPeerConnection
  try {
    pc = new RTCPeerConnection({ iceServers: PROBE_SERVERS, iceCandidatePoolSize: 0 })
  } catch {
    return { nat: 'unknown', ipv6: false }
  }
  const srflx: Array<{ ip: string; port: number }> = []
  try {
    pc.createDataChannel('probe')
    const done = new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs)
      pc.addEventListener('icecandidate', (e) => {
        if (!e.candidate) {
          clearTimeout(t)
          resolve()
          return
        }
        const m = e.candidate.candidate.match(/ udp \d+ (\S+) (\d+) typ srflx/i)
        if (m) srflx.push({ ip: m[1], port: Number(m[2]) })
      })
    })
    await pc.setLocalDescription(await pc.createOffer())
    await done
  } catch {
    /* fall through with what we have */
  } finally {
    pc.close()
  }
  return classify(srflx)
}

export function classify(srflx: Array<{ ip: string; port: number }>): NetworkProbe {
  const v6 = srflx.filter((c) => c.ip.includes(':'))
  const v4 = srflx.filter((c) => !c.ip.includes(':'))
  const ipv6 = v6.length > 0
  if (!v4.length) return { nat: ipv6 ? 'unknown' : 'udp-blocked', ipv6 }
  // Same public IP, more than one public port → the NAT maps per destination (symmetric).
  const byIp = new Map<string, Set<number>>()
  for (const c of v4) byIp.set(c.ip, (byIp.get(c.ip) ?? new Set()).add(c.port))
  const strict = [...byIp.values()].some((ports) => ports.size > 1)
  if (strict) return { nat: 'strict', ipv6 }
  // One mapping seen by both servers (Chrome merges identical candidates) → endpoint-independent.
  return { nat: 'open', ipv6 }
}

export const NAT_LABEL: Record<NatKind, string> = {
  open: 'Open NAT',
  strict: 'Strict NAT',
  'udp-blocked': 'UDP blocked',
  unknown: 'Checking…',
}
