/**
 * Cinema "mood" (atmosphere) for the entry experience. Saved on this device only.
 * Every mood is a full theatre scene; the same image doubles as its selector thumbnail.
 */
export type MoodId = 'morning' | 'daytime' | 'evening' | 'night' | 'custom'

export type Mood = {
  id: MoodId
  label: string
  /** One-line description for screen readers and tooltips. */
  blurb: string
  image: string
  /** Accent used for selection rings and light spill. */
  accent: string
}

const base = '/assets/auracinema/moods'

export const MOODS: Mood[] = [
  { id: 'morning', label: 'Morning Chill', blurb: 'Sunrise light over misty peaks', image: `${base}/morning.webp`, accent: '#f5b453' },
  { id: 'daytime', label: 'Daytime Binge', blurb: 'Bright, open-sky afternoon', image: `${base}/daytime.webp`, accent: '#9fd36b' },
  { id: 'evening', label: 'Evening Show', blurb: 'Warm sunset glow', image: `${base}/evening.webp`, accent: '#f08a3c' },
  { id: 'night', label: 'Late Night Cinema', blurb: 'Moonlit, low and quiet', image: `${base}/night.webp`, accent: '#7aa2ff' },
  { id: 'custom', label: 'Custom Ambience', blurb: 'Aurora lights — tint it your way', image: `${base}/custom.webp`, accent: '#c77dff' },
]

export const moodById = (id: MoodId) => MOODS.find((m) => m.id === id) ?? MOODS[2]

/** Movie time is any time: the default follows the local clock. */
export const moodForHour = (h: number): MoodId => (h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 17 ? 'daytime' : h >= 17 && h < 21 ? 'evening' : 'night')

const KEY = 'auracinema:mood:v1'

export type MoodPrefs = { id: MoodId; /** Custom Ambience tint, degrees of hue rotation. */ hue: number }

export const loadMood = (): MoodPrefs => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<MoodPrefs> | null
    if (v && MOODS.some((m) => m.id === v.id)) return { id: v.id as MoodId, hue: Number(v.hue) || 0 }
  } catch {
    /* ignore */
  }
  return { id: moodForHour(new Date().getHours()), hue: 0 }
}

export const saveMood = (p: MoodPrefs) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* storage unavailable */
  }
}
