import gsap from 'gsap'
import {
  ArrowRight,
  ChevronDown,
  CirclePlay,
  Clapperboard,
  Fingerprint,
  Headphones,
  Infinity as InfinityIcon,
  KeyRound,
  Lock,
  Leaf,
  Link2,
  Menu,
  MonitorSmartphone,
  MonitorUp,
  Music2,
  Radio,
  RotateCcw,
  ServerOff,
  Settings,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
  Ticket,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRoomEntry, type StartRoomRequest } from '../../hooks/useRoomEntry'
import { loadMood, moodById, MOODS, saveMood, type MoodPrefs } from '../../lib/cinema/atmosphere'
import { forgetSkip, introPlayedThisVisit, markIntroSeen, pickIntroMode, prefersReducedMotion, rememberSkip, type IntroMode } from '../../lib/cinema/introPrefs'
import { isSoundOn, onSoundChange, play, setSoundOn, startAmbience, stopAmbience } from '../../lib/cinema/sound'
import type { RoomCredentials } from '../../lib/p2p/invite'
import NetworkSettingsModal from '../room/NetworkSettingsModal'
import CinemaEmblem from './CinemaEmblem'
import CurtainIntro from './CurtainIntro'
import InstallAppButton from '../ui/InstallAppButton'
import EntryFlow, { type EntryStep } from './EntryFlow'
import InvitationModal from '../invite/InvitationModal'
import { looksLikeBrokenInvite } from '../../lib/p2p/inviteMeta'
import { setHashCredentials } from '../../lib/p2p/invite'
import { ROOM_FULL_NOTICE } from '../../lib/p2p/room'
import { MOOD_ICON } from '../../lib/cinema/moodIcons'
import MoodSelector from './MoodSelector'
import TheatreBackdrop from './TheatreBackdrop'

type Props = {
  invite: RoomCredentials | null
  notice: string | null
  onStart: (req: StartRoomRequest) => void
}


const useMedia = (q: string) => {
  const [m, setM] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const mq = matchMedia(q)
    const on = () => setM(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [q])
  return m
}

const CAPABILITIES = [
  { id: 'local', icon: Clapperboard, color: '#f4c463', title: 'Local Movies', sub: '.mkv · .mp4 · .webm · .mov', detail: 'Everyone plays their own copy in perfect sync — or the host streams theirs peer-to-peer.' },
  { id: 'youtube', icon: CirclePlay, color: '#ff4d4d', title: 'YouTube', sub: 'Videos & playlists', detail: 'Paste a link; play, pause and seeks stay in step for everyone.' },
  { id: 'music', icon: Music2, color: '#d08bff', title: 'Music Room', sub: 'Listen together', detail: 'Queue songs from your device and host a listening party.' },
  { id: 'cast', icon: MonitorUp, color: '#e8e2d6', title: 'Screen Cast', sub: 'Share a tab or screen', detail: 'Cast a browser tab or your screen with its sound (desktop browsers).' },
  { id: 'stream', icon: Radio, color: '#f4c463', title: 'Online Stream', sub: 'HLS · MP4 links', detail: 'Play a direct video link (.m3u8 / .mp4) in sync for the room.' },
] as const

const BENEFITS = [
  { icon: ShieldCheck, title: 'Private & Secure', sub: 'Invite-only, encrypted P2P' },
  { icon: Zap, title: 'Real-time Sync', sub: 'Play, pause & seek together' },
  { icon: InfinityIcon, title: 'No Accounts', sub: 'No sign-up, no time caps' },
  { icon: MonitorSmartphone, title: 'All Devices', sub: 'Phone, tablet, laptop' },
  { icon: Leaf, title: 'Light & Efficient', sub: 'Battery & data friendly' },
] as const

const NAV = [
  { id: 'home', label: 'Home' },
  { id: 'features', label: 'Features' },
  { id: 'use-cases', label: 'Use Cases' },
  { id: 'how-it-works', label: 'How It Works' },
  { id: 'security', label: 'Security' },
] as const

/**
 * The AuraCinema entrance: cinematic curtain intro over a real, already-mounted landing
 * page; desktop and mobile are composed separately; Create / Join use the app's actual
 * P2P room flow.
 */
export default function LandingPage({ invite, notice, onStart }: Props) {
  const desktop = useMedia('(min-width: 1024px)')
  const portrait = useMedia('(max-aspect-ratio: 1/1)')
  const entry = useRoomEntry(onStart)
  const useHorizontalTicket = useMedia('(min-width: 900px) and (min-height: 560px)')
  const [mood, setMoodState] = useState<MoodPrefs>(loadMood)
  const [intro, setIntro] = useState<IntroMode>(() => (introPlayedThisVisit() ? 'none' : pickIntroMode({ hasInvite: !!invite })))
  const [revealed, setRevealed] = useState(intro === 'none')
  // An invite link opens the ticket popup first — nothing joins until the guest presses Join.
  const brokenInvite = !invite && looksLikeBrokenInvite(window.location.hash)
  const [ticketOpen, setTicketOpen] = useState((!!invite || brokenInvite) && intro === 'none')
  const [step, setStep] = useState<EntryStep | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sound, setSound] = useState(isSoundOn)
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    document.querySelector<HTMLButtonElement>('[aria-label="Close menu"]')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])
  const [active, setActive] = useState<string>('home')
  const [replayKey, setReplayKey] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const firstReveal = useRef(intro !== 'none')

  useEffect(() => onSoundChange(setSound), [])

  const setMood = (m: MoodPrefs) => {
    setMoodState(m)
    saveMood(m)
  }

  // An invite link pasted into the address bar while we're here.
  const [seenInvite, setSeenInvite] = useState(invite)
  if (invite !== seenInvite) {
    setSeenInvite(invite)
    if (invite && revealed) {
      setStep(null)
      setTicketOpen(true)
    }
  }

  const onReveal = useCallback(() => {
    setRevealed(true)
    if (invite || brokenInvite) setTicketOpen(true)
  }, [invite, brokenInvite])
  const onIntroDone = useCallback(() => {
    markIntroSeen()
    setIntro('none')
    setRevealed(true)
  }, [])

  // ── Scenes 05–07: theatre settles, then the interface arrives in order ──
  useLayoutEffect(() => {
    if (!revealed || !root.current) return
    const reduced = prefersReducedMotion()
    const cinematic = firstReveal.current && !reduced
    firstReveal.current = false
    const ctx = gsap.context(() => {
      const t = gsap.timeline()
      if (cinematic) {
        t.fromTo('.tb-scene', { scale: 1.07, filter: 'brightness(0.45)' }, { scale: 1, filter: 'brightness(1)', duration: 1.8, ease: 'power2.out' }, 0)
      }
      const groups = [1, 2, 3, 4, 5, 6, 7]
      groups.forEach((g, i) => {
        const els = root.current!.querySelectorAll(`[data-reveal="${g}"]`)
        if (!els.length) return
        t.fromTo(
          els,
          { opacity: 0, y: reduced ? 0 : 18 },
          { opacity: 1, y: 0, duration: reduced ? 0.3 : 0.7, ease: 'power3.out', stagger: 0.06, clearProps: 'transform' },
          cinematic ? 0.55 + i * 0.13 : i * 0.04,
        )
      })
    }, root)
    return () => ctx.revert()
  }, [revealed, replayKey])

  // Ambience + pause decorative motion while the tab is hidden.
  useEffect(() => {
    const vis = () => {
      document.documentElement.classList.toggle('page-hidden', document.hidden)
      if (document.hidden) stopAmbience()
      else if (revealed && sound) startAmbience()
    }
    vis()
    document.addEventListener('visibilitychange', vis)
    return () => {
      document.removeEventListener('visibilitychange', vis)
      stopAmbience()
    }
  }, [revealed, sound])

  // Highlight the section in view.
  useEffect(() => {
    if (!revealed) return
    const obs = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: '-45% 0px -50% 0px' },
    )
    NAV.forEach((n) => {
      const el = document.getElementById(n.id)
      if (el) obs.observe(el)
    })
    return () => obs.disconnect()
  }, [revealed, desktop])

  const open = (s: EntryStep, why: string | null = null) => {
    play('tap')
    setHint(why)
    setStep(s)
  }
  const goTo = (id: string) => {
    setMenuOpen(false)
    document.getElementById(id)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  }
  const replayIntro = () => {
    forgetSkip()
    setMenuOpen(false)
    window.scrollTo({ top: 0 })
    firstReveal.current = true
    setRevealed(false)
    setReplayKey((k) => k + 1)
    setIntro('full')
  }
  const toggleSound = () => setSoundOn(!sound)

  const pick = (capId: string) =>
    open(
      'create',
      {
        local: 'Inside your theatre, choose Play Movie → open your .mkv / .mp4 file.',
        youtube: 'Inside your theatre, paste a YouTube link into Play.',
        music: 'Inside your theatre, switch to Music and add songs from your device.',
        cast: 'Inside your theatre, choose Cast Tab / Screen (desktop browsers).',
        stream: 'Inside your theatre, paste an .m3u8 or .mp4 link into Play.',
      }[capId] ?? null,
    )

  const shared = { mood, setMood, sound, toggleSound, open, goTo, active, openSettings: () => setSettingsOpen(true), replayIntro }

  return (
    <div ref={root} className={`cinema-root relative min-h-dvh overflow-x-hidden ${revealed ? '' : '[&_[data-reveal]]:opacity-0'}`}>
      {desktop ? <DesktopHero {...shared} pick={pick} /> : <MobileHero {...shared} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />}

      {notice && !(invite && notice === ROOM_FULL_NOTICE) && (
        <div role="status" className="fixed top-20 left-1/2 z-40 w-[min(92vw,32rem)] -translate-x-1/2 rounded-2xl border border-amber-400/30 bg-[#1d1208]/90 px-4 py-3 text-center text-sm text-amber-100 backdrop-blur">
          {notice}
        </div>
      )}

      <Sections desktop={desktop} pick={pick} open={open} mood={mood} setMood={setMood} replayIntro={replayIntro} openSettings={() => setSettingsOpen(true)} />

      {intro !== 'none' && (
        <CurtainIntro
          key={replayKey}
          mode={intro}
          portrait={portrait}
          onReveal={onReveal}
          onDone={onIntroDone}
          onSkip={rememberSkip}
        />
      )}
      {ticketOpen && (
        <InvitationModal
          invite={invite}
          fullNotice={notice === ROOM_FULL_NOTICE}
          entry={entry}
          desktop={useHorizontalTicket}
          onClose={() => {
            setTicketOpen(false)
            if (!invite) setHashCredentials(null)
          }}
          onPasteInstead={() => {
            setTicketOpen(false)
            setHashCredentials(null)
            setStep('join')
          }}
        />
      )}
      {invite && !ticketOpen && !step && revealed && (
        <button
          className="btn-gold cine-focus fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-40 -translate-x-1/2 px-5 py-2.5 text-sm shadow-[0_10px_40px_-8px_rgb(0_0_0/0.8)]"
          onClick={() => setTicketOpen(true)}
        >
          <Ticket className="h-4 w-4" /> Your invitation
        </button>
      )}
      {step && (
        <EntryFlow step={step} setStep={setStep} entry={entry} invite={invite} mood={mood} setMood={setMood} hint={hint} layout={desktop ? 'desktop' : 'mobile'} />
      )}
      {settingsOpen && <NetworkSettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}

type Shared = {
  mood: MoodPrefs
  setMood: (m: MoodPrefs) => void
  sound: boolean
  toggleSound: () => void
  open: (s: EntryStep, why?: string | null) => void
  goTo: (id: string) => void
  active: string
  openSettings: () => void
  replayIntro: () => void
}

function SoundButton({ sound, toggleSound, className = '' }: { sound: boolean; toggleSound: () => void; className?: string }) {
  return (
    <button
      className={`cine-focus flex h-10 w-10 items-center justify-center rounded-full text-cream/80 transition hover:bg-white/10 hover:text-cream ${className}`}
      onClick={toggleSound}
      aria-pressed={sound}
      aria-label={sound ? 'Turn theatre sound off' : 'Turn theatre sound on'}
      title={sound ? 'Theatre sound on' : 'Theatre sound off'}
    >
      {sound ? <Volume2 className="h-[18px] w-[18px]" /> : <VolumeX className="h-[18px] w-[18px]" />}
    </button>
  )
}

/** The status pill states what the app is (P2P, no accounts) — it isn't a live connection indicator. */
function PrivatePill() {
  return (
    <span
      className="hidden items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-200 xl:inline-flex"
      title="Peer-to-peer: media goes directly between your browsers. No accounts, no database."
    >
      <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
        {[5, 9, 12, 7].map((h, i) => (
          <span key={i} className="w-[2px] rounded-full bg-emerald-300" style={{ height: h }} />
        ))}
      </span>
      P2P Private
    </span>
  )
}

function MoodMenu({ mood, setMood }: { mood: MoodPrefs; setMood: (m: MoodPrefs) => void }) {
  const [openM, setOpenM] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const Icon = MOOD_ICON[mood.id]
  useEffect(() => {
    if (!openM) return
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpenM(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpenM(false)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [openM])
  return (
    <div ref={ref} className="relative">
      <button
        className="cine-focus flex h-10 w-10 items-center justify-center rounded-full text-cream/80 transition hover:bg-white/10 hover:text-cream"
        onClick={() => setOpenM((v) => !v)}
        aria-expanded={openM}
        aria-label={`Cinema mood: ${moodById(mood.id).label}`}
        title={`Cinema mood: ${moodById(mood.id).label}`}
      >
        <Icon className="h-[18px] w-[18px]" style={{ color: moodById(mood.id).accent }} />
      </button>
      {openM && (
        <div className="cine-glass absolute top-full right-0 z-50 mt-3 w-80 rounded-2xl p-3 shadow-2xl animate-fade-in">
          <p className="mb-2 px-1 text-xs text-muted">
            Cinema mood · <span className="text-cream">{moodById(mood.id).label}</span>
          </p>
          <MoodSelector value={mood} onChange={setMood} variant="compact" />
        </div>
      )}
    </div>
  )
}

// ───────────────────────── Desktop ─────────────────────────

function DesktopHero({ mood, setMood, sound, toggleSound, open, goTo, active, openSettings, pick }: Shared & { pick: (id: string) => void }) {
  return (
    <section id="home" className="relative flex min-h-[max(100dvh,820px)] flex-col">
      <TheatreBackdrop mood={mood} layout="desktop" />

      <header data-reveal="1" className="fixed inset-x-0 top-0 z-40 px-6 pt-4">
        <nav
          aria-label="Main"
          className="mx-auto flex h-16 max-w-[1500px] items-center gap-4 rounded-full border border-gold/15 bg-[#0d0809]/70 pr-3 pl-6 shadow-[0_10px_40px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl"
        >
          <button className="cine-focus flex items-center gap-2.5 rounded-full" onClick={() => goTo('home')} aria-label="AuraCinema home">
            <CinemaEmblem size={34} />
            <span className="font-display text-[1.7rem] leading-none font-semibold text-cream">AuraCinema</span>
          </button>
          <ul className="mx-auto flex items-center gap-1">
            {NAV.map((n) => (
              <li key={n.id}>
                <button
                  onClick={() => goTo(n.id)}
                  aria-current={active === n.id ? 'true' : undefined}
                  className={`cine-focus rounded-full px-4 py-2 text-sm transition ${
                    active === n.id ? 'border border-gold/60 bg-gold/10 text-gold-bright' : 'border border-transparent text-cream/80 hover:text-cream'
                  }`}
                >
                  {n.label}
                </button>
              </li>
            ))}
          </ul>
          <PrivatePill />
          <MoodMenu mood={mood} setMood={setMood} />
          <SoundButton sound={sound} toggleSound={toggleSound} />
          <button
            className="cine-focus flex h-10 w-10 items-center justify-center rounded-full text-cream/80 transition hover:bg-white/10 hover:text-cream"
            onClick={openSettings}
            aria-label="Settings · network"
            title="Settings · Advanced network / TURN"
          >
            <Settings className="h-[18px] w-[18px]" />
          </button>
        </nav>
      </header>

      <div className="relative z-10 mx-auto flex w-full max-w-[1500px] flex-1 flex-col px-10 pt-[clamp(6.5rem,13vh,8.5rem)] xl:px-14">
        <div className="max-w-[40rem]">
          <p data-reveal="2" className="eyebrow">
            <span className="h-px w-14 bg-gold/70" /> Your private cinema <span className="h-px w-14 bg-gold/70" />
          </p>
          <h1 data-reveal="2" className="font-display mt-4 text-[clamp(3.3rem,min(5vw,8.6vh),5.4rem)] leading-[0.98] font-semibold tracking-[-0.01em]">
            <span className="block text-cream italic">Movie Time,</span>
            <span className="gold-text block pb-2 italic">Anytime, Together.</span>
          </h1>
          <p data-reveal="3" className="mt-4 max-w-[34rem] text-[17px] leading-relaxed text-cream/85">
            Watch, listen, share and talk in real time — privately, peer-to-peer. Your content, your people, your theatre.
          </p>
          <div className="mt-[clamp(1.25rem,3vh,2rem)] flex flex-wrap items-center gap-4">
            <button data-reveal="4" className="btn-gold cine-focus px-7 py-3.5 text-base" onClick={() => open('create')}>
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#2a1405] text-gold-bright">
                <CirclePlay className="h-4 w-4" />
              </span>
              Create Private Theatre <ArrowRight className="h-5 w-5" />
            </button>
            <button data-reveal="5" className="btn-outline-gold cine-focus px-7 py-3.5 text-base" onClick={() => open('join')}>
              <Link2 className="h-5 w-5" /> Join with Invite
            </button>
          </div>

          <ul className="mt-[clamp(1.25rem,3.6vh,2.5rem)] flex max-w-[44rem] divide-x divide-gold/15" aria-label="What you can watch together">
            {CAPABILITIES.map((c) => (
              <li key={c.id} data-reveal="6" className="flex-1">
                <button
                  className="cine-focus group flex w-full flex-col items-center gap-1.5 rounded-xl px-2 py-2 text-center transition hover:bg-white/5"
                  onClick={() => pick(c.id)}
                  title={c.detail}
                >
                  <c.icon className="h-7 w-7 transition group-hover:scale-110" style={{ color: c.color }} strokeWidth={1.6} />
                  <span className="text-[15px] font-medium text-cream">{c.title}</span>
                  <span className="text-xs text-muted">{c.sub}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-auto pb-6">
          <div
            data-reveal="6"
            className="relative mt-[clamp(1.25rem,3vh,2.5rem)] grid grid-cols-5 divide-x divide-gold/15 rounded-[26px] border border-gold/15 bg-[#0d0809]/60 py-4 backdrop-blur-md"
          >
            <div className="pointer-events-none absolute inset-x-16 -top-px h-px bg-[linear-gradient(90deg,transparent,rgb(244_190_110/0.8),transparent)]" />
            {BENEFITS.map((b) => (
              <div key={b.title} className="flex items-center justify-center gap-3 px-4">
                <b.icon className="h-7 w-7 shrink-0 text-gold" strokeWidth={1.5} />
                <div>
                  <p className="text-[15px] font-semibold text-cream">{b.title}</p>
                  <p className="text-[13px] text-muted">{b.sub}</p>
                </div>
              </div>
            ))}
          </div>
          <div data-reveal="7" className="mt-[clamp(1rem,2.6vh,2rem)]">
            <h2 className="font-display flex items-center justify-center gap-5 text-[1.85rem] text-cream italic">
              <span className="h-px w-40 bg-[linear-gradient(90deg,transparent,rgb(214_168_78/0.8))]" />
              Choose Your <span className="gold-text font-semibold not-italic">Cinema</span> Mood
              <span className="h-px w-40 bg-[linear-gradient(270deg,transparent,rgb(214_168_78/0.8))]" />
            </h2>
            <MoodSelector value={mood} onChange={setMood} short className="mx-auto mt-4 max-w-[1180px]" />
          </div>
        </div>
      </div>
    </section>
  )
}

// ───────────────────────── Mobile ─────────────────────────

function MobileHero({
  mood,
  setMood,
  sound,
  toggleSound,
  open,
  goTo,
  openSettings,
  replayIntro,
  menuOpen,
  setMenuOpen,
}: Shared & { menuOpen: boolean; setMenuOpen: (v: boolean) => void }) {
  return (
    <section id="home" className="relative flex min-h-[100svh] flex-col">
      <div className="absolute inset-x-0 top-0 h-[64svh]">
        <TheatreBackdrop mood={mood} layout="mobile" />
      </div>

      <header data-reveal="1" className="safe-pt safe-px relative z-30 flex items-center justify-between pb-2">
        <span className="font-display flex items-center gap-2 text-[1.6rem] font-semibold text-cream">
          <CinemaEmblem size={30} /> AuraCinema
        </span>
        <div className="flex items-center">
          <SoundButton sound={sound} toggleSound={toggleSound} />
          <button className="cine-focus -mr-2 rounded-full p-2.5 text-gold-bright" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen}>
            <Menu className="h-6 w-6" />
          </button>
        </div>
      </header>

      <div className="safe-px safe-pb relative z-10 mt-auto flex flex-col items-center pt-[38svh] text-center">
        <h1 data-reveal="2" className="font-display text-[clamp(2.4rem,10.5vw,3.3rem)] leading-[1.04] font-semibold text-cream">
          Your Private Cinema, <span className="gold-text">Anywhere.</span>
        </h1>
        <p data-reveal="3" className="mt-3 text-[16px] text-cream/85">
          Watch, listen and share — together.
        </p>
        <button data-reveal="4" className="btn-gold cine-focus mt-7 w-full max-w-xs py-4 text-[17px]" onClick={() => open('choose')}>
          Get Started <ArrowRight className="h-5 w-5" />
        </button>
        <ul data-reveal="6" className="mt-8 grid w-full max-w-sm grid-cols-3 divide-x divide-gold/15">
          {[
            { icon: Users, label: 'Watch Together' },
            { icon: Headphones, label: 'Listen Together' },
            { icon: ShieldCheck, label: 'Private & Secure' },
          ].map((f) => (
            <li key={f.label} className="flex flex-col items-center gap-1.5 px-2 text-[13px] leading-tight text-cream/85">
              <f.icon className="h-6 w-6 text-gold" strokeWidth={1.6} /> {f.label}
            </li>
          ))}
        </ul>
        <button data-reveal="7" className="cine-focus mt-6 rounded-full p-2 text-gold/80" onClick={() => goTo('features')} aria-label="See features">
          <ChevronDown className="h-6 w-6 animate-bounce" />
        </button>
      </div>

      {menuOpen && (
        <div className="fixed inset-0 z-[70] flex justify-end bg-black/60 backdrop-blur-sm animate-fade-in" onClick={() => setMenuOpen(false)}>
          <nav
            aria-label="Main"
            className="safe-pt safe-pb flex h-full w-[min(84vw,22rem)] flex-col border-l border-gold/15 bg-[#0d0809]/95 px-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between py-2">
              <span className="font-display text-xl text-cream">Menu</span>
              <button className="cine-focus rounded-full p-2 text-cream/80" onClick={() => setMenuOpen(false)} aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul className="mt-2 space-y-1">
              {NAV.map((n) => (
                <li key={n.id}>
                  <button className="cine-focus w-full rounded-xl px-3 py-3 text-left text-[16px] text-cream/90 hover:bg-white/5" onClick={() => goTo(n.id)}>
                    {n.label}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-5 border-t border-white/10 pt-4">
              <p className="mb-2 text-xs text-muted">Cinema mood · {moodById(mood.id).label}</p>
              <MoodSelector value={mood} onChange={setMood} variant="compact" />
            </div>
            <div className="mt-auto space-y-1 border-t border-white/10 pt-3">
              <InstallAppButton />
              <button className="cine-focus flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-cream/85 hover:bg-white/5" onClick={replayIntro}>
                <RotateCcw className="h-4 w-4 text-gold" /> Replay intro
              </button>
              <button
                className="cine-focus flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-cream/85 hover:bg-white/5"
                onClick={() => {
                  setMenuOpen(false)
                  openSettings()
                }}
              >
                <Settings className="h-4 w-4 text-gold" /> Network settings
              </button>
            </div>
          </nav>
        </div>
      )}
    </section>
  )
}

// ───────────────────────── Content sections ─────────────────────────

function SectionTitle({ eyebrow, title, sub }: { eyebrow: string; title: React.ReactNode; sub?: string }) {
  return (
    <div className="text-center">
      <p className="eyebrow justify-center">
        <span className="h-px w-10 bg-gold/60" /> {eyebrow} <span className="h-px w-10 bg-gold/60" />
      </p>
      <h2 className="font-display mt-4 text-[clamp(2.2rem,4.5vw,3.4rem)] leading-tight font-semibold text-cream">{title}</h2>
      {sub && <p className="mx-auto mt-3 max-w-2xl text-[16px] leading-relaxed text-muted">{sub}</p>}
    </div>
  )
}

const USE_CASES = [
  { mood: 'morning', title: 'Sunday morning, miles apart', text: 'Coffee, a documentary and family in three cities — everyone on the same frame.' },
  { mood: 'daytime', title: 'The afternoon binge', text: 'Queue the season. Pause for snacks; nobody falls an episode behind.' },
  { mood: 'evening', title: 'Long-distance date night', text: 'Same film, same moment, faces in the corner and the lights down low.' },
  { mood: 'night', title: 'Midnight listening party', text: 'Pass the aux across the internet — the queue plays for everyone.' },
] as const

function Sections({
  desktop,
  pick,
  open,
  mood,
  setMood,
  replayIntro,
  openSettings,
}: {
  desktop: boolean
  pick: (id: string) => void
  open: (s: EntryStep, why?: string | null) => void
  mood: MoodPrefs
  setMood: (m: MoodPrefs) => void
  replayIntro: () => void
  openSettings: () => void
}) {
  return (
    <div className="relative z-10 bg-[linear-gradient(180deg,#07050a,#0d0709_40%,#07050a)]">
      <section id="features" className="safe-px mx-auto max-w-6xl scroll-mt-24 py-20 lg:py-28">
        <SectionTitle eyebrow="Features" title={<>Everything you watch, <span className="gold-text italic">together</span></>} sub="Pick what's playing once you're inside your theatre — everyone stays in sync." />
        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {CAPABILITIES.map((c) => (
            <li key={c.id}>
              <button
                onClick={() => pick(c.id)}
                className="cine-focus group flex h-full w-full flex-col rounded-3xl border border-white/8 bg-white/[0.03] p-5 text-left transition hover:-translate-y-0.5 hover:border-gold/35 hover:bg-gold/[0.04]"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-black/40 ring-1 ring-white/10">
                  <c.icon className="h-6 w-6" style={{ color: c.color }} strokeWidth={1.7} />
                </span>
                <span className="mt-4 text-[17px] font-semibold text-cream">{c.title}</span>
                <span className="text-xs text-gold/90">{c.sub}</span>
                <span className="mt-2 text-sm leading-relaxed text-muted">{c.detail}</span>
                <span className="mt-auto flex items-center gap-1 pt-4 text-sm text-gold-bright/90 opacity-80 transition group-hover:opacity-100">
                  Start a theatre <ArrowRight className="h-4 w-4" />
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!desktop && (
          <div className="mt-14">
            <h3 className="font-display text-center text-[1.9rem] text-cream italic">
              Choose your <span className="gold-text not-italic">cinema mood</span>
            </h3>
            <MoodSelector value={mood} onChange={setMood} className="mt-5" />
          </div>
        )}
      </section>

      <section id="use-cases" className="safe-px mx-auto max-w-6xl scroll-mt-24 py-16 lg:py-24">
        <SectionTitle eyebrow="Use cases" title={<>Movie time is <span className="gold-text italic">any</span> time</>} sub="Morning, afternoon, evening or past midnight — the theatre adapts, your people are a link away." />
        <ul className="mt-12 grid gap-5 sm:grid-cols-2">
          {USE_CASES.map((u) => {
            const m = MOODS.find((x) => x.id === u.mood)!
            return (
              <li key={u.title} className="group relative overflow-hidden rounded-3xl border border-white/8">
                <img src={m.image} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105" style={{ objectPosition: '50% 35%' }} />
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(7_5_10/0.15),rgb(7_5_10/0.92)_75%)]" />
                <div className="relative flex min-h-60 flex-col justify-end p-6">
                  <p className="text-xs tracking-[0.25em] uppercase" style={{ color: m.accent }}>
                    {m.label}
                  </p>
                  <h3 className="font-display mt-1 text-[1.75rem] leading-tight font-semibold text-cream">{u.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-cream/75">{u.text}</p>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <section id="how-it-works" className="safe-px mx-auto max-w-6xl scroll-mt-24 py-16 lg:py-24">
        <SectionTitle eyebrow="How it works" title={<>Three steps to <span className="gold-text italic">showtime</span></>} />
        <ol className="mt-12 grid gap-5 lg:grid-cols-3">
          {[
            { n: 1, icon: Clapperboard, title: 'Create a theatre', text: 'One tap makes a private room on your device — no sign-up, nothing stored on a server.' },
            { n: 2, icon: Link2, title: 'Share your invite', text: 'Send the link, the code or the QR. Only people with it can find the room.' },
            { n: 3, icon: CirclePlay, title: 'Press play together', text: 'Play, pause and seek stay in step for everyone. Talk, react and chat as you watch.' },
          ].map((s) => (
            <li key={s.n} className="relative rounded-3xl border border-gold/15 bg-[#120b0d]/60 p-6">
              <span className="font-display absolute top-4 right-6 text-6xl text-gold/15">{s.n}</span>
              <s.icon className="h-8 w-8 text-gold" strokeWidth={1.5} />
              <h3 className="mt-4 text-lg font-semibold text-cream">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
            </li>
          ))}
        </ol>
        <img
          src="/assets/auracinema/deco/cinema-cluster.webp"
          alt=""
          loading="lazy"
          decoding="async"
          className="pointer-events-none mx-auto mt-10 w-[min(78vw,420px)] opacity-90 drop-shadow-[0_20px_40px_rgb(0_0_0/0.6)]"
        />
        <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
          <button className="btn-gold cine-focus px-7 py-3.5 text-base" onClick={() => open(desktop ? 'create' : 'choose')}>
            Create Private Theatre <ArrowRight className="h-5 w-5" />
          </button>
          <button className="btn-outline-gold cine-focus px-7 py-3.5 text-base" onClick={() => open('join')}>
            <Link2 className="h-5 w-5" /> Join with Invite
          </button>
        </div>
      </section>

      <section id="security" className="safe-px mx-auto max-w-6xl scroll-mt-24 py-16 lg:py-24">
        <SectionTitle
          eyebrow="Security"
          title={<>Private by <span className="gold-text italic">design</span></>}
          sub="AuraCinema has no accounts and no database. Here is exactly what protects your theatre — and what it can't do."
        />
        <ul className="mt-12 grid gap-4 md:grid-cols-2">
          {[
            { icon: ServerOff, title: 'No accounts, no media servers', text: 'Your movies, music, camera and voice go directly between browsers. Nothing is uploaded or recorded by AuraCinema.' },
            { icon: KeyRound, title: 'The key stays in the link', text: 'Room keys live in the invite link’s #fragment, which browsers never send to the website’s server.' },
            { icon: Lock, title: 'Encrypted handshake and media', text: 'Connection offers are encrypted with your room key (AES-GCM) before reaching public relays; audio, video and data use WebRTC’s built-in DTLS-SRTP encryption, including through an optional TURN relay.' },
            { icon: Fingerprint, title: 'Check you’re in the right room', text: 'Everyone sees an emoji fingerprint of the room. If yours match, you share the same key.' },
          ].map((s) => (
            <li key={s.title} className="flex gap-4 rounded-3xl border border-white/8 bg-white/[0.03] p-6">
              <s.icon className="mt-0.5 h-7 w-7 shrink-0 text-gold" strokeWidth={1.5} />
              <div>
                <h3 className="text-[17px] font-semibold text-cream">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{s.text}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="mx-auto mt-6 max-w-3xl text-center text-[13px] leading-relaxed text-muted/80">
          Anyone who has your invite link can join while the theatre is open, so share it only with people you trust. Peers see each other’s network address,
          as with any peer-to-peer call.
        </p>
      </section>

      <footer className="safe-px safe-pb border-t border-gold/10 py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 text-sm text-muted sm:flex-row">
          <span className="font-display flex items-center gap-2 text-xl text-cream">
            <CinemaEmblem size={26} /> AuraCinema
          </span>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <InstallAppButton className="cine-focus flex items-center gap-2 rounded-full px-3 py-2 hover:text-cream" />
            <button className="cine-focus flex items-center gap-2 rounded-full px-3 py-2 hover:text-cream" onClick={replayIntro}>
              <RotateCcw className="h-4 w-4" /> Replay intro
            </button>
            <button className="cine-focus flex items-center gap-2 rounded-full px-3 py-2 hover:text-cream" onClick={openSettings}>
              <Settings className="h-4 w-4" /> Network settings
            </button>
          </div>
          <span className="text-xs text-muted/70">Peer-to-peer · no accounts · no database</span>
        </div>
      </footer>
    </div>
  )
}
