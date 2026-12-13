import { QUALITY_TIERS, type StreamQuality } from './adaptiveDirectStream'

/** Host quality picker entries for Direct Stream and screen sharing. */
export const QUALITY_OPTIONS: Array<[StreamQuality, string]> = [
  ['auto', 'Auto · adapts to each network'],
  ...(Object.entries(QUALITY_TIERS) as Array<[StreamQuality, (typeof QUALITY_TIERS)['720p']]>).map(
    ([id, t]): [StreamQuality, string] => [
      id,
      id === 'source'
        ? `Original · full size · ${t.maxBitrate / 1_000_000} Mbps`
        : `${id} · ${t.maxFramerate}fps · ${(t.maxBitrate / 1_000_000).toFixed(1)} Mbps`,
    ],
  ),
]
