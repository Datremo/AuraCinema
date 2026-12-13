import { Download, Share, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { canPromptInstall, isIosSafari, isStandalone, onInstallChange, promptInstall } from '../../lib/pwa/install'

/**
 * "Install app" — only when it can actually do something: a captured install prompt
 * (Chrome, Edge, Samsung Internet) or iPhone Safari (shows the Add to Home Screen steps).
 */
export default function InstallAppButton({ className = '' }: { className?: string }) {
  const [, setTick] = useState(0)
  const [iosHelp, setIosHelp] = useState(false)
  useEffect(() => onInstallChange(() => setTick((t) => t + 1)), [])
  if (isStandalone()) return null
  const ios = isIosSafari()
  if (!canPromptInstall() && !ios) return null
  return (
    <>
      <button
        className={className || 'cine-focus flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-cream/85 hover:bg-white/5'}
        onClick={() => (ios ? setIosHelp(true) : void promptInstall())}
        data-haptic="select"
      >
        <Download className="h-4 w-4 text-gold" /> Install app · full screen, no address bar
      </button>
      {iosHelp && (
        <div className="fixed inset-0 z-[130] flex items-end justify-center bg-black/60 p-4 sm:items-center" onClick={() => setIosHelp(false)} role="dialog" aria-label="Install on iPhone">
          <div className="w-full max-w-sm rounded-3xl border border-gold/25 bg-[#140b0d] p-5 text-cream animate-sheet-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <p className="font-display text-2xl">Install AuraCinema</p>
              <button className="rounded-full p-1.5 text-cream/70 hover:bg-white/10" onClick={() => setIosHelp(false)} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-3 space-y-2 text-sm text-cream/80">
              <li>
                1. Tap <Share className="inline h-4 w-4 text-gold" /> <b>Share</b> in Safari’s toolbar.
              </li>
              <li>
                2. Choose <b>Add to Home Screen</b>.
              </li>
              <li>3. Open AuraCinema from your home screen — it runs full screen, without the address bar.</li>
            </ol>
          </div>
        </div>
      )}
    </>
  )
}
