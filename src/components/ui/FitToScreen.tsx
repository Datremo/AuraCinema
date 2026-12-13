import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Shows its content whole, in one frame: when it's taller than the space available it is
 * scaled down (never up) to fit, keeping every proportion, like a poster on a screen.
 * Below `minScale` it stops shrinking and the page scrolls instead, so text stays readable.
 * `availableHeight` says how much height the content may use (defaults to the window).
 */
export default function FitToScreen({
  children,
  availableHeight,
  minScale = 0.6,
  className = '',
}: {
  children: ReactNode
  availableHeight?: () => number
  minScale?: number
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState<{ scale: number; height: number } | null>(null)
  const avail = useRef(availableHeight)
  useLayoutEffect(() => {
    avail.current = availableHeight
  })

  useLayoutEffect(() => {
    const b = box.current
    const i = inner.current
    if (!b || !i) return
    const measure = () => {
      const natural = i.offsetHeight // transforms don't change layout size
      const room = avail.current ? avail.current() : window.innerHeight
      if (!natural || room <= 0) return
      const scale = Math.max(minScale, Math.min(1, room / natural))
      setFit((cur) =>
        cur && Math.abs(cur.scale - scale) < 0.004 && Math.abs(cur.height - natural * scale) < 1 ? cur : { scale, height: natural * scale },
      )
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(i)
    ro.observe(b)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [minScale])

  const scale = fit?.scale ?? 1
  return (
    <div ref={box} className={`w-full ${className}`} style={fit ? { height: fit.height } : undefined}>
      <div ref={inner} style={scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top center' } : undefined}>
        {children}
      </div>
    </div>
  )
}
