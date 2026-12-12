import { AppConfig } from '../../config/appConfig'

/**
 * Gentle, failure-tolerant camera/mic capture. Never throws: a PC without a
 * webcam or a declined permission just yields an audio-only (or empty) stream.
 */

export type FacingMode = 'user' | 'environment'

export type CaptureOptions = {
  video: boolean
  audio: boolean
  videoDeviceId?: string
  audioDeviceId?: string
  facingMode?: FacingMode
}

export type CaptureResult = {
  stream: MediaStream
  videoError: string | null
  audioError: string | null
}

const hasMediaDevices = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

const describeError = (err: unknown): string => {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Permission denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No device found'
  if (name === 'NotReadableError') return 'Device is busy in another app'
  return err instanceof Error ? err.message : 'Unavailable'
}

export const videoConstraints = (
  opts: Pick<CaptureOptions, 'videoDeviceId' | 'facingMode'>,
  profile: MediaTrackConstraints = AppConfig.call.defaultVideo,
): MediaTrackConstraints => ({
  ...profile,
  ...(opts.videoDeviceId ? { deviceId: { exact: opts.videoDeviceId } } : opts.facingMode ? { facingMode: opts.facingMode } : {}),
})

export const audioConstraints = (deviceId?: string): MediaTrackConstraints => ({
  ...AppConfig.call.audio,
  ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
})

export const getVideoTrack = async (
  opts: Pick<CaptureOptions, 'videoDeviceId' | 'facingMode'>,
  profile?: MediaTrackConstraints,
): Promise<{ track: MediaStreamTrack | null; error: string | null }> => {
  if (!hasMediaDevices()) return { track: null, error: 'Camera API unavailable (needs HTTPS)' }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(opts, profile), audio: false })
    return { track: s.getVideoTracks()[0] ?? null, error: null }
  } catch (err) {
    return { track: null, error: describeError(err) }
  }
}

export const getAudioTrack = async (deviceId?: string): Promise<{ track: MediaStreamTrack | null; error: string | null }> => {
  if (!hasMediaDevices()) return { track: null, error: 'Microphone API unavailable (needs HTTPS)' }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(deviceId), video: false })
    return { track: s.getAudioTracks()[0] ?? null, error: null }
  } catch (err) {
    return { track: null, error: describeError(err) }
  }
}

/** Captures camera + mic together when possible, falling back to each alone. */
export const captureLocalMedia = async (opts: CaptureOptions): Promise<CaptureResult> => {
  const stream = new MediaStream()
  let videoError: string | null = null
  let audioError: string | null = null

  if (opts.video && opts.audio && hasMediaDevices()) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints(opts),
        audio: audioConstraints(opts.audioDeviceId),
      })
      s.getTracks().forEach((t) => stream.addTrack(t))
      return { stream, videoError, audioError }
    } catch {
      // fall through to individual attempts so one missing device doesn't block the other
    }
  }
  if (opts.audio) {
    const a = await getAudioTrack(opts.audioDeviceId)
    if (a.track) stream.addTrack(a.track)
    audioError = a.error
  }
  if (opts.video) {
    const v = await getVideoTrack(opts)
    if (v.track) stream.addTrack(v.track)
    videoError = v.error
  }
  return { stream, videoError, audioError }
}

export const stopStream = (stream: MediaStream | null | undefined) => {
  stream?.getTracks().forEach((t) => t.stop())
}

export type DeviceLists = { cameras: MediaDeviceInfo[]; mics: MediaDeviceInfo[]; speakers: MediaDeviceInfo[] }

export const listDevices = async (): Promise<DeviceLists> => {
  if (!navigator.mediaDevices?.enumerateDevices) return { cameras: [], mics: [], speakers: [] }
  const all = await navigator.mediaDevices.enumerateDevices()
  return {
    cameras: all.filter((d) => d.kind === 'videoinput'),
    mics: all.filter((d) => d.kind === 'audioinput'),
    speakers: all.filter((d) => d.kind === 'audiooutput'),
  }
}

/**
 * Adaptive facecam profile: lighter while media plays (devices stay cool),
 * crisper during paused intermission chats.
 */
export const applyFacecamProfile = async (stream: MediaStream | null, playing: boolean, cool = false) => {
  const track = stream?.getVideoTracks()[0]
  if (!track || track.readyState !== 'live') return
  const profile = cool ? AppConfig.call.coolVideo : playing ? AppConfig.call.playingVideo : AppConfig.call.pausedVideo
  try {
    await track.applyConstraints({ ...track.getConstraints(), ...profile })
  } catch {
    /* some cameras reject re-constraining — keep current profile */
  }
}

export type EncodingCaps = { maxBitrate: number; scaleResolutionDownBy?: number; maxFramerate?: number }

/**
 * Caps outgoing encoding for ONE track on every peer connection. Track-scoped so
 * the facecam cap never throttles a Direct Stream or Tab Cast (and vice versa).
 */
export const applySenderBitrate = async (
  connections: RTCPeerConnection[],
  track: MediaStreamTrack | null | undefined,
  caps: EncodingCaps,
) => {
  if (!track) return
  await Promise.all(
    connections.flatMap((pc) =>
      pc
        .getSenders()
        .filter((s) => s.track === track)
        .map(async (sender) => {
          try {
            const params = sender.getParameters()
            if (!params.encodings?.length) params.encodings = [{}]
            params.encodings.forEach((e) => {
              e.maxBitrate = caps.maxBitrate
              if (caps.scaleResolutionDownBy) e.scaleResolutionDownBy = caps.scaleResolutionDownBy
              if (caps.maxFramerate) e.maxFramerate = caps.maxFramerate
            })
            await sender.setParameters(params)
          } catch {
            /* sender not negotiated yet */
          }
        }),
    ),
  )
}
