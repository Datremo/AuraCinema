import { CirclePlay, GripVertical, ListMusic, Music2, Pause, Play, Plus, SkipBack, SkipForward, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useHtmlMediaSync } from '../../hooks/useHtmlMediaSync'
import { useRoomContext } from '../../hooks/useRoomContext'
import { detectSource } from '../../lib/media/sourceDetect'
import type { MusicQueueItem } from '../../lib/p2p/protocol'
import { formatTime } from '../../lib/util'
import { YouTubePlayerView } from './YouTubeStage'

/** Music Vibe Mode — ambient disc, synced playback and a shared queue. */
export default function MusicStage() {
  const { ctl, snap } = useRoomContext()
  const { queue, musicFiles } = snap
  const active = queue.items[queue.activeIndex] ?? null
  const file = active ? musicFiles[active.id] : undefined
  const addRef = useRef<HTMLInputElement>(null)
  const playing = snap.sync.isPlaying

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden lg:flex-row">
      {/* ambient backdrop */}
      <div className="pointer-events-none absolute inset-0 opacity-70">
        <div className="absolute -top-1/4 left-1/4 h-[70%] w-[60%] rounded-full bg-indigo-600/25 blur-[120px]" />
        <div className="absolute right-0 -bottom-1/4 h-[60%] w-[50%] rounded-full bg-cyan-500/20 blur-[120px]" />
      </div>

      <div className={`relative flex min-h-0 flex-1 flex-col items-center justify-center gap-5 p-6 ${playing ? '' : 'paused'}`}>
        {active?.sourceType === 'youtube' && active.url ? (
          <YouTubeQueueItem key={active.id} item={active} />
        ) : (
          <Vinyl playing={playing} />
        )}

        <div className="w-full max-w-md text-center">
          <p className="text-xs tracking-[0.2em] text-cyan-300/80 uppercase">Listening together</p>
          <h2 className="mt-1 truncate text-xl font-semibold text-white">{active?.title ?? 'Queue is empty'}</h2>
          <p className="text-xs text-slate-500">
            Track {queue.activeIndex + 1} of {queue.items.length}
          </p>
        </div>

        {active?.sourceType === 'local' &&
          (file ? (
            <LocalAudioPlayer key={active.id} item={active} file={file} />
          ) : (
            <div className="glass max-w-md rounded-2xl p-4 text-center text-sm">
              <p className="text-slate-300">You don't have “{active.title}” on this device yet.</p>
              <button className="btn-primary mt-3" onClick={() => addRef.current?.click()}>
                <Plus className="h-4 w-4" /> Add my copy
              </button>
            </div>
          ))}
      </div>

      <QueuePanel onAdd={() => addRef.current?.click()} />

      <input
        ref={addRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.opus"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          if (files.length) ctl.loadMusicFiles(files)
          e.target.value = ''
        }}
      />
    </div>
  )
}

function Vinyl({ playing }: { playing: boolean }) {
  const bars = useMemo(() => Array.from({ length: 24 }, (_, i) => ({ delay: (i * 137) % 900, h: 30 + ((i * 53) % 70) })), [])
  return (
    <div className="relative flex flex-col items-center">
      <div
        className="vinyl relative h-48 w-48 rounded-full shadow-[0_0_80px_-10px] shadow-indigo-500/50 animate-spin-slow sm:h-60 sm:w-60"
        style={{
          background:
            'repeating-radial-gradient(circle at center, #0b0e16 0 2px, #141a28 2px 4px), conic-gradient(from 0deg, #22d3ee33, #6366f133, #22d3ee33)',
          backgroundBlendMode: 'screen',
        }}
      >
        <div className="absolute inset-[34%] rounded-full bg-gradient-to-br from-cyan-400 to-indigo-500 shadow-inner">
          <div className="absolute inset-[42%] rounded-full bg-obsidian" />
        </div>
      </div>
      <div className="mt-6 flex h-10 items-end gap-1" aria-hidden>
        {bars.map((b, i) => (
          <span
            key={i}
            className={`eq-bar w-1.5 rounded-full bg-gradient-to-t from-indigo-500 to-cyan-300 ${playing ? '' : 'opacity-40'}`}
            style={{ height: `${b.h}%`, animationDelay: `${b.delay}ms` }}
          />
        ))}
      </div>
    </div>
  )
}

function LocalAudioPlayer({ item, file }: { item: MusicQueueItem; file: File }) {
  const { ctl, snap } = useRoomContext()
  const audioRef = useRef<HTMLAudioElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)

  useEffect(() => {
    const u = URL.createObjectURL(file)
    const el = audioRef.current
    if (el) el.src = u
    const raf = requestAnimationFrame(() => setUrl(u))
    return () => {
      cancelAnimationFrame(raf)
      URL.revokeObjectURL(u)
    }
  }, [file])

  // Lets "Direct Stream" send this song to friends who don't have the file.
  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    ctl.setCaptureTarget({ type: 'media', el })
    return () => ctl.setCaptureTarget(null)
  }, [ctl])

  useHtmlMediaSync(audioRef, {
    kind: 'music',
    title: item.title,
    sourceKey: `${item.id}:${url ?? ''}`,
    enabled: !!url,
    onEnded: () => ctl.onMusicEnded(),
  })

  const { queue } = snap
  return (
    <div className="glass w-full max-w-md rounded-2xl p-4">
      <audio
        ref={audioRef}
        preload="auto"
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      />
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={Math.min(time, duration || 1)}
        onChange={(e) => {
          const el = audioRef.current
          if (el) el.currentTime = Number(e.target.value)
        }}
        className="w-full"
        aria-label="Seek"
      />
      <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
        <span>{formatTime(time)}</span>
        <span>{formatTime(duration)}</span>
      </div>
      <div className="mt-2 flex items-center justify-center gap-3">
        <button className="icon-btn" disabled={queue.activeIndex <= 0} onClick={() => ctl.playQueueIndex(queue.activeIndex - 1)}>
          <SkipBack className="h-4 w-4" />
        </button>
        <button
          className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950 shadow-lg shadow-cyan-500/30 active:scale-95"
          onClick={() => ctl.sync.togglePlay()}
          aria-label={snap.sync.isPlaying ? 'Pause' : 'Play'}
        >
          {snap.sync.isPlaying ? <Pause className="h-6 w-6" /> : <Play className="ml-0.5 h-6 w-6" />}
        </button>
        <button
          className="icon-btn"
          disabled={queue.activeIndex >= queue.items.length - 1}
          onClick={() => ctl.playQueueIndex(queue.activeIndex + 1)}
        >
          <SkipForward className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

function YouTubeQueueItem({ item }: { item: MusicQueueItem }) {
  const { ctl } = useRoomContext()
  const d = item.url ? detectSource(item.url) : null
  if (d?.kind !== 'youtube') return <p className="text-sm text-rose-300">Invalid YouTube link</p>
  return (
    <YouTubePlayerView
      videoId={d.videoId}
      url={d.url}
      mediaKind="music"
      syncTitle={item.title}
      className="aspect-video w-full max-w-md rounded-2xl border border-white/10 shadow-2xl shadow-indigo-500/20"
      onEnded={() => ctl.onMusicEnded()}
    />
  )
}

function QueuePanel({ onAdd }: { onAdd: () => void }) {
  const { ctl, snap } = useRoomContext()
  const { queue, musicFiles } = snap
  const listRef = useRef<HTMLOListElement>(null)
  /** from = dragged row, over = drop slot, dy = pointer offset for the lifted row. */
  const [drag, setDrag] = useState<{ from: number; over: number; dy: number; startY: number } | null>(null)

  const slotAt = (clientY: number) => {
    const rows = Array.from(listRef.current?.children ?? []) as HTMLElement[]
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect()
      if (clientY < r.top + r.height / 2) return i
    }
    return Math.max(0, rows.length - 1)
  }

  const onHandleDown = (i: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ from: i, over: i, dy: 0, startY: e.clientY })
  }
  const onHandleMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag) return
    // Auto-scroll near the list edges.
    const list = listRef.current
    if (list) {
      const r = list.getBoundingClientRect()
      if (e.clientY < r.top + 24) list.scrollTop -= 8
      else if (e.clientY > r.bottom - 24) list.scrollTop += 8
    }
    setDrag({ ...drag, dy: e.clientY - drag.startY, over: slotAt(e.clientY) })
  }
  const onHandleUp = () => {
    if (drag && drag.from !== drag.over) ctl.moveQueueItem(drag.from, drag.over)
    setDrag(null)
  }
  const onHandleKey = (i: number) => (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowUp' && i > 0) {
      e.preventDefault()
      ctl.moveQueueItem(i, i - 1)
    } else if (e.key === 'ArrowDown' && i < queue.items.length - 1) {
      e.preventDefault()
      ctl.moveQueueItem(i, i + 1)
    }
  }

  return (
    <aside className="relative flex max-h-[40%] w-full flex-col border-t border-white/10 bg-black/20 lg:max-h-none lg:w-80 lg:border-t-0 lg:border-l">
      <div className="flex items-center justify-between px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          <ListMusic className="h-4 w-4 text-cyan-300" /> Shared queue
        </h3>
        <button className="pill hover:bg-white/10" onClick={onAdd}>
          <Plus className="h-3.5 w-3.5" /> Add tracks
        </button>
      </div>
      <ol ref={listRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3 scrollbar-thin">
        {queue.items.map((item, i) => {
          const isActive = i === queue.activeIndex
          const missing = item.sourceType === 'local' && !musicFiles[item.id]
          const lifted = drag?.from === i
          const showLine = drag && drag.over === i && drag.from !== i
          return (
            <li
              key={item.id}
              style={lifted ? { transform: `translateY(${drag.dy}px)` } : undefined}
              className={`group relative flex items-center gap-1 rounded-xl px-1 py-2 text-sm ${
                lifted ? 'z-10 bg-panel-2 shadow-2xl ring-1 ring-cyan-300/40' : ''
              } ${isActive ? 'bg-gradient-to-r from-cyan-400/15 to-indigo-500/10 text-white' : 'text-slate-300 hover:bg-white/5'}`}
            >
              {showLine && (
                <span
                  className={`pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-cyan-300 ${drag.from < i ? '-bottom-1' : '-top-1'}`}
                />
              )}
              <button
                className="cursor-grab touch-none rounded-md p-1 text-slate-500 hover:text-slate-200 active:cursor-grabbing"
                onPointerDown={onHandleDown(i)}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={onHandleKey(i)}
                aria-label={`Reorder ${item.title} (drag, or use arrow keys)`}
                title="Drag to reorder"
              >
                <GripVertical className="h-4 w-4" />
              </button>
              <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => ctl.playQueueIndex(i)}>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/5 text-xs text-slate-400">
                  {item.sourceType === 'youtube' ? <CirclePlay className="h-3.5 w-3.5 text-rose-400" /> : isActive ? <Music2 className="h-3.5 w-3.5 text-cyan-300" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block truncate">{item.title}</span>
                  {missing && <span className="block text-[11px] text-amber-300/80">Not on this device</span>}
                </span>
              </button>
              <button
                className="rounded-lg p-1.5 text-slate-500 opacity-0 transition group-hover:opacity-100 hover:text-rose-300 focus:opacity-100"
                onClick={() => ctl.removeQueueItem(item.id)}
                aria-label="Remove from queue"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          )
        })}
      </ol>
      <p className="px-4 pb-3 text-[11px] text-slate-500">Drag the ⋮⋮ handle to reorder · paste a YouTube link in the media bar to add it.</p>
    </aside>
  )
}
