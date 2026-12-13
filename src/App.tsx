import { useCallback, useEffect, useState } from 'react'
import LandingPage from './components/landing/LandingPage'
import type { StartRoomRequest } from './hooks/useRoomEntry'
import RoomView from './components/RoomView'
import { ensureP2pServiceWorker } from './lib/media/bufferedP2pStream'
import { parseHash, setHashCredentials, type RoomCredentials } from './lib/p2p/invite'
import { ROOM_FULL_NOTICE, type RoomInit } from './lib/p2p/room'
import { prefetchMeteredIce } from './lib/storage/networkSettings'
import { getDeviceId } from './lib/storage/prefs'
import { forgetSeat, recallSeat } from './lib/p2p/seat'

type Phase = { name: 'lobby'; invite: RoomCredentials | null; notice: string | null } | { name: 'room'; init: RoomInit }

export default function App() {
  const [phase, setPhase] = useState<Phase>(() => {
    const invite = parseHash(window.location.hash)
    // Refreshed (or crashed) mid-movie: straight back to the same seat.
    // Closed the app mid-movie and opened it again (even without the invite link): same seat.
    const seat = recallSeat(invite)
    if (seat) {
      setHashCredentials(seat.creds)
      return {
        name: 'room',
        init: {
          creds: seat.creds,
          displayName: seat.name,
          deviceId: getDeviceId(),
          stream: new MediaStream(),
          micMuted: true,
          camEnabled: false,
          videoError: null,
          audioError: null,
          rejoined: true,
        },
      }
    }
    return { name: 'lobby', invite, notice: null }
  })

  // Warm-ups that make joining feel instant: the Buffered P2P range server (Service
  // Worker) and the user's Metered TURN credentials, if they set them up.
  useEffect(() => {
    void ensureP2pServiceWorker()
    void prefetchMeteredIce()
  }, [])

  useEffect(() => {
    const onHash = () =>
      setPhase((p) => (p.name === 'lobby' ? { ...p, invite: parseHash(window.location.hash) } : p))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const start = useCallback((req: StartRoomRequest) => {
    setHashCredentials(req.creds)
    setPhase({
      name: 'room',
      init: {
        creds: req.creds,
        displayName: req.displayName,
        deviceId: getDeviceId(),
        stream: req.stream,
        micMuted: req.micMuted,
        camEnabled: req.camEnabled,
        videoError: req.videoError,
        audioError: req.audioError,
        pendingResume: req.pendingResume,
      },
    })
  }, [])

  const exit = useCallback((notice: string | null) => {
    forgetSeat()
    setPhase((p) => {
      // A full theatre keeps the invitation open, so the guest can try again later.
      const retry = notice === ROOM_FULL_NOTICE && p.name === 'room' ? p.init.creds : null
      setHashCredentials(retry)
      return { name: 'lobby', invite: retry, notice }
    })
  }, [])

  if (phase.name === 'room') return <RoomView key={phase.init.creds.roomId} init={phase.init} onExit={exit} />
  return <LandingPage invite={phase.invite} notice={phase.notice} onStart={start} />
}
