import { Lock, Users, UserRound } from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import type { CSSProperties, ReactNode, Ref } from 'react'
import { moodById, type MoodId } from '../../lib/cinema/atmosphere'
import CinemaEmblem from '../landing/CinemaEmblem'

export type TicketDetails = {
  headline: string
  theatre: string
  tagline: string
  host: string
  seats: string
  access: string
  moodId: MoodId
  /** The real invitation URL — the QR encodes exactly this. */
  link: string
  code?: string
}

type Props = TicketDetails & {
  orientation: 'horizontal' | 'vertical'
  /** Buttons rendered on the ticket itself (Join, Copy…). */
  actions?: ReactNode
  qrRef?: Ref<HTMLCanvasElement>
  className?: string
}

/** Punches round notches into a ticket piece (CSS mask, so the gold rim follows the cut). */
const notches = (holes: Array<[string, string, number]>): CSSProperties => {
  const layers = holes.map(([x, y, r]) => `radial-gradient(circle ${r}px at ${x} ${y}, transparent ${r}px, #000 ${r + 0.6}px)`).join(', ')
  return {
    maskImage: layers,
    WebkitMaskImage: layers,
    maskComposite: 'intersect',
    WebkitMaskComposite: holes.length > 1 ? 'source-in' : undefined,
  } as CSSProperties
}

const velvet =
  'bg-[radial-gradient(ellipse_at_28%_18%,#64172a_0%,#3a0b16_45%,#1d070c_100%)] shadow-[inset_0_1px_0_rgb(255_220_150/0.18)]'

/**
 * AuraCinema admission ticket: a main body and a detachable QR stub. Every field
 * is live data from the room / invite — nothing is baked into an image.
 */
export default function CinemaTicket({ orientation, actions, qrRef, className = '', ...t }: Props) {
  const mood = moodById(t.moodId)
  const h = orientation === 'horizontal'
  const notch = h ? 20 : 18

  const mainHoles: Array<[string, string, number]> = h
    ? [
        ['100%', '0', notch],
        ['100%', '100%', notch],
        ['0', '50%', 16],
      ]
    : [
        ['0', '100%', notch],
        ['100%', '100%', notch],
      ]
  const stubHoles: Array<[string, string, number]> = h
    ? [
        ['0', '0', notch],
        ['0', '100%', notch],
        ['100%', '50%', 16],
      ]
    : [
        ['0', '0', notch],
        ['100%', '0', notch],
      ]

  return (
    <div
      className={`relative flex w-full ${h ? 'flex-row' : 'flex-col'} ${className}`}
      // A crisp gold rim + warm glow that follows the punched outline.
      style={{ filter: 'drop-shadow(0 0 0.7px #f4d283) drop-shadow(0 0 0.7px #d6a84e) drop-shadow(0 0 26px rgb(240 180 80 / 0.28))' }}
    >
      {/* ── Main body ── */}
      <section
        className={`relative min-w-0 ${h ? 'flex-1 rounded-l-[22px]' : 'rounded-t-[22px]'} ${velvet}`}
        style={notches(mainHoles)}
        aria-label="Invitation"
      >
        <div className="pointer-events-none absolute inset-[14px] rounded-[14px] border border-gold/45" />
        <div className="pointer-events-none absolute inset-[19px] rounded-[11px] border border-gold/15" />
        <div className="pointer-events-none absolute inset-x-[20%] top-0 h-24 bg-[radial-gradient(ellipse_at_50%_0%,rgb(255_200_110/0.28),transparent_70%)]" />

        <div className={`relative flex ${h ? 'items-center gap-2 px-8 py-8 xl:px-10' : 'flex-col px-6 pt-7 pb-8'}`}>
          {h && (
            <img
              src="/assets/auracinema/deco/cinema-cluster.webp"
              alt=""
              className="pointer-events-none -ml-2 hidden w-[24%] max-w-[210px] shrink-0 self-end drop-shadow-[0_14px_24px_rgb(0_0_0/0.7)] md:block"
              decoding="async"
            />
          )}
          <div className="min-w-0 flex-1 text-center">
            <div className="flex items-center justify-center gap-2.5">
              <CinemaEmblem size={h ? 44 : 38} laurels />
              <span className="font-display gold-text text-[clamp(1.7rem,3vw,2.3rem)] leading-none font-semibold">AuraCinema</span>
            </div>
            <p className="font-display mt-2 text-[clamp(1.05rem,1.7vw,1.3rem)] text-cream/85">{t.headline}</p>
            <h2 className="font-display gold-text mt-1 text-[clamp(2.2rem,5vw,3.7rem)] leading-[1.02] font-semibold break-words italic">{t.theatre}</h2>
            <p className="mt-2 text-[14px] text-cream/75">{t.tagline}</p>

            <dl className={`mt-5 grid gap-2 text-left ${h ? 'grid-cols-[repeat(auto-fit,minmax(7.25rem,1fr))]' : 'grid-cols-2'}`}>
              <Chip icon={<UserRound className="h-5 w-5" />} label="Host" value={t.host} />
              <Chip icon={<Users className="h-5 w-5" />} label="Seats" value={t.seats} />
              <Chip icon={<Lock className="h-5 w-5" />} label="Access" value={t.access} />
              <Chip
                icon={
                  <span
                    className="block h-6 w-8 rounded-md border border-gold/40"
                    style={{ backgroundImage: `url(${mood.image})`, backgroundSize: '420%', backgroundPosition: '50% 34%' }}
                  />
                }
                label="Ambience"
                value={mood.label}
              />
            </dl>

            {actions && <div className="mt-5">{actions}</div>}
          </div>
        </div>
      </section>

      {/* ── Perforation ── */}
      <div
        aria-hidden="true"
        className={`${velvet} ${
          h
            ? 'w-px bg-[repeating-linear-gradient(180deg,#f4d283_0_7px,transparent_7px_13px)] my-[22px]'
            : 'h-px bg-[repeating-linear-gradient(90deg,#f4d283_0_7px,transparent_7px_13px)] mx-[22px]'
        }`}
      />

      {/* ── Detachable stub ── */}
      <section
        className={`relative flex shrink-0 flex-col items-center justify-center text-center ${
          h ? 'w-[27%] min-w-[210px] rounded-r-[22px] px-5 py-8' : 'rounded-b-[22px] px-6 pt-6 pb-7'
        } ${velvet}`}
        style={notches(stubHoles)}
        aria-label="Theatre pass"
      >
        <div className="pointer-events-none absolute inset-[14px] rounded-[14px] border border-gold/45" />
        <p className="font-display relative text-[15px] font-semibold tracking-[0.32em] text-gold-bright uppercase">★ Theatre Pass ★</p>
        <div className="relative mt-4 rounded-2xl bg-cream p-2.5 shadow-[0_0_30px_-6px_rgb(244_210_131/0.6)]">
          <QRCodeCanvas
            ref={qrRef}
            value={t.link}
            size={h ? 148 : 156}
            level="M"
            marginSize={0}
            bgColor="#f6ead4"
            fgColor="#2a0a10"
            title="Invitation QR code — scan to join"
          />
        </div>
        <p className="font-display relative mt-3 text-lg text-cream">Scan to Join</p>
        {t.code && <p className="relative mt-1 max-w-full truncate font-mono text-[11px] text-cream/55" title="Room code">{t.code}</p>}
      </section>
    </div>
  )
}

function Chip({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-gold/20 bg-black/25 px-3 py-2">
      <span className="shrink-0 text-gold">{icon}</span>
      <span className="min-w-0">
        <dt className="text-[11px] text-cream/60">{label}</dt>
        <dd className="text-[14px] leading-snug font-medium break-words text-cream">{value}</dd>
      </span>
    </div>
  )
}
