import {
  AudioWaveform,
  Clapperboard,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  Settings2,
  SwitchCamera,
  Tv,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useRoomContext } from '../../hooks/useRoomContext'
import { listDevices, type DeviceLists } from '../../lib/call/localMedia'
import { loadCinemaSound } from '../../lib/call/cinemaAudio'
import Switch from '../ui/Switch'

type Props = {
  chatOpen: boolean
  unread: number
  onToggleChat: () => void
  cinema: boolean
  onToggleCinema: () => void
  fullscreen: boolean
  onToggleFullscreen: () => void
  isDesktop: boolean
}

/** Phones: every control gets a word under it (no guessing what an icon does). */
function Cap({ on, label, children }: { on: boolean; label: string; children: React.ReactNode }) {
  if (!on) return <>{children}</>
  return (
    <div className="flex flex-col items-center gap-1">
      {children}
      <span className="text-[11px] leading-none text-cream/70">{label}</span>
    </div>
  )
}

/** Mic · Camera · Flip · Devices · Media vs Voice volume · Reactions · Chat · Cinema · Fullscreen */
export default function CallControlsDock(props: Props) {
  const { ctl, snap, mediaVolume, voiceVolume, setMediaVolume, setVoiceVolume, ducking } = useRoomContext()
  const { local } = snap
  const [showDevices, setShowDevices] = useState(false)
  const [showMixer, setShowMixer] = useState(false)
  const isTouch = !props.isDesktop

  return (
    <div
      className={
        isTouch
          ? 'pointer-events-auto grid grid-cols-5 justify-items-center gap-x-1 gap-y-3 px-0 py-2'
          : 'pointer-events-auto flex items-center justify-center gap-1.5 px-2 py-2 sm:gap-2'
      }
    >
      <Cap on={isTouch} label={local.micMuted ? 'Mic off' : 'Mic on'}>
        <button
          className={`icon-btn ${local.micMuted ? 'icon-btn-off' : ''}`}
          onClick={() => void ctl.toggleMic()}
          data-haptic="select"
          aria-label={local.micMuted ? 'Unmute mic' : 'Mute mic'}
          title={local.audioError ? `Mic: ${local.audioError}` : local.micMuted ? 'Unmute mic' : 'Mute mic'}
        >
          {local.micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
      </Cap>
      <Cap on={isTouch} label={local.camEnabled ? 'Camera on' : 'Camera off'}>
        <button
          className={`icon-btn ${!local.camEnabled ? 'icon-btn-off' : ''}`}
          onClick={() => void ctl.toggleCam()}
          data-haptic="select"
          aria-label={local.camEnabled ? 'Turn camera off' : 'Turn camera on'}
          title={local.videoError ? `Camera: ${local.videoError}` : local.camEnabled ? 'Turn camera off' : 'Turn camera on'}
        >
          {local.camEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
        </button>
      </Cap>
      {isTouch && (
        <Cap on={isTouch} label="Flip">
          <button
            className="icon-btn"
            onClick={() => void ctl.flipCamera()}
            title="Flip camera"
            aria-label="Flip camera"
            disabled={!local.camEnabled}
          >
            <SwitchCamera className="h-4 w-4" />
          </button>
        </Cap>
      )}
      {!isTouch && (
        <div className="relative">
          <button className="icon-btn" onClick={() => setShowDevices((v) => !v)} title="Camera & mic devices">
            <Settings2 className="h-4 w-4" />
          </button>
          {showDevices && <DevicePicker onClose={() => setShowDevices(false)} />}
        </div>
      )}

      {/* One Sound menu: movie level (also in the player bar) + friends' voices + auto-ducking. */}
      <Cap on={isTouch} label="Sound">
        <div className="relative">
          <button className="icon-btn" onClick={() => setShowMixer((v) => !v)} title="Sound: movie and friends’ voices" aria-label="Sound mixer">
            {ducking.active ? <AudioWaveform className="h-4 w-4 animate-pulse text-cyan-200" /> : <Volume2 className="h-4 w-4" />}
          </button>
          {showMixer && (
            <Popover onClose={() => setShowMixer(false)}>
              <div className="flex flex-col gap-3 p-1">
                <Slider
                  icon={<Tv className="h-3.5 w-3.5 text-cyan-300" />}
                  label="Movie"
                  hint="Movie, music & YouTube sound — only on your device"
                  value={mediaVolume}
                  onChange={setMediaVolume}
                  wide
                />
                <Slider
                  icon={<Volume2 className="h-3.5 w-3.5 text-indigo-300" />}
                  label="Voices"
                  hint="Your friends’ voices on the call — only on your device"
                  value={voiceVolume}
                  onChange={setVoiceVolume}
                  wide
                />
                <div className="border-t border-white/10 pt-2">
                  <MixerOptions />
                </div>
              </div>
            </Popover>
          )}
        </div>
      </Cap>

      {/* Reactions live on the screen itself (QuickReactions), in every view and in fullscreen. */}
      {/* Chat lives in the bottom bar (phones) and the side rail (desktop); here only in fullscreen, where those hide. */}
      {!isTouch && props.fullscreen && (
        <button className={`icon-btn relative ${props.chatOpen ? 'border-cyan-400/40 text-cyan-200' : ''}`} onClick={props.onToggleChat} title="Chat">
          <MessageSquare className="h-4 w-4" />
          {props.unread > 0 && !props.chatOpen && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-slate-950">
              {props.unread > 9 ? '9+' : props.unread}
            </span>
          )}
        </button>
      )}
      {props.isDesktop && (
        <button
          className={`icon-btn ${props.cinema ? 'border-cyan-400/40 text-cyan-200' : ''}`}
          onClick={props.onToggleCinema}
          title="Cinema mode (floating cams)"
        >
          <Clapperboard className="h-4 w-4" />
        </button>
      )}
      <Cap on={isTouch} label={props.fullscreen ? 'Exit full' : 'Fullscreen'}>
        <button className="icon-btn" onClick={props.onToggleFullscreen} title="Fullscreen theater" aria-label="Fullscreen">
          {props.fullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </button>
      </Cap>
    </div>
  )
}

/** Voice Auto-Ducking switches (shared by the desktop and mobile mixers). */
function MixerOptions() {
  const { ctl, snap, ducking, setDucking } = useRoomContext()
  const [cinemaSound, setCinemaSound] = useState(loadCinemaSound)
  const micLive = !snap.local.micMuted
  return (
    <div className="w-64 space-y-2 p-1 text-xs">
      <Switch
        checked={cinemaSound}
        onChange={(v) => {
          setCinemaSound(v)
          ctl.setCinemaSound(v)
        }}
        label="Cinema Sound"
        hint="Muting releases your mic completely, so phones play the movie on the real speakers in full quality — not the call earpiece."
      />
      {cinemaSound && micLive && (
        <p className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-2 py-1.5 text-[11px] leading-snug text-amber-100">
          Your mic is on, so phones and Bluetooth headphones use call audio. Mute it to get full cinema sound back; unmute any time to talk.
        </p>
      )}
      <Switch
        checked={ducking.enabled}
        onChange={(v) => setDucking({ enabled: v })}
        label="Voice Auto-Ducking"
        hint="Dips the movie to 65% of your volume while anyone talks, then glides back."
      />
      <Switch
        checked={ducking.includeSelf}
        disabled={!ducking.enabled}
        onChange={(v) => setDucking({ includeSelf: v })}
        label="Also when I talk"
        hint="Best with headphones — speakers can bleed into your mic."
      />
      {ducking.enabled && (
        <p className={`flex items-center gap-1.5 text-[11px] ${ducking.active ? 'text-cyan-200' : 'text-slate-500'}`}>
          <AudioWaveform className="h-3 w-3" />
          {ducking.active ? `Ducking · media at ${Math.round(ducking.gain * 100)}%` : 'Listening for voices'}
        </p>
      )}
    </div>
  )
}

function Slider({
  icon,
  label,
  hint,
  value,
  onChange,
  wide,
}: {
  icon: React.ReactNode
  label: string
  hint?: string
  value: number
  onChange: (v: number) => void
  wide?: boolean
}) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-slate-400" title={hint ?? `${label} volume`}>
      {icon}
      <span className={wide ? 'w-12' : 'sr-only'}>{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={wide ? 'w-40' : 'w-20'}
        aria-label={`${label} volume`}
      />
    </label>
  )
}

function Popover({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [onClose])
  return (
    <div ref={ref} className="glass absolute bottom-full left-1/2 z-50 mb-3 -translate-x-1/2 rounded-2xl p-2 shadow-2xl animate-fade-in">
      {children}
    </div>
  )
}

function DevicePicker({ onClose }: { onClose: () => void }) {
  const { ctl, snap } = useRoomContext()
  const [devices, setDevices] = useState<DeviceLists | null>(null)
  const stream = snap.local.stream
  const camId = stream.getVideoTracks()[0]?.getSettings().deviceId
  const micId = stream.getAudioTracks()[0]?.getSettings().deviceId

  useEffect(() => {
    let alive = true
    void listDevices().then((d) => alive && setDevices(d))
    return () => {
      alive = false
    }
  }, [])

  return (
    <Popover onClose={onClose}>
      <div className="w-72 space-y-3 p-2 text-xs">
        <label className="block">
          <span className="mb-1 block text-slate-400">Camera</span>
          <select
            className="field py-2 text-xs"
            value={camId ?? ''}
            onChange={(e) => void ctl.selectCamera(e.target.value)}
            disabled={!devices?.cameras.length}
          >
            {!devices?.cameras.length && <option value="">No camera found</option>}
            {devices?.cameras.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-slate-400">Microphone</span>
          <select
            className="field py-2 text-xs"
            value={micId ?? ''}
            onChange={(e) => void ctl.selectMic(e.target.value)}
            disabled={!devices?.mics.length}
          >
            {!devices?.mics.length && <option value="">No microphone found</option>}
            {devices?.mics.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        {(snap.local.videoError || snap.local.audioError) && (
          <p className="text-amber-300/90">
            {snap.local.videoError && `Camera: ${snap.local.videoError}. `}
            {snap.local.audioError && `Mic: ${snap.local.audioError}.`}
          </p>
        )}
      </div>
    </Popover>
  )
}
