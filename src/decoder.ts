import type {MediaFile} from './files.ts'
import type {Clip, Visibility} from './types.ts'

/** A tile as the player keeps it: its place, its files, and the state of its video element. */
export interface Slot {
  clip: Clip
  startAt: number
  /** Where its next source starts: `startAt`, or where it was left. */
  from: number
  loop: boolean
  muted: boolean
  /** Loads its video before it is played. */
  preload: boolean
  /** Plays on its own, not because someone asked. */
  auto: boolean
  /** Asked to hold. */
  paused: boolean
  /** Paused by its own end, not by the page. */
  over: boolean
  element: HTMLElement | null
  width: number
  visibility: Visibility
  distance: number
  /** The browser reports the element within a screen of the viewport. */
  observed: boolean
  image: HTMLImageElement | null
  video: HTMLVideoElement
  poster: MediaFile | null
  file: MediaFile | null
  /** The URL of the file attached to the element. */
  src: string
  phase: 'empty' | 'loading' | 'ready' | 'failed'
  /** Changes with every source, so late events of an old one are ignored. */
  token: number
  since: number
  /** Sent to `from`, which waits for the first play. */
  aimed: boolean
  /** Its source has played: only then can it seek. */
  ran: boolean
  painted: boolean
  playing: boolean
}

export interface Autoplay {
  blocked: boolean
  blockedAt: number
}

const HAVE_METADATA = 1
export const HAVE_CURRENT_DATA = 2

export function createVideo() {
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  silence(video)
  return video
}

/** What every browser asks of a video that plays without a tap. */
export function silence(video: HTMLVideoElement) {
  video.muted = video.defaultMuted = video.playsInline = true
  video.disableRemotePlayback = true
}

export const release = (video: HTMLVideoElement) => {
  video.pause()
  video.removeAttribute('src')
  // Without this, the element keeps its decoder until garbage collection.
  video.load()
}

/** At its end, a video is paused a moment before it says so: playing it then would start it over. */
export const atItsEnd = (video: HTMLVideoElement) => video.ended && !video.seeking

/** Calls `done` once `video` has presented frames of its real size (WebKit can show one at 300x150 first). */
export function whenPainted(
  video: HTMLVideoElement,
  isCurrent: () => boolean,
  done: () => void,
  isAimed: () => boolean = () => true,
) {
  const counted = 'requestVideoFrameCallback' in video
  let frames = 0
  let called = false
  const finish = () => {
    if (called || !isCurrent()) return
    called = true
    done()
  }
  const frame = () => {
    if (called || !isCurrent()) return
    if (video.videoWidth && isAimed() && ++frames >= 2) return finish()
    video.requestVideoFrameCallback(frame)
  }
  if (counted) video.requestVideoFrameCallback(frame)
  // Should frame callbacks never come (a browser that skips them on a hidden video), a clock that runs will do.
  const start = video.currentTime
  const check = () => {
    if (called || !isCurrent()) return
    const runs = video.currentTime !== start && video.readyState >= HAVE_CURRENT_DATA
    if (runs && isAimed() && video.videoWidth) return finish()
    setTimeout(check, counted ? 500 : 50)
  }
  setTimeout(check, counted ? 1500 : 50)
}

/** Attaches files to video elements, plays them, and recovers from failures and iOS freezes. */
export function createDecoder(autoplay: Autoplay, changed: () => void, ended: (slot: Slot) => void) {
  const stuck = new WeakMap<HTMLVideoElement, {since: number; time: number; seeking: boolean}>()
  const bound = new WeakMap<HTMLVideoElement, AbortController>()

  function bind(slot: Slot) {
    const {video} = slot
    const listeners = new AbortController()
    const {signal} = listeners
    bound.set(video, listeners)
    silence(video)
    video.loop = slot.loop
    // iOS never finishes a seek asked before a video's first play: the start time waits until the video runs.
    video.addEventListener(
      'playing',
      () => {
        slot.ran = true
        if (slot.aimed) return
        slot.aimed = true
        if (slot.from < video.duration) video.currentTime = slot.from
      },
      {signal},
    )
    // Ready as soon as its metadata is in: iOS buffers nothing before play().
    const settle = () => {
      if (slot.phase !== 'loading' || video.readyState < HAVE_METADATA) return
      slot.phase = 'ready'
      changed()
    }
    for (const type of ['loadedmetadata', 'loadeddata']) video.addEventListener(type, settle, {signal})
    video.addEventListener('error', () => fail(slot), {signal})
    video.addEventListener('ended', () => ended(slot), {signal})
  }

  function unbind(slot: Slot) {
    bound.get(slot.video)?.abort()
  }

  function reveal(slot: Slot, painted: boolean) {
    slot.painted = painted
    if (slot.element) slot.video.style.opacity = painted ? '1' : '0'
  }

  function start(slot: Slot, src: string) {
    slot.token++
    slot.since = performance.now()
    slot.playing = false
    reveal(slot, false)
    slot.aimed = !(slot.from > 0)
    slot.ran = false
    slot.phase = 'loading'
    slot.video.preload = 'auto'
    slot.video.src = src
  }

  function attach(slot: Slot, file: MediaFile) {
    slot.src = file.url
    start(slot, file.src)
  }

  function detach(slot: Slot) {
    slot.token++
    // A loop on autoplay starts again on its still. A video someone watches picks up where it was.
    if (slot.ran && slot.aimed)
      slot.from = (slot.loop && slot.auto) || slot.video.ended ? slot.startAt : slot.video.currentTime
    slot.ran = false
    slot.src = ''
    slot.playing = false
    reveal(slot, false)
    slot.phase = 'empty'
    release(slot.video)
  }

  function fail(slot: Slot) {
    if (slot.phase === 'empty' || slot.phase === 'failed') return
    // A blob the browser refuses gets one more try straight from the network.
    if (slot.video.src.startsWith('blob:') && slot.file?.from) return start(slot, slot.file.from)
    if (slot.file?.direct && slot.file.fallback && slot.file.from !== slot.file.fallback) {
      slot.file.from = slot.file.src = slot.file.fallback
      return start(slot, slot.file.src)
    }
    slot.since = performance.now()
    slot.playing = false
    slot.phase = 'failed'
    changed()
  }

  function play(slot: Slot, on: boolean) {
    slot.playing = on
    if (!on) return slot.video.pause()
    const {token, video} = slot
    video.play().catch((error: unknown) => {
      if (token !== slot.token || !slot.playing) return
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') return
      // iOS refuses autoplay in Low Power Mode, and now and then under load.
      autoplay.blocked = true
      autoplay.blockedAt = performance.now()
      slot.playing = false
      changed()
    })
    if (!slot.painted)
      whenPainted(
        video,
        () => token === slot.token && slot.playing,
        () => {
          reveal(slot, true)
          changed()
        },
        () => slot.aimed && !video.seeking,
      )
  }

  /**
   * iOS can leave a video frozen for good: a seek that never lands, or a playing clock that stops near the end.
   * Measured on an iPhone with iOS 18.7, where nothing else reproduced it.
   */
  function unstick(video: HTMLVideoElement, now: number, clock = true) {
    const running = clock && !video.paused && video.readyState >= HAVE_CURRENT_DATA
    if (!video.seeking && !running) return void stuck.delete(video)
    const last = stuck.get(video)
    if (!last || last.seeking !== video.seeking || (!video.seeking && last.time !== video.currentTime))
      return void stuck.set(video, {since: now, time: video.currentTime, seeking: video.seeking})
    if (now - last.since < 1000) return
    // Asked again, a pending seek lands; a clock stopped near the end is sent there by hand.
    const atEnd = !video.seeking && video.duration - video.currentTime < 1
    video.currentTime = !atEnd ? video.currentTime : video.loop ? 0 : video.duration
    last.since = now
  }

  /** Gives up on sources that never answer, and tries failed ones again. */
  function watch(slot: Slot, now: number) {
    const patience = slot.video.src.startsWith('blob:') ? 4000 : 10_000
    if (slot.phase === 'loading' && now - slot.since > patience) fail(slot)
    if (slot.phase === 'failed' && now - slot.since > 3000) detach(slot)
    if (slot.src) unstick(slot.video, now)
    // The browser paused it on its own (an interruption): it plays again on the next frame.
    if (slot.playing && slot.video.paused && !atItsEnd(slot.video) && !autoplay.blocked) slot.playing = false
  }

  return {bind, unbind, attach, detach, play, unstick, watch}
}

export type Decoder = ReturnType<typeof createDecoder>
