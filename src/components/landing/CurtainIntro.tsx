import gsap from 'gsap'
import { Volume2, VolumeX } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isSoundOn, onSoundChange, play, setSoundOn } from '../../lib/cinema/sound'
import CinemaEmblem from './ClassicEmblem'

const A = '/assets/auracinema/intro'

type Props = {
  mode: 'full' | 'short'
  /** Portrait phones get the portrait curtain artwork. */
  portrait: boolean
  /** The curtains have parted: the page underneath starts its own reveal. */
  onReveal: () => void
  onDone: () => void
  onSkip: () => void
}

/** Decodes the opening artwork before the first frame so the curtain never pops in half-loaded. */
const decodeAll = (urls: string[], capMs: number) =>
  Promise.race([
    Promise.all(
      urls.map((u) => {
        const img = new Image()
        img.src = u
        return img.decode().catch(() => {})
      }),
    ),
    new Promise((r) => setTimeout(r, capMs)),
  ])

/**
 * The signature opening: dark → golden spotlight → crimson velvet → AuraCinema emblem →
 * the two heavy curtain halves gather to the sides in 3D → the theatre (the real, already
 * mounted homepage) is revealed. ~6 s full, ~1.7 s short. Always skippable.
 */
export default function CurtainIntro({ mode, portrait, onReveal, onDone, onSkip }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const tl = useRef<gsap.core.Timeline | null>(null)
  const cbs = useRef({ onReveal, onDone, onSkip })
  const revealed = useRef(false)
  const [ready, setReady] = useState(false)
  const [sound, setSound] = useState(isSoundOn)

  useEffect(() => {
    cbs.current = { onReveal, onDone, onSkip }
  }, [onReveal, onDone, onSkip])
  useEffect(() => onSoundChange(setSound), [])

  const suffix = portrait ? '-m' : ''
  const images = [`${A}/curtain-left${suffix}.webp`, `${A}/curtain-right${suffix}.webp`, `${A}/frame${suffix}.webp`, `${A}/spotlight.webp`]

  useEffect(() => {
    let alive = true
    void decodeAll(images, 2500).then(() => alive && setReady(true))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portrait])

  const reveal = () => {
    if (revealed.current) return
    revealed.current = true
    cbs.current.onReveal()
  }

  useLayoutEffect(() => {
    if (!ready || !root.current) return
    const ctx = gsap.context(() => {
      const full = mode === 'full'
      const t = gsap.timeline({ defaults: { ease: 'power2.out' }, onComplete: () => cbs.current.onDone() })
      tl.current = t
      // Each half gathers towards its outer edge: squashing it compresses the folds, like real
      // velvet bunching on its track; a slight Y-rotation and skew give the weight of fabric.
      const open = { duration: full ? 1.35 : 1.0, ease: 'power3.inOut' }

      if (full) {
        // 01 · Fade in (0–0.8 s): darkness, then a warm spotlight
        t.fromTo('.ci-spot', { opacity: 0, scale: 0.92 }, { opacity: 0.95, scale: 1, duration: 1.1 }, 0.15)
        // 02 · Curtain appears (0.8–1.5 s)
        t.fromTo('.ci-curtains', { opacity: 0, filter: 'brightness(0.25)' }, { opacity: 1, filter: 'brightness(1)', duration: 1.0 }, 0.6)
        t.to('.ci-black', { opacity: 0, duration: 0.2 }, 1.55)
        t.fromTo('.ci-dust', { opacity: 0 }, { opacity: 1, duration: 1.2 }, 1.0)
        // 03 · Brand reveal (1.5–2.5 s)
        t.call(() => play('chime'), [], 1.55)
        t.fromTo('.ci-glow', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 1.0 }, 1.5)
        t.fromTo('.ci-emblem', { opacity: 0, scale: 0.82, y: 12 }, { opacity: 1, scale: 1, y: 0, duration: 0.9 }, 1.55)
        t.fromTo('.ci-word', { opacity: 0, letterSpacing: '0.35em' }, { opacity: 1, letterSpacing: '0.04em', duration: 1.0 }, 1.75)
        t.fromTo('.ci-tag', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.7 }, 2.05)
        t.to('.ci-brand', { opacity: 0, y: -14, scale: 1.04, duration: 0.55, ease: 'power2.in' }, 2.55)
        t.to('.ci-glow', { opacity: 0, duration: 0.6 }, 2.6)
      } else {
        gsap.set('.ci-curtains, .ci-spot, .ci-dust', { opacity: 1 })
        gsap.set('.ci-black', { opacity: 0 })
        t.fromTo('.ci-brand', { opacity: 0, scale: 0.95 }, { opacity: 1, scale: 1, duration: 0.35 }, 0)
        t.to('.ci-brand', { opacity: 0, duration: 0.3 }, 0.45)
      }

      // 04 · Curtains begin opening (2.5–3.5 s)
      const at = full ? 2.75 : 0.35
      t.call(() => play('curtain'), [], at - 0.05)
      t.to('.ci-left', { ...open, scaleX: 0.2, rotationY: 14, x: '-1.5%' }, at)
      t.to('.ci-right', { ...open, scaleX: 0.2, rotationY: -14, x: '1.5%' }, at)
      t.to('.ci-left', { keyframes: [{ skewY: 0 }, { skewY: -1.2 }, { skewY: 0 }], duration: open.duration, ease: 'none' }, at)
      t.to('.ci-right', { keyframes: [{ skewY: 0 }, { skewY: 1.2 }, { skewY: 0 }], duration: open.duration, ease: 'none' }, at)
      t.fromTo('.ci-fold', { opacity: 0 }, { opacity: 0.75, duration: open.duration, ease: 'power1.in' }, at)
      t.fromTo('.ci-rim', { opacity: 0.9 }, { opacity: 0, duration: open.duration * 0.9 }, at + 0.15)
      t.to('.ci-spot', { opacity: 0.35, duration: 0.9 }, at)

      // 05 · Theatre reveal — the real homepage is already mounted underneath
      t.call(reveal, [], at + open.duration * 0.45)
      // 06/07 · The stage frame and gathered velvet melt into the theatre's own curtains
      t.to('.ci-curtains', { opacity: 0, duration: full ? 1.1 : 0.55, ease: 'power1.inOut' }, at + open.duration * 0.8)
      t.to('.ci-spot, .ci-dust', { opacity: 0, duration: 0.8 }, at + open.duration * 0.8)
      // 08 · Ready (≈6 s full)
      t.to({}, { duration: full ? 0.9 : 0.1 })
    }, root)
    return () => {
      ctx.revert()
      tl.current = null
    }
  }, [ready, mode])

  const skip = () => {
    tl.current?.kill()
    reveal()
    cbs.current.onSkip()
    if (!root.current) return cbs.current.onDone()
    gsap.to(root.current, { opacity: 0, duration: 0.35, onComplete: () => cbs.current.onDone() })
  }

  return (
    <div ref={root} className="fixed inset-0 z-[100] overflow-hidden" role="presentation">
      {/* Before the artwork decodes (and during scene 01) the stage is dark. */}
      <div className="ci-black absolute inset-0 bg-cinema-black" />

      <div className="ci-curtains absolute inset-0 opacity-0" style={{ perspective: '1400px' }}>
        {(['left', 'right'] as const).map((side) => (
          <div
            key={side}
            className={`ci-${side} absolute top-0 bottom-0 will-change-transform`}
            style={{
              [side]: 0,
              width: '50.6%',
              transformOrigin: side === 'left' ? '0% 50%' : '100% 50%',
              backgroundImage: `url(${A}/curtain-${side}${suffix}.webp)`,
              backgroundSize: 'cover',
              backgroundPosition: side === 'left' ? '100% 50%' : '0% 50%',
              boxShadow: side === 'left' ? '18px 0 40px -18px rgb(0 0 0 / 0.9)' : '-18px 0 40px -18px rgb(0 0 0 / 0.9)',
            }}
          >
            {/* deepening shadow as the fabric bunches */}
            <div
              className="ci-fold absolute inset-0 opacity-0"
              style={{
                background:
                  side === 'left'
                    ? 'linear-gradient(90deg, rgb(0 0 0 / 0.15), rgb(20 0 4 / 0.55) 60%, rgb(0 0 0 / 0.85))'
                    : 'linear-gradient(270deg, rgb(0 0 0 / 0.15), rgb(20 0 4 / 0.55) 60%, rgb(0 0 0 / 0.85))',
              }}
            />
            {/* golden light catching the leading edge */}
            <div
              className="ci-rim absolute top-0 bottom-0 w-10"
              style={{
                [side === 'left' ? 'right' : 'left']: 0,
                background: `linear-gradient(${side === 'left' ? '270deg' : '90deg'}, rgb(255 196 110 / 0.35), transparent)`,
                mixBlendMode: 'screen',
              }}
            />
          </div>
        ))}
        {/* valance + tied-back side drapes stay put */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: `url(${A}/frame${suffix}.webp)`, backgroundSize: '100% 100%', backgroundPosition: 'center top' }}
        />
      </div>

      <img
        src={`${A}/spotlight.webp`}
        alt=""
        className="ci-spot pointer-events-none absolute top-0 left-1/2 w-[min(92vw,900px)] -translate-x-1/2 opacity-0 mix-blend-screen"
        style={{ maskImage: 'linear-gradient(180deg, #000 45%, transparent 88%)', WebkitMaskImage: 'linear-gradient(180deg, #000 45%, transparent 88%)' }}
      />
      <div className="ci-dust pointer-events-none absolute inset-x-[25%] top-[8%] h-[70%] opacity-0">
        {DUST.map((d, i) => (
          <span key={i} className="dust" style={d} />
        ))}
      </div>

      <div className="ci-brand pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="ci-glow absolute h-[46vmin] w-[46vmin] rounded-full bg-[radial-gradient(circle,rgb(255_190_100/0.35),transparent_65%)] opacity-0" />
        <div className="ci-emblem relative opacity-0 drop-shadow-[0_0_28px_rgb(255_190_90/0.55)]">
          <CinemaEmblem size={portrait ? 74 : 92} laurels />
        </div>
        <h1 className="ci-word font-display gold-text relative mt-4 text-[clamp(2.6rem,7vw,5.2rem)] leading-none font-semibold opacity-0">AuraCinema</h1>
        <p className="ci-tag relative mt-4 flex items-center gap-3 text-[11px] tracking-[0.4em] text-gold-bright/90 uppercase opacity-0">
          <span className="h-px w-8 bg-gold/60" /> Your private cinema <span className="h-px w-8 bg-gold/60" />
        </p>
      </div>

      <div className="safe-pb absolute right-0 bottom-0 flex items-center gap-2 p-4 sm:p-6">
        <button
          className="cine-focus flex h-10 w-10 items-center justify-center rounded-full border border-gold/30 bg-black/45 text-cream/85 backdrop-blur hover:text-cream"
          onClick={() => setSoundOn(!sound)}
          aria-label={sound ? 'Turn theatre sound off' : 'Turn theatre sound on'}
          aria-pressed={sound}
          title={sound ? 'Sound on' : 'Sound off'}
        >
          {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>
        <button
          className="cine-focus rounded-full border border-gold/35 bg-black/45 px-4 py-2 text-sm text-cream/90 backdrop-blur hover:border-gold/70 hover:text-cream"
          onClick={skip}
        >
          Skip intro
        </button>
      </div>
    </div>
  )
}

const DUST: React.CSSProperties[] = Array.from({ length: 18 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 9301 + n * 49297) + 1) / 2) % 1
  return {
    left: `${r(1) * 100}%`,
    top: `${30 + r(2) * 65}%`,
    ['--dur' as string]: `${9 + r(3) * 9}s`,
    ['--delay' as string]: `${-r(4) * 12}s`,
    ['--dx' as string]: `${(r(5) - 0.5) * 80}px`,
    ['--o' as string]: `${0.35 + r(6) * 0.5}`,
  }
})
