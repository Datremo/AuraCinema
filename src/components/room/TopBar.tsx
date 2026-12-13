import { Check, Copy, Leaf, Lock, LogOut, PowerOff, Save, Settings, Ticket, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AppConfig } from '../../config/appConfig'
import { useRoomContext } from '../../hooks/useRoomContext'
import { buildTicketLink, recallInviteMeta } from '../../lib/p2p/inviteMeta'
import RoomTicketModal from '../invite/RoomTicketModal'
import { saveFlag } from '../../lib/storage/prefs'
import { copyText } from '../../lib/util'
import ConnectionPopover from '../diagnostics/ConnectionPopover'
import CinemaEmblem from '../landing/CinemaEmblem'
import Switch from '../ui/Switch'

type Props = {
  visible: boolean
  onFocusMediaBar: () => void
  onLeave: (mode: 'save' | 'plain' | 'end-all') => void
  /** Opens / closes the people panel. */
  onPeople: () => void
  peopleOpen: boolean
}

/** Slim auto-hiding top bar: invite pill, media bar shortcut, diagnostics, leave. */
export default function TopBar({ visible, onLeave, onPeople, peopleOpen }: Props) {
  const { snap, openSettings } = useRoomContext()
  const [copied, setCopied] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  // Copies the full ticket link (theatre name + host travel in the #fragment too).
  const recalled = recallInviteMeta(snap.roomId)
  const link = buildTicketLink({ roomId: snap.roomId, passcode: snap.passcode }, { ...recalled, host: recalled.host ?? snap.displayName })
  const online = 1 + Object.values(snap.peers).filter((p) => p.presence).length

  const copy = async () => {
    if (await copyText(link)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }
  }

  return (
    <>
      <header
        className={`relative z-40 flex h-14 shrink-0 items-center gap-2 border-b border-gold/15 bg-[linear-gradient(180deg,rgb(20_12_12/0.92),rgb(10_7_9/0.86))] px-3 shadow-[0_1px_0_rgb(214_168_78/0.08),0_12px_30px_-18px_rgb(0_0_0/0.9)] backdrop-blur-xl transition-all duration-300 sm:px-4 ${
          visible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-full opacity-0'
        }`}
      >
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <CinemaEmblem size={30} />
          <span className="font-display hidden text-[1.35rem] font-semibold tracking-tight text-cream md:inline">{AppConfig.appName}</span>
        </div>
        <span className="mx-1 hidden h-6 w-px bg-gold/15 md:block" />

        {/* Phones: one clear Invite button (the ticket has the link, the code, the QR and Share). */}
        <button
          className="btn-ghost flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs text-cream sm:hidden"
          onClick={() => setQrOpen(true)}
          aria-label="Invite friends: link, QR code and share"
          data-haptic="tap"
        >
          <Ticket className="h-4 w-4 text-gold" /> Invite
        </button>
        <div className="glass hidden min-w-0 items-center rounded-full py-0.5 pr-0.5 pl-3 text-xs sm:flex">
          <span className="mr-1 hidden text-slate-400 sm:inline">Room</span>
          <span className="mr-2 min-w-[4.5rem] truncate font-mono text-slate-200">{snap.roomId}</span>
          <span className="mr-2 hidden text-sm tracking-wider lg:inline" title="Verification fingerprint — friends should see the same emojis">
            {snap.fingerprint.join('')}
          </span>
          <button className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-slate-100 hover:bg-white/15" onClick={() => void copy()}>
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy link'}</span>
          </button>
          <button className="ml-0.5 rounded-full p-1.5 text-slate-300 hover:bg-white/10" onClick={() => setQrOpen(true)} title="Invitation ticket · QR · share" aria-label="Open invitation ticket">
            <Ticket className="h-3.5 w-3.5" />
          </button>
        </div>

        <span
          className="hidden items-center gap-1.5 rounded-full px-2 text-xs text-cream/80 xl:inline-flex"
          title="Invite-only: only people with the link or code can find this theatre"
        >
          <Lock className="h-3.5 w-3.5 text-gold" /> Private Theatre
        </span>

        <button
          className={`ml-auto flex min-h-10 items-center gap-2 rounded-full py-1 pr-3 pl-1 text-xs transition ${peopleOpen ? 'bg-gold/15 text-gold-bright' : 'text-cream/85 hover:bg-white/5'}`}
          onClick={onPeople}
          aria-pressed={peopleOpen}
          aria-label={`People: ${online} in the theatre`}
          title="People"
        >
          <PeopleAvatars />
          <span className="hidden sm:inline">{online} online</span>
          <Users className="h-3.5 w-3.5 sm:hidden" />
        </button>
        <div>
          <ConnectionPopover />
        </div>
        {/* On phones / tablets these live in the More sheet, keeping the header to one tidy row. */}
        <div className="hidden lg:block">
          <CoolModeMenu />
        </div>
        <button className="hidden rounded-full p-2 text-slate-300 hover:bg-white/10 lg:block" onClick={openSettings} title="Settings · Custom TURN" aria-label="Settings">
          <Settings className="h-4 w-4" />
        </button>
        <LeaveMenu onLeave={onLeave} />
      </header>

      {qrOpen && <RoomTicketModal online={online} onClose={() => setQrOpen(false)} />}
    </>
  )
}

/** Leaf toggle: Cool / Battery Saver Mode + Audio-Only Call. */
function CoolModeMenu() {
  const { ctl, snap } = useRoomContext()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])
  const cool = snap.coolMode

  return (
    <div className="relative" ref={ref}>
      <button
        className={`rounded-full p-2 transition ${cool ? 'bg-emerald-400/15 text-emerald-300' : 'text-slate-300 hover:bg-white/10'}`}
        onClick={() => setOpen((v) => !v)}
        title={cool ? 'Cool Mode is on' : 'Cool / Battery Saver Mode'}
        aria-label="Cool Mode"
        aria-pressed={cool}
      >
        <Leaf className="h-4 w-4" />
      </button>
      {open && (
        <div className="glass absolute top-full right-0 z-[70] mt-2 w-72 origin-top-right rounded-2xl p-2 shadow-2xl animate-pop-in">
          <Switch
            checked={cool}
            onChange={(v) => {
              saveFlag('coolMode', v)
              void ctl.setCoolMode(v)
            }}
            label="Cool Mode"
            hint="Keeps phones cool on long movies: 320×180 webcam at 15fps, no ambient glow, lighter blur & animations, smaller buffers."
          />
          <Switch
            checked={!snap.local.camEnabled}
            onChange={(v) => void ctl.setAudioOnly(v)}
            label="Audio-Only Call"
            hint="Turns your camera fully off (light off) — voice stays on."
          />
        </div>
      )}
    </div>
  )
}

/** 3-tier exit: Leave & save spot · Leave · End room for everyone. */
function LeaveMenu({ onLeave }: { onLeave: Props['onLeave'] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button
        className="btn min-h-10 min-w-10 justify-center border border-rose-400/30 bg-[#5a0f1c]/70 px-3 py-1.5 text-xs text-rose-100 hover:bg-[#7a1426]/80"
        onClick={() => setOpen((v) => !v)}
        aria-label="Leave theatre"
        aria-expanded={open}
      >
        <LogOut className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Leave</span>
      </button>
      {open && (
        <div className="glass absolute top-full right-0 z-[70] mt-2 w-60 origin-top-right rounded-2xl p-1.5 text-sm shadow-2xl animate-pop-in">
          <MenuButton icon={<Save className="h-4 w-4 text-cyan-300" />} title="Leave & save my spot" sub="Keeps a local Resume Tomorrow bookmark" onClick={() => onLeave('save')} />
          <MenuButton icon={<LogOut className="h-4 w-4" />} title="Leave" sub="Wipes this session from memory" onClick={() => onLeave('plain')} />
          <MenuButton
            icon={<PowerOff className="h-4 w-4 text-rose-300" />}
            title="End room for everyone"
            sub="Sends a clean teardown to all peers"
            onClick={() => onLeave('end-all')}
          />
        </div>
      )}
    </div>
  )
}

function MenuButton({ icon, title, sub, onClick }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <button className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-white/10" onClick={onClick}>
      <span className="mt-0.5">{icon}</span>
      <span>
        <span className="block text-slate-100">{title}</span>
        <span className="block text-[11px] text-slate-500">{sub}</span>
      </span>
    </button>
  )
}

/** Up to three initials for the people in the room (no photos: AuraCinema has no profiles). */
function PeopleAvatars() {
  const { snap } = useRoomContext()
  const names = [snap.displayName, ...Object.values(snap.peers).map((p) => p.presence?.displayName ?? '…')].slice(0, 3)
  return (
    <span className="flex -space-x-2" aria-hidden="true">
      {names.map((n, i) => (
        <span
          key={i}
          className="font-display flex h-7 w-7 items-center justify-center rounded-full border border-gold/40 bg-[radial-gradient(circle_at_40%_35%,#5a1a24,#1d1012)] text-[13px] font-semibold text-gold-bright"
        >
          {n.slice(0, 1).toUpperCase()}
        </span>
      ))}
    </span>
  )
}
