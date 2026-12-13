import { useId } from 'react'

/**
 * The original vector AuraCinema emblem (golden reel, optional laurels), kept for the curtain intro.
 * Vector (crisp at any size, ~1 KB) — the supplied emblem artwork has the wordmark
 * baked into the picture, and the brand name is always set in real type instead.
 */
export default function ClassicEmblem({ size = 40, laurels = false, className = '' }: { size?: number; laurels?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '')
  const g = `g${id}`
  const s = `s${id}`
  const w = laurels ? size * 1.9 : size
  return (
    <svg
      width={w}
      height={size}
      viewBox={laurels ? '-45 0 190 100' : '0 0 100 100'}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff0c4" />
          <stop offset="0.35" stopColor="#f4cf78" />
          <stop offset="0.7" stopColor="#d49a3c" />
          <stop offset="1" stopColor="#8f5d1e" />
        </linearGradient>
        <radialGradient id={s} cx="0.5" cy="0.45" r="0.6">
          <stop offset="0" stopColor="#3a1a0c" />
          <stop offset="1" stopColor="#120806" />
        </radialGradient>
      </defs>
      {laurels && (
        <g fill={`url(#${g})`}>
          {[-1, 1].map((side) => (
            <g key={side} transform={side === 1 ? 'translate(100 0) scale(-1 1)' : undefined}>
              <path d="M2 86 C -16 64 -20 38 -6 14" stroke={`url(#${g})`} strokeWidth="2.4" fill="none" strokeLinecap="round" />
              {[0, 1, 2, 3, 4, 5].map((i) => {
                const t = i / 5
                const x = 2 - 20 * Math.sin(t * 2.4) + 8 * t
                const y = 84 - 70 * t
                const rot = -50 + t * 70
                return (
                  <g key={i}>
                    <ellipse cx={x - 7} cy={y} rx="8" ry="3.4" transform={`rotate(${rot} ${x - 7} ${y})`} />
                    <ellipse cx={x + 3} cy={y - 5} rx="7" ry="3" transform={`rotate(${rot - 70} ${x + 3} ${y - 5})`} />
                  </g>
                )
              })}
            </g>
          ))}
        </g>
      )}
      <circle cx="50" cy="50" r="46" fill={`url(#${g})`} />
      <circle cx="50" cy="50" r="41" fill={`url(#${s})`} />
      <circle cx="50" cy="50" r="38" fill={`url(#${g})`} opacity="0.95" />
      {[0, 60, 120, 180, 240, 300].map((a) => {
        const r = (a * Math.PI) / 180
        return <circle key={a} cx={50 + 22 * Math.sin(r)} cy={50 - 22 * Math.cos(r)} r="9.5" fill={`url(#${s})`} />
      })}
      <circle cx="50" cy="50" r="7" fill={`url(#${s})`} />
      <circle cx="50" cy="50" r="3.2" fill={`url(#${g})`} />
    </svg>
  )
}
