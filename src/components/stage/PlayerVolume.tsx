import { AudioWaveform, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useRef } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'

/**
 * The one movie volume, YouTube-style, in the player's own bar. It is the same
 * value as "Movie" in the call mixer (only on this device); friends' voices
 * have their own level in the call bar's Sound menu.
 */
export default function PlayerVolume() {
  const { mediaVolume, setMediaVolume, ducking } = useRoomContext()
  const last = useRef(mediaVolume || 1)
  const muted = mediaVolume === 0
  const Icon = muted ? VolumeX : mediaVolume < 0.5 ? Volume1 : Volume2

  return (
    // Phones: hidden — their hardware buttons set the volume (and iOS ignores page volume).
    <div className="group/vol hidden shrink-0 items-center sm:flex">
      <button
        className="stage-btn"
        onClick={() => {
          if (muted) setMediaVolume(last.current || 1)
          else {
            last.current = mediaVolume
            setMediaVolume(0)
          }
        }}
        title={muted ? 'Unmute movie' : 'Mute movie'}
        aria-label={muted ? 'Unmute movie' : 'Mute movie'}
      >
        <Icon className="h-5 w-5" />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={mediaVolume}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (v > 0) last.current = v
          setMediaVolume(v)
        }}
        className="w-0 opacity-0 transition-all duration-200 group-hover/vol:w-20 group-hover/vol:opacity-100 focus-visible:w-20 focus-visible:opacity-100 sm:w-20 sm:opacity-100"
        aria-label="Movie volume"
        title="Movie volume — only on your device"
      />
      {ducking.active && (
        <span className="ml-1.5 hidden items-center gap-1 text-[10px] text-cyan-200 sm:flex" title="Lowered while someone talks (Voice Auto-Ducking)">
          <AudioWaveform className="h-3 w-3 animate-pulse" />
          {Math.round(ducking.gain * 100)}%
        </span>
      )}
    </div>
  )
}
