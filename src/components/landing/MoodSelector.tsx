import { Check } from 'lucide-react'
import { MOOD_ICON } from '../../lib/cinema/moodIcons'
import { MOODS, type MoodId, type MoodPrefs } from '../../lib/cinema/atmosphere'
import { play } from '../../lib/cinema/sound'

type Props = {
  value: MoodPrefs
  onChange: (next: MoodPrefs) => void
  /** 'row' = the five landscape cards; 'compact' = small chips (menus, forms). */
  variant?: 'row' | 'compact'
  /** Lower cards (desktop hero, so the row fits above the fold). */
  short?: boolean
  className?: string
}

/** "Choose your cinema mood" — the five atmospheres, thumbnails cropped from the full scenes. */
export default function MoodSelector({ value, onChange, variant = 'row', short = false, className = '' }: Props) {
  const pick = (id: MoodId) => {
    if (id !== value.id) play('tap')
    onChange({ ...value, id })
  }

  return (
    <div className={className}>
      <div
        role="radiogroup"
        aria-label="Cinema mood"
        className={
          variant === 'row'
            ? 'grid grid-cols-2 gap-3 sm:grid-flow-col sm:auto-cols-[minmax(9.5rem,1fr)] sm:grid-cols-none sm:gap-4 sm:overflow-x-auto sm:pb-1 sm:scrollbar-thin sm:snap-x'
            : 'grid grid-cols-5 gap-2'
        }
      >
        {MOODS.map((m) => {
          const Icon = MOOD_ICON[m.id]
          const on = m.id === value.id
          return (
            <button
              key={m.id}
              role="radio"
              aria-checked={on}
              title={`${m.label} — ${m.blurb}`}
              onClick={() => pick(m.id)}
              className={`cine-focus group relative snap-start overflow-hidden text-left transition duration-300 ${
                variant === 'row'
                  ? `${short ? 'aspect-[16/7]' : 'aspect-[16/8.5]'} rounded-2xl max-sm:last:col-span-2 max-sm:last:aspect-[16/4.5]`
                  : 'aspect-square rounded-xl'
              } ${on ? 'ring-2 ring-offset-2 ring-offset-cinema-black' : 'ring-1 ring-white/10 hover:ring-gold/50'}`}
              style={on ? ({ '--tw-ring-color': m.accent } as React.CSSProperties) : undefined}
            >
              {/* the same full-size scene, CSS-cropped into the projection screen */}
              <span
                className="absolute inset-0 bg-cover transition-transform duration-500 group-hover:scale-105"
                style={{
                  backgroundImage: `url(${m.image})`,
                  backgroundSize: variant === 'row' ? '240%' : '420%',
                  backgroundPosition: '50% 34%',
                  filter: m.id === 'custom' && value.hue ? `hue-rotate(${value.hue}deg)` : undefined,
                }}
              />
              <span className="absolute inset-0 bg-[linear-gradient(180deg,transparent_35%,rgb(0_0_0/0.78))]" />
              {variant === 'row' ? (
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 px-2 pb-2.5 text-[13px] font-medium text-cream sm:text-sm">
                  <Icon className="h-4 w-4 shrink-0" style={{ color: m.accent }} /> <span className="truncate">{m.label}</span>
                </span>
              ) : (
                <span className="sr-only">{m.label}</span>
              )}
              {on && (
                <span
                  className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full text-cinema-black"
                  style={{ background: m.accent }}
                >
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      {value.id === 'custom' && (
        <label className="mt-3 flex items-center gap-3 text-xs text-muted">
          <span className="shrink-0">Tint</span>
          <input
            type="range"
            min={-180}
            max={180}
            step={5}
            value={value.hue}
            onChange={(e) => onChange({ ...value, hue: Number(e.target.value) })}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full accent-[#c77dff]"
            style={{ background: 'linear-gradient(90deg,#ff5f6d,#ffc371,#7cff6b,#4facfe,#c77dff,#ff5f6d)' }}
            aria-label="Custom ambience tint"
          />
        </label>
      )}
    </div>
  )
}
