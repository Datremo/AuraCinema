/**
 * Auto-crop for shared tabs / screens: a tab cast sends the whole page, so the movie
 * arrives surrounded by the site's black margins (and the host's own window shape).
 * We sample a tiny copy of the picture, find the bright rectangle, and the stage zooms
 * that rectangle to fill the screen. Runs on the viewer only; nothing is sent anywhere.
 */
export type ContentBox = { x0: number; y0: number; x1: number; y1: number }

const W = 160
const H = 90
const BRIGHT = 22 // luminance (0–255) that counts as picture, not a black bar
const LINE_FRACTION = 0.18 // share of a row/column that must be picture

let canvas: HTMLCanvasElement | null = null

/** Longest run of `true`, allowing `gap` false entries inside it. */
const longestRun = (flags: boolean[], gap: number): [number, number] | null => {
  let best: [number, number] | null = null
  let start = -1
  let lastTrue = -1
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i]
    if (on) {
      if (start < 0 || i - lastTrue > gap + 1) start = i
      lastTrue = i
      if (!best || lastTrue - start > best[1] - best[0]) best = [start, lastTrue]
    }
  }
  return best
}

/** The picture's bright rectangle, normalised 0–1, or null when the frame is too dark to judge. */
export const detectContentBox = (video: HTMLVideoElement): ContentBox | null => {
  if (!video.videoWidth || !video.videoHeight) return null
  canvas ??= document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  try {
    ctx.drawImage(video, 0, 0, W, H)
  } catch {
    return null
  }
  const { data } = ctx.getImageData(0, 0, W, H)
  const bright = new Uint8Array(W * H)
  let total = 0
  for (let i = 0, p = 0; i < bright.length; i++, p += 4) {
    const lum = (data[p] * 2 + data[p + 1] * 5 + data[p + 2]) >> 3
    if (lum > BRIGHT) {
      bright[i] = 1
      total++
    }
  }
  if (total < W * H * 0.06) return null // night scene or fade: keep the last crop

  const rows: boolean[] = []
  for (let y = 0; y < H; y++) {
    let n = 0
    for (let x = 0; x < W; x++) n += bright[y * W + x]
    rows.push(n > W * LINE_FRACTION)
  }
  const r = longestRun(rows, 2)
  if (!r || r[1] - r[0] < H * 0.25) return null

  const cols: boolean[] = []
  const rh = r[1] - r[0] + 1
  for (let x = 0; x < W; x++) {
    let n = 0
    for (let y = r[0]; y <= r[1]; y++) n += bright[y * W + x]
    cols.push(n > rh * LINE_FRACTION)
  }
  const c = longestRun(cols, 3)
  if (!c || c[1] - c[0] < W * 0.25) return null

  // A pixel of margin so a soft edge is never cut.
  return {
    x0: Math.max(0, c[0] / W - 0.006),
    y0: Math.max(0, r[0] / H - 0.01),
    x1: Math.min(1, (c[1] + 1) / W + 0.006),
    y1: Math.min(1, (r[1] + 1) / H + 0.01),
  }
}

export const FULL_BOX: ContentBox = { x0: 0, y0: 0, x1: 1, y1: 1 }

export const sameBox = (a: ContentBox, b: ContentBox, tol = 0.03) =>
  Math.abs(a.x0 - b.x0) < tol && Math.abs(a.y0 - b.y0) < tol && Math.abs(a.x1 - b.x1) < tol && Math.abs(a.y1 - b.y1) < tol

/** Bars worth removing? (Under ~6% of the frame is not worth a zoom.) */
export const hasBars = (b: ContentBox) => (b.x1 - b.x0) * (b.y1 - b.y0) < 0.94

/** CSS transform that zooms `box` of a contain-fitted video to fill its container. */
export const cropTransform = (box: ContentBox, vw: number, vh: number, cw: number, ch: number): string => {
  if (!vw || !vh || !cw || !ch || !hasBars(box)) return 'none'
  const k = Math.min(cw / vw, ch / vh)
  const bw = (box.x1 - box.x0) * vw * k
  const bh = (box.y1 - box.y0) * vh * k
  const z = Math.min(3, cw / bw, ch / bh)
  if (z < 1.03) return 'none'
  const dx = ((box.x0 + box.x1) / 2 - 0.5) * vw * k
  const dy = ((box.y0 + box.y1) / 2 - 0.5) * vh * k
  return `scale(${z.toFixed(4)}) translate(${(-dx).toFixed(1)}px, ${(-dy).toFixed(1)}px)`
}
