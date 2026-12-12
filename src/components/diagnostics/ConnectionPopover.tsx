import { Activity, AlertTriangle, Network, Radio, Route, Timer, Users, Wifi } from 'lucide-react'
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
      <button className={`pill hover:bg-white/10 ${summary.tone}`} onClick={() => setOpen((v) => !v)} title="Connection diagnostics">
        <span className={`h-2 w-2 rounded-full ${summary.dot}`} />
        <span className="hidden sm:inline">{summary.text}</span>
        <Activity className="h-3.5 w-3.5 sm:hidden" />
      </button>

      {open && (
        <div className="glass absolute top-full right-0 z-[70] mt-2 w-[min(92vw,360px)] rounded-2xl p-4 text-xs shadow-2xl animate-fade-in">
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
                      </span>
                    )}
                    {p.diag.rttMs != null && <span>RTT {p.diag.rttMs}ms</span>}
                    {p.diag.connectMs != null && <span>ICE {(p.diag.connectMs / 1000).toFixed(1)}s</span>}
                  </div>
                </div>
              )
            })}
          </div>

          {d.natBlocked && (
            <div className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-rose-100">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" /> Active path: {PATH_LABEL['nat-blocked']}
              </p>
              {d.customIce !== 'turn' && (
                <button className="mt-1.5 text-[11px] text-rose-100 underline" onClick={openSettings}>
                  Add your own TURN relay in Settings → Advanced Network
                </button>
              )}
            </div>
          )}
          {d.issues.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {d.issues.slice(0, 4).map((i) => (
                <li key={`${i.code}${i.peerId ?? ''}${i.at}`} className="rounded-lg bg-amber-400/10 p-2 text-[11px] leading-snug text-amber-100/90">
                  {i.message}
                </li>
              ))}
            </ul>
          )}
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
