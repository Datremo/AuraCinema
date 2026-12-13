import { useEffect, useRef, useState } from 'react'
import { captureLocalMedia, getAudioTrack, getVideoTrack, stopStream } from '../lib/call/localMedia'
import type { RoomCredentials } from '../lib/p2p/invite'
import type { PendingResume } from '../lib/p2p/room'
import { loadDisplayName, saveDisplayName } from '../lib/storage/prefs'
import { isPhoneLike } from '../lib/call/cinemaAudio'

export type StartRoomRequest = {
  creds: RoomCredentials
  displayName: string
  stream: MediaStream
  micMuted: boolean
  camEnabled: boolean
  videoError: string | null
  audioError: string | null
  pendingResume: PendingResume | null
}

/**
 * Everything needed to walk into a room: display name, optional camera/mic preview,
 * then hand the captured stream + credentials to the app (the same path the room
 * has always used — the entry screens are only a new face on it).
 */
export function useRoomEntry(onStart: (req: StartRoomRequest) => void) {
  const [name, setName] = useState(loadDisplayName)
  const [camOn, setCamOn] = useState(true)
  // Phones start muted: an open mic switches them to call audio (earpiece, low quality).
  // One tap unmutes; Cinema Sound releases the mic again whenever you mute.
  const [micOn, setMicOn] = useState(() => !isPhoneLike())
  const [preview, setPreview] = useState<MediaStream | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ video: string | null; audio: string | null }>({ video: null, audio: null })
  const handedOff = useRef(false)
  const previewRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    previewRef.current = preview
  }, [preview])

  // Release the preview camera if we leave without entering a room.
  useEffect(
    () => () => {
      if (!handedOff.current) stopStream(previewRef.current)
    },
    [],
  )

  const startPreview = async () => {
    setBusy(true)
    const res = await captureLocalMedia({ video: camOn, audio: micOn })
    setErrors({ video: camOn ? res.videoError : null, audio: micOn ? res.audioError : null })
    setPreview(res.stream)
    setPreviewVersion((v) => v + 1)
    setBusy(false)
  }

  const stopPreview = () => {
    stopStream(preview)
    setPreview(null)
  }

  const toggleCam = async () => {
    const next = !camOn
    setCamOn(next)
    if (!preview) return
    if (!next) {
      preview.getVideoTracks().forEach((t) => {
        t.stop()
        preview.removeTrack(t)
      })
    } else {
      const { track, error } = await getVideoTrack({ facingMode: 'user' })
      if (track) preview.addTrack(track)
      setErrors((e) => ({ ...e, video: error }))
    }
    setPreviewVersion((v) => v + 1)
  }

  const toggleMic = async () => {
    const next = !micOn
    setMicOn(next)
    if (!preview) return
    if (next && preview.getAudioTracks().length === 0) {
      const { track, error } = await getAudioTrack()
      if (track) preview.addTrack(track)
      setErrors((e) => ({ ...e, audio: error }))
    }
    preview.getAudioTracks().forEach((t) => (t.enabled = next))
    setPreviewVersion((v) => v + 1)
  }

  const go = async (creds: RoomCredentials, pendingResume: PendingResume | null = null) => {
    const displayName = name.trim() || loadDisplayName()
    saveDisplayName(displayName)
    setBusy(true)
    let stream = preview
    let videoError = errors.video
    let audioError = errors.audio
    if (!stream) {
      const res = await captureLocalMedia({ video: camOn, audio: micOn })
      stream = res.stream
      videoError = camOn ? res.videoError : null
      audioError = micOn ? res.audioError : null
    }
    handedOff.current = true
    onStart({
      creds,
      displayName,
      stream,
      micMuted: !micOn || stream.getAudioTracks().length === 0,
      camEnabled: camOn && stream.getVideoTracks().length > 0,
      videoError,
      audioError,
      pendingResume,
    })
  }

  return { name, setName, camOn, micOn, preview, previewVersion, busy, errors, startPreview, stopPreview, toggleCam, toggleMic, go }
}

export type RoomEntry = ReturnType<typeof useRoomEntry>
