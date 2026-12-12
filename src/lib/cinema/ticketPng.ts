import { moodById } from './atmosphere'
import type { TicketDetails } from '../../components/invite/CinemaTicket'

const W = 1800
const H = 900
const STUB_X = 1310
const SERIF = '"Cormorant Garamond", Georgia, serif'
const SANS = '"Inter Variable", Inter, system-ui, sans-serif'

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

/** Shrinks a font until the text fits. */
function fit(ctx: CanvasRenderingContext2D, text: string, font: (px: number) => string, start: number, max: number) {
  let px = start
  ctx.font = font(px)
  while (ctx.measureText(text).width > max && px > 24) ctx.font = font((px -= 2))
  return px
}

function gold(ctx: CanvasRenderingContext2D, y0: number, y1: number) {
  const g = ctx.createLinearGradient(0, y0, 0, y1)
  g.addColorStop(0, '#fbe6a8')
  g.addColorStop(0.5, '#e7bd62')
  g.addColorStop(1, '#b9852f')
  return g
}

function reel(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save()
  ctx.fillStyle = gold(ctx, cy - r, cy + r)
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55, r * 0.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/**
 * Draws the invitation as a 1800×900 PNG from the same live details the on-screen
 * ticket shows, with the on-screen QR (so the image encodes the real invite URL).
 */
export async function renderTicketPng(t: TicketDetails, qr: HTMLCanvasElement | null): Promise<Blob | null> {
  await Promise.all([
    document.fonts.load(`600 italic 110px ${SERIF}`),
    document.fonts.load(`600 64px ${SERIF}`),
    document.fonts.load(`500 28px ${SANS}`),
  ]).catch(() => {})
  const [cluster, moodImg] = await Promise.all([loadImage('/assets/auracinema/deco/cinema-cluster.webp'), loadImage(moodById(t.moodId).image)])

  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')
  if (!ctx) return null

  const pad = 30
  const holes: Array<[number, number, number]> = [
    [STUB_X, pad, 34],
    [STUB_X, H - pad, 34],
    [pad, H / 2, 28],
    [W - pad, H / 2, 28],
  ]

  // Ticket body
  const bg = ctx.createRadialGradient(W * 0.3, H * 0.2, 40, W * 0.45, H * 0.55, W * 0.75)
  bg.addColorStop(0, '#681a2c')
  bg.addColorStop(0.5, '#3a0b16')
  bg.addColorStop(1, '#17060a')
  roundRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 40)
  ctx.fillStyle = bg
  ctx.fill()
  ctx.save()
  ctx.shadowColor = 'rgba(244, 196, 110, 0.55)'
  ctx.shadowBlur = 22
  ctx.lineWidth = 4
  ctx.strokeStyle = '#e9c46a'
  ctx.stroke()
  ctx.restore()

  // Top light
  const glow = ctx.createRadialGradient(830, pad, 10, 830, pad, 520)
  glow.addColorStop(0, 'rgba(255, 205, 120, 0.32)')
  glow.addColorStop(1, 'rgba(255, 205, 120, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(pad, pad, STUB_X - pad, 520)

  // Inner frames
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(214, 168, 78, 0.55)'
  roundRect(ctx, pad + 26, pad + 26, STUB_X - pad - 26 - 52, H - pad * 2 - 52, 22)
  ctx.stroke()
  roundRect(ctx, STUB_X + 26, pad + 26, W - pad - STUB_X - 52, H - pad * 2 - 52, 22)
  ctx.stroke()

  // Perforation
  ctx.save()
  ctx.strokeStyle = '#f4d283'
  ctx.lineWidth = 3
  ctx.setLineDash([14, 12])
  ctx.beginPath()
  ctx.moveTo(STUB_X, pad + 44)
  ctx.lineTo(STUB_X, H - pad - 44)
  ctx.stroke()
  ctx.restore()

  // Punch the notches, then rim them in gold
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  for (const [x, y, r] of holes) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
  ctx.save()
  roundRect(ctx, pad, pad, W - pad * 2, H - pad * 2, 40)
  ctx.clip()
  ctx.strokeStyle = '#e9c46a'
  ctx.lineWidth = 4
  for (const [x, y, r] of holes) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()

  if (cluster) {
    const w = 330
    ctx.drawImage(cluster, 78, H - pad - 70 - (w * cluster.height) / cluster.width, w, (w * cluster.height) / cluster.width)
  }

  // Main text
  const cx = 860
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `600 66px ${SERIF}`
  const brandW = ctx.measureText('AuraCinema').width
  reel(ctx, cx - brandW / 2 - 46, 150, 34)
  ctx.fillStyle = gold(ctx, 110, 175)
  ctx.fillText('AuraCinema', cx + 22, 172)

  ctx.fillStyle = 'rgba(246, 234, 212, 0.88)'
  ctx.font = `500 36px ${SERIF}`
  ctx.fillText(t.headline, cx, 236)

  fit(ctx, t.theatre, (px) => `italic 600 ${px}px ${SERIF}`, 112, 820)
  ctx.fillStyle = gold(ctx, 260, 360)
  ctx.fillText(t.theatre, cx, 352)

  ctx.fillStyle = 'rgba(246, 234, 212, 0.78)'
  ctx.font = `400 27px ${SANS}`
  ctx.fillText(t.tagline, cx, 410)

  // Detail chips
  const chips: Array<[string, string]> = [
    ['Host', t.host],
    ['Seats', t.seats],
    ['Access', t.access],
    ['Ambience', moodById(t.moodId).label],
  ]
  // Fits between the film-reel art (left) and the perforation (x = STUB_X).
  const widths = [214, 160, 170, 270]
  const gap = 14
  const total = widths.reduce((a, b) => a + b, 0) + gap * 3
  let x = 856 - total / 2
  ctx.textAlign = 'left'
  chips.forEach(([label, value], i) => {
    const cw = widths[i]
    const y = 470
    roundRect(ctx, x, y, cw, 104, 18)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(214, 168, 78, 0.35)'
    ctx.lineWidth = 2
    ctx.stroke()
    if (label === 'Ambience' && moodImg) {
      ctx.save()
      roundRect(ctx, x + 16, y + 30, 52, 40, 8)
      ctx.clip()
      ctx.drawImage(moodImg, moodImg.width * 0.32, moodImg.height * 0.1, moodImg.width * 0.36, moodImg.height * 0.45, x + 16, y + 30, 52, 40)
      ctx.restore()
    }
    const tx = label === 'Ambience' && moodImg ? x + 82 : x + 20
    ctx.fillStyle = 'rgba(246, 234, 212, 0.6)'
    ctx.font = `400 21px ${SANS}`
    ctx.fillText(label, tx, y + 42)
    ctx.fillStyle = '#f6ead4'
    fit(ctx, value, (px) => `500 ${px}px ${SANS}`, 26, cw - (tx - x) - 14)
    ctx.fillText(value, tx, y + 78)
    x += cw + gap
  })

  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(246, 234, 212, 0.55)'
  ctx.font = `400 21px ${SANS}`
  ctx.fillText('Open the link or scan the code · Private, peer-to-peer · No account needed', cx, 650)

  // Stub
  const sx = (STUB_X + W - pad) / 2
  ctx.fillStyle = '#f4d283'
  ctx.font = `600 32px ${SERIF}`
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '8px'
  ctx.fillText('★ THEATRE PASS ★', sx, 152)
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px'
  const qs = 300
  roundRect(ctx, sx - qs / 2 - 18, 196, qs + 36, qs + 36, 26)
  ctx.save()
  ctx.shadowColor = 'rgba(244, 210, 131, 0.6)'
  ctx.shadowBlur = 30
  ctx.fillStyle = '#f6ead4'
  ctx.fill()
  ctx.restore()
  if (qr) {
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(qr, sx - qs / 2, 214, qs, qs)
  }
  ctx.fillStyle = '#f6ead4'
  ctx.font = `500 38px ${SERIF}`
  ctx.fillText('Scan to Join', sx, 600)
  if (t.code) {
    ctx.fillStyle = 'rgba(246, 234, 212, 0.55)'
    fit(ctx, t.code, (px) => `400 ${px}px ui-monospace, Consolas, monospace`, 20, 380)
    ctx.fillText(t.code, sx, 646)
  }

  return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/png'))
}

export async function downloadTicketPng(t: TicketDetails, qr: HTMLCanvasElement | null) {
  const blob = await renderTicketPng(t, qr)
  if (!blob) return false
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `AuraCinema-${t.theatre.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'invitation'}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return true
}
