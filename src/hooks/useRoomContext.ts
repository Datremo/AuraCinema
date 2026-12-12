import { useContext } from 'react'
import { RoomContext } from '../components/room/RoomContext'

export const useRoomContext = () => {
  const ctx = useContext(RoomContext)
  if (!ctx) throw new Error('useRoomContext must be used inside <RoomView>')
  return ctx
}
