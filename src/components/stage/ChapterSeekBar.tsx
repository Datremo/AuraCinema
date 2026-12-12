import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { chapterAt, type Chapter, type FrameGrabber } from '../../lib/media/chapters'
import { clamp, formatTime } from '../../lib/util'

type Props = {
  duration: number
  time: number
  buffered: number
  chapters: Chapter[]
  grabber: FrameGrabber | null
  onScrub: (t: number | null) => void
  onSeek: (t: number) => void
}

/**
 * YouTube-style timeline: the bar is cut into chapter sections, hovering shows a
 * thumbnail + chapter title + time, and the section under the pointer lifts.
 */
export default function ChapterSeekBar({ duration, time, buffered, chapters, grabber, onScrub, onSeek }: Props) {
  const barRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{ x: number; t: number; w: number } | null>(null)
  const [thumb, setThumb] = useState<{ t: number; url: string } | null>(null)
  const dragging = useRef(false)

  const timeAt = (clientX: number) => {
    const r = barRef.current?.getBoundingClientRect()
    if (!r || !duration) return { x: 0, t: 0, w: 0 }
    const x = clamp(clientX - r.left, 0, r.width)
    return { x, t: (x / r.width) * duration, w: r.width }
  }

  // Thumbnail for the hovered spot (the grabber drops stale requests itself).
  const hoverT = hover ? Math.round(hover.t) : null
  useEffect(() => {
    if (hoverT == null || !grabber) return
    let alive = true
    void grabber.preview(hoverT).then((url) => {
      if (alive && url) setThumb({ t: hoverT, url })
    })
    return () => {
      alive = false
    }
  }, [hoverT, grabber])

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!duration) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragging.current = true
    const h = timeAt(e.clientX)
    setHover(h)
    onScrub(h.t)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const h = timeAt(e.clientX)
    setHover(h)
    if (dragging.current) onScrub(h.t)
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    dragging.current = false
    const h = timeAt(e.clientX)
    onSeek(h.t)
    onScrub(null)
    if (e.pointerType !== 'mouse') setHover(null)
  }
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -5 : e.key === 'ArrowRight' ? 5 : e.key === 'Home' ? -Infinity : e.key === 'End' ? Infinity : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    onSeek(clamp(time + step, 0, Math.max(0, duration - 0.5)))
  }

  const sections = chapters.length ? chapters : [{ title: '', start: 0, end: duration }]
  const activeIdx = hover ? chapterAt(chapters, hover.t) : -1
  const hoverChapter = activeIdx >= 0 ? chapters[activeIdx] : null
  const tipX = hover ? clamp(hover.x, 100, Math.max(100, hover.w - 100)) : 0
  const showThumb = thumb && hover && Math.abs(thumb.t - hover.t) < 20

  return (
    <div className="relative">
      {hover && duration > 0 && (
        <div
          className="pointer-events-none absolute bottom-full z-30 mb-3 flex w-[200px] -translate-x-1/2 flex-col items-center gap-1"
          style={{ left: tipX }}
        >
          {grabber && (
            <div className="aspect-video w-[192px] overflow-hidden rounded-lg border-2 border-white/80 bg-black shadow-2xl">
              {showThumb && <img src={thumb.url} alt="" className="h-full w-full object-cover" />}
            </div>
          )}
          {hoverChapter && (
            <span className="max-w-full truncate rounded bg-black/70 px-1.5 text-xs font-medium text-white">{hoverChapter.title}</span>
          )}
          <span className="rounded bg-black/70 px-1.5 font-mono text-xs text-white tabular-nums">{formatTime(hover.t)}</span>
        </div>
      )}
      <div
        ref={barRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={formatTime(time)}
        className="group/bar relative flex h-5 cursor-pointer touch-none items-center gap-[3px] outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          dragging.current = false
          onScrub(null)
          setHover(null)
        }}
        onPointerLeave={() => !dragging.current && setHover(null)}
        onKeyDown={onKey}
      >
        {sections.map((c, i) => {
          const len = Math.max(0.001, c.end - c.start)
          const fill = clamp((time - c.start) / len, 0, 1) * 100
          const buf = clamp((buffered - c.start) / len, 0, 1) * 100
          const lifted = chapters.length > 0 && i === activeIdx
          return (
            <div
              key={i}
              className={`relative overflow-hidden rounded-full bg-white/20 transition-[height] duration-100 ${
                lifted ? 'h-2' : 'h-1 group-hover/bar:h-1.5'
              }`}
              style={{ flexGrow: len, flexBasis: 0 }}
            >
              <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${buf}%` }} />
              <div className="absolute inset-y-0 left-0 bg-cyan-400" style={{ width: `${fill}%` }} />
            </div>
          )
        })}
        {duration > 0 && (
          <span
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_4px_rgb(34_211_238/0.35)] transition-transform group-hover/bar:scale-110"
            style={{ left: `${clamp(time / duration, 0, 1) * 100}%` }}
          />
        )}
      </div>
    </div>
  )
}
