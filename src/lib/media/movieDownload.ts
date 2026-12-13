/**
 * On-device storage for "Download, then watch in sync".
 *
 * Slices from the host are written straight into the Origin Private File System (a
 * private, browser-managed folder — never RAM), at their own offsets, so six slices can
 * arrive in any order. The finished File is disk-backed and plays like a picked file.
 * Browsers without writable OPFS fall back to an in-memory Blob (fine for normal sizes).
 * Everything is wiped when the room is left; "Save to device" keeps a copy on purpose.
 */

const DIR = 'auracinema-downloads'
/** Leftovers from a tab that crashed or was killed are removed after this long. */
const STALE_MS = 6 * 60 * 60 * 1000

export type DownloadSink = {
  write: (position: number, data: Uint8Array) => Promise<void>
  close: () => Promise<File>
  abort: () => Promise<void>
}

type WritableFile = FileSystemFileHandle & { createWritable?: (o?: { keepExistingData?: boolean }) => Promise<FileSystemWritableFileStream> }

const opfsDir = async (): Promise<FileSystemDirectoryHandle | null> => {
  try {
    if (!navigator.storage?.getDirectory) return null
    const root = await navigator.storage.getDirectory()
    return await root.getDirectoryHandle(DIR, { create: true })
  } catch {
    return null
  }
}

const fmtGb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes > 10 * 1024 ** 3 ? 0 : 1)} GB`

/** Opens a place to write `size` bytes. Throws a readable message when the device is full. */
export async function openDownloadSink(id: string, name: string, mime: string, size: number): Promise<DownloadSink> {
  try {
    const est = await navigator.storage?.estimate?.()
    if (est?.quota && est.quota - (est.usage ?? 0) < size * 1.02)
      throw new Error(`Not enough free space for this movie (needs ${fmtGb(size)}).`)
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Not enough')) throw e
  }

  const dir = await opfsDir()
  const fileName = `${id}.part`
  if (dir) {
    try {
      const fh = (await dir.getFileHandle(fileName, { create: true })) as WritableFile
      if (fh.createWritable) {
        const w = await fh.createWritable({ keepExistingData: false })
        let queue: Promise<void> = Promise.resolve()
        let closed = false
        return {
          write: (position, data) => {
            queue = queue.then(() => w.write({ type: 'write', position, data: data as unknown as BufferSource }))
            return queue
          },
          close: async () => {
            await queue
            closed = true
            await w.close()
            const f = await fh.getFile()
            return new File([f], name, { type: mime })
          },
          abort: async () => {
            try {
              if (!closed) await w.abort()
            } catch {
              /* already closed */
            }
            try {
              await dir.removeEntry(fileName)
            } catch {
              /* already gone */
            }
          },
        }
      }
    } catch {
      /* fall back to memory */
    }
  }

  const parts: Uint8Array[] = []
  const slice = 256 * 1024
  return {
    write: async (position, data) => {
      parts[Math.floor(position / slice)] = data
    },
    close: async () => new File(parts as BlobPart[], name, { type: mime }),
    abort: async () => {
      parts.length = 0
    },
  }
}

/** Removes every downloaded movie (on leaving the room: ephemeral by design). */
export async function purgeDownloads(): Promise<void> {
  try {
    const root = await navigator.storage?.getDirectory?.()
    await root?.removeEntry(DIR, { recursive: true })
  } catch {
    /* nothing stored, or another tab still writes there */
  }
}

/** Removes leftovers of tabs that were killed mid-movie. */
export async function purgeOldDownloads(): Promise<void> {
  const dir = await opfsDir()
  if (!dir) return
  try {
    const entries = (dir as unknown as { entries: () => AsyncIterable<[string, FileSystemHandle]> }).entries()
    for await (const [name, handle] of entries) {
      if (handle.kind !== 'file') continue
      const f = await (handle as FileSystemFileHandle).getFile()
      if (Date.now() - f.lastModified > STALE_MS) await dir.removeEntry(name).catch(() => {})
    }
  } catch {
    /* iteration unsupported */
  }
}

/** Saves a copy to the user's own Downloads (a click they made). */
export function saveFileToDevice(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
