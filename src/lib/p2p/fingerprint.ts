/**
 * Verification Emoji Fingerprint — derived locally from
 * SHA-256(roomId + ":" + passcode). Peers in the same encrypted room see the
 * same 4 emojis; anyone with a different passcode sees a different set.
 */
const EMOJI = [
  '🦊', '🐼', '🐙', '🦄', '🐝', '🦋', '🐢', '🦉', '🐬', '🦁', '🐧', '🐸', '🦀', '🐳', '🦩', '🐨',
  '🍉', '🍋', '🍒', '🥑', '🍩', '🌶️', '🍄', '🌵', '🌻', '🌙', '⭐', '⚡', '🔥', '❄️', '🌈', '☂️',
  '🎸', '🎧', '🎬', '🎲', '🧩', '🎯', '🚀', '🛸', '⚓', '🗝️', '💎', '🔔', '🎈', '🪁', '🧭', '🏔️',
  '🍕', '🍔', '🌮', '🍣', '🧁', '🍪', '☕', '🧃', '🚲', '⛵', '🎡', '🗿', '🪐', '🌋', '🏝️', '🎃',
] as const

export const computeFingerprint = async (roomId: string, passcode: string): Promise<string[]> => {
  const data = new TextEncoder().encode(`${roomId}:${passcode}`)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(digest.slice(0, 4), (b) => EMOJI[b % EMOJI.length])
}
