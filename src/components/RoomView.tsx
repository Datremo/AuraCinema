import {
  AudioLines,
  BatteryLow,
  Captions,
  ChevronRight,
  Clapperboard,
  FileVideo,
  Image as ImageIcon,
  Keyboard,
  Leaf,
  Settings,
  X,
} from 'lucide-react'
import { markRoomOpen } from '../lib/p2p/openRooms'
import { rememberSeat } from '../lib/p2p/seat'
import { openTracksPanel } from '../lib/media/trackShare'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isDark, useCinemaLighting } from '../hooks/useCinemaLighting'
import { useIsDesktop } from '../hooks/useMediaQuery'
import { loadMood, saveMood, type MoodPrefs } from '../lib/cinema/atmosphere'
import { bucketFiles } from '../lib/media/sourceDetect'
import { VoiceDucker, type VoiceEntry } from '../lib/call/voiceDucker'
import { ScreenWakeLock, watchLowBattery } from '../lib/media/wakeLock'
import { RoomController, type ChatEntry, type RoomInit } from '../lib/p2p/room'
import { loadFlag, saveFlag } from '../lib/storage/prefs'
import { clamp, formatTime } from '../lib/util'
import CallControlsDock from './call/CallControlsDock'
import FacecamBubbles from './call/FacecamBubbles'
import ParticipantGrid, { CollapsibleStrip } from './call/ParticipantPanel'
import RemoteAudio from './call/RemoteAudio'
import RoomNotices from './room/RoomNotices'
import InstallAppButton from './ui/InstallAppButton'
import CastSetupHost from './stage/CastSetup'
import Switch from './ui/Switch'
import { hapticsEnabled, hapticsSupported, setHapticsEnabled } from '../lib/cinema/haptics'
import { RemoveFromTheatre } from './stage/UniversalMediaBar'
import ChatDrawer from './chat/ChatDrawer'
import TheatreBackdrop from './landing/TheatreBackdrop'
import MoodSelector from './landing/MoodSelector'
import NetworkSettingsModal from './room/NetworkSettingsModal'
import { RoomContext, type DuckingState, type RoomContextValue, type SubtitleSink } from './room/RoomContext'
import { EdgeTabs, ExpandedParticipant, MobileNav, Sheet, TheatreRail } from './room/TheatreChrome'
import { loadViewMode, saveViewMode, type ViewMode } from '../lib/cinema/viewMode'
import TopBar from './room/TopBar'
import MediaStage from './stage/MediaStage'
import UniversalMediaBar, { type MediaBarHandle } from './stage/UniversalMediaBar'

type Props = { init: RoomInit; onExit: (notice: string | null) => void }

type ChatPopup = { id: string; name: string; text: string }

const SHORTCUTS: Array<[string, string]> = [
  ['Space / K', 'Play / pause for everyone'],
  ['← / J', 'Back 10 seconds'],
  ['→ / L', 'Forward 10 seconds'],
  ['F', 'Fullscreen'],
  ['C', 'Open / close chat'],
  ['P', 'Open / close people'],
  ['T', 'Cinema view ⟷ theatre view'],
  ['Ctrl + D', 'Mute / unmute mic'],
  ['Ctrl + E', 'Camera on / off'],
  ['?', 'Show these shortcuts'],
]

const isTypingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  if (!el || !el.closest) return false
  return !!el.closest('input, textarea, select, [contenteditable="true"], movi-player, iframe')
}

/** Active theater room: stage, media bar, call dock, chat, diagnostics. */
export default function RoomView({ init, onExit }: Props) {
  const [ctl] = useState(() => new RoomController(init))
  const snap = useSyncExternalStore(ctl.subscribe, ctl.getSnapshot, ctl.getSnapshot)
  const isDesktop = useIsDesktop()
  const [viewMode, setViewModeState] = useState<ViewMode>(loadViewMode)
  const [peopleOpen, setPeopleOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches && loadViewMode() !== 'cinema')
  /** Media station while the cinema layout tucks it away (desktop) · the media sheet (phones). */
  const [mediaOpen, setMediaOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  /** Phones: the people bottom sheet (separate from the desktop dock so resizing never pops it open). */
  const [peopleSheet, setPeopleSheet] = useState(false)
  const [pinned, setPinned] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [mood, setMoodState] = useState<MoodPrefs>(loadMood)
  /** The user stepped out of the cinema layout during this showing. */
  const [theatreView, setTheatreView] = useState(false)
  const movieInputRef = useRef<HTMLInputElement>(null)
  const musicInputRef = useRef<HTMLInputElement>(null)

  const [chatOpen, setChatOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  const [seenCount, setSeenCount] = useState(0)
  const [cinema, setCinema] = useState(false)
  const [nativeFs, setNativeFs] = useState(false)
  /** Fullscreen API blocked (embedded browsers, iPhone): fill the whole window instead. */
  const [fillWindow, setFillWindow] = useState(false)
  const fullscreen = nativeFs || fillWindow
  const [popups, setPopups] = useState<ChatPopup[]>([])
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [speaking, setSpeaking] = useState<ReadonlySet<string>>(() => new Set())
  const [barVisible, setBarVisible] = useState(true)
  const [mediaVolume, setMediaVolumeState] = useState(1)
  const [voiceVolume, setVoiceVolume] = useState(1)
  const [toastMsg, setToastMsg] = useState<{ id: number; text: string } | null>(null)
  const stageWrapRef = useRef<HTMLElement>(null)
  const mediaBarRef = useRef<MediaBarHandle>(null)
  const subtitleSinkRef = useRef<SubtitleSink | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [batteryHint, setBatteryHint] = useState(false)

  // ── Voice Auto-Ducking: dips media to 65% of the user's level while anyone talks.
  const [duckPrefs, setDuckPrefs] = useState(() => ({
    enabled: loadFlag('voiceDucking', true),
    includeSelf: loadFlag('voiceDuckingSelf', false),
  }))
  const [duckLive, setDuckLive] = useState({ gain: 1, active: false })
  const [ducker] = useState(
    () =>
      new VoiceDucker(
        (gain, active) => setDuckLive({ gain, active }),
        (ids) => setSpeaking(new Set(ids)),
      ),
  )
  const [wakeLock] = useState(() => new ScreenWakeLock())

  // Join on mount; full teardown (tracks, players, room, chat) on unmount.
  useEffect(() => {
    ctl.start()
    if (loadFlag('coolMode', false)) void ctl.setCoolMode(true)
    return () => {
      void ctl.leave()
    }
  }, [ctl])

  useEffect(
    () => () => {
      ducker.dispose()
      wakeLock.dispose()
    },
    [ducker, wakeLock],
  )

  useEffect(() => ducker.setEnabled(duckPrefs.enabled), [ducker, duckPrefs.enabled])

  // Watch every voice (speaking rings) — friends always duck, my own mic only if asked.
  // Never the movie / Direct Stream / Tab Cast streams.
  const voices = useMemo<VoiceEntry[]>(() => {
    const list: VoiceEntry[] = Object.values(snap.peers)
      .filter((p) => !!p.stream && !p.presence?.micMuted)
      .map((p) => ({ id: p.peerId, stream: p.stream!, ducks: true }))
    if (!snap.local.micMuted) list.push({ id: 'self', stream: snap.local.stream, ducks: duckPrefs.includeSelf })
    return list
  }, [snap.peers, snap.local.stream, snap.local.micMuted, duckPrefs.includeSelf])
  useEffect(() => ducker.setVoices(voices), [ducker, voices])

  // AudioContexts start suspended until the first gesture.
  useEffect(() => {
    const wake = () => ducker.resume()
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [ducker])

  // Screen stays awake while something is actually playing (or a live stream is on stage).
  const watchingLive = snap.source?.kind === 'stream'
  useEffect(() => wakeLock.set(snap.sync.isPlaying || watchingLive), [wakeLock, snap.sync.isPlaying, watchingLive])

  // Cool Mode: lighter visuals app-wide (no blur, no ambient blobs, calmer animations).
  useEffect(() => {
    document.documentElement.classList.toggle('cool', snap.coolMode)
    return () => document.documentElement.classList.remove('cool')
  }, [snap.coolMode])

  // Lets an invitation opened in another tab say "you're already in this theatre".
  useEffect(() => markRoomOpen(init.creds.roomId), [init.creds.roomId])

  // Keep the seat fresh while here: closing the app never logs you out, only Leave does.
  useEffect(() => {
    const keep = () => rememberSeat(init.creds, snap.displayName)
    keep()
    const t = setInterval(keep, 10 * 60 * 1000)
    return () => clearInterval(t)
  }, [init.creds, snap.displayName])

  // Suggest Cool Mode once when the battery runs low.
  useEffect(() => watchLowBattery(() => setBatteryHint(true)), [])

  // Room ended (by us, or "End room for everyone" from a peer) → back to lobby.
  useEffect(() => {
    if (snap.status === 'ended') onExit(snap.endedReason)
  }, [snap.status, snap.endedReason, onExit])

  // Fullscreen tracking.
  useEffect(() => {
    const onFs = () => setNativeFs(document.fullscreenElement === stageWrapRef.current && !!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // Esc leaves the fill-window fallback (real fullscreen handles Esc itself).
  useEffect(() => {
    if (!fillWindow) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFillWindow(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fillWindow])

  // ── Theatre lighting ── follows what is *actually* playing for the room (the sync engine
  // reads the real player; casts/live streams report their own status), never a local click.
  const streamPlaying = (() => {
    const src = snap.source
    if (src?.kind !== 'stream') return false
    if (src.peerId === 'local') return !!(src.streamKind === 'tab-cast' ? snap.outgoing.cast : snap.outgoing.media)
    const b = snap.broadcasts[`${src.peerId}:${src.streamKind}`]
    return !!b?.stream && b.status?.status !== 'paused' && b.status?.status !== 'stopped'
  })()
  const lighting = useCinemaLighting(!!snap.source, snap.sync.isPlaying || streamPlaying)
  const dark = isDark(lighting)
  /** Cinema layout while something is really playing; pausing / stopping brings the theatre (and its lights) back. */
  const cinemaLayout = !theatreView && dark
  const immersive = cinema || fullscreen || cinemaLayout

  // First real playback of a showing: tuck panels away according to the chosen viewing mode.
  const [prevLighting, setPrevLighting] = useState(lighting)
  if (prevLighting !== lighting) {
    setPrevLighting(lighting)
    if (lighting === 'transition' && (prevLighting === 'loading' || prevLighting === 'idle')) {
      setTheatreView(false)
      setMediaOpen(false)
      if (viewMode === 'cinema') {
        setChatOpen(false)
        setPeopleOpen(false)
      } else if (viewMode === 'together') {
        setChatOpen(false)
        setPeopleOpen(isDesktop)
      }
    }
    if (lighting === 'idle') setTheatreView(false)
  }

  // Auto-hide the top bar in Cinema mode after a few idle seconds.
  useEffect(() => {
    if (!immersive) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const wake = () => {
      setBarVisible(true)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setBarVisible(false), 4000)
    }
    wake()
    window.addEventListener('pointermove', wake)
    window.addEventListener('touchstart', wake)
    window.addEventListener('keydown', wake)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('touchstart', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [immersive])

  const toast = useCallback((text: string) => {
    const id = Date.now()
    setToastMsg({ id, text })
    setTimeout(() => setToastMsg((t) => (t?.id === id ? null : t)), 2600)
  }, [])

  useEffect(() => {
    if (!init.rejoined) return
    const t = setTimeout(() => toast('Back in your seat — camera and mic are off until you turn them on'), 900)
    return () => clearTimeout(t)
  }, [init.rejoined, toast])

  const effectiveMediaVolume = Math.round(mediaVolume * duckLive.gain * 1000) / 1000
  useEffect(() => ctl.sync.setMediaVolume(effectiveMediaVolume), [ctl, effectiveMediaVolume])

  const setMediaVolume = useCallback((v: number) => setMediaVolumeState(v), [])

  const ducking = useMemo<DuckingState>(() => ({ ...duckPrefs, active: duckLive.active, gain: duckLive.gain }), [duckPrefs, duckLive])
  const setDucking = useCallback((patch: Partial<Pick<DuckingState, 'enabled' | 'includeSelf'>>) => {
    setDuckPrefs((prev) => {
      const next = { ...prev, ...patch }
      saveFlag('voiceDucking', next.enabled)
      saveFlag('voiceDuckingSelf', next.includeSelf)
      return next
    })
  }, [])
  const openSettings = useCallback(() => setSettingsOpen(true), [])

  const setSubtitleSink = useCallback((sink: SubtitleSink | null) => {
    subtitleSinkRef.current = sink
  }, [])
  const sendSubtitle = useCallback((file: File) => {
    const sink = subtitleSinkRef.current
    if (!sink) return false
    sink(file)
    return true
  }, [])

  const othersCount = snap.chat.filter(
    (m) => m.senderId !== snap.selfId && m.senderId !== 'system' && !snap.formerSelfIds.includes(m.senderId),
  ).length
  const unread = chatOpen ? 0 : Math.max(0, othersCount - seenCount)

  const toggleChat = useCallback(() => {
    setSeenCount(othersCount)
    setChatOpen((v) => !v)
  }, [othersCount])
  const togglePeople = useCallback(() => setPeopleOpen((v) => !v), [])

  const setViewMode = useCallback(
    (v: ViewMode) => {
      setViewModeState(v)
      saveViewMode(v)
      // Layout only — playback, calls and connections are untouched.
      if (v === 'cinema') {
        setChatOpen(false)
        setPeopleOpen(false)
        setTheatreView(false)
      } else if (v === 'together') {
        setPeopleOpen(true)
        setChatOpen(false)
      } else {
        setPeopleOpen(true)
        setSeenCount(othersCount)
        setChatOpen(true)
      }
    },
    [othersCount],
  )

  /** Cinema view ⟷ theatre view, without touching playback. */
  const toggleCinemaView = useCallback(() => {
    if (fullscreen) return
    if (immersive) {
      setCinema(false)
      setTheatreView(true)
    } else {
      setCinema(true)
      setTheatreView(false)
    }
  }, [fullscreen, immersive])

  const focusMediaLink = useCallback(() => {
    setMediaOpen(true)
    requestAnimationFrame(() => requestAnimationFrame(() => mediaBarRef.current?.focusLink()))
  }, [])

  const setMood = useCallback((m: MoodPrefs) => {
    setMoodState(m)
    saveMood(m)
  }, [])

  // The theatre palette applies app-wide while a room is open (portaled menus included).
  useEffect(() => {
    document.documentElement.classList.add('theatre')
    return () => document.documentElement.classList.remove('theatre')
  }, [])

  /** Real fullscreen when the browser allows it, otherwise fill the whole window. */
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      // Let the phone turn back upright when leaving the movie.
      ;(screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.()
      void document.exitFullscreen().catch(() => {})
      return
    }
    if (fillWindow) {
      setFillWindow(false)
      return
    }
    const el = stageWrapRef.current
    if (!el || !document.fullscreenEnabled || typeof el.requestFullscreen !== 'function') {
      setFillWindow(true)
      return
    }
    el.requestFullscreen({ navigationUI: 'hide' }).then(
      () => {
        // Phones: turn sideways for the movie when the OS allows it.
        const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
        void orientation?.lock?.('landscape').catch(() => {})
      },
      () => setFillWindow(true),
    )
  }, [fillWindow])

  // Chat pop-ups (Meet-style) whenever the chat panel isn't on screen.
  const chatOpenRef = useRef(chatOpen)
  useEffect(() => {
    chatOpenRef.current = chatOpen
  }, [chatOpen])
  useEffect(
    () =>
      ctl.onIncomingChat((m: ChatEntry) => {
        if (chatOpenRef.current) return
        const text = m.attachment
          ? m.attachment.kind === 'image'
            ? `sent an image · ${m.attachment.name}`
            : `shared subtitles · ${m.attachment.name}`
          : m.linkPreview
            ? `shared a link · ${m.linkPreview.host}`
            : m.text
        setPopups((list) => [...list.slice(-2), { id: m.id, name: m.senderName, text }])
        setTimeout(() => setPopups((list) => list.filter((x) => x.id !== m.id)), 6000)
      }),
    [ctl],
  )

  // Keyboard shortcuts (Meet / YouTube style). Ignored while typing or inside a player that has its own keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && !e.altKey && !e.shiftKey && (key === 'd' || key === 'e')) {
        e.preventDefault()
        if (key === 'd') void ctl.toggleMic()
        else void ctl.toggleCam()
        return
      }
      if (mod || e.altKey) return
      const seekBy = (d: number) => {
        const a = ctl.sync.getAdapter()
        if (!a) return
        e.preventDefault()
        const end = a.getDuration()
        ctl.sync.userSeek(clamp(a.getCurrentTime() + d, 0, end > 1 ? end - 0.5 : Number.MAX_SAFE_INTEGER))
      }
      if (key === ' ' || key === 'k') {
        if (key === ' ' && (e.target as HTMLElement | null)?.closest?.('button, a')) return
        e.preventDefault()
        ctl.sync.togglePlay()
      } else if (key === 'arrowleft' || key === 'j') seekBy(-10)
      else if (key === 'arrowright' || key === 'l') seekBy(10)
      else if (key === 'f') {
        e.preventDefault()
        toggleFullscreen()
      } else if (key === 'c') toggleChat()
      else if (key === 'p') togglePeople()
      else if (key === 't') toggleCinemaView()
      else if (e.key === '?') setShowShortcuts((v) => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ctl, toggleFullscreen, toggleChat, togglePeople, toggleCinemaView])

  const ctx = useMemo<RoomContextValue>(
    () => ({
      ctl,
      snap,
      mediaVolume,
      effectiveMediaVolume,
      voiceVolume,
      setMediaVolume,
      setVoiceVolume,
      ducking,
      setDucking,
      setSubtitleSink,
      sendSubtitle,
      toast,
      openSettings,
      fullscreen,
      toggleFullscreen,
      speaking,
      focusMediaLink,
      pinned,
      setPinned,
      expandParticipant: setExpanded,
    }),
    [
      focusMediaLink,
      pinned,
      ctl,
      snap,
      mediaVolume,
      effectiveMediaVolume,
      voiceVolume,
      setMediaVolume,
      ducking,
      setDucking,
      setSubtitleSink,
      sendSubtitle,
      toast,
      openSettings,
      fullscreen,
      toggleFullscreen,
      speaking,
    ],
  )

  const leave = (mode: 'save' | 'plain' | 'end-all') => {
    if (mode === 'save' && ctl.saveCurrentBookmark()) toast('Spot saved')
    if (mode === 'end-all') void ctl.endForAll()
    else void ctl.leave(null)
  }

  const resume = snap.pendingResume
  const peopleCount = 1 + Object.keys(snap.peers).length
  // Desktop panels dock beside the screen; in fullscreen they float over it instead.
  const dockPeople = isDesktop && peopleOpen && !fullscreen
  const dockChat = isDesktop && chatOpen && !fullscreen && !(immersive && viewMode !== 'conversation')
  const chatOverlay = chatOpen && !dockChat
  const showBubbles = !dockPeople && !(!isDesktop && !immersive)
  const chromeVisible = !immersive || barVisible
  const showMediaStation = isDesktop && (!immersive || mediaOpen)

  const pickFiles = (list: FileList | null, kind: 'movie' | 'music') => {
    const files = Array.from(list ?? [])
    if (kind === 'movie' && files[0]) ctl.loadLocalVideo(files[0])
    if (kind === 'music') {
      const audios = bucketFiles(files).audios
      if (audios.length) ctl.loadMusicFiles(audios)
    }
  }

  const stage = (
    <MediaStage>
      {showBubbles && (
        <FacecamBubbles
          key={immersive ? 'cinema' : 'theatre'}
          compact={!isDesktop}
          startMinimized={immersive && viewMode === 'cinema'}
          topInset={immersive ? 60 : 0}
          onOpenPanel={isDesktop && !fullscreen ? () => setPeopleOpen(true) : undefined}
        />
      )}
      {resume && (resume.sourceType === 'local-video' || resume.sourceType === 'music') && snap.pendingResume && (
        <div className="absolute bottom-3 left-1/2 z-30 -translate-x-1/2">
          <div className="glass flex items-center gap-2 rounded-full px-3.5 py-2 text-xs text-slate-200">
            <FileVideo className="h-3.5 w-3.5 text-cyan-300" />
            Drop “{resume.urlOrFileName}” to resume at {formatTime(resume.timeSec)}
          </div>
        </div>
      )}
    </MediaStage>
  )

  return (
    <RoomContext.Provider value={ctx}>
      <div className="relative flex h-dvh flex-col overflow-hidden bg-cinema-black" data-lighting={lighting}>
        {/* The theatre around the screen. Only this layer dims — the movie never does. */}
        <div className="room-scene pointer-events-none absolute inset-0" data-light={lighting} aria-hidden="true">
          <TheatreBackdrop mood={mood} layout="room" />
        </div>

        <div className={immersive ? 'absolute inset-x-0 top-0 z-50' : 'relative z-40'}>
          <TopBar
            visible={chromeVisible}
            onLeave={leave}
            onFocusMediaBar={focusMediaLink}
            onPeople={isDesktop ? togglePeople : () => setPeopleSheet(true)}
            peopleOpen={isDesktop && peopleOpen}
          />
        </div>

        <div className="relative flex min-h-0 flex-1">
          {/* Desktop rail — docked in the theatre view, floating (auto-hiding) in the cinema view. */}
          {isDesktop && !fullscreen && (
            <div
              className={`z-40 transition-all duration-500 ${
                immersive
                  ? `absolute top-1/2 left-3 -translate-y-1/2 ${barVisible ? 'opacity-100' : 'pointer-events-none -translate-x-4 opacity-0'}`
                  : 'relative flex items-center py-4 pl-4'
              }`}
            >
              <TheatreRail
                onMedia={() => (immersive ? setMediaOpen((v) => !v) : focusMediaLink())}
                mediaActive={immersive && mediaOpen}
                onMovie={() => movieInputRef.current?.click()}
                onMusic={() => musicInputRef.current?.click()}
                peopleOpen={peopleOpen}
                onPeople={togglePeople}
                chatOpen={chatOpen}
                onChat={toggleChat}
                unread={unread}
                viewMode={viewMode}
                onViewMode={setViewMode}
                mood={mood}
                onMood={setMood}
              />
            </div>
          )}

          <main ref={stageWrapRef} className={`relative flex min-w-0 flex-1 flex-col ${fillWindow ? 'fill-window bg-black' : ''}`}>
            {showMediaStation && (
              <div
                className={
                  immersive
                    ? 'absolute inset-x-0 top-16 z-[45] mx-auto w-[min(980px,calc(100%-2rem))] overflow-hidden rounded-2xl border border-gold/20 shadow-2xl animate-fade-in'
                    : 'relative z-10 mx-4 mt-3 overflow-hidden rounded-2xl border border-gold/15 animate-expand'
                }
              >
                <UniversalMediaBar ref={mediaBarRef} />
              </div>
            )}

            {/* The screen. Framed inside the theatre; edge to edge once the show starts. */}
            <div
              className={`relative min-h-0 flex-1 transition-[padding] duration-700 ease-out motion-reduce:transition-none ${
                immersive ? 'p-0' : isDesktop ? 'px-6 pt-4 pb-3 xl:px-10' : 'px-3 pt-2 pb-2'
              }`}
            >
              <div
                className={`room-screen relative h-full w-full overflow-hidden ${
                  immersive
                    ? 'rounded-none border-0 bg-black'
                    : `rounded-[20px] border border-gold/35 ${snap.source ? 'bg-black' : 'bg-[#07050a]/72'} shadow-[0_0_0_1px_rgb(0_0_0/0.6),0_0_60px_-10px_rgb(244_196_110/0.35),0_30px_80px_-30px_rgb(0_0_0/0.95)]`
                }`}
              >
                {stage}
              </div>
            </div>

            {/* Mobile: participant strip under the screen while the lights are up. */}
            {!isDesktop && !immersive && (
              <div className="relative z-10 pt-1 pb-2">
                <CollapsibleStrip />
              </div>
            )}

            {/* Call controls: a docked bar in the theatre view, a floating pill in the cinema view. */}
            {isDesktop && (
              <div
                className={
                  immersive
                    ? `absolute top-16 left-1/2 z-[44] -translate-x-1/2 rounded-full border border-gold/20 bg-[#120b0c]/85 backdrop-blur-xl transition-all duration-300 ${
                        barVisible && !mediaOpen ? 'opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'
                      }`
                    : 'relative z-10 mx-4 mb-3 rounded-2xl border border-gold/15 bg-[#120b0c]/80 backdrop-blur-xl'
                }
              >
                <CallControlsDock
                  chatOpen={chatOpen}
                  unread={unread}
                  onToggleChat={toggleChat}
                  cinema={immersive && !fullscreen}
                  onToggleCinema={toggleCinemaView}
                  fullscreen={fullscreen}
                  onToggleFullscreen={toggleFullscreen}
                  isDesktop={isDesktop}
                />
              </div>
            )}

            {!isDesktop && (
              <div
                className={
                  immersive
                    ? `absolute inset-x-0 bottom-0 z-[44] transition-all duration-300 ${barVisible ? 'opacity-100' : 'pointer-events-none translate-y-4 opacity-0'}`
                    : 'relative'
                }
              >
                {!immersive && (
                  <MobileNav
                    onChat={toggleChat}
                    onPeople={() => setPeopleSheet(true)}
                    onMedia={() => setMediaOpen(true)}
                    onMore={() => setMoreOpen(true)}
                    unread={unread}
                    peopleCount={peopleCount}
                  />
                )}
              </div>
            )}

            {/* Tucked-away panels: slim tabs on the right edge pull them back out. */}
            <EdgeTabs
              showChat={!chatOpen && (isDesktop || immersive)}
              showPeople={isDesktop ? !peopleOpen : immersive}
              onChat={toggleChat}
              onPeople={() => (isDesktop ? setPeopleOpen(true) : setPeopleSheet(true))}
              unread={unread}
              visible={chromeVisible}
            />
            {!isDesktop && immersive && (
              <button
                className={`glass absolute top-16 left-1/2 z-[44] flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full text-cream transition-opacity ${barVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
                onClick={() => setMoreOpen(true)}
                aria-label="More controls"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}

            {chatOverlay && <ChatDrawer variant={isDesktop ? 'overlay' : 'sheet'} onClose={toggleChat} />}

            {/* Incoming chat pop-ups while the chat panel is hidden (fullscreen, cinema, collapsed). */}
            {!chatOpen && popups.length > 0 && (
              <div className="pointer-events-none absolute bottom-20 left-3 z-[65] flex w-80 max-w-[calc(100%-1.5rem)] flex-col gap-2">
                {popups.map((p) => (
                  <button
                    key={p.id}
                    className="glass pointer-events-auto flex items-start gap-2.5 rounded-2xl p-3 text-left shadow-2xl animate-slide-in hover:bg-white/10"
                    onClick={() => {
                      setPopups([])
                      toggleChat()
                    }}
                  >
                    <span className="font-display flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-[#3a1418] text-sm font-semibold text-gold-bright">
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-white">{p.name}</span>
                      <span className="line-clamp-2 block text-sm break-words text-slate-200">
                        {p.text.startsWith('sent an image') && <ImageIcon className="mr-1 inline h-3.5 w-3.5" />}
                        {p.text}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            {showShortcuts && (
              <div className="absolute inset-0 z-[66] flex items-center justify-center bg-black/50 p-4" onClick={() => setShowShortcuts(false)}>
                <div className="glass w-full max-w-sm rounded-3xl p-5 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                  <h3 className="mb-3 flex items-center gap-2 font-semibold text-white">
                    <Keyboard className="h-4 w-4 text-cyan-300" /> Keyboard shortcuts
                  </h3>
                  <dl className="space-y-1.5 text-sm">
                    {SHORTCUTS.map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-4">
                        <dt className="text-slate-300">{v}</dt>
                        <dd className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-xs text-slate-200">{k}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            )}
          </main>

          {/* Desktop people dock (Together: slim column · Conversation: large grid). */}
          {dockPeople && (
            <aside
              aria-label="People"
              className={`relative z-20 flex shrink-0 flex-col border-l border-gold/10 bg-[#0e0809]/70 backdrop-blur-xl animate-slide-in ${
                viewMode === 'conversation' ? 'w-[min(34rem,36vw)]' : 'w-48 xl:w-56'
              }`}
            >
              <div className="flex items-center justify-between px-3 pt-3">
                <span className="font-display text-lg text-cream">People · {peopleCount}</span>
                <button
                  className="rounded-full p-1.5 text-cream/70 hover:bg-white/10 hover:text-cream"
                  onClick={togglePeople}
                  aria-label="Hide people"
                  title="Hide people (P)"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
                <ParticipantGrid layout={viewMode === 'conversation' ? 'grid' : 'column'} />
              </div>
            </aside>
          )}

          {dockChat && (
            <aside
              aria-label="Chat"
              className="relative z-20 flex w-72 shrink-0 flex-col border-l border-gold/10 bg-panel/70 backdrop-blur-xl animate-slide-in xl:w-80"
            >
              <button
                className="glass absolute top-1/2 -left-3.5 z-40 flex h-12 w-7 -translate-y-1/2 items-center justify-center rounded-l-xl text-slate-300 hover:bg-white/10 hover:text-white"
                onClick={toggleChat}
                title="Hide chat (C)"
                aria-label="Hide chat"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <div className="min-h-0 flex-1">
                <ChatDrawer variant="sidebar" onClose={toggleChat} />
              </div>
            </aside>
          )}

          {/* Desktop fullscreen: people float over the side of the screen. */}
          {isDesktop && peopleOpen && fullscreen && (
            <div className="fixed inset-y-0 right-0 z-[61] w-64 border-l border-gold/15 bg-[#0e0809]/85 backdrop-blur-xl animate-slide-in">
              <div className="flex items-center justify-between px-3 pt-3">
                <span className="font-display text-lg text-cream">People · {peopleCount}</span>
                <button className="rounded-full p-1.5 text-cream/70 hover:bg-white/10" onClick={togglePeople} aria-label="Hide people">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ParticipantGrid layout="column" />
            </div>
          )}
        </div>

        {/* Phone sheets */}
        {!isDesktop && peopleSheet && (
          <Sheet title={`People · ${peopleCount}`} onClose={() => setPeopleSheet(false)}>
            <ParticipantGrid layout="grid" />
          </Sheet>
        )}
        {!isDesktop && mediaOpen && (
          <Sheet title="Media" onClose={() => setMediaOpen(false)}>
            <UniversalMediaBar ref={mediaBarRef} variant="sheet" onDone={() => setMediaOpen(false)} />
          </Sheet>
        )}
        {!isDesktop && moreOpen && (
          <Sheet title="Theatre controls" onClose={() => setMoreOpen(false)}>
            <div className="space-y-4 px-3">
              <CallControlsDock
                chatOpen={chatOpen}
                unread={unread}
                onToggleChat={() => {
                  setMoreOpen(false)
                  toggleChat()
                }}
                cinema={false}
                onToggleCinema={toggleCinemaView}
                fullscreen={fullscreen}
                onToggleFullscreen={toggleFullscreen}
                isDesktop={false}
              />
              {snap.source?.kind === 'local-video' && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    className="btn-ghost w-full"
                    data-haptic="select"
                    onClick={() => {
                      setMoreOpen(false)
                      openTracksPanel('subs')
                    }}
                  >
                    <Captions className="h-4 w-4 text-cyan-300" /> Subtitles
                  </button>
                  <button
                    className="btn-ghost w-full"
                    data-haptic="select"
                    onClick={() => {
                      setMoreOpen(false)
                      openTracksPanel('audio')
                    }}
                  >
                    <AudioLines className="h-4 w-4 text-cyan-300" /> Audio track
                  </button>
                </div>
              )}
              {snap.source && <RemoveFromTheatre wide />}
              {snap.source && (
                <button
                  className="btn-ghost w-full"
                  onClick={() => {
                    toggleCinemaView()
                    setMoreOpen(false)
                  }}
                >
                  <Clapperboard className="h-4 w-4 text-gold" /> {immersive ? 'Show the theatre' : 'Cinema view'}
                </button>
              )}
              <HapticsRow />
              <InstallAppButton className="btn-ghost w-full" />
              <div>
                <p className="eyebrow mb-2">Atmosphere</p>
                <MoodSelector value={mood} onChange={setMood} variant="compact" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setMoreOpen(false)
                    openSettings()
                  }}
                >
                  <Settings className="h-4 w-4" /> Network
                </button>
                <button
                  className={`btn-ghost ${snap.coolMode ? 'text-emerald-300' : ''}`}
                  onClick={() => {
                    saveFlag('coolMode', !snap.coolMode)
                    void ctl.setCoolMode(!snap.coolMode)
                  }}
                  aria-pressed={snap.coolMode}
                >
                  <Leaf className="h-4 w-4" /> Cool Mode {snap.coolMode ? 'on' : 'off'}
                </button>
              </div>
            </div>
          </Sheet>
        )}

        {expanded && <ExpandedParticipant id={expanded} onClose={() => setExpanded(null)} />}

        <input
          ref={movieInputRef}
          type="file"
          accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
          className="hidden"
          onChange={(e) => {
            pickFiles(e.target.files, 'movie')
            e.target.value = ''
          }}
        />
        <input
          ref={musicInputRef}
          type="file"
          multiple
          accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.opus"
          className="hidden"
          onChange={(e) => {
            pickFiles(e.target.files, 'music')
            e.target.value = ''
          }}
        />

        <RemoteAudio />
        <RoomNotices />

        {batteryHint && !snap.coolMode && (
          <div className="fixed top-16 right-3 z-[85] w-72 animate-fade-in">
            <div className="glass flex items-start gap-3 rounded-2xl p-3 text-sm shadow-2xl">
              <BatteryLow className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-white">Battery under 20%</p>
                <p className="mt-0.5 text-xs text-slate-400">Cool Mode lowers the camera, glow and buffering to stretch your battery.</p>
                <button
                  className="btn-primary mt-2 px-3 py-1.5 text-xs"
                  onClick={() => {
                    saveFlag('coolMode', true)
                    void ctl.setCoolMode(true)
                    setBatteryHint(false)
                  }}
                >
                  Turn on Cool Mode
                </button>
              </div>
              <button className="rounded-lg p-1 text-slate-500 hover:bg-white/10" onClick={() => setBatteryHint(false)} aria-label="Dismiss">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {settingsOpen && <NetworkSettingsModal inRoom focusRelay={snap.diagnostics.natBlocked} onClose={() => setSettingsOpen(false)} />}

        {toastMsg && (
          <div className="pointer-events-none fixed top-[calc(env(safe-area-inset-top)+4rem)] left-1/2 z-[90] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-fade-in lg:top-auto lg:bottom-20">
            <div className="glass rounded-2xl px-4 py-2.5 text-center text-sm text-slate-100 shadow-2xl">{toastMsg.text}</div>
          </div>
        )}
        <CastSetupHost />
      </div>
    </RoomContext.Provider>
  )
}

/** Phones: haptic feedback on/off. */
function HapticsRow() {
  const [on, setOn] = useState(hapticsEnabled)
  if (!hapticsSupported()) return null
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
      <Switch
        checked={on}
        onChange={(v) => {
          setOn(v)
          setHapticsEnabled(v)
        }}
        label="Haptics"
        hint="A light tap on play, mic, reactions and choices."
      />
    </div>
  )
}
