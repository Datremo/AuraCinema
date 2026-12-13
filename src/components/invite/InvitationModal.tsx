import gsap from 'gsap'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Link2Off,
  Loader2,
  Mic,
  MicOff,
  Play,
  RotateCw,
  Users,
  Video,
  VideoOff,
  WifiOff,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AppConfig } from '../../config/appConfig'
import type { RoomEntry } from '../../hooks/useRoomEntry'
import { play } from '../../lib/cinema/sound'
import { computeFingerprint } from '../../lib/p2p/fingerprint'
import { toInviteCode, type RoomCredentials } from '../../lib/p2p/invite'
import { buildTicketLink, parseInviteMeta, recallInviteMeta, rememberInviteMeta } from '../../lib/p2p/inviteMeta'
import { isRoomOpenElsewhere } from '../../lib/p2p/openRooms'
import { copyText } from '../../lib/util'
import CinemaEmblem from '../landing/CinemaEmblem'
import FitToScreen from '../ui/FitToScreen'
import CinemaTicket, { type TicketDetails } from './CinemaTicket'

type Props = {
  /** Credentials parsed from the link's #fragment (null when the link is broken). */
  invite: RoomCredentials | null
  /** Why the last attempt ended, e.g. the theatre was full. */
  fullNotice: boolean
  entry: RoomEntry
  desktop: boolean
  onClose: () => void
  /** Broken link → let the guest paste a fresh one. */
  onPasteInstead: () => void
}

type State = 'validating' | 'ready' | 'invalid' | 'full' | 'offline' | 'inside'

/** Shape check: the same alphabet and lengths the app generates (lib/util randomToken). */
const wellFormed = (c: RoomCredentials | null): c is RoomCredentials =>
  !!c && /^[a-z0-9]{4,32}$/i.test(c.roomId) && /^[a-z0-9]{6,64}$/i.test(c.passcode)

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The recipient's side of an invite link: the theatre dims, a golden ticket rises,
 * and nothing joins until the guest presses Join Theatre. Room details appear only
 * after the link has been checked.
 */
export default function InvitationModal({ invite, fullNotice, entry, desktop, onClose, onPasteInstead }: Props) {
  const [fingerprint, setFingerprint] = useState<string[] | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [ignoreInside, setIgnoreInside] = useState(false)
  const [dismissedFull, setDismissedFull] = useState(false)
  const [copied, setCopied] = useState(false)
  const qrRef = useRef<HTMLCanvasElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const valid = wellFormed(invite)

  // Validation: well-formed credentials, then the fingerprint derived from them.
  useEffect(() => {
    if (!valid) return
    let alive = true
    void computeFingerprint(invite.roomId, invite.passcode).then((f) => alive && setFingerprint(f))
    return () => {
      alive = false
    }
  }, [valid, invite?.roomId, invite?.passcode])

  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const inside = valid && !ignoreInside && isRoomOpenElsewhere(invite.roomId)
  const state: State = !valid
    ? 'invalid'
    : !fingerprint
      ? 'validating'
      : fullNotice && !dismissedFull
        ? 'full'
        : !online
          ? 'offline'
          : inside
            ? 'inside'
            : 'ready'

  const close = useCallback(() => {
    if (!entry.busy) onClose()
  }, [entry.busy, onClose])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  // Cinematic reveal: the room dims, the ticket fades and scales in, the light blooms.
  useLayoutEffect(() => {
    const el = root.current
    if (!el || reduced()) return
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } })
      tl.from('[data-dim]', { opacity: 0, duration: 0.7, ease: 'power1.out' })
        .from('[data-light]', { opacity: 0, duration: 1.2 }, 0.2)
        .from('[data-ticket]', { opacity: 0, scale: 0.9, y: 28, duration: 0.95 }, 0.35)
        .from('[data-after]', { opacity: 0, y: 10, duration: 0.5, stagger: 0.08 }, 0.95)
    }, el)
    return () => ctx.revert()
  }, [state === 'validating']) // eslint-disable-line react-hooks/exhaustive-deps

  // Move focus into the dialog for keyboard and screen-reader users.
  useEffect(() => {
    if (state !== 'validating') root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
  }, [state])

  const meta = valid ? { ...recallInviteMeta(invite.roomId), ...stripEmpty(parseInviteMeta(window.location.hash)) } : {}
  const host = meta.host ?? 'A friend'
  const details: TicketDetails | null = valid
    ? {
        headline: 'You’re Invited to a Private Theatre',
        theatre: meta.theatre ?? 'Private Theatre',
        tagline: `Join ${host} and watch together in real time.`,
        host,
        seats: `Up to ${AppConfig.maxUsers}`,
        access: 'Private',
        moodId: meta.mood ?? 'evening',
        link: buildTicketLink(invite, meta),
        code: toInviteCode(invite),
      }
    : null

  const join = () => {
    // Re-check right before connecting: link shape, network, and a second tab.
    if (!wellFormed(invite) || !navigator.onLine) {
      setOnline(navigator.onLine)
      return
    }
    if (!ignoreInside && isRoomOpenElsewhere(invite.roomId)) return
    setDismissedFull(true)
    rememberInviteMeta(invite.roomId, meta)
    play('join')
    void entry.go(invite)
  }

  const copyLink = async () => {
    if (details && (await copyText(details.link))) {
      setCopied(true)
      play('tap')
      setTimeout(() => setCopied(false), 1800)
    }
  }

  const joinButton = (
    <button
      data-autofocus
      className="btn-gold cine-focus ticket-join w-full px-8 py-3.5 text-base sm:w-auto"
      onClick={join}
      disabled={entry.busy}
      aria-describedby="invite-join-status"
      data-haptic="success"
    >
      {entry.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5 fill-current" />}
      {entry.busy ? 'Connecting…' : 'Join Theatre'}
    </button>
  )

  return (
    <div
      ref={root}
      className="fixed inset-0 z-[90] overflow-y-auto overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label="Theatre invitation"
    >
      {/* Dimmed theatre + golden spotlight + a few drifting motes */}
      <div data-dim className="fixed inset-0 bg-[#07050a]/80 backdrop-blur-sm" onClick={close} />
      <div
        data-light
        className="pointer-events-none fixed inset-x-0 top-0 h-[70vh] bg-[radial-gradient(ellipse_45%_60%_at_50%_0%,rgb(255_196_110/0.30),transparent_70%)]"
      />
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {MOTES.map((m, i) => (
          <span
            key={i}
            className="dust"
            style={{ left: m[0], top: m[1], ['--dur' as string]: `${m[2]}s`, ['--delay' as string]: `${m[3]}s`, ['--dx' as string]: `${m[4]}px` }}
          />
        ))}
      </div>

      <div className="safe-px relative flex min-h-full flex-col items-center justify-center pt-[calc(env(safe-area-inset-top)+4rem)] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-8">
        <button
          className="cine-focus fixed top-[max(0.75rem,env(safe-area-inset-top))] right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/50 text-cream/85 backdrop-blur hover:bg-white/10 sm:right-5"
          onClick={close}
          disabled={entry.busy}
          aria-label="Close invitation"
        >
          <X className="h-5 w-5" />
        </button>

        {state === 'validating' && (
          <div className="flex flex-col items-center gap-3 py-24 text-cream/80" role="status">
            <CinemaEmblem size={52} />
            <p className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-gold" /> Checking your invitation…
            </p>
          </div>
        )}

        {state === 'ready' && details && (
          <div className={`w-full ${desktop ? 'max-w-[68rem]' : 'max-w-[26rem]'}`}>
            <FitToScreen availableHeight={() => window.innerHeight - (desktop ? 72 : 88)} minScale={desktop ? 0.55 : 0.8}>
              <div data-ticket>
                <CinemaTicket
                  {...details}
                  orientation={desktop ? 'horizontal' : 'vertical'}
                  qrRef={qrRef}
                  actions={
                    <div className="flex flex-col items-center gap-2.5 sm:flex-row sm:justify-center">
                      {joinButton}
                      <button className="btn-outline-gold cine-focus w-full px-5 py-3 text-[15px] sm:w-auto" onClick={() => void copyLink()}>
                        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Link copied' : 'Copy Link'}
                      </button>
                    </div>
                  }
                />
              </div>

              <GuestSetup entry={entry} />

              <p
                id="invite-join-status"
                data-after
                className="mt-3 min-h-[2.5rem] text-center text-[12px] leading-relaxed text-cream/60"
                aria-live="polite"
              >
                {entry.busy ? (
                  'Allow camera & microphone if your browser asks — then the theatre opens and connects you to everyone inside.'
                ) : (
                  <>
                    Fingerprint <span className="text-base tracking-widest text-cream">{fingerprint?.join(' ')}</span> — your host should see the
                    same. Private and peer-to-peer; the key never leaves this link.
                  </>
                )}
              </p>
            </FitToScreen>
          </div>
        )}

        {state === 'invalid' && (
          <ErrorTicket
            icon={<Link2Off className="h-7 w-7" />}
            title="This invitation can’t be opened"
            text="The link is incomplete or was changed — part of its key is missing. Ask your host to send the full link again, or paste it below."
            primary={{ label: 'Paste an invite instead', onClick: onPasteInstead }}
            secondary={{ label: 'Go to AuraCinema', onClick: onClose }}
          />
        )}

        {state === 'full' && (
          <ErrorTicket
            icon={<Users className="h-7 w-7" />}
            title="This theatre is full"
            text={`All ${AppConfig.maxUsers} seats are taken right now. Your invitation still works — try again when someone steps out.`}
            primary={{ label: 'Try again', onClick: join, icon: <RotateCw className="h-4 w-4" />, busy: entry.busy }}
            secondary={{ label: 'Close', onClick: close }}
          />
        )}

        {state === 'offline' && (
          <ErrorTicket
            icon={<WifiOff className="h-7 w-7" />}
            title="You’re offline"
            text="Joining needs an internet connection to find the others. We’ll be ready the moment you’re back online."
            primary={{ label: 'Retry', onClick: () => setOnline(navigator.onLine), icon: <RotateCw className="h-4 w-4" /> }}
            secondary={{ label: 'Close', onClick: close }}
          />
        )}

        {state === 'inside' && (
          <ErrorTicket
            icon={<AlertTriangle className="h-7 w-7" />}
            title="You’re already in this theatre"
            text="Another tab in this browser has this theatre open. Switch to that tab, or join here as a second seat (your camera and mic may already be in use there)."
            primary={{ label: 'Join here anyway', onClick: () => setIgnoreInside(true), icon: <ArrowRight className="h-4 w-4" /> }}
            secondary={{ label: 'Close', onClick: close }}
          />
        )}
      </div>
    </div>
  )
}

const stripEmpty = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

/** [left, top, seconds, delay, drift] — sparse on purpose. */
const MOTES: Array<[string, string, number, number, number]> = [
  ['12%', '78%', 16, 0, 40],
  ['24%', '62%', 19, 3, -30],
  ['41%', '84%', 15, 6, 25],
  ['58%', '70%', 18, 1.5, -40],
  ['73%', '80%', 17, 4.5, 30],
  ['88%', '66%', 20, 2.5, -25],
]

/** Name + camera/mic choice, so the guest decides before anything is captured. */
function GuestSetup({ entry }: { entry: RoomEntry }) {
  return (
    <div data-after className="mx-auto mt-5 flex w-full max-w-xl flex-col gap-2 sm:flex-row sm:items-center">
      <label className="flex min-w-0 flex-1 items-center gap-3 rounded-full border border-gold/25 bg-black/45 px-4 py-2.5 focus-within:border-gold/60">
        <span className="shrink-0 text-[12px] text-cream/60">Your name</span>
        <input
          className="min-w-0 flex-1 bg-transparent text-[16px] text-cream outline-none placeholder:text-cream/35"
          value={entry.name}
          maxLength={32}
          onChange={(e) => entry.setName(e.target.value)}
          placeholder="How friends will see you"
          autoComplete="nickname"
        />
      </label>
      <div className="flex justify-center gap-2">
        <Toggle
          on={entry.camOn}
          onClick={() => void entry.toggleCam()}
          onIcon={<Video className="h-4 w-4" />}
          offIcon={<VideoOff className="h-4 w-4" />}
          label="Camera"
        />
        <Toggle
          on={entry.micOn}
          onClick={() => void entry.toggleMic()}
          onIcon={<Mic className="h-4 w-4" />}
          offIcon={<MicOff className="h-4 w-4" />}
          label="Mic"
        />
      </div>
    </div>
  )
}

function Toggle({ on, onClick, onIcon, offIcon, label }: { on: boolean; onClick: () => void; onIcon: ReactNode; offIcon: ReactNode; label: string }) {
  return (
    <button
      className={`cine-focus flex items-center gap-2 rounded-full border px-4 py-2.5 text-[13px] transition ${
        on ? 'border-gold/40 bg-gold/15 text-cream' : 'border-white/12 bg-black/45 text-cream/60'
      }`}
      onClick={onClick}
      aria-pressed={on}
      title={`${label} ${on ? 'on' : 'off'} when you join`}
    >
      {on ? onIcon : offIcon} {label} {on ? 'on' : 'off'}
    </button>
  )
}

type Action = { label: string; onClick: () => void; icon?: ReactNode; busy?: boolean }

/** Error/edge states share the ticket's material — never revealing room details. */
function ErrorTicket({
  icon,
  title,
  text,
  primary,
  secondary,
}: {
  icon: ReactNode
  title: string
  text: string
  primary: Action
  secondary: Action
}) {
  return (
    <div
      data-ticket
      role="alert"
      className="relative w-full max-w-md rounded-[22px] bg-[radial-gradient(ellipse_at_30%_10%,#5a1526,#2a0911_60%,#16060a)] px-7 py-9 text-center"
      style={{ filter: 'drop-shadow(0 0 0.7px #f4d283) drop-shadow(0 0 22px rgb(240 180 80 / 0.22))' }}
    >
      <div className="pointer-events-none absolute inset-[12px] rounded-[14px] border border-gold/35" />
      <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-gold/40 bg-black/30 text-gold-bright">
        {icon}
      </div>
      <h2 className="font-display relative mt-4 text-[2rem] leading-tight font-semibold text-cream">{title}</h2>
      <p className="relative mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-cream/75">{text}</p>
      <div className="relative mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
        <button data-autofocus className="btn-gold cine-focus px-6 py-3 text-[15px]" onClick={primary.onClick} disabled={primary.busy}>
          {primary.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : primary.icon} {primary.label}
        </button>
        <button className="btn-outline-gold cine-focus px-6 py-3 text-[15px]" onClick={secondary.onClick}>
          {secondary.label}
        </button>
      </div>
    </div>
  )
}
