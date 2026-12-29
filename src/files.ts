import type {Queued} from './plan.ts'

const STALL_MS = 15_000
const RETRY_MS = 4000
const RETRY_MAX_MS = 30_000

export interface MediaFile extends Queued {
  url: string
  /** Asked for when `url` is missing. */
  fallback: string
  /** The address the bytes came from. */
  from: string
  /** The blob URL of a loaded video. */
  src: string
  /** Played from its URL while it downloads, never held in memory. */
  direct: boolean
  image: HTMLImageElement | null
  /** Decoded off the main thread, for the tiles drawn on a canvas. */
  bitmap: ImageBitmap | null
  wantsBitmap: boolean
  size: number
  tries: number
  usedAt: number
  abort: AbortController | null
}

/** Every file by its URL, downloaded once and shared by all the tiles that show it. */
export function createFiles(settled: () => void) {
  const files = new Map<string, MediaFile>()
  const active = {poster: 0, video: 0, hd: 0}
  let speed = 0
  let bytes = 0

  function fileOf(url: string, kind: MediaFile['kind'], fallback = ''): MediaFile {
    let file = files.get(url)
    if (!file) {
      file = {
        url,
        kind,
        fallback,
        from: '',
        state: 'idle',
        rank: Infinity,
        src: '',
        direct: false,
        image: null,
        bitmap: null,
        wantsBitmap: false,
        size: 0,
        tries: 0,
        retryAt: 0,
        usedAt: 0,
        abort: null,
      }
      files.set(url, file)
    }
    return file
  }

  async function loadPoster(file: MediaFile, signal: AbortSignal, priority: 'high' | 'low') {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.fetchPriority = priority
    // Dropping the src does not always settle decode() (seen in Chrome): the abort rejects the wait itself.
    const aborted = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => (image.removeAttribute('src'), reject(signal.reason))),
    )
    aborted.catch(() => {})
    image.src = file.url
    await Promise.race([image.decode(), aborted])
    const bitmap = file.wantsBitmap ? await createImageBitmap(image) : null
    if (signal.aborted) {
      bitmap?.close()
      throw signal.reason
    }
    file.image = image
    file.bitmap = bitmap
    file.size = image.naturalWidth * image.naturalHeight * 4
  }

  async function loadVideo(file: MediaFile, signal: AbortSignal, alive: () => void, unwatch: () => void) {
    const started = performance.now()
    const init: RequestInit = {signal, priority: 'low'}
    file.from = file.url
    let response = await fetch(file.from, init)
    if (!response.ok && file.fallback) response = await fetch((file.from = file.fallback), init)
    if (!response.ok) throw new Error(`${response.status} ${file.from}`)
    // Safari only plays a blob typed as a video.
    const served = response.headers.get('content-type') ?? ''
    const type = served.startsWith('video/') ? served : 'video/mp4'
    let blob: Blob
    if (file.kind === 'hd' || !response.body) {
      // Loaded ahead of need: the browser assembles it off the main thread, at the price of the stall watch.
      unwatch()
      const whole = await response.blob()
      blob = whole.type === type ? whole : whole.slice(0, whole.size, type)
    } else {
      const chunks: Uint8Array<ArrayBuffer>[] = []
      let size = 0
      const reader = response.body.getReader()
      for (;;) {
        const {done, value} = await reader.read()
        if (done) break
        chunks.push(value)
        size += value.length
        alive()
      }
      // One buffer, so the video reads a single blob item rather than hundreds of network-sized pieces.
      const whole = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) {
        whole.set(chunk, at)
        at += chunk.length
      }
      blob = new Blob([whole], {type})
    }
    signal.throwIfAborted()
    bytes += blob.size
    // Measured on our own files, as Safari reports no connection speed; a small file mostly measures latency.
    const measured = blob.size / (performance.now() - started)
    if (blob.size > 2e5) speed = speed ? speed * 0.6 + measured * 0.4 : measured
    file.size = blob.size
    file.src = URL.createObjectURL(blob)
  }

  async function load(file: MediaFile, priority: 'high' | 'low') {
    if (file.direct) {
      Object.assign(file, {state: 'ready', src: file.url, from: file.url, usedAt: performance.now()})
      return settled()
    }
    file.state = 'loading'
    active[file.kind]++
    const abort = (file.abort = new AbortController())
    let stalled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const unwatch = () => clearTimeout(timer)
    // A download that stops receiving bytes (a lost cell) fails, so it frees its slot and is tried again.
    const alive = () => {
      unwatch()
      timer = setTimeout(() => {
        stalled = true
        abort.abort()
      }, STALL_MS)
    }
    alive()
    try {
      if (file.kind === 'poster') await loadPoster(file, abort.signal, priority)
      else await loadVideo(file, abort.signal, alive, unwatch)
      file.state = 'ready'
      file.tries = 0
      file.usedAt = performance.now()
    } catch {
      file.state = abort.signal.aborted && !stalled ? 'idle' : 'failed'
      // Never given up for good: a tunnel must not leave empty tiles until a reload.
      if (file.state === 'failed')
        file.retryAt = performance.now() + Math.min(RETRY_MS * 2 ** file.tries++, RETRY_MAX_MS)
    } finally {
      unwatch()
      active[file.kind]--
      file.abort = null
      settled()
    }
  }

  function free(file: MediaFile) {
    file.abort?.abort()
    if (file.src && !file.direct) URL.revokeObjectURL(file.src)
    file.bitmap?.close()
    Object.assign(file, {state: 'idle', src: '', image: null, bitmap: null, size: 0})
  }

  const held = () => {
    let size = 0
    for (const file of files.values()) size += file.size
    return size
  }

  return {
    active,
    fileOf,
    load,
    all: () => files.values(),
    held,
    get bytes() {
      return bytes
    },
    /** Bytes per millisecond, 0 until a video has been measured. */
    get speed() {
      return speed
    },
    /** Frees the files nobody wants or shows, the oldest first, until they fit in `budget`. */
    trim(budget: number, inUse: (file: MediaFile) => boolean) {
      let size = held()
      if (size <= budget) return
      const spare = [...files.values()]
        .filter((file) => file.state === 'ready' && file.rank === Infinity && !inUse(file))
        .sort((a, b) => a.usedAt - b.usedAt)
      for (const file of spare) {
        if (size <= budget) return
        size -= file.size
        free(file)
      }
    },
    retryNow() {
      for (const file of files.values()) if (file.state === 'failed') file.retryAt = 0
    },
    destroy() {
      for (const file of files.values()) free(file)
      files.clear()
    },
  }
}

export type Files = ReturnType<typeof createFiles>
