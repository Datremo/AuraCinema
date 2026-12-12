import { Moon, SlidersHorizontal, Sun, Sunrise, Sunset } from 'lucide-react'
import type { MoodId } from './atmosphere'

export const MOOD_ICON: Record<MoodId, typeof Sun> = {
  morning: Sunrise,
  daytime: Sun,
  evening: Sunset,
  night: Moon,
  custom: SlidersHorizontal,
}
