import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AppConfig } from '../../config/appConfig'
import { useMediaQuery as useMedia } from '../../hooks/useMediaQuery'
import { loadMood } from '../../lib/cinema/atmosphere'
import { toInviteCode } from '../../lib/p2p/invite'
import { buildTicketLink, recallInviteMeta } from '../../lib/p2p/inviteMeta'
import { useRoomContext } from '../../hooks/useRoomContext'
import CinemaTicket, { type TicketDetails } from './CinemaTicket'
import InvitationActions from './InvitationActions'
import FitToScreen from '../ui/FitToScreen'

/** In-room invitation: the same live ticket, with the current seat count. */
export default function RoomTicketModal({ online, onClose }: { online: number; onClose: () => void }) {
  const { snap } = useRoomContext()
  const horizontal = useMedia('(min-width: 900px) and (min-height: 560px)')
  const qrRef = useRef<HTMLCanvasElement>(null)
  const creds = { roomId: snap.roomId, passcode: snap.passcode }
  const recalled = recallInviteMeta(snap.roomId)
  // The original host's name travels with the ticket; a guest re-sharing keeps it.
  const meta = { theatre: recalled.theatre, host: recalled.host ?? snap.displayName, mood: recalled.mood ?? loadMood().id }
  const details: TicketDetails = {
    headline: 'You’re Invited to a Private Theatre',
    theatre: meta.theatre ?? 'Private Theatre',
    tagline: 'Join us and watch together in real time.',
    host: meta.host,
    seats: `${online} / ${AppConfig.maxUsers}`,
    access: 'Private',
    moodId: meta.mood,
    link: buildTicketLink(creds, meta),
    code: toInviteCode(creds),
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-y-auto overscroll-contain" role="dialog" aria-modal="true" aria-label="Invitation ticket">
      <div className="fixed inset-0 bg-[#07050a]/80 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="pointer-events-none fixed inset-x-0 top-0 h-[60vh] bg-[radial-gradient(ellipse_45%_60%_at_50%_0%,rgb(255_196_110/0.25),transparent_70%)]" />
      <button
        className="cine-focus fixed top-[max(0.75rem,env(safe-area-inset-top))] right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/50 text-cream/85 hover:bg-white/10 sm:right-5"
        onClick={onClose}
        aria-label="Close invitation"
      >
        <X className="h-5 w-5" />
      </button>
      <div className="safe-px pointer-events-none relative flex min-h-full items-center justify-center pt-[calc(env(safe-area-inset-top)+4rem)] pb-8 sm:p-10">
        <div className={`pointer-events-auto w-full animate-fade-in ${horizontal ? 'max-w-[66rem]' : 'max-w-[26rem]'}`}>
          {/* One frame on desktop; on phones it shrinks a little, then scrolls. */}
          <FitToScreen availableHeight={() => window.innerHeight - (horizontal ? 80 : 84)} minScale={horizontal ? 0.55 : 0.8}>
            <CinemaTicket {...details} orientation={horizontal ? 'horizontal' : 'vertical'} qrRef={qrRef} />
            <div className="mt-5">
              <InvitationActions details={details} qrRef={qrRef} />
            </div>
            <p className="mt-4 text-center text-[12px] leading-relaxed text-cream/60">
              Valid while this theatre is open · fingerprint{' '}
              <span className="text-base tracking-widest text-cream">{snap.fingerprint.join(' ')}</span> — friends should see the same. The key lives
              only in the link’s #fragment, never on a server.
            </p>
          </FitToScreen>
        </div>
      </div>
    </div>,
    document.body,
  )
}
