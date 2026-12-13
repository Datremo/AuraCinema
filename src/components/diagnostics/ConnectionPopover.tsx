import { Activity, AlertTriangle, Globe, Network, Radio, Route, Timer, Users, Wifi } from 'lucide-react'
import { NAT_LABEL, type NetworkProbe } from '../../lib/p2p/natProbe'
import { useEffect, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { PATH_LABEL, type PathKind } from '../../lib/p2p/webrtcStats'

const pathTone: Record<PathKind, string> = {
  pending: 'text-slate-400',
  'direct-lan': 'text-emerald-300',
  'direct-stun': 'text-emerald-300',
  relayed: 'text-sky-300',
  'nat-blocked': 'text-rose-300',
}

/** Status pill + drawer: relay readiness, peer discovery, active path, connect time, issues. */
export default function ConnectionPopover() {
  const { snap, openSettings } = useRoomContext()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { diagnostics: d, peers, fingerprint } = snap
  const peerList = Object.values(peers)
  const openRelays = d.relays.filter((r) => r.state === 'open').length

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  const summary: { tone: string; dot: string; text: string } = d.natBlocked
    ? { tone: 'text-rose-200', dot: 'bg-rose-400', text: 'NAT blocked' }
    : peerList.length > 0
      ? { tone: 'text-emerald-200', dot: 'bg-emerald-400', text: `${peerList.length + 1} connected` }
      : d.discovery === 'handshaking'
        ? { tone: 'text-amber-200', dot: 'bg-amber-400 animate-pulse', text: 'Handshaking…' }
        : openRelays === 0
          ? { tone: 'text-slate-300', dot: 'bg-slate-400 animate-pulse', text: 'Reaching relays…' }
          : { tone: 'text-slate-300', dot: 'bg-cyan-400 animate-pulse', text: 'Waiting for friends' }

  return (
    <div className="relative" ref={ref}>
      <button
        className={`pill min-h-10 min-w-10 justify-center hover:bg-white/10 sm:min-h-0 sm:min-w-0 ${summary.tone}`}
        onClick={() => setOpen((v) => !v)}
        title="Connection diagnostics"
        aria-label={`Connection: ${summary.text}`}
      >
        <span className={`h-2 w-2 rounded-full ${summary.dot}`} />
        <span className="hidden sm:inline">{summary.text}</span>
        <Activity className="h-3.5 w-3.5 sm:hidden" />
      </button>

      {open && (
        <div className="glass absolute top-full right-0 z-[70] mt-2 w-[min(92vw,360px)] origin-top-right rounded-2xl p-4 text-xs shadow-2xl animate-pop-in">
          <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <Activity className="h-4 w-4 text-cyan-300" /> Connection diagnostics
          </h4>

          <Row icon={<Radio className="h-3.5 w-3.5" />} label="Signaling relays">
            <span className={openRelays > 0 ? 'text-emerald-300' : 'text-amber-300'}>
              {openRelays}/{d.relays.length || '—'} ready
            </span>
          </Row>
          <Row icon={<Users className="h-3.5 w-3.5" />} label="Peer discovery">
            {d.discovery === 'connected'
              ? `${peerList.length} peer${peerList.length === 1 ? '' : 's'} connected`
              : d.discovery === 'handshaking'
                ? `Handshaking with ${d.handshaking}…`
                : 'Searching (share the invite link)'}
          </Row>
          <Row icon={<Timer className="h-3.5 w-3.5" />} label="Connect time">
            {d.connectMs != null ? `${(d.connectMs / 1000).toFixed(1)}s` : '—'}
          </Row>
          <Row icon={<Wifi className="h-3.5 w-3.5" />} label="Room fingerprint">
            <span className="text-base tracking-widest">{fingerprint.join(' ') || '…'}</span>
          </Row>
          <Row icon={<Route className="h-3.5 w-3.5" />} label="Active path">
            {(() => {
              const paths = peerList.map((p) => p.diag.path)
              if (!paths.length) return <span className="text-slate-400">—</span>
              if (paths.includes('relayed')) return <span className="text-amber-200">TURN Relay Active</span>
              if (paths.includes('nat-blocked')) return <span className="text-rose-300">{PATH_LABEL['nat-blocked']}</span>
              if (paths.every((p) => p === 'direct-lan')) return <span className="text-emerald-300">Direct LAN</span>
              if (paths.some((p) => p === 'direct-stun' || p === 'direct-lan')) return <span className="text-emerald-300">Direct P2P</span>
              return <span className="text-slate-400">{PATH_LABEL.pending}</span>
            })()}
          </Row>
          <Row icon={<Globe className="h-3.5 w-3.5" />} label="This device’s network">
            {d.network ? (
              <span className={d.network.nat === 'open' || d.network.ipv6 ? 'text-emerald-300' : d.network.nat === 'unknown' ? 'text-slate-300' : 'text-amber-200'}>
                {d.network.nat === 'unknown' ? 'Unclear' : NAT_LABEL[d.network.nat]} · {d.network.ipv6 ? 'IPv6 ✓' : 'no IPv6'}
              </span>
            ) : (
              <span className="text-slate-400">Checking…</span>
            )}
          </Row>
          <Row icon={<Network className="h-3.5 w-3.5" />} label="ICE servers">
            {d.customIce === 'turn' ? (
              <span className="text-emerald-300">TURN relay ready</span>
            ) : d.customIce === 'stun' ? (
              <span className="text-sky-300">Default + custom STUN</span>
            ) : (
              <button className="text-slate-300 underline decoration-white/20 hover:text-cyan-200" onClick={openSettings}>
                Default STUN only
              </button>
            )}
          </Row>

          <div className="mt-3 space-y-2">
            {peerList.map((p) => {
              const path: PathKind = p.diag.path
              return (
                <div key={p.peerId} className="rounded-xl border border-white/5 bg-black/20 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-100">{p.presence?.displayName ?? p.peerId.slice(0, 6)}</span>
                    <span className={`flex items-center gap-1 ${pathTone[path]}`}>
                      <Route className="h-3 w-3" /> {PATH_LABEL[path]}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                    <span>ICE: {p.diag.iceState}</span>
                    {p.diag.localType && (
                      <span>
                        {p.diag.localType} ↔ {p.diag.remoteType}
                        {p.diag.protocol ? ` · ${p.diag.protocol}` : ''}
                        {p.diag.ipv6 != null ? ` · ${p.diag.ipv6 ? 'IPv6' : 'IPv4'}` : ''}
                      </span>
                    )}
                    {p.diag.rttMs != null && <span>RTT {p.diag.rttMs}ms</span>}
                    {p.diag.connectMs != null && <span>ICE {(p.diag.connectMs / 1000).toFixed(1)}s</span>}
                  </div>
                </div>
              )
            })}
          </div>

          {d.natBlocked && <NatHelp network={d.network} hasTurn={d.customIce === 'turn'} openSettings={openSettings} />}
          {(() => {
            // The same failure arrives once per retry — show each distinct message once.
            const seen = new Set<string>()
            const shown = d.issues.filter((i) => {
              if (d.natBlocked && i.code === 'peer-connect-failed') return false
              if (seen.has(i.message)) return false
              seen.add(i.message)
              return true
            })
            return shown.length > 0 ? (
              <ul className="mt-3 space-y-1.5">
                {shown.slice(0, 3).map((i) => (
                  <li key={`${i.code}${i.peerId ?? ''}${i.at}`} className="rounded-lg bg-amber-400/10 p-2 text-[11px] leading-snug text-amber-100/90">
                    {i.message}
                  </li>
                ))}
              </ul>
            ) : null
          })()}
          <p className="mt-3 text-[10px] leading-snug text-slate-500">
            Signaling is AES-GCM encrypted with your room key before reaching public Nostr relays. Media and data flow
            peer-to-peer over DTLS-SRTP. Slow mobile handshakes are never interrupted by rejoin watchdogs.
          </p>
        </div>
      )}
    </div>
  )
}

function Row({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/5 py-1.5">
      <span className="flex items-center gap-2 text-slate-400">
        {icon} {label}
      </span>
      <span className="text-right text-slate-200">{children}</span>
    </div>
  )
}

/** Why the direct path failed, from this device's own network probe, and what fixes it. */
function NatHelp({ network, hasTurn, openSettings }: { network: NetworkProbe | null; hasTurn: boolean; openSettings: () => void }) {
  const why = !network
    ? 'The two networks could not open a direct path to each other.'
    : network.nat === 'udp-blocked'
      ? 'This network blocks the UDP traffic video calls use (common on office, school and guest Wi-Fi).'
      : network.nat === 'strict' && !network.ipv6
        ? 'This device is behind a strict NAT with no IPv6 — typical of a laptop on a phone hotspot or mobile data behind carrier NAT. It can’t open a direct path to most Wi-Fi / office networks.'
        : network.nat === 'strict'
          ? 'This device is behind a strict NAT. It has IPv6, but the other side doesn’t, so the IPv4 path was the only option — and it can’t be punched through.'
          : 'This device’s network looks fine, so the other side is probably behind a strict NAT (phone hotspot, mobile data or a locked-down office network).'
  return (
    <div className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-rose-50">
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="h-3.5 w-3.5" /> Couldn’t connect directly
      </p>
      <p className="mt-1 text-[11px] leading-snug text-rose-100/90">
        Encrypted invites were exchanged fine — the networks just can’t reach each other. {why}
      </p>
      <p className="mt-2 text-[11px] font-semibold text-rose-50">What works:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-snug text-rose-100/90">
        <li>Join from a different network — normal Wi-Fi, or the phone itself on mobile data (phones often get IPv6, laptops on a hotspot don’t).</li>
        {hasTurn ? (
          <li>Your TURN relay is set up but didn’t get through — run “Test” in Settings → Advanced Network to check its credentials.</li>
        ) : (
          <li>
            Add a free relay (Metered, 20 GB/month, ~2 min). <strong>Only one of the two devices needs it</strong> — set it up on whichever is easier, e.g. the
            office PC, and every network can reach it.
          </li>
        )}
      </ul>
      {!hasTurn && (
        <button className="mt-2.5 w-full rounded-lg bg-rose-400/20 px-3 py-1.5 text-[12px] font-semibold text-rose-50 hover:bg-rose-400/30" onClick={openSettings}>
          Set up a free relay
        </button>
      )}
    </div>
  )
}
