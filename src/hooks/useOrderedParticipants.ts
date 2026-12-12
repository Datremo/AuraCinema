import { useParticipants, type Participant } from './useParticipants'
import { useRoomContext } from './useRoomContext'

/** Participants with the pinned one first. */
export function useOrderedParticipants(): Participant[] {
  const list = useParticipants()
  const { pinned } = useRoomContext()
  if (!pinned) return list
  const i = list.findIndex((p) => p.id === pinned)
  return i <= 0 ? list : [list[i], ...list.slice(0, i), ...list.slice(i + 1)]
}
