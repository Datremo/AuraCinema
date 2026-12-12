import { useEffect, useState } from 'react'

/**
 * Theatre lighting state, driven by the room's shared playback state — never by a
 * local button press. `isPlaying` comes from the sync engine, which reads the actual
 * player (`!adapter.isPaused()`), so the lights only go down once media is really playing.
 *
 *   idle ─▶ loading ─▶ transition (1.5 s) ─▶ immersive
 *                          ▲                    │ pause
 *                          └──── paused ◀───────┘
 *
 * Stalls while playing stay "immersive": the lights don't bounce on every buffer.
 */
export type Lighting = 'idle' | 'loading' | 'transition' | 'immersive' | 'paused'

export const TRANSITION_MS = 1500

export function useCinemaLighting(hasSource: boolean, isPlaying: boolean): Lighting {
  const [played, setPlayed] = useState(false)
  /** The house-lights fade for the current run of playback has finished. */
  const [settled, setSettled] = useState(false)
  const [prev, setPrev] = useState({ hasSource, isPlaying })

  if (prev.hasSource !== hasSource || prev.isPlaying !== isPlaying) {
    setPrev({ hasSource, isPlaying })
    if (!hasSource) {
      setPlayed(false)
      setSettled(false)
    } else if (isPlaying) setPlayed(true)
    else setSettled(false)
  }

  useEffect(() => {
    if (!hasSource || !isPlaying || settled) return
    const t = setTimeout(() => setSettled(true), TRANSITION_MS)
    return () => clearTimeout(t)
  }, [hasSource, isPlaying, settled])

  if (!hasSource) return 'idle'
  if (isPlaying) return settled ? 'immersive' : 'transition'
  return played ? 'paused' : 'loading'
}

export const isDark = (l: Lighting) => l === 'transition' || l === 'immersive'
