import {atItsEnd, createVideo, HAVE_CURRENT_DATA, release, whenPainted} from './decoder.ts'
import type {Decoder, Slot} from './decoder.ts'
import type {MediaFile} from './files.ts'

const GIVE_UP_MS = 8000
/** Seconds between the two clocks that nobody sees. */
const IN_STEP = 0.1

interface Copy {
  slot: Slot
  video: HTMLVideoElement
  url: string
  phase: 'load' | 'seek' | 'cued' | 'start' | 'shown'
  /** The time it waits on, for the tile to reach it. */
  at: number
  wait: number
  lead: number
  /** How long it takes to start, learnt from a start that came late. */
  delay: number
  since: number
  resuming: boolean
}

/** Seconds from `from` to `to`, around a loop of `duration`. */
export const loopDistance = (from: number, to: number, duration: number) =>
  (((to - from) % duration) + duration) % duration

/** The focused tile hands over to its HD file once that one runs in step, so the switch never shows. */
export function createHd(decoder: Decoder, ended: (slot: Slot) => void) {
  const failed = new Set<string>()
  const stalled = new Set<string>()
  let copy: Copy | null = null
  let leaving: {slot: Slot; video: HTMLVideoElement} | null = null

  const shown = (slot: Slot) => (copy?.slot === slot && copy.phase === 'shown' ? copy.video : null)

  /** A video that is held, or about to end for good, gives a copy no time to get in step. */
  const runs = ({paused, loop, video}: Slot) => !paused && (loop || !(video.duration - video.currentTime < 2))

  /** Runs once per frame. `file` is null when `slot` must not be in HD. */
  function update(slot: Slot | null, file: MediaFile | null, landed: boolean, now: number) {
    const kept = copy !== null && copy.slot === slot && copy.phase === 'shown'
    const wanted = slot && file && !failed.has(file.url) && (kept || (slot.src && landed && runs(slot))) ? slot : null
    if (copy && (copy.slot !== wanted || copy.url !== file?.url)) drop()
    if (!wanted || !file) return
    if (!copy) {
      // The copy waits for its file to be in memory rather than download it a second time.
      if (file.state === 'ready' || file.state === 'failed') begin(wanted, file)
      return
    }
    // A copy that never gets in step (iOS may hold back data until play, a slow link) is given up for this clip.
    if (copy.phase !== 'shown' && now - copy.since > GIVE_UP_MS) {
      failed.add(copy.url)
      return drop(true)
    }
    if (copy.phase === 'shown') return follow(copy)
    if (copy.phase === 'cued') meet(copy)
  }

  /** Keeps a shown copy playing, and pauses it with its tile or the page. */
  function follow(current: Copy) {
    const {slot, video, url} = current
    const held = document.hidden || slot.paused
    if (held === video.paused || current.resuming) return
    if (held) return video.pause()
    if (atItsEnd(video)) return
    // One try per pause: a refusal hands the time back to the tile instead of being asked again every frame.
    current.resuming = true
    video.play().then(
      () => (current.resuming = false),
      () => {
        if (copy !== current) return
        failed.add(url)
        drop()
      },
    )
  }

  /** Starts the copy when the tile reaches the frame it waits on. */
  function meet(current: Copy) {
    const {slot, video} = current
    const {currentTime, duration} = slot.video
    const ahead = loopDistance(currentTime, current.at, duration)
    if (ahead > 0.03 + current.delay && ahead < duration - 0.1) {
      if (ahead <= current.wait + 0.2) return void (current.wait = ahead)
      // The tile went past it (a seek landed late): aim further ahead.
      current.lead = Math.min(current.lead * 2, 4)
      return aim(current, currentTime)
    }
    current.phase = 'start'
    video.play().catch(() => {})
    whenPainted(
      video,
      () => copy === current && current.phase === 'start',
      () => {
        const behind = loopDistance(video.currentTime, slot.video.currentTime, duration)
        const late = behind > duration / 2 ? behind - duration : behind
        if (Math.abs(late) > IN_STEP) {
          current.delay = Math.max(0, current.delay + late)
          current.lead = Math.max(current.lead, current.delay + 0.25)
          return aim(current, slot.video.currentTime)
        }
        current.phase = 'shown'
        if (slot.element) video.style.opacity = '1'
      },
    )
  }

  function begin(slot: Slot, file: MediaFile) {
    const video = createVideo()
    video.preload = 'auto'
    video.loop = slot.loop
    const local = file.state === 'ready' && !file.direct
    file.usedAt = performance.now()
    const current: Copy = {
      slot,
      video,
      url: file.url,
      phase: 'load',
      at: 0,
      wait: 0,
      // From memory a seek lands at once, so the copy can aim closer to the tile.
      lead: local ? 0.25 : 0.5,
      delay: 0,
      since: performance.now(),
      resuming: false,
    }
    copy = current
    const isCurrent = () => copy === current
    // iOS never finishes a seek asked before a video's first play: the copy runs, hidden, and only then aims.
    video.addEventListener('loadedmetadata', () => isCurrent() && video.play().catch(() => {}))
    // A tile not yet sent to its start time is about to jump there: the copy aims at that time, not at 0.
    video.addEventListener('playing', () => {
      if (isCurrent() && current.phase === 'load')
        aim(current, slot.aimed ? slot.video.currentTime : slot.from)
    })
    const cue = () => {
      if (!isCurrent() || current.phase !== 'seek' || video.seeking) return
      if (video.readyState < HAVE_CURRENT_DATA) return
      video.pause()
      // Still running when its seek landed, it went a few frames past its aim: it waits on the frame it stopped at.
      const tile = slot.video
      current.at = video.currentTime
      current.wait = loopDistance(tile.currentTime, current.at, tile.duration)
      // The tile went past that frame meanwhile: aim again rather than wait a whole loop.
      if (current.at > 0.15 && current.wait > current.lead + 0.5) return aim(current, tile.currentTime)
      current.phase = 'cued'
    }
    for (const type of ['seeked', 'canplay', 'canplaythrough']) video.addEventListener(type, cue)
    // On a stall the tile takes over again; a broken file or a second stall ends HD for the clip.
    const give = (broken: boolean) => {
      if (!isCurrent()) return
      if (broken || stalled.has(file.url)) failed.add(file.url)
      stalled.add(file.url)
      drop()
    }
    video.addEventListener('error', () => give(true))
    video.addEventListener('ended', () => isCurrent() && current.phase === 'shown' && ended(slot))
    video.addEventListener('waiting', () => {
      if (current.phase !== 'shown') return
      // A loop restart waits a few milliseconds on data: only a clock that stays stopped is a stall.
      const at = video.currentTime
      setTimeout(() => !document.hidden && !video.paused && video.currentTime === at && give(false), 600)
    })
    if (slot.element) {
      video.className = slot.video.className
      video.style.cssText = slot.video.style.cssText
      video.style.opacity = '0'
      video.setAttribute('aria-hidden', 'true')
      slot.video.after(video)
    }
    video.src = local ? file.src : file.url
  }

  function aim(current: Copy, time: number) {
    const {duration} = current.slot.video
    // Too close to the end, it would loop at once on data it may not have: it waits for the next loop instead.
    current.at = time + current.lead < duration - 1 ? time + current.lead : 0
    current.wait = loopDistance(time, current.at, duration)
    current.phase = 'seek'
    current.video.currentTime = current.at
  }

  /** Hands the time back to the tile and keeps the HD frame up until the tile shows it (`now` skips that). */
  function drop(now = false) {
    if (!copy) return
    const {slot, video, phase} = copy
    copy = null
    let done = false
    const finish = () => {
      if (done) return
      done = true
      if (leaving?.video === video) leaving = null
      release(video)
      video.remove()
    }
    if (now || phase !== 'shown' || slot.phase !== 'ready') return finish()
    leaving = {slot, video}
    video.pause()
    slot.video.currentTime = video.currentTime
    setTimeout(finish, 400)
    slot.video.addEventListener(
      'seeked',
      () => {
        if ('requestVideoFrameCallback' in slot.video) slot.video.requestVideoFrameCallback(finish)
        else finish()
      },
      {once: true},
    )
  }

  return {
    update,
    shown,
    /** The video on top of the tile's own, if any. */
    over: (slot: Slot) => shown(slot) ?? (leaving?.slot === slot ? leaving.video : null),
    /** The tile that has a copy, shown or getting ready. */
    holds: (slot: Slot) => copy?.slot === slot,
    uses: (url: string) => copy?.url === url,
    get video() {
      return copy?.video ?? null
    },
    /** Ends HD on `slot` at once, without a hand over: it goes away or shows another clip. */
    cut(slot: Slot) {
      if (copy?.slot === slot) drop(true)
      if (leaving?.slot !== slot) return
      release(leaving.video)
      leaving.video.remove()
      leaving = null
    },
    /** The copy streams when its file failed to load: only its seeks can freeze, never its clock. */
    unstick(now: number) {
      if (copy) decoder.unstick(copy.video, now, false)
    },
    pageShown(now: number) {
      if (copy) copy.since = now
    },
  }
}

export type Hd = ReturnType<typeof createHd>
