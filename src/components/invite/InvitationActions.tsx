import { Check, Copy, Download, Hash, Loader2, QrCode, RefreshCw, Share2, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { play } from '../../lib/cinema/sound'
import { downloadTicketPng, renderTicketPng } from '../../lib/cinema/ticketPng'
import { copyText } from '../../lib/util'
import type { TicketDetails } from './CinemaTicket'

type Props = {
  details: TicketDetails
  qrRef: RefObject<HTMLCanvasElement | null>
  /** Only offered before anyone could have used the link (see EntryFlow). */
  onRevoke?: () => void
}

/** Share · Copy link · Download PNG · Copy code · Show QR (· Revoke) — all on the real invite. */
export default function InvitationActions({ details, qrRef, onRevoke }: Props) {
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [confirmRevoke, setConfirmRevoke] = useState(false)

  const flash = (k: string) => {
    setDone(k)
    play('tap')
    setTimeout(() => setDone((d) => (d === k ? null : d)), 2000)
  }
  const message = `You're invited to "${details.theatre}" — a private AuraCinema theatre hosted by ${details.host}. Join here: ${details.link}`

  const share = async () => {
    if (typeof navigator.share !== 'function') {
      // No native share sheet (most desktop browsers): copy a ready-to-send message instead.
      if (await copyText(message)) flash('share')
      return
    }
    setBusy('share')
    try {
      // Phones that can share files get the ticket image too; the link always travels.
      const blob = await renderTicketPng(details, qrRef.current)
      const file = blob ? new File([blob], 'AuraCinema-invitation.png', { type: 'image/png' }) : null
      const withFile = file && navigator.canShare?.({ files: [file] })
      await navigator.share({
        title: `AuraCinema · ${details.theatre}`,
        text: `You're invited to "${details.theatre}" — a private AuraCinema theatre hosted by ${details.host}.`,
        url: details.link,
        ...(withFile ? { files: [file] } : {}),
      })
    } catch {
      /* cancelled */
    } finally {
      setBusy(null)
    }
  }

  const download = async () => {
    setBusy('png')
    const ok = await downloadTicketPng(details, qrRef.current)
    setBusy(null)
    if (ok) flash('png')
  }

  const canShare = typeof navigator.share === 'function'

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center">
        <button className="btn-gold cine-focus col-span-2 px-6 py-3 text-[15px] sm:col-span-1" onClick={() => void share()} disabled={busy === 'share'} title={canShare ? 'Open your device’s share sheet' : 'Copies a ready-to-send invitation message'}>
          {busy === 'share' ? <Loader2 className="h-4 w-4 animate-spin" /> : done === 'share' ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
          {done === 'share' ? 'Invitation copied — paste it anywhere' : 'Share Invitation'}
        </button>
        <button className="btn-outline-gold cine-focus col-span-2 px-5 py-3 text-[15px] sm:col-span-1" onClick={() => void copyText(details.link).then((ok) => ok && flash('link'))}>
          {done === 'link' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {done === 'link' ? 'Link copied' : 'Copy Invitation Link'}
        </button>
        <Small onClick={() => void download()} busy={busy === 'png'} done={done === 'png'} icon={<Download className="h-4 w-4" />} label="Download ticket" doneLabel="Saved" />
        {details.code && (
          <Small
            onClick={() => void copyText(details.code!).then((ok) => ok && flash('code'))}
            done={done === 'code'}
            icon={<Hash className="h-4 w-4" />}
            label="Copy room code"
            doneLabel="Code copied"
          />
        )}
        <Small onClick={() => setQrOpen(true)} icon={<QrCode className="h-4 w-4" />} label="Show QR" />
        {onRevoke && (
          <Small onClick={() => setConfirmRevoke(true)} icon={<RefreshCw className="h-4 w-4" />} label="New link (revoke)" />
        )}
      </div>

      {confirmRevoke && onRevoke && (
        <div role="alertdialog" aria-label="Revoke invitation" className="mt-3 rounded-2xl border border-amber-300/30 bg-black/45 p-4 text-left text-[13px] text-cream/85">
          <p>
            Make a fresh link and key? <strong className="text-cream">The current link stops working</strong> — this theatre will open under the new one, so
            anyone holding the old link can never get in. Do this before you share it, or if it went to the wrong person.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              className="btn-gold cine-focus px-4 py-2 text-sm"
              onClick={() => {
                setConfirmRevoke(false)
                onRevoke()
              }}
            >
              <RefreshCw className="h-4 w-4" /> Revoke & make new link
            </button>
            <button className="btn-outline-gold cine-focus px-4 py-2 text-sm" onClick={() => setConfirmRevoke(false)}>
              Keep this link
            </button>
          </div>
        </div>
      )}

      {qrOpen && <QrOverlay link={details.link} title={details.theatre} onClose={() => setQrOpen(false)} />}
    </div>
  )
}

function Small({
  onClick,
  icon,
  label,
  doneLabel,
  done,
  busy,
}: {
  onClick: () => void
  icon: React.ReactNode
  label: string
  doneLabel?: string
  done?: boolean
  busy?: boolean
}) {
  return (
    <button
      className="cine-focus flex items-center justify-center gap-2 rounded-full border border-white/12 bg-black/30 px-4 py-2.5 text-[13px] text-cream/90 transition hover:border-gold/40 hover:bg-gold/10"
      onClick={onClick}
      disabled={busy}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : done ? <Check className="h-4 w-4 text-emerald-300" /> : icon}
      {done && doneLabel ? doneLabel : label}
    </button>
  )
}

/** Big, high-contrast QR for scanning across a room. */
function QrOverlay({ link, title, onClose }: { link: string; title: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm animate-fade-in" onClick={onClose} role="dialog" aria-modal="true" aria-label="Invitation QR code">
      <div className="relative rounded-[28px] border border-gold/40 bg-[#1d070c] p-6 text-center shadow-[0_0_60px_-10px_rgb(244_210_131/0.45)]" onClick={(e) => e.stopPropagation()}>
        <button className="cine-focus absolute top-3 right-3 rounded-full p-1.5 text-cream/70 hover:bg-white/10" onClick={onClose} aria-label="Close QR code">
          <X className="h-4 w-4" />
        </button>
        <p className="font-display text-sm tracking-[0.3em] text-gold-bright uppercase">★ Theatre Pass ★</p>
        <p className="font-display mt-1 max-w-[16rem] truncate text-2xl text-cream">{title}</p>
        <div className="mx-auto mt-4 w-fit rounded-2xl bg-white p-4">
          <QRCodeSVG value={link} size={Math.min(280, window.innerWidth - 120)} level="M" title="Scan to join" />
        </div>
        <p className="mt-3 text-sm text-cream/70">Scan with a phone camera to open the invitation</p>
      </div>
    </div>,
    document.body,
  )
}
