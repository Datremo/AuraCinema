import { ChevronDown, Gauge, Loader2, Network, RotateCcw, Settings, ShieldCheck, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { AppConfig } from '../../config/appConfig'
import {
  clearCustomIce,
  clearMetered,
  fetchMeteredIce,
  hasTurn,
  loadCustomIce,
  loadMetered,
  parseIceJson,
  saveCustomIce,
  saveMetered,
  testIceServers,
  type IceEntry,
  type IceTestResult,
} from '../../lib/storage/networkSettings'

type Props = { onClose: () => void; inRoom?: boolean; /** Opened from a failed connection: show the relay setup straight away. */ focusRelay?: boolean }

const urlsOf = (e: IceEntry) => (Array.isArray(e.urls) ? e.urls : [e.urls])

/**
 * Settings → Advanced Network / Custom TURN. Everything is saved to this
 * browser's localStorage only — there is no backend to send it to.
 */
export default function NetworkSettingsModal({ onClose, inRoom, focusRelay }: Props) {
  const [open, setOpen] = useState(() => !!focusRelay || loadCustomIce().length > 0 || !!loadMetered())
  const [servers, setServers] = useState<IceEntry[]>(() => loadCustomIce())
  const [mode, setMode] = useState<'metered' | 'form' | 'json'>('metered')
  const [metered, setMetered] = useState(() => loadMetered())
  const [mDomain, setMDomain] = useState(() => loadMetered()?.domain ?? '')
  const [mKey, setMKey] = useState('')
  const [mBusy, setMBusy] = useState(false)
  const [test, setTest] = useState<{ busy: boolean; result?: IceTestResult; error?: string; meteredError?: string }>({ busy: false })
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [credential, setCredential] = useState('')
  const [json, setJson] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const commit = (next: IceEntry[]) => {
    setServers(next)
    if (next.length) saveCustomIce(next)
    else clearCustomIce()
    setSaved(true)
    setError(null)
  }

  const addFromForm = () => {
    const entry: IceEntry = { urls: url.trim(), ...(username ? { username } : {}), ...(credential ? { credential } : {}) }
    const parsed = parseIceJson(JSON.stringify([entry]))
    if (!parsed.ok) return setError(parsed.error)
    if (/^turns?:/i.test(url.trim()) && (!username || !credential)) return setError('TURN servers need a username and credential.')
    commit([...servers, ...parsed.servers])
    setUrl('')
    setUsername('')
    setCredential('')
  }

  const saveJson = () => {
    const parsed = parseIceJson(json)
    if (!parsed.ok) return setError(parsed.error)
    commit(parsed.servers)
    setJson('')
  }

  const reset = () => {
    commit([])
    setJson('')
  }

  const saveMeteredCfg = async () => {
    const cfg = { domain: mDomain, apiKey: mKey || metered?.apiKey || '' }
    const err = saveMetered(cfg)
    if (err) return setError(err)
    const stored = loadMetered()
    setMBusy(true)
    try {
      // Check the key works right now, so a typo shows up here rather than mid-movie.
      if (stored) await fetchMeteredIce(stored)
      setMetered(stored)
      setMKey('')
      setSaved(true)
      setError(null)
    } catch (e) {
      clearMetered()
      setMetered(null)
      setError(e instanceof Error ? e.message : 'Could not reach Metered.')
    } finally {
      setMBusy(false)
    }
  }

  const removeMetered = () => {
    clearMetered()
    setMetered(null)
    setMDomain('')
    setSaved(true)
  }

  /** 3-second local ICE gather: proves STUN (srflx) and TURN (relay) actually answer. */
  const runTest = async () => {
    setTest({ busy: true })
    let meteredError: string | undefined
    let extra: IceEntry[] = []
    const m = loadMetered()
    if (m) {
      try {
        extra = await fetchMeteredIce(m)
      } catch (e) {
        meteredError = e instanceof Error ? e.message : 'Metered unreachable'
      }
    }
    try {
      const result = await testIceServers([...AppConfig.iceServers, ...servers, ...extra], 3000)
      setTest({ busy: false, result, meteredError })
    } catch {
      setTest({ busy: false, error: 'This browser blocked the ICE test.', meteredError })
    }
  }

  const wantsRelay = hasTurn(servers) || !!metered

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="glass relative max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-3xl p-5 scrollbar-thin animate-fade-in sm:p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <button className="absolute top-3 right-3 rounded-lg p-1.5 text-slate-400 hover:bg-white/10" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
        <h2 id="settings-title" className="flex items-center gap-2 text-lg font-semibold text-white">
          <Settings className="h-5 w-5 text-cyan-300" /> Settings
        </h2>
        <p className="mt-1 text-xs text-slate-400">Saved only on this device. {AppConfig.appName} has no servers and no accounts.</p>

        <div className="mt-5 rounded-2xl border border-white/10">
          <button
            className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-slate-100 hover:bg-white/5"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <Network className="h-4 w-4 text-indigo-300" />
            Advanced Network / Custom TURN
            {(servers.length > 0 || metered) && (
              <span className="pill ml-1 border-emerald-400/30 bg-emerald-400/10 text-[10px] text-emerald-200">
                {wantsRelay ? 'TURN active' : 'Custom STUN'}
              </span>
            )}
            <ChevronDown className={`ml-auto h-4 w-4 text-slate-500 transition ${open ? 'rotate-180' : ''}`} />
          </button>

          {open && (
            <div className="space-y-4 border-t border-white/10 px-4 py-4 text-sm animate-expand">
              <p className="text-xs leading-relaxed text-slate-400">
                By default friends connect directly using 2 public STUN servers. Strict mobile carriers (CGNAT) can block that — a TURN
                relay you own (coturn, Cloudflare Calls, Metered…) fixes it. Media relayed through TURN stays end-to-end encrypted
                (DTLS-SRTP).
              </p>

              <div className="rounded-xl bg-white/5 p-3 text-xs">
                <p className="mb-1 text-slate-400">Always included:</p>
                {AppConfig.iceServers.map((s) => (
                  <p key={String(s.urls)} className="font-mono text-slate-300">
                    {String(s.urls)}
                  </p>
                ))}
              </div>

              {servers.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-400">Your servers:</p>
                  {servers.map((s, i) => (
                    <div key={i} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-xs">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      <div className="min-w-0 flex-1">
                        {urlsOf(s).map((u) => (
                          <p key={u} className="truncate font-mono text-slate-200">
                            {u}
                          </p>
                        ))}
                        {s.username && (
                          <p className="text-slate-500">
                            user {s.username} · credential {s.credential ? '••••••' : 'none'}
                          </p>
                        )}
                      </div>
                      <button
                        className="rounded-lg p-1 text-slate-500 hover:text-rose-300"
                        onClick={() => commit(servers.filter((_, j) => j !== i))}
                        aria-label="Remove server"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-1 rounded-xl bg-white/5 p-1 text-xs">
                {(['metered', 'form', 'json'] as const).map((m) => (
                  <button
                    key={m}
                    className={`flex-1 rounded-lg px-3 py-1.5 ${mode === m ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                    onClick={() => {
                      setMode(m)
                      setError(null)
                    }}
                  >
                    {m === 'metered' ? 'Metered Free TURN' : m === 'form' ? 'URL + credentials' : 'Paste JSON'}
                  </button>
                ))}
              </div>

              {mode === 'metered' ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void saveMeteredCfg()
                  }}
                >
                  <p className="text-xs leading-relaxed text-slate-400">
                    <span className="text-slate-200">Metered Free TURN · 20 GB/month · no card.</span> Fresh credentials are fetched from Metered each
                    time you join a room. Only one device in a pair needs a relay.
                  </p>
                  <ol className="list-decimal space-y-0.5 pl-5 text-xs leading-relaxed text-slate-400">
                    <li>
                      Sign up free at{' '}
                      <a className="text-cyan-300 underline" href="https://www.metered.ca/stun-turn" target="_blank" rel="noopener noreferrer">
                        metered.ca/stun-turn
                      </a>{' '}
                      and create a TURN app.
                    </li>
                    <li>Copy its domain (e.g. yourapp.metered.live) and its API key.</li>
                    <li>Paste both below and press Save — it’s tested straight away.</li>
                  </ol>
                  {metered && (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-3 py-2 text-xs">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      <span className="min-w-0 flex-1 truncate font-mono text-slate-200">{metered.domain}</span>
                      <span className="text-slate-500">key ••••••</span>
                      <button type="button" className="rounded-lg p-1 text-slate-500 hover:text-rose-300" onClick={removeMetered} aria-label="Remove Metered TURN">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <input
                    className="field py-2 font-mono text-xs"
                    placeholder="yourapp.metered.live"
                    value={mDomain}
                    onChange={(e) => setMDomain(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <input
                    className="field py-2 font-mono text-xs"
                    placeholder={metered ? 'API key (saved — paste to replace)' : 'API key'}
                    type="password"
                    value={mKey}
                    onChange={(e) => setMKey(e.target.value)}
                    autoComplete="new-password"
                    spellCheck={false}
                  />
                  <button className="btn-primary w-full py-2 text-xs" type="submit" disabled={mBusy || !mDomain.trim() || (!mKey.trim() && !metered)}>
                    {mBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} {metered ? 'Update & check' : 'Save & check'}
                  </button>
                </form>
              ) : mode === 'form' ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    addFromForm()
                  }}
                >
                  <input
                    className="field py-2 font-mono text-xs"
                    placeholder="turn:turn.example.com:3478?transport=udp"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <div className="flex gap-2">
                    <input
                      className="field py-2 text-xs"
                      placeholder="Username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="off"
                    />
                    <input
                      className="field py-2 text-xs"
                      placeholder="Credential"
                      type="password"
                      value={credential}
                      onChange={(e) => setCredential(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <button className="btn-primary w-full py-2 text-xs" type="submit" disabled={!url.trim()}>
                    Add server
                  </button>
                </form>
              ) : (
                <div className="space-y-2">
                  <textarea
                    className="field h-32 resize-y py-2 font-mono text-xs"
                    placeholder={'[\n  { "urls": "turn:turn.example.com:3478", "username": "me", "credential": "secret" }\n]'}
                    value={json}
                    onChange={(e) => setJson(e.target.value)}
                    spellCheck={false}
                  />
                  <button className="btn-primary w-full py-2 text-xs" onClick={saveJson} disabled={!json.trim()}>
                    Replace with this list
                  </button>
                </div>
              )}

              {error && <p className="text-xs text-rose-300">{error}</p>}
              {saved && !error && (
                <p className="text-xs text-emerald-300">
                  Saved on this device. {inRoom ? 'Rejoin the room to use the new servers.' : 'Used the next time you join a room.'}
                </p>
              )}

              <div className="rounded-xl bg-white/5 p-3 text-xs">
                <button className="btn-ghost w-full py-2 text-xs" onClick={() => void runTest()} disabled={test.busy}>
                  {test.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Gauge className="h-3.5 w-3.5" />} Test TURN / STUN
                </button>
                {test.result && (
                  <div className="mt-2 space-y-1 text-[11px]">
                    <p className={test.result.srflx ? 'text-emerald-300' : 'text-amber-300'}>
                      STUN: {test.result.srflx ? `reachable · public address found${test.result.publicIp ? ` (${test.result.publicIp})` : ''}` : 'no answer — direct P2P across networks may fail'}
                    </p>
                    <p className={test.result.relay ? 'text-emerald-300' : wantsRelay ? 'text-rose-300' : 'text-slate-400'}>
                      TURN: {test.result.relay ? `relay ready (${test.result.relay} candidate${test.result.relay === 1 ? '' : 's'})` : wantsRelay ? 'no relay candidate — check the credentials' : 'none configured (fine on most Wi-Fi)'}
                    </p>
                    <p className="text-slate-500">
                      {test.result.host} local · {test.result.srflx} public · {test.result.relay} relay · {(test.result.ms / 1000).toFixed(1)} s
                    </p>
                  </div>
                )}
                {test.meteredError && <p className="mt-1 text-[11px] text-rose-300">Metered: {test.meteredError}</p>}
                {test.error && <p className="mt-1 text-[11px] text-rose-300">{test.error}</p>}
              </div>

              <button className="btn-ghost w-full py-2 text-xs" onClick={reset} disabled={servers.length === 0}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset to Default STUN Only
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
