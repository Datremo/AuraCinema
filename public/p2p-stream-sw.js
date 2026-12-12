/* AuraCinema — Buffered P2P stream range server.
 *
 * A <video src="/p2p-media/<streamId>"> on the page asks for byte ranges like any web
 * video. This worker answers them with 206 Partial Content, getting the bytes from the
 * page itself (which fetches them from the host over the encrypted WebRTC data channel,
 * with a read-ahead cache). Nothing is re-encoded, nothing touches a server.
 *
 * Every other request passes straight through untouched.
 */
const PREFIX = '/p2p-media/'
const ASK_TIMEOUT_MS = 30000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) return
  event.respondWith(serve(event, decodeURIComponent(url.pathname.slice(PREFIX.length).split('/')[0])))
})

const parseRange = (header) => {
  const m = /bytes=(\d*)-(\d*)/.exec(header || '')
  if (!m) return { start: 0, end: null }
  return { start: m[1] ? Number(m[1]) : 0, end: m[2] ? Number(m[2]) : null }
}

const ask = (client, msg) =>
  new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ASK_TIMEOUT_MS)
    channel.port1.onmessage = (e) => {
      clearTimeout(timer)
      resolve(e.data || { ok: false })
    }
    client.postMessage(msg, [channel.port2])
  })

async function serve(event, streamId) {
  const { start, end } = parseRange(event.request.headers.get('range'))
  const msg = { type: 'p2p-range', streamId, start, end }
  // The page that owns the <video> normally answers; fall back to any open window of the app.
  const own = event.clientId ? await self.clients.get(event.clientId) : null
  const candidates = own ? [own] : []
  for (const c of await self.clients.matchAll({ type: 'window' })) if (!own || c.id !== own.id) candidates.push(c)

  for (const client of candidates) {
    const reply = await ask(client, msg)
    if (!reply.ok) {
      if (reply.reason === 'range') {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${reply.total}` } })
      }
      continue
    }
    const len = reply.bytes.byteLength
    return new Response(reply.bytes, {
      status: 206,
      headers: {
        'Content-Type': reply.mime,
        'Content-Length': String(len),
        'Content-Range': `bytes ${reply.start}-${reply.start + len - 1}/${reply.total}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      },
    })
  }
  return new Response('Stream not available', { status: 404 })
}
