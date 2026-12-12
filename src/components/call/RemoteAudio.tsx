import { useEffect, useRef } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'

/**
 * Always-mounted voice sinks — one hidden <audio> per peer, driven by the
 * Voice Call Volume slider. (Phase 2's auto-ducker will watch these streams.)
 */
export default function RemoteAudio() {
  const { snap, voiceVolume } = useRoomContext()
  return (
    <div className="hidden" aria-hidden>
      {Object.values(snap.peers).map((p) =>
        p.stream && p.stream.getAudioTracks().length > 0 ? (
          <PeerAudio key={p.peerId} stream={p.stream} version={p.streamVersion} volume={voiceVolume} />
        ) : null,
      )}
    </div>
  )
}

function PeerAudio({ stream, version, volume }: { stream: MediaStream; version: number; volume: number }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream
    void el.play().catch(() => {})
  }, [stream, version])
  useEffect(() => {
    if (ref.current) ref.current.volume = volume
  }, [volume])
  return <audio ref={ref} autoPlay />
}
