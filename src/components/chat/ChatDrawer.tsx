import { Captions, Check, Copy, Download, ExternalLink, Globe, MonitorUp, Paperclip, Send, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { AppConfig } from '../../config/appConfig'
import { useRoomContext } from '../../hooks/useRoomContext'
import { isTabCastSupported } from '../../lib/media/tabCast'
import type { ChatEntry } from '../../lib/p2p/room'
import { copyText, formatClock, isTouchDevice } from '../../lib/util'

const isWebUrl = (u: string) => /^https?:\/\//i.test(u)
const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const CHAT_FILE_ACCEPT = '.srt,.vtt,image/png,image/jpeg,image/gif,image/webp'

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g

/** Renders text with clickable links (never as HTML). */
function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_RE)
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="break-all text-cyan-300 underline decoration-cyan-300/40 hover:text-cyan-200">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  )
}

type Props = { variant: 'sidebar' | 'overlay' | 'sheet'; onClose: () => void }

/** Live ephemeral chat — lives only in memory and vanishes when you leave. */
export default function ChatDrawer({ variant, onClose }: Props) {
  const { ctl, snap, toast } = useRoomContext()
  const [text, setText] = useState('')
  const [dragging, setDragging] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { chat, selfId, formerSelfIds } = snap

  const shareFiles = (files: File[]) => {
    for (const f of files.slice(0, 4)) {
      void ctl.sendChatFile(f).then((err) => err && toast(err))
    }
  }

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [chat.length])

  const send = () => {
    if (!text.trim()) return
    ctl.sendChat(text)
    setText('')
  }

  const body = (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setDragging(false)
        shareFiles(Array.from(e.dataTransfer.files))
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-2xl border-2 border-dashed border-cyan-300/60 bg-cyan-400/10 text-center text-sm text-cyan-100">
          Drop .srt / .vtt (≤2 MB) or an image (≤5 MB)
          <br />
          to share it in chat
        </div>
      )}
      <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Live chat</h3>
          <p className="text-[11px] text-slate-500">Ephemeral · peer-to-peer · wiped when you leave</p>
        </div>
        <button className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" onClick={onClose} aria-label="Close chat">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3 scrollbar-thin">
        {chat.length === 0 && <p className="mt-8 text-center text-xs text-slate-500">Say hi 👋 — messages never touch a server.</p>}
        {chat.map((m) => (
          <Message key={m.id} msg={m} mine={m.senderId === selfId || formerSelfIds.includes(m.senderId)} />
        ))}
      </div>

      <div className="flex gap-1 border-t border-white/5 px-3 pt-2">
        {AppConfig.reactions.map((e) => (
          <button key={e} className="rounded-lg px-1.5 py-1 text-lg transition hover:scale-125 hover:bg-white/10" onClick={() => ctl.sendReaction(e)}>
            {e}
          </button>
        ))}
      </div>
      <form
        className="flex items-center gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <button
          type="button"
          className="icon-btn h-10 w-10 shrink-0"
          onClick={() => fileRef.current?.click()}
          title="Share subtitles (.srt/.vtt ≤2 MB) or an image (≤5 MB)"
          aria-label="Attach file"
        >
          <Paperclip className="h-4 w-4" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={CHAT_FILE_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => {
            shareFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message…"
          className="field"
          maxLength={2000}
          enterKeyHint="send"
        />
        <button type="submit" className="btn-primary h-10 w-10 shrink-0 p-0" disabled={!text.trim()} aria-label="Send">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  )

  if (variant === 'sidebar') return body

  // Phones: a slide-up sheet, so the movie stays visible above it.
  if (variant === 'sheet')
    return (
      <div className="fixed inset-0 z-[60] flex flex-col justify-end" role="dialog" aria-label="Chat">
        <button className="absolute inset-0 bg-black/25" onClick={onClose} aria-label="Close chat" />
        <div className="safe-pb relative flex h-[min(68svh,560px)] flex-col overflow-hidden rounded-t-3xl border-t border-gold/20 bg-panel/92 shadow-[0_-20px_50px_-20px_rgb(0_0_0/0.9)] backdrop-blur-2xl animate-sheet-up">
          <span className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-cream/25" aria-hidden="true" />
          <div className="min-h-0 flex-1">{body}</div>
        </div>
      </div>
    )

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="Chat">
      <button className="absolute inset-0 bg-black/25" onClick={onClose} aria-label="Close chat" />
      <div className="relative h-full w-[88%] max-w-sm border-l border-white/10 bg-panel/85 backdrop-blur-2xl animate-slide-in">{body}</div>
    </div>
  )
}

function Message({ msg, mine }: { msg: ChatEntry; mine: boolean }) {
  const { ctl, snap, sendSubtitle, toast } = useRoomContext()
  const [copied, setCopied] = useState(false)
  const [opened, setOpened] = useState(false)
  const canCast = isTabCastSupported() && !isTouchDevice()
  const att = msg.attachment
  const movieOpen = snap.source?.kind === 'local-video' && !!snap.source.file
  const copy = async () => {
    if (await copyText(msg.linkPreview ? msg.linkPreview.url : att ? att.name : msg.text)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    }
  }
  return (
    <div className={`group flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-slate-500">
        <span className="font-medium text-slate-400">{mine ? 'You' : msg.senderName}</span>
        <span>{formatClock(msg.timestampMs)}</span>
        <button className="opacity-0 transition group-hover:opacity-100 hover:text-slate-200" onClick={() => void copy()} aria-label="Copy message">
          {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
      {msg.text && (
        <div
          className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap ${
            mine ? 'rounded-br-md bg-gradient-to-br from-cyan-500/25 to-indigo-500/25 text-white' : 'rounded-bl-md bg-white/[0.06] text-slate-100'
          }`}
        >
          <Linkified text={msg.text} />
        </div>
      )}
      {msg.linkPreview && isWebUrl(msg.linkPreview.url) && (
        <div className="mt-1 w-[85%] rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-3">
          <a href={msg.linkPreview.url} target="_blank" rel="noreferrer noopener" className="block transition hover:text-cyan-200">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Globe className="h-4 w-4 shrink-0 text-cyan-300" />
              <span className="truncate">{msg.linkPreview.host}</span>
              <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-400" />
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-500">{msg.linkPreview.url}</p>
            <p className="mt-2 text-xs text-slate-300">{msg.linkPreview.note}</p>
          </a>
          {canCast &&
            (snap.outgoing.cast ? (
              <p className="mt-2 text-[11px] text-emerald-300">You’re casting a tab right now.</p>
            ) : !opened ? (
              // Step 1: open the site (a plain link click keeps the browser's popup rules happy).
              <a
                href={msg.linkPreview.url}
                target="_blank"
                rel="noreferrer noopener"
                className="btn-ghost mt-2 w-full py-1.5 text-xs"
                onClick={() => setOpened(true)}
              >
                <MonitorUp className="h-3.5 w-3.5 text-cyan-300" /> Open &amp; Cast Tab
              </a>
            ) : (
              // Step 2: back here, pick that tab in the browser's share dialog.
              <button
                className="btn-primary mt-2 w-full py-1.5 text-xs"
                onClick={() => void ctl.startTabCast('motion').then((err) => err && toast(err))}
              >
                <MonitorUp className="h-3.5 w-3.5" /> Cast that tab now (tick “Share tab audio”)
              </button>
            ))}
        </div>
      )}
      {att?.kind === 'image' && (
        <a href={att.url} target="_blank" rel="noreferrer noopener" className="mt-1 block max-w-[85%] overflow-hidden rounded-2xl border border-white/10">
          <img src={att.url} alt={att.name} className="max-h-64 w-full object-contain bg-black/40" loading="lazy" />
        </a>
      )}
      {att?.kind === 'subtitle' && (
        <div className="mt-1 w-[85%] rounded-2xl border border-white/10 bg-white/[0.04] p-3">
          <div className="flex items-center gap-2 text-sm text-white">
            <Captions className="h-4 w-4 shrink-0 text-cyan-300" />
            <span className="min-w-0 flex-1 truncate">{att.name}</span>
            <span className="text-[11px] text-slate-500">{formatBytes(att.size)}</span>
          </div>
          <div className="mt-2 flex gap-2">
            <button
              className="btn-primary flex-1 py-1.5 text-xs"
              disabled={!movieOpen}
              title={movieOpen ? 'Load these subtitles into your movie player' : 'Open your local movie first'}
              onClick={() => {
                if (!sendSubtitle(att.file)) toast('Open your local movie first.')
              }}
            >
              Apply Subtitles
            </button>
            <a href={att.url} download={att.name} className="btn-ghost px-2.5 py-1.5 text-xs" aria-label="Download subtitles">
              <Download className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
