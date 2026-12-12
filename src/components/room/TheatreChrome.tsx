import {
  Clapperboard,
  FileVideo,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Sparkles,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useParticipants } from '../../hooks/useParticipants'
import { useRoomContext } from '../../hooks/useRoomContext'
import { type MoodPrefs } from '../../lib/cinema/atmosphere'
import { VIEW_MODES, type ViewMode } from '../../lib/cinema/viewMode'
import MoodSelector from '../landing/MoodSelector'
import VideoTile from '../call/VideoTile'

/** Closes a popover on outside pointer-down and on Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

function RailButton({
  icon: Icon,
  label,
  onClick,
  active,
  badge,
  title,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  active?: boolean
  badge?: number
  title?: string
}) {
  return (
    <button
      className={`relative flex w-full flex-col items-center gap-1 rounded-2xl px-1 py-2.5 text-[11px] transition focus-visible:outline-2 focus-visible:outline-gold-bright ${
        active
          ? 'bg-[linear-gradient(180deg,rgb(214_168_78/0.28),rgb(140_20_38/0.25))] text-gold-bright shadow-[inset_0_0_0_1px_rgb(214_168_78/0.45)]'
          : 'text-cream/75 hover:bg-white/5 hover:text-cream'
      }`}
      onClick={onClick}
      aria-pressed={active}
      title={title ?? label}
    >
      <Icon className="h-5 w-5" strokeWidth={1.6} />
      {label}
      {!!badge && (
        <span className="absolute top-1.5 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-[#1c1006]">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </button>
  )
}

type RailProps = {
  onMedia: () => void
  mediaActive: boolean
  onMovie: () => void
  onMusic: () => void
  peopleOpen: boolean
  onPeople: () => void
  chatOpen: boolean
  onChat: () => void
  unread: number
  viewMode: ViewMode
  onViewMode: (v: ViewMode) => void
  mood: MoodPrefs
  onMood: (m: MoodPrefs) => void
}

/** Desktop left rail: quick access to media, people, chat, layout and atmosphere. */
export function TheatreRail(p: RailProps) {
  const [menu, setMenu] = useState<'layout' | 'ambient' | null>(null)
  const ref = useDismiss(menu !== null, () => setMenu(null))
  return (
    <nav
      ref={ref}
      aria-label="Theatre"
      className="relative flex w-[78px] shrink-0 flex-col items-center gap-1 rounded-[22px] border border-gold/15 bg-[#120b0c]/80 p-1.5 shadow-[0_20px_40px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl"
    >
      <RailButton icon={Link2} label="Media" onClick={p.onMedia} active={p.mediaActive} title="Media station: links, cast, sharing mode" />
      <RailButton icon={FileVideo} label="Movie" onClick={p.onMovie} title="Open a local movie" />
      <RailButton icon={Music2} label="Music" onClick={p.onMusic} title="Add local music" />
      <span className="my-1 h-px w-8 bg-gold/15" />
      <RailButton icon={Users} label="People" onClick={p.onPeople} active={p.peopleOpen} title="People (P)" />
      <RailButton icon={MessageSquare} label="Chat" onClick={p.onChat} active={p.chatOpen} badge={p.unread} title="Chat (C)" />
      <span className="my-1 h-px w-8 bg-gold/15" />
      <RailButton icon={Clapperboard} label="Layout" onClick={() => setMenu(menu === 'layout' ? null : 'layout')} active={menu === 'layout'} />
      <RailButton icon={Sparkles} label="Ambient" onClick={() => setMenu(menu === 'ambient' ? null : 'ambient')} active={menu === 'ambient'} />

      {menu === 'layout' && (
        <Flyout title="Viewing layout">
          <ViewModeList value={p.viewMode} onChange={(v) => p.onViewMode(v)} />
        </Flyout>
      )}
      {menu === 'ambient' && (
        <Flyout title="Theatre atmosphere">
          <MoodSelector value={p.mood} onChange={p.onMood} variant="compact" />
          <p className="mt-2 text-[11px] text-cream/55">Changes the theatre around the screen — never the movie itself.</p>
        </Flyout>
      )}
    </nav>
  )
}

function Flyout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="glass absolute top-1/2 left-full z-[70] ml-3 w-[22rem] -translate-y-1/2 rounded-2xl p-3 shadow-2xl animate-fade-in" role="dialog" aria-label={title}>
      <p className="eyebrow mb-2">{title}</p>
      {children}
    </div>
  )
}

export function ViewModeList({ value, onChange }: { value: ViewMode; onChange: (v: ViewMode) => void }) {
  return (
    <div role="radiogroup" aria-label="Viewing layout" className="space-y-1.5">
      {VIEW_MODES.map((m, i) => (
        <button
          key={m.id}
          role="radio"
          aria-checked={value === m.id}
          onClick={() => onChange(m.id)}
          className={`flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
            value === m.id ? 'border-gold/50 bg-gold/10' : 'border-transparent hover:bg-white/5'
          }`}
        >
          <span className="font-display mt-0.5 text-lg leading-none text-gold">{String(i + 1).padStart(2, '0')}</span>
          <span>
            <span className="block text-sm font-medium text-cream">{m.label} Mode</span>
            <span className="block text-[11px] text-cream/60">{m.hint}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

/** Slim tabs on the right edge that pull chat / people back out while they're tucked away. */
export function EdgeTabs({
  showChat,
  showPeople,
  onChat,
  onPeople,
  unread,
  visible,
}: {
  showChat: boolean
  showPeople: boolean
  onChat: () => void
  onPeople: () => void
  unread: number
  visible: boolean
}) {
  const count = useParticipants().length
  if (!showChat && !showPeople) return null
  return (
    <div
      className={`absolute top-1/2 right-0 z-40 flex -translate-y-1/2 flex-col gap-2 transition-opacity duration-300 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
    >
      {showPeople && (
        <button
          className="glass flex flex-col items-center gap-1 rounded-l-2xl border-r-0 px-2 py-3 text-[11px] text-cream/85 hover:text-gold-bright"
          onClick={onPeople}
          aria-label={`Open people (${count})`}
          title="People (P)"
        >
          <Users className="h-4 w-4" />
          {count}
        </button>
      )}
      {showChat && (
        <button
          className="glass relative flex flex-col items-center gap-1 rounded-l-2xl border-r-0 px-2 py-3 text-cream/85 hover:text-gold-bright"
          onClick={onChat}
          aria-label={unread ? `Open chat (${unread} new)` : 'Open chat'}
          title="Chat (C)"
        >
          <MessageSquare className="h-4 w-4" />
          {unread > 0 && (
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-[#1c1006]">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </button>
      )}
    </div>
  )
}

/** One participant's camera, large. Uses the same stream — nothing is re-captured. */
export function ExpandedParticipant({ id, onClose }: { id: string; onClose: () => void }) {
  const p = useParticipants().find((x) => x.id === id)
  const { speaking } = useRoomContext()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    if (!p) onClose()
  }, [p, onClose])
  if (!p) return null
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-label={`${p.name} camera`} onClick={onClose}>
      <div className="relative w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <VideoTile
          stream={p.stream}
          version={p.version}
          name={p.name}
          isLocal={p.isLocal}
          camOn={p.camOn}
          micMuted={p.micMuted}
          speaking={speaking.has(p.isLocal ? 'self' : p.id)}
          reconnecting={p.reconnecting}
          rttMs={p.rttMs}
          className="aspect-video w-full rounded-3xl border border-gold/30 shadow-2xl"
        />
        <button
          className="glass absolute top-3 right-3 z-30 flex h-9 w-9 items-center justify-center rounded-full text-cream hover:text-gold-bright"
          onClick={onClose}
          aria-label="Close"
          autoFocus
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

/** Bottom sheet for phones (people, media station, more). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[62] flex flex-col justify-end" role="dialog" aria-label={title}>
      <button className="absolute inset-0 bg-black/30" onClick={onClose} aria-label={`Close ${title}`} />
      <div className="safe-pb relative max-h-[80svh] overflow-y-auto rounded-t-3xl border-t border-gold/20 bg-panel/95 pb-3 shadow-[0_-20px_50px_-20px_rgb(0_0_0/0.9)] backdrop-blur-2xl animate-sheet-up">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-panel/95 px-4 pt-2 pb-2">
          <span className="font-display text-xl text-cream">{title}</span>
          <button className="rounded-full p-2 text-cream/75 hover:bg-white/10" onClick={onClose} aria-label={`Close ${title}`}>
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** Phone bottom bar: Chat · People · (Play | Media) · Media · More. */
export function MobileNav({
  onChat,
  onPeople,
  onMedia,
  onMore,
  unread,
  peopleCount,
}: {
  onChat: () => void
  onPeople: () => void
  onMedia: () => void
  onMore: () => void
  unread: number
  peopleCount: number
}) {
  const { ctl, snap } = useRoomContext()
  const canPlay = !!snap.loadedMedia
  const item = 'relative flex flex-1 flex-col items-center gap-1 py-1.5 text-[11px] text-cream/80 active:text-gold-bright'
  return (
    <nav aria-label="Theatre" className="safe-pb relative z-30 mx-2 mb-2 flex items-center rounded-[26px] border border-gold/15 bg-[#120b0c]/90 px-1 pt-1.5 backdrop-blur-xl">
      <button className={item} onClick={onChat} aria-label={unread ? `Chat (${unread} new)` : 'Chat'}>
        <MessageSquare className="h-5 w-5" strokeWidth={1.6} /> Chat
        {unread > 0 && (
          <span className="absolute top-0.5 right-[28%] flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-[#1c1006]">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      <button className={item} onClick={onPeople} aria-label={`People (${peopleCount})`}>
        <Users className="h-5 w-5" strokeWidth={1.6} /> People
      </button>
      <button
        className="-mt-5 flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-gold/70 bg-[radial-gradient(circle_at_50%_35%,#3a1418,#120b0c)] text-gold-bright shadow-[0_0_30px_-6px_rgb(240_190_90/0.7)] active:scale-95"
        onClick={canPlay ? () => ctl.sync.togglePlay() : onMedia}
        aria-label={canPlay ? (snap.sync.isPlaying ? 'Pause for everyone' : 'Play for everyone') : 'Choose something to watch'}
      >
        {canPlay && snap.sync.isPlaying ? <Pause className="h-7 w-7" /> : <Play className="ml-1 h-7 w-7" />}
      </button>
      <button className={item} onClick={onMedia} aria-label="Media">
        <Link2 className="h-5 w-5" strokeWidth={1.6} /> Media
      </button>
      <button className={item} onClick={onMore} aria-label="More">
        <MoreHorizontal className="h-5 w-5" strokeWidth={1.6} /> More
      </button>
    </nav>
  )
}
