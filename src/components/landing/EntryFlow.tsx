import {
  ArrowLeft,
  ArrowRight,
  Bookmark as BookmarkIcon,
  ChevronDown,
  CirclePlay,
  Clapperboard,
  Film,
  Link2,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Music2,
  Play,
  ScanLine,
  Trash2,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useBookmarks } from '../../hooks/useBookmarks'
import type { RoomEntry } from '../../hooks/useRoomEntry'
import { moodById, type MoodPrefs } from '../../lib/cinema/atmosphere'
import { play } from '../../lib/cinema/sound'
import { computeFingerprint } from '../../lib/p2p/fingerprint'
import { createRoomCredentials, parseInviteInput, toInviteCode, type RoomCredentials } from '../../lib/p2p/invite'
import { buildTicketLink, rememberInviteMeta } from '../../lib/p2p/inviteMeta'
import { AppConfig } from '../../config/appConfig'
import CinemaTicket, { type TicketDetails } from '../invite/CinemaTicket'
import InvitationActions from '../invite/InvitationActions'
import QrScanner from '../invite/QrScanner'
import FitToScreen from '../ui/FitToScreen'
import { removeBookmark, type Bookmark } from '../../lib/storage/bookmarks'
import { formatTime } from '../../lib/util'
import VideoTile from '../call/VideoTile'
import CinemaEmblem from './CinemaEmblem'
import MoodSelector from './MoodSelector'

export type EntryStep = 'choose' | 'create' | 'invite' | 'join'

type Props = {
  step: EntryStep
  setStep: (s: EntryStep | null) => void
  entry: RoomEntry
  /** Credentials from an invite link the visitor arrived with. */
  invite: RoomCredentials | null
  mood: MoodPrefs
  setMood: (m: MoodPrefs) => void
  /** Shown on the Create screen when a capability card opened it. */
  hint: string | null
  layout: 'desktop' | 'mobile'
}

const THEATRE_NAME_KEY = 'auracinema:theatreName'
const loadTheatreName = () => {
  try {
    return localStorage.getItem(THEATRE_NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

/**
 * Create Theatre / Join with Invite. A dialog over the theatre on desktop, a full-screen
 * journey on phones. Room creation and joining are the app's real P2P flow: credentials
 * are generated on this device and travel only inside the invite link's #fragment.
 */
export default function EntryFlow({ step, setStep, entry, invite, mood, setMood, hint, layout }: Props) {
  const [creds, setCreds] = useState<RoomCredentials | null>(null)
  const [theatreName, setTheatreName] = useState(loadTheatreName)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const desktop = layout === 'desktop'

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !entry.busy) setStep(null)
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [setStep, entry.busy])

  const back = () => {
    if (step === 'invite') return setStep('create')
    if ((step === 'create' || step === 'join') && !desktop) return setStep('choose')
    setStep(null)
  }

  const createTheatre = () => {
    try {
      localStorage.setItem(THEATRE_NAME_KEY, theatreName.trim())
    } catch {
      /* ignore */
    }
    setCreds(createRoomCredentials())
    play('success')
    setStep('invite')
  }

  const bg = step === 'join' ? '/assets/auracinema/mobile/theatre.webp' : '/assets/auracinema/mobile/ambient.webp'

  const body = (
    <div key={step ?? 'none'} className="animate-step-in">
      {step === 'choose' && <Choose setStep={setStep} headingRef={headingRef} />}
      {step === 'create' && (
        <Create
          headingRef={headingRef}
          entry={entry}
          theatreName={theatreName}
          setTheatreName={setTheatreName}
          mood={mood}
          setMood={setMood}
          hint={hint}
          onCreate={createTheatre}
        />
      )}
      {step === 'invite' && creds && (
        <Invite
          headingRef={headingRef}
          creds={creds}
          theatreName={theatreName}
          entry={entry}
          mood={mood}
          onRevoke={() => setCreds(createRoomCredentials())}
          desktop={desktop}
        />
      )}
      {step === 'join' && <Join headingRef={headingRef} entry={entry} invite={invite} />}
    </div>
  )

  if (desktop) {
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center p-6" role="dialog" aria-modal="true" aria-label="Enter AuraCinema">
        <div className="absolute inset-0 bg-[#07050a]/70 backdrop-blur-md animate-fade-in" onClick={() => !entry.busy && setStep(null)} />
        <div
          className={`cine-glass relative max-h-[min(94dvh,900px)] w-full ${step === 'invite' ? 'max-w-[64rem]' : 'max-w-[30rem]'} overflow-y-auto rounded-[28px] p-7 shadow-[0_40px_120px_-30px_rgb(0_0_0/0.9)] scrollbar-thin animate-fade-in`}
        >
          <div className="pointer-events-none absolute inset-x-10 -top-px h-px bg-[linear-gradient(90deg,transparent,rgb(244_210_131/0.7),transparent)]" />
          <div className="mb-5 flex items-center justify-between">
            {step === 'invite' ? (
              <button className="cine-focus -ml-2 flex items-center gap-1 rounded-full px-2 py-1 text-sm text-muted hover:text-cream" onClick={back}>
                <ArrowLeft className="h-4 w-4" /> Edit
              </button>
            ) : (
              <span className="flex items-center gap-2 text-sm text-muted">
                <CinemaEmblem size={20} /> AuraCinema
              </span>
            )}
            <button
              className="cine-focus rounded-full p-1.5 text-muted hover:bg-white/10 hover:text-cream"
              onClick={() => setStep(null)}
              disabled={entry.busy}
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {body}
        </div>
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col overflow-y-auto bg-cinema-black animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Enter AuraCinema"
    >
      <img src={bg} alt="" className="pointer-events-none fixed inset-0 h-full w-full object-cover opacity-55" />
      <div className="pointer-events-none fixed inset-0 bg-[linear-gradient(180deg,rgb(7_5_10/0.6),rgb(7_5_10/0.82)_45%,rgb(7_5_10/0.55))]" />
      <header className="safe-pt safe-px relative flex items-center justify-between pb-2">
        <button className="cine-focus -ml-2 rounded-full p-2 text-cream/85" onClick={back} disabled={entry.busy} aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="font-display flex items-center gap-2 text-xl text-cream">
          <CinemaEmblem size={24} /> AuraCinema
        </span>
        <button className="cine-focus -mr-2 rounded-full p-2 text-cream/85" onClick={() => setStep(null)} disabled={entry.busy} aria-label="Close">
          <X className="h-5 w-5" />
        </button>
      </header>
      <main className={`safe-px safe-pb relative mx-auto w-full ${step === 'invite' ? 'max-w-lg' : 'max-w-md'} flex-1 pt-4`}>{body}</main>
    </div>
  )
}

// ───────────── Screen 03 · Create or Join ─────────────

function Choose({ setStep, headingRef }: { setStep: (s: EntryStep) => void; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  return (
    <div>
      <h2 ref={headingRef} tabIndex={-1} className="font-display text-center text-[2.1rem] leading-tight font-semibold text-cream outline-none">
        Set Up Your Theatre
      </h2>
      <p className="mx-auto mt-2 max-w-xs text-center text-[15px] text-muted">Create a new theatre for your friends, or join one with an invite.</p>
      <div className="mt-8 space-y-4">
        <ChoiceCard
          icon={<Clapperboard className="h-9 w-9 text-gold-bright" />}
          title="Create Theatre"
          text="Start a private room and invite your people."
          gold
          onClick={() => {
            play('tap')
            setStep('create')
          }}
        />
        <ChoiceCard
          icon={<Users className="h-9 w-9 text-[#c99bff]" />}
          title="Join with Invite"
          text="Already have an invite? Paste the link or code."
          onClick={() => {
            play('tap')
            setStep('join')
          }}
        />
      </div>
    </div>
  )
}

function ChoiceCard({
  icon,
  title,
  text,
  gold,
  onClick,
}: {
  icon: React.ReactNode
  title: string
  text: string
  gold?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={`cine-focus flex w-full items-center gap-4 rounded-3xl border p-5 text-left backdrop-blur-md transition active:scale-[0.99] ${
        gold
          ? 'border-gold/70 bg-[linear-gradient(135deg,rgb(80_30_8/0.55),rgb(20_8_6/0.7))] shadow-[0_0_40px_-12px_rgb(245_180_80/0.55)]'
          : 'border-[#8f6bd6]/35 bg-[linear-gradient(135deg,rgb(40_20_60/0.5),rgb(14_8_20/0.7))]'
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold text-cream">{title}</span>
        <span className="mt-0.5 block text-sm leading-snug text-muted">{text}</span>
      </span>
      <ArrowRight className="h-5 w-5 shrink-0 text-cream/70" />
    </button>
  )
}

// ───────────── Screen 04A · Create ─────────────

function Create({
  headingRef,
  entry,
  theatreName,
  setTheatreName,
  mood,
  setMood,
  hint,
  onCreate,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  entry: RoomEntry
  theatreName: string
  setTheatreName: (v: string) => void
  mood: MoodPrefs
  setMood: (m: MoodPrefs) => void
  hint: string | null
  onCreate: () => void
}) {
  const [devicesOpen, setDevicesOpen] = useState(false)
  const bookmarks = useBookmarks()
  const resume = (b: Bookmark) =>
    void entry.go(createRoomCredentials(), { sourceType: b.sourceType, urlOrFileName: b.urlOrFileName, title: b.title, timeSec: b.timeSec })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onCreate()
      }}
    >
      <h2 ref={headingRef} tabIndex={-1} className="font-display text-center text-[2.1rem] leading-tight font-semibold text-cream outline-none">
        Create Your Theatre
      </h2>
      <p className="mx-auto mt-2 max-w-xs text-center text-[15px] text-muted">Give it a name, set the vibe, and invite your friends.</p>
      {hint && <p className="mt-3 rounded-2xl border border-gold/20 bg-gold/5 px-4 py-2.5 text-center text-sm text-cream/90">{hint}</p>}

      <div className="mt-6 space-y-3">
        <Field label="Theatre name" icon={<Clapperboard className="h-5 w-5 text-gold" />}>
          <input
            className="w-full bg-transparent text-[16px] text-cream outline-none placeholder:text-muted/50"
            value={theatreName}
            maxLength={40}
            onChange={(e) => setTheatreName(e.target.value)}
            placeholder="Movie Night"
            aria-describedby="theatre-name-note"
          />
        </Field>
        <p id="theatre-name-note" className="-mt-1 px-2 text-[11px] text-muted/70">
          Used in your invite message. Rooms aren't listed anywhere.
        </p>
        <Field label="Your name" icon={<Users className="h-5 w-5 text-gold" />}>
          <input
            className="w-full bg-transparent text-[16px] text-cream outline-none placeholder:text-muted/50"
            value={entry.name}
            maxLength={32}
            onChange={(e) => entry.setName(e.target.value)}
            placeholder="How friends will see you"
            autoComplete="nickname"
          />
        </Field>
        <div>
          <p className="mb-2 px-1 text-xs text-muted">
            Vibe / atmosphere · <span className="text-cream/90">{moodById(mood.id).label}</span>
          </p>
          <MoodSelector value={mood} onChange={setMood} variant="compact" />
        </div>
        <DevicePanel entry={entry} open={devicesOpen} setOpen={setDevicesOpen} />
      </div>

      <button type="submit" data-haptic="success" className="btn-gold cine-focus mt-6 w-full py-3.5 text-base" disabled={entry.busy}>
        Create Theatre <ArrowRight className="h-5 w-5" />
      </button>

      {bookmarks.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 flex items-center gap-2 text-xs font-medium text-muted">
            <BookmarkIcon className="h-3.5 w-3.5 text-gold" /> Continue where you left off
          </h3>
          <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1 scrollbar-thin">
            {bookmarks.map((b) => (
              <li key={b.id} className="flex items-center gap-3 rounded-2xl border border-white/5 bg-black/25 px-3 py-2">
                {b.sourceType === 'youtube' ? (
                  <CirclePlay className="h-4 w-4 shrink-0 text-rose-400" />
                ) : b.sourceType === 'music' ? (
                  <Music2 className="h-4 w-4 shrink-0 text-[#c99bff]" />
                ) : (
                  <Film className="h-4 w-4 shrink-0 text-gold" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-cream">{b.title}</p>
                  <p className="text-[11px] text-muted/70">
                    at {formatTime(b.timeSec)}
                    {b.durationSec ? ` / ${formatTime(b.durationSec)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className="cine-focus pill border-gold/30 text-cream hover:bg-gold/10"
                  disabled={entry.busy}
                  onClick={() => resume(b)}
                >
                  <Play className="h-3 w-3" /> Resume
                </button>
                <button
                  type="button"
                  className="cine-focus rounded-lg p-1 text-muted/60 hover:text-rose-300"
                  onClick={() => removeBookmark(b.id)}
                  aria-label={`Delete bookmark ${b.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  )
}

function Field({ label, icon, children }: { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-3.5 rounded-2xl border border-gold/20 bg-black/35 px-4 py-2.5 backdrop-blur-md transition focus-within:border-gold/60 focus-within:ring-2 focus-within:ring-gold/15">
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] text-muted">{label}</span>
        {children}
      </span>
    </label>
  )
}

/** Optional camera / mic check — the room asks for them anyway when you enter. */
function DevicePanel({ entry, open, setOpen }: { entry: RoomEntry; open: boolean; setOpen: (v: boolean) => void }) {
  return (
    <div className="rounded-2xl border border-gold/15 bg-black/25">
      <button
        type="button"
        className="cine-focus flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="flex gap-1.5 text-muted">
          {entry.camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4 text-rose-300" />}
          {entry.micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4 text-rose-300" />}
        </span>
        <span className="flex-1 text-sm text-cream/90">
          Camera {entry.camOn ? 'on' : 'off'} · Mic {entry.micOn ? 'on' : 'off'}
        </span>
        <ChevronDown className={`h-4 w-4 text-muted transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 animate-expand">
          <div className="relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-black/50">
            {entry.preview ? (
              <VideoTile
                stream={entry.preview}
                version={entry.previewVersion}
                name={entry.name || 'You'}
                isLocal
                camOn={entry.camOn}
                micMuted={!entry.micOn}
                className="absolute inset-0"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
                <button
                  type="button"
                  className="btn-outline-gold cine-focus px-4 py-2 text-sm"
                  onClick={() => void entry.startPreview()}
                  disabled={entry.busy || (!entry.camOn && !entry.micOn)}
                >
                  {entry.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} Check camera & mic
                </button>
              </div>
            )}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className={`icon-btn cine-focus ${entry.micOn ? '' : 'icon-btn-off'}`}
              onClick={() => void entry.toggleMic()}
              aria-label={entry.micOn ? 'Turn microphone off' : 'Turn microphone on'}
              aria-pressed={entry.micOn}
            >
              {entry.micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
            </button>
            <button
              type="button"
              className={`icon-btn cine-focus ${entry.camOn ? '' : 'icon-btn-off'}`}
              onClick={() => void entry.toggleCam()}
              aria-label={entry.camOn ? 'Turn camera off' : 'Turn camera on'}
              aria-pressed={entry.camOn}
            >
              {entry.camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            </button>
            <p className="self-center text-[11px] leading-snug text-muted/80">You can change these any time inside the theatre.</p>
          </div>
          {(entry.errors.video || entry.errors.audio) && (
            <p className="mt-2 text-xs text-amber-200/90">
              {entry.errors.video && `Camera: ${entry.errors.video}. `}
              {entry.errors.audio && `Mic: ${entry.errors.audio}. `}You can still enter.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

// ───────────── Invitation ─────────────

function Invite({
  headingRef,
  creds,
  theatreName,
  entry,
  mood,
  onRevoke,
  desktop,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  creds: RoomCredentials
  theatreName: string
  entry: RoomEntry
  mood: MoodPrefs
  onRevoke: () => void
  desktop: boolean
}) {
  const [fingerprint, setFingerprint] = useState<string[]>([])
  const qrRef = useRef<HTMLCanvasElement>(null)
  const host = entry.name.trim() || 'Your host'
  const meta = { theatre: theatreName.trim() || undefined, host: entry.name.trim() || undefined, mood: mood.id }
  const details: TicketDetails = {
    headline: 'You’re Invited to a Private Theatre',
    theatre: theatreName.trim() || 'Movie Night',
    tagline: 'Join us and watch together in real time.',
    host,
    seats: `1 / ${AppConfig.maxUsers}`,
    access: 'Private',
    moodId: mood.id,
    link: buildTicketLink(creds, meta),
    code: toInviteCode(creds),
  }

  useEffect(() => {
    let alive = true
    void computeFingerprint(creds.roomId, creds.passcode).then((f) => alive && setFingerprint(f))
    return () => {
      alive = false
    }
  }, [creds])

  return (
    // Desktop: the whole ticket screen in one frame (the panel is at most 94% of the window, minus its padding).
    // Phones: shrinks a little to fit more on screen, then scrolls.
    <FitToScreen
      availableHeight={() => (desktop ? Math.min(window.innerHeight * 0.94, 900) - 120 : window.innerHeight - 24)}
      minScale={desktop ? 0.55 : 0.8}
    >
      <h2 ref={headingRef} tabIndex={-1} className="font-display text-center text-[2.1rem] leading-tight font-semibold text-cream outline-none">
        Your Theatre Is Ready
      </h2>
      <p className="mx-auto mt-1 max-w-md text-center text-[15px] text-muted">Here’s your golden ticket — send it to the people you want inside.</p>

      <CinemaTicket
        key={creds.roomId}
        {...details}
        orientation={desktop ? 'horizontal' : 'vertical'}
        qrRef={qrRef}
        className="mt-6 animate-fade-in"
      />

      <div className="mt-6">
        <InvitationActions details={details} qrRef={qrRef} onRevoke={onRevoke} />
      </div>

      <div className="mx-auto mt-4 max-w-2xl rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-[12px] leading-relaxed text-muted">
        <p className="flex items-center gap-2 text-cream/90">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          Ready · valid while your theatre is open · up to {AppConfig.maxUsers} seats
        </p>
        <p className="mt-1">
          Anyone with this link can join while the theatre is open. The key lives only in the link’s #fragment, which never reaches a server — keep it
          among friends. Friends should see the same fingerprint:{' '}
          <span className="text-base tracking-widest text-cream">{fingerprint.join(' ') || '…'}</span>
        </p>
      </div>

      <div className="mx-auto max-w-md">
        <button
          className="btn-gold cine-focus mt-5 w-full py-3.5 text-base"
          disabled={entry.busy}
          data-haptic="success"
          onClick={() => {
            rememberInviteMeta(creds.roomId, meta)
            void entry.go(creds)
          }}
        >
          {entry.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5" />}{' '}
          {entry.busy ? 'Opening the theatre…' : 'Enter Theatre'}
        </button>
        {/* Space is always reserved, so the browser's permission prompt never shifts the layout. */}
        <p
          className={`mt-2 min-h-[1rem] text-center text-xs text-muted transition-opacity ${entry.busy ? 'opacity-100' : 'opacity-0'}`}
          aria-live="polite"
        >
          {entry.busy ? 'Allow camera & microphone if your browser asks.' : ''}
        </p>
      </div>
    </FitToScreen>
  )
}

// ───────────── Screen 04B · Join ─────────────

function Join({
  headingRef,
  entry,
  invite,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  entry: RoomEntry
  invite: RoomCredentials | null
}) {
  const [devicesOpen, setDevicesOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fingerprint, setFingerprint] = useState<string[]>([])
  const [scanning, setScanning] = useState(false)
  const parsed = invite ?? (text.trim() ? parseInviteInput(text) : null)

  useEffect(() => {
    let alive = true
    if (parsed) void computeFingerprint(parsed.roomId, parsed.passcode).then((f) => alive && setFingerprint(f))
    return () => {
      alive = false
    }
  }, [parsed?.roomId, parsed?.passcode]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => {
    if (!parsed) {
      setError(
        text.includes('#') || text.includes('http')
          ? 'That link is missing its room key. Ask your friend to copy the full invite link again.'
          : 'Paste the full invite link, or the room code (it looks like abcd1234-…).',
      )
      return
    }
    play('join')
    void entry.go(parsed)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <h2 ref={headingRef} tabIndex={-1} className="font-display text-center text-[2.1rem] leading-tight font-semibold text-cream outline-none">
        {invite ? "You're Invited" : 'Join with Invite'}
      </h2>
      <p className="mx-auto mt-2 max-w-xs text-center text-[15px] text-muted">
        {invite ? 'A friend saved you a seat in their private theatre.' : 'Paste the invite link or room code your friend sent you.'}
      </p>

      <div className="mt-6 space-y-3">
        {invite ? (
          <div className="rounded-2xl border border-gold/30 bg-black/35 p-4 text-center">
            <p className="flex items-center justify-center gap-2 text-sm text-cream/90">
              <Lock className="h-4 w-4 text-gold" /> Private theatre
            </p>
            <p className="mt-2 text-2xl tracking-widest">{fingerprint.join(' ') || '…'}</p>
            <p className="mt-1 text-[11px] text-muted">Check your friend sees the same fingerprint.</p>
          </div>
        ) : (
          <>
            <Field label="Invite link or room code" icon={<Link2 className="h-5 w-5 text-gold" />}>
              <input
                className="w-full bg-transparent text-[16px] text-cream outline-none placeholder:text-muted/50"
                value={text}
                onChange={(e) => {
                  setText(e.target.value)
                  setError(null)
                }}
                placeholder="https://… or abcd1234-…"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-invalid={!!error}
                aria-describedby={error ? 'join-error' : 'join-help'}
              />
            </Field>
            <button type="button" className="btn-ghost w-full justify-center py-2.5 text-sm" onClick={() => setScanning(true)} data-haptic="tap">
              <ScanLine className="h-4 w-4 text-gold" /> Scan QR code
            </button>
            {scanning && (
              <QrScanner
                onClose={() => setScanning(false)}
                onResult={(_creds, raw) => {
                  setScanning(false)
                  setText(raw)
                  setError(null)
                }}
              />
            )}
            {error ? (
              <p id="join-error" role="alert" className="px-2 text-sm text-rose-300">
                {error}
              </p>
            ) : parsed ? (
              <p className="px-2 text-sm text-emerald-300">
                Valid invite · fingerprint <span className="tracking-widest">{fingerprint.join(' ')}</span>
              </p>
            ) : (
              <p id="join-help" className="px-2 text-[12px] text-muted/80">
                Invites work while someone is in the theatre. If nobody's inside yet, you'll wait in the room until they arrive.
              </p>
            )}
          </>
        )}
        <Field label="Your name" icon={<Users className="h-5 w-5 text-gold" />}>
          <input
            className="w-full bg-transparent text-[16px] text-cream outline-none placeholder:text-muted/50"
            value={entry.name}
            maxLength={32}
            onChange={(e) => entry.setName(e.target.value)}
            placeholder="How friends will see you"
            autoComplete="nickname"
          />
        </Field>
        <DevicePanel entry={entry} open={devicesOpen} setOpen={setDevicesOpen} />
      </div>

      <button
        type="submit"
        data-haptic="success"
        className="btn-gold cine-focus mt-6 w-full py-3.5 text-base"
        disabled={entry.busy || (!invite && !text.trim())}
      >
        {entry.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5" />} {entry.busy ? 'Connecting…' : 'Join Theatre'}
      </button>
      {/* Space is always reserved, so the browser's permission prompt never shifts the layout. */}
      <p
        className={`mt-2 min-h-[1rem] text-center text-xs text-muted transition-opacity ${entry.busy ? 'opacity-100' : 'opacity-0'}`}
        aria-live="polite"
      >
        {entry.busy ? 'Allow camera & microphone if your browser asks.' : ''}
      </p>
    </form>
  )
}
