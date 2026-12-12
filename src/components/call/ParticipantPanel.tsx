import { Maximize2, Pin, PinOff } from 'lucide-react'
import { useOrderedParticipants } from '../../hooks/useOrderedParticipants'
import { useRoomContext } from '../../hooks/useRoomContext'
import VideoTile from './VideoTile'

/** Pin / expand buttons for one tile. Always reachable by keyboard and on touch. */
export function TileActions({ id, name }: { id: string; name: string }) {
  const { pinned, setPinned, expandParticipant } = useRoomContext()
  const isPinned = pinned === id
  const btn = 'flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-cream/90 backdrop-blur hover:bg-black/80 hover:text-gold-bright'
  return (
    <>
      <button
        className={`${btn} ${isPinned ? 'text-gold-bright ring-1 ring-gold/60' : ''}`}
        onClick={() => setPinned(isPinned ? null : id)}
        aria-label={isPinned ? `Unpin ${name}` : `Pin ${name}`}
        aria-pressed={isPinned}
        title={isPinned ? 'Unpin' : 'Pin to the top'}
      >
        {isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
      </button>
      <button className={btn} onClick={() => expandParticipant(id)} aria-label={`Expand ${name}`} title="Expand">
        <Maximize2 className="h-3.5 w-3.5" />
      </button>
    </>
  )
}

type GridProps = {
  /** column: right-hand dock (Together) · grid: large two-column (Conversation) · row: mobile strip */
  layout: 'column' | 'grid' | 'row'
}

/** The docked participant cameras. Real streams only — no placeholders pretending to be people. */
export default function ParticipantGrid({ layout }: GridProps) {
  const participants = useOrderedParticipants()
  const { speaking, pinned } = useRoomContext()

  const wrap =
    layout === 'row'
      ? 'flex gap-2 overflow-x-auto px-3 pb-1 scrollbar-thin snap-x'
      : layout === 'grid'
        ? 'grid grid-cols-2 gap-3 p-3 auto-rows-min'
        : 'flex flex-col gap-2.5 p-3'

  return (
    <ul className={wrap} aria-label="Participants">
      {participants.map((p) => {
        const big = layout === 'grid' && pinned === p.id
        const tile =
          layout === 'row'
            ? 'h-28 w-[7.6rem] shrink-0 snap-start rounded-2xl'
            : layout === 'grid'
              ? `aspect-video rounded-2xl ${big ? 'col-span-2' : ''}`
              : 'aspect-[4/3] w-full rounded-2xl'
        return (
          <li key={p.id} className={`${big ? 'col-span-2' : ''} ${layout === 'row' ? 'shrink-0' : ''}`}>
            <VideoTile
              stream={p.stream}
              version={p.version}
              name={p.name}
              isLocal={p.isLocal}
              camOn={p.camOn}
              micMuted={p.micMuted}
              speaking={speaking.has(p.isLocal ? 'self' : p.id)}
              reconnecting={p.reconnecting}
              rttMs={p.rttMs}
              compact={layout === 'row'}
              actions={<TileActions id={p.id} name={p.name} />}
              className={`${tile} border ${pinned === p.id ? 'border-gold/60' : 'border-gold/15'} shadow-[0_10px_30px_-12px_rgb(0_0_0/0.8)]`}
            />
            {layout === 'row' && (
              <p className="mt-1 max-w-[7.6rem] truncate text-center text-[11px] text-cream/75">{p.isLocal ? 'You' : p.name}</p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
