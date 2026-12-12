import { useEffect, useState } from 'react'
import { MOODS, type MoodId, type MoodPrefs } from '../../lib/cinema/atmosphere'

type Props = {
  mood: MoodPrefs
  layout: 'desktop' | 'mobile' | 'room'
  className?: string
}

/**
 * The theatre scene behind the landing page. Each mood is a complete theatre (screen,
 * seats, curtains, lighting baked in), so only ONE scene shows at a time — cross-faded
 * when the mood changes, never stacked. Mood images load only once they're chosen.
 */
export default function TheatreBackdrop({ mood, layout, className = '' }: Props) {
  const [visited, setVisited] = useState<MoodId[]>([mood.id])
  const [loaded, setLoaded] = useState<Set<MoodId>>(() => new Set())
  const [shown, setShown] = useState<MoodId>(mood.id)

  if (!visited.includes(mood.id)) setVisited([...visited, mood.id])
  // Keep the previous scene up until the new one has actually decoded (no flash to black).
  if (shown !== mood.id && loaded.has(mood.id)) setShown(mood.id)

  useEffect(() => {
    // Warm the cache for the other moods once the page is idle, so switching is instant.
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 2500))
    idle(() => MOODS.forEach((m) => (new Image().src = m.image)))
  }, [])

  return (
    <div className={`tb-scene pointer-events-none absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
      {visited.map((id) => {
        const m = MOODS.find((x) => x.id === id)!
        return (
          <img
            key={id}
            src={m.image}
            alt=""
            decoding="async"
            fetchPriority={id === mood.id ? 'high' : 'low'}
            onLoad={() => setLoaded((s) => new Set(s).add(id))}
            className={`absolute top-0 h-full object-cover transition-opacity duration-[1100ms] ease-out ${
              layout === 'desktop' ? 'left-[21vw] w-[max(100vw,170vh)]' : 'left-0 w-full'
            } ${shown === id ? 'opacity-100' : 'opacity-0'}`}
            style={{
              // Desktop: the projection screen sits right of the headline (as in the approved
              // design); the scene's left edge is feathered into the dark.
              objectPosition: layout === 'desktop' ? '50% 30%' : layout === 'room' ? '50% 34%' : '50% 42%',
              maskImage: layout === 'desktop' ? 'linear-gradient(90deg, transparent 0%, #000 22%)' : undefined,
              WebkitMaskImage: layout === 'desktop' ? 'linear-gradient(90deg, transparent 0%, #000 22%)' : undefined,
              filter: id === 'custom' && mood.hue ? `hue-rotate(${mood.hue}deg)` : undefined,
            }}
          />
        )
      })}

      {layout === 'room' ? (
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,transparent_30%,rgb(7_5_10/0.55)_75%,rgb(7_5_10/0.9)_100%)]" />
      ) : layout === 'desktop' ? (
        <>
          {/* legibility for the hero copy on the left; the screen stays bright on the right */}
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgb(7_5_10/0.9)_0%,rgb(7_5_10/0.6)_30%,rgb(7_5_10/0.05)_50%,transparent_70%)]" />
          <div className="absolute inset-x-0 bottom-0 h-[52%] bg-[linear-gradient(0deg,rgb(7_5_10/0.97)_0%,rgb(7_5_10/0.78)_40%,transparent_100%)]" />
          <div className="absolute inset-x-0 top-0 h-28 bg-[linear-gradient(180deg,rgb(7_5_10/0.75),transparent)]" />
        </>
      ) : (
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(7_5_10/0.85)_0%,rgb(7_5_10/0.45)_11%,transparent_22%,transparent_48%,rgb(7_5_10/0.92)_74%,#07050a_100%)]" />
      )}
    </div>
  )
}
