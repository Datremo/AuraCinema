import { Minus, Plus, RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'

export type SubSize = 'S' | 'M' | 'L'

export function Menu({ children, align = 'left' }: { children: ReactNode; align?: 'left' | 'right' }) {
  return (
    <div
      className={`glass absolute z-30 max-h-80 w-64 overflow-y-auto rounded-xl p-1.5 shadow-2xl scrollbar-thin animate-fade-in ${
        align === 'left' ? 'top-full left-0 mt-2' : 'right-0 bottom-full mb-2'
      }`}
    >
      {children}
    </div>
  )
}

export function MenuItem({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10 ${
        active ? 'text-cyan-200' : 'text-slate-200'
      }`}
    >
      <span className="truncate">{children}</span>
      {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />}
    </button>
  )
}

export function MenuNote({ children }: { children: ReactNode }) {
  return <p className="px-3 py-2 text-xs leading-snug text-slate-500">{children}</p>
}

/** Subtitle comfort controls: ±100 ms nudges, S/M/L size, extra lift above the control bar. */
export function SubtitleTools({
  delayMs,
  onNudge,
  size,
  onSize,
  lift,
  onLift,
}: {
  delayMs: number
  onNudge: (deltaMs: number | null) => void
  size: SubSize
  onSize: (s: SubSize) => void
  lift: number
  onLift: (px: number) => void
}) {
  return (
    <div className="mt-2 space-y-2.5 border-t border-white/10 px-2 pt-2.5 pb-1 text-xs text-slate-300">
      <div>
        <p className="mb-1 text-[11px] tracking-wide text-slate-500 uppercase">Sync</p>
        <div className="flex items-center gap-1">
          <button className="icon-btn h-7 w-7" onClick={() => onNudge(-100)} title="Subtitles earlier (-100 ms)">
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[4.5rem] text-center font-mono tabular-nums text-cyan-200">
            {delayMs > 0 ? '+' : ''}
            {(delayMs / 1000).toFixed(1)}s
          </span>
          <button className="icon-btn h-7 w-7" onClick={() => onNudge(100)} title="Subtitles later (+100 ms)">
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button className="icon-btn ml-auto h-7 w-7" onClick={() => onNudge(null)} disabled={delayMs === 0} title="Reset subtitle delay">
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-10 text-[11px] tracking-wide text-slate-500 uppercase">Size</span>
        {(['S', 'M', 'L'] as const).map((sz) => (
          <button
            key={sz}
            onClick={() => onSize(sz)}
            className={`h-7 w-8 rounded-lg border text-xs ${
              size === sz ? 'border-cyan-300/60 bg-cyan-400/15 text-cyan-100' : 'border-white/10 text-slate-300 hover:bg-white/5'
            }`}
          >
            {sz}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <span className="w-10 text-[11px] tracking-wide text-slate-500 uppercase">Lift</span>
        <input
          type="range"
          min={0}
          max={160}
          step={8}
          value={lift}
          onChange={(e) => onLift(Number(e.target.value))}
          className="flex-1 accent-cyan-400"
          aria-label="Subtitle bottom padding"
        />
        <span className="w-9 text-right font-mono tabular-nums text-slate-400">{lift}px</span>
      </label>
    </div>
  )
}

/** "Browser paused local file access" recovery: re-pick the file and resume where it stopped. */
export function FileRevokedOverlay({ fileName, atLabel, onFile }: { fileName: string; atLabel: string; onFile: (f: File) => void }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
      <label className="glass max-w-md cursor-pointer rounded-3xl p-6 text-center animate-fade-in hover:bg-white/10">
        <p className="text-base font-semibold text-white">Browser paused local file access</p>
        <p className="mt-1 text-sm text-slate-300">
          Tap to re-select <span className="text-cyan-200">“{fileName}”</span> and resume at{' '}
          <span className="font-mono text-cyan-200">{atLabel}</span>
        </p>
        <input
          type="file"
          accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) onFile(f)
          }}
        />
      </label>
    </div>
  )
}

/** "Same for everyone": subtitle / audio picks here are applied on every screen. */
export function ShareTracksToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="mb-1 flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-white/[0.04] px-3 py-2 text-xs text-slate-200">
      <span>
        Same for everyone
        <span className="block text-[10px] text-slate-500">{on ? 'Your pick shows on every screen' : 'Only on this device'}</span>
      </span>
      <input type="checkbox" className="h-4 w-4 accent-cyan-400" checked={on} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}
