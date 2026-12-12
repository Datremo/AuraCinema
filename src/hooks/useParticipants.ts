import { useRoomContext } from './useRoomContext'

export type Participant = {
  id: string
  name: string
  stream: MediaStream | null
  version: number
  camOn: boolean
  micMuted: boolean
  isLocal: boolean
  /** Remote peers only: round-trip time and whether the link is (re)connecting. */
  rttMs?: number | null
  reconnecting?: boolean
}

export const useParticipants = (): Participant[] => {
  const { snap } = useRoomContext()
  const { local, displayName, peers } = snap
  return [
    {
      id: 'local',
      name: displayName,
      stream: local.stream,
      version: local.version,
      camOn: local.camEnabled,
      micMuted: local.micMuted,
      isLocal: true,
    },
    ...Object.values(peers).map((p) => ({
      id: p.peerId,
      name: p.presence?.displayName ?? 'Connecting…',
      stream: p.stream,
      version: p.streamVersion,
      camOn: p.presence?.camEnabled ?? true,
      micMuted: p.presence?.micMuted ?? false,
      isLocal: false,
      rttMs: p.diag.rttMs,
      reconnecting: p.diag.iceState === 'disconnected' || p.diag.iceState === 'checking' || !p.presence,
    })),
  ]
}
