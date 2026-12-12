import { useEffect, useRef, type RefObject } from 'react'
import type { MediaKind } from '../lib/p2p/protocol'
import type { PlayerAdapter } from '../lib/media/types'
import { useRoomContext } from './useRoomContext'

type Options = {
  kind: MediaKind
  title: string
  url?: string
  /** Changes whenever a new source is loaded into the same element. */
  sourceKey: string
  enabled?: boolean
  onEnded?: () => void
}

/** Wires a native <video>/<audio> element into the sync engine. */
export const useHtmlMediaSync = (ref: RefObject<HTMLMediaElement | null>, opts: Options) => {
  const { ctl } = useRoomContext()
  const { kind, title, url, sourceKey, enabled = true } = opts
  const onEndedRef = useRef(opts.onEnded)

  useEffect(() => {
    onEndedRef.current = opts.onEnded
  }, [opts.onEnded])

  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    let adapter: PlayerAdapter | null = null

    const attach = () => {
      if (adapter) return
      adapter = {
        kind,
        supportsFineRate: true,
        getCurrentTime: () => el.currentTime,
        getDuration: () => (Number.isFinite(el.duration) ? el.duration : 0),
        isPaused: () => el.paused,
        play: () => el.play(),
        pause: () => el.pause(),
        seek: (t) => {
          el.currentTime = t
        },
        setPlaybackRate: (r) => {
          if (el.playbackRate !== r) el.playbackRate = r
        },
        setVolume: (v) => {
          el.volume = v
        },
      }
      // Keep pitch natural while drift-correction nudges the rate.
      el.preservesPitch = true
      ctl.attachPlayer(adapter, { title, url, durationSec: Number.isFinite(el.duration) ? el.duration : 0 })
    }

    const onPlay = () => ctl.sync.localEvent('play')
    const onPause = () => ctl.sync.localEvent('pause')
    const onSeeked = () => ctl.sync.localEvent('seek')
    const onEnded = () => {
      ctl.sync.localEvent('ended')
      onEndedRef.current?.()
    }
    const onDuration = () => {
      if (Number.isFinite(el.duration)) ctl.updateDuration(el.duration)
    }

    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) attach()
    el.addEventListener('loadedmetadata', attach)
    el.addEventListener('play', onPlay)
    el.addEventListener('pause', onPause)
    el.addEventListener('seeked', onSeeked)
    el.addEventListener('ended', onEnded)
    el.addEventListener('durationchange', onDuration)

    return () => {
      el.removeEventListener('loadedmetadata', attach)
      el.removeEventListener('play', onPlay)
      el.removeEventListener('pause', onPause)
      el.removeEventListener('seeked', onSeeked)
      el.removeEventListener('ended', onEnded)
      el.removeEventListener('durationchange', onDuration)
      if (adapter) ctl.detachPlayer(adapter)
    }
  }, [ref, ctl, kind, title, url, sourceKey, enabled])
}
