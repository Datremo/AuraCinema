/**
 * AuraCinema emblem: the golden reel, the "A" and the film strip from the brand artwork,
 * cut into a round badge. Served at three sizes so it stays sharp on any screen.
 * `laurels` (intro, tickets) gives it a warm glow ring for the bigger, ceremonial spots.
 */
export default function CinemaEmblem({ size = 40, laurels = false, className = '' }: { size?: number; laurels?: boolean; className?: string }) {
  const px = laurels ? Math.round(size * 1.25) : size
  return (
    <img
      src={px <= 48 ? '/brand/emblem-96.webp' : px <= 96 ? '/brand/emblem-192.webp' : '/brand/emblem-384.webp'}
      srcSet="/brand/emblem-96.webp 96w, /brand/emblem-192.webp 192w, /brand/emblem-384.webp 384w"
      sizes={`${px}px`}
      width={px}
      height={px}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      className={`inline-block shrink-0 rounded-full select-none ${
        laurels ? 'shadow-[0_0_0_1px_rgb(244_196_110/0.45),0_0_34px_rgb(255_180_80/0.35)]' : 'shadow-[0_0_0_1px_rgb(244_196_110/0.3)]'
      } ${className}`}
      style={{ width: px, height: px }}
    />
  )
}
