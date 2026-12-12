import { uid } from '../util'

const NAME_KEY = 'auracinema:displayName'
const DEVICE_KEY = 'auracinema:deviceId'

const adjectives = ['Cosmic', 'Velvet', 'Neon', 'Quiet', 'Lucky', 'Midnight', 'Golden', 'Sleepy', 'Pixel', 'Lunar']
const nouns = ['Otter', 'Falcon', 'Panda', 'Comet', 'Fox', 'Koala', 'Tiger', 'Moth', 'Whale', 'Lynx']

const randomName = () =>
  `${adjectives[Math.floor(Math.random() * adjectives.length)]} ${nouns[Math.floor(Math.random() * nouns.length)]}`

const safeGet = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const safeSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* ignore */
  }
}

export const loadDisplayName = (): string => safeGet(NAME_KEY) || randomName()
export const saveDisplayName = (name: string) => safeSet(NAME_KEY, name.trim().slice(0, 32))

/** Stable per-device id (not an account — just lets peers dedupe reconnects). */
export const getDeviceId = (): string => {
  let id = safeGet(DEVICE_KEY)
  if (!id) {
    id = uid()
    safeSet(DEVICE_KEY, id)
  }
  return id
}

/** Small on/off preferences (Voice Auto-Ducking, Cool Mode…) — this device only. */
export const loadFlag = (name: string, fallback: boolean): boolean => {
  const v = safeGet(`auracinema:flag:${name}`)
  return v === null ? fallback : v === '1'
}
export const saveFlag = (name: string, value: boolean) => safeSet(`auracinema:flag:${name}`, value ? '1' : '0')
