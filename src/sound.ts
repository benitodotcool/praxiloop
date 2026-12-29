import type {Slot} from './decoder.ts'

const KEEP = 8
/** Bytes of decoded sound kept: a minute weighs 23 MB. */
const KEEP_BYTES = 100e6
/** Farther apart than this, the sound starts again on the video's time. */
const DRIFT_S = 0.08

interface Playing {
  node: AudioBufferSourceNode
  fade: GainNode
  /** Where in the clip it started, and when on the audio clock. */
  offset: number
  startedAt: number
}

interface Track {
  state: 'loading' | 'ready' | 'failed'
  buffer: AudioBuffer | null
  gain: GainNode
  playing: Playing | null
  usedAt: number
  /** The video's clock: its last time, when it moved, and since when it runs without a stop. */
  last: number | null
  movedAt: number
  runsSince: number | null
  runsFrom: number
}

interface Leaving {
  slot: Slot
  at: number
  duration: number
  from: number
  zeroAt: number | null
  silent: boolean
}

type AudioWindow = Window & {webkitAudioContext?: typeof AudioContext}
type AudioNavigator = Navigator & {audioSession?: {type: string}}

const session = (type: 'playback' | 'auto') => {
  const {audioSession} = navigator as AudioNavigator
  if (audioSession) audioSession.type = type
}

/** The part of the second half of a move already done, as an equal-power gain: 0 over the first half. */
export function gainIn(elapsed: number, duration: number) {
  const progress = duration > 0 ? Math.min(Math.max(elapsed / duration, 0), 1) : 1
  return progress > 0.5 ? Math.sin(((progress * 2 - 1) * Math.PI) / 2) : 0
}

/** Silent a little before half way, when its video pauses, so the sound never stops short of zero. */
export function gainOut(elapsed: number, duration: number) {
  const progress = duration > 0 ? Math.min(elapsed / (duration * 0.45), 1) : 1
  return Math.cos((progress * Math.PI) / 2)
}

/**
 * The sound of the focused tile. Each clip's sound is its own file, played through Web Audio on the clock of the video
 * on screen: every video stays muted, so iOS never refuses one, and HD takes over without a cut in the sound.
 */
export function createSound(voiceOf: (slot: Slot) => HTMLVideoElement, changed: () => void) {
  const tracks = new Map<string, Track>()
  let context: AudioContext | null = null
  let on = false
  let volume = 1
  let current: Slot | null = null
  let movedAt = 0
  let moveFor = 0
  let leaving: Leaving[] = []
  let ahead: string[] = []
  let clock = 0
  let clockAt = 0
  /** The page was hidden: iOS may never run this context again. */
  let stale = false
  let gestureAt = -Infinity
  /** Lost to another app: it comes back on the next gesture. */
  let resumes = false

  const fadingOut = (slot: Slot) => on && leaving.some((out) => out.slot === slot && !out.silent)

  /** Hands the sound to `next` (null: silence) over `duration` ms, never both heard at once. */
  function crossfade(next: Slot | null, duration: number) {
    if (next === current) return
    const now = performance.now()
    leaving = leaving.filter((out) => out.slot !== next)
    if (current && on)
      leaving.push({
        slot: current,
        at: now,
        duration,
        from: gainIn(now - movedAt, moveFor),
        zeroAt: null,
        silent: false,
      })
    current = next
    movedAt = now
    moveFor = duration
    update(now)
  }

  /** Decoded once into memory, so it starts at any point at once. */
  function trackOf(ctx: AudioContext, url: string): Track {
    let track = tracks.get(url)
    if (!track) {
      const made: Track = {
        state: 'loading',
        buffer: null,
        gain: ctx.createGain(),
        playing: null,
        usedAt: 0,
        last: null,
        movedAt: 0,
        runsSince: null,
        runsFrom: 0,
      }
      track = made
      made.gain.connect(ctx.destination)
      tracks.set(url, made)
      fetch(url)
        .then((response) =>
          response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status))),
        )
        .then((data) => ctx.decodeAudioData(data))
        .then(
          (buffer) => Object.assign(made, {state: 'ready', buffer}),
          () => {
            made.state = 'failed'
            // Forgotten after a while, so a lost connection does not silence the clip for the whole visit.
            setTimeout(() => tracks.get(url) === made && tracks.delete(url), 10_000)
          },
        )
    }
    track.usedAt = performance.now()
    // A decoded clip weighs megabytes: the oldest silent ones go.
    const weightOf = ({buffer}: Track) => (buffer ? buffer.length * buffer.numberOfChannels * 4 : 0)
    let weight = 0
    for (const other of tracks.values()) weight += weightOf(other)
    if (tracks.size > KEEP || weight > KEEP_BYTES) {
      const idle = [...tracks]
        .filter(([key, other]) => !other.playing && key !== url && !ahead.includes(key))
        .sort((a, b) => a[1].usedAt - b[1].usedAt)
      for (const [key, other] of idle) {
        if (tracks.size <= KEEP && weight <= KEEP_BYTES) break
        weight -= weightOf(other)
        other.gain.disconnect()
        tracks.delete(key)
      }
    }
    return track
  }

  /** Runs once per frame. */
  function update(now: number) {
    if (!context) return
    const ctx = context
    // The context can report running with its clock stopped (the output device changing).
    if (ctx.currentTime !== clock) {
      clock = ctx.currentTime
      clockAt = now
      stale = false
    }
    leaving = leaving.filter((out) => !out.silent)
    const gains = new Map<string, {slot: Slot; gain: number}>()
    if (on) {
      if (current?.clip.audio)
        gains.set(current.clip.audio, {slot: current, gain: gainIn(now - movedAt, moveFor)})
      for (const out of leaving) {
        const gain = out.from * gainOut(now - out.at, out.duration)
        if (gain < 0.001) out.zeroAt ??= now
        // The eased level gets to zero a few frames after it was set.
        out.silent = out.zeroAt !== null && now - out.zeroAt > 60
        const {audio} = out.slot.clip
        if (audio && !gains.has(audio)) gains.set(audio, {slot: out.slot, gain})
      }
    }
    const heard = new Set<Track>()
    for (const [url, {slot, gain: share}] of gains) {
      const gain = share * volume
      const track = trackOf(ctx, url)
      heard.add(track)
      // Eased over 30 ms, as a step clicks. Without a source it is set outright: WebKit runs no automation then.
      if (track.playing) track.gain.gain.setTargetAtTime(gain, ctx.currentTime, 0.01)
      else {
        track.gain.gain.cancelScheduledValues(0)
        track.gain.gain.value = gain
      }
      follow(ctx, track, slot, now)
    }
    for (const track of tracks.values()) if (!heard.has(track)) hush(track)
    if (on && current) for (const url of ahead) trackOf(ctx, url)
  }

  /** Keeps a sound on the clock of its video. */
  function follow(ctx: AudioContext, track: Track, slot: Slot, now: number) {
    const video = voiceOf(slot)
    // A starting video stalls a moment after its first frame: the sound waits until its clock has run for a while.
    if (video.currentTime !== track.last) {
      track.movedAt = now
      if (track.runsSince === null) {
        track.runsSince = now
        track.runsFrom = video.currentTime
      }
    }
    track.last = video.currentTime
    const {buffer} = track
    const clockRuns = ctx.state === 'running' && now - clockAt < 250
    // A tile still on its way to its start time would be heard jumping there.
    const aiming = video === slot.video && !slot.aimed
    if (!buffer || !clockRuns || slot.phase !== 'ready' || video.paused || aiming) {
      track.runsSince = null
      return hush(track)
    }
    const end = Math.min(buffer.duration, video.duration)
    // A video holds on its last frame, at its full duration, before it loops.
    const time = Math.min(video.currentTime, end)
    if (track.playing) {
      const at = track.playing.offset + ctx.currentTime - track.playing.startedAt
      const apart = Math.abs(time - at)
      // The video's clock stopped: a gap in the sound, never a lag that grows.
      if (at < end && now - track.movedAt > 150) {
        track.runsSince = null
        return hush(track)
      }
      if (ctx.currentTime === track.playing.startedAt) return
      // At its end, the sound waits for the video to loop; a video that loops first lets the last milliseconds play.
      const together = apart < DRIFT_S || (time < end / 2 && at > end - 0.1)
      if (at >= end ? time > end / 2 : together) return
      // The video's rate is never touched: iOS stalls a video on every playbackRate change.
      if (at < end && apart >= 0.6) track.runsSince = null
      hush(track)
    }
    if (track.runsSince === null || now - track.runsSince < 100 || video.seeking) return
    // iOS holds a loop on 0 for 300 ms. Below where it began to run, the clock has looped, so it does run.
    if (time === 0 || (time >= track.runsFrom && time - track.runsFrom < 0.05)) return
    const node = ctx.createBufferSource()
    const fade = ctx.createGain()
    node.buffer = buffer
    node.connect(fade).connect(track.gain)
    fade.gain.setValueAtTime(0, ctx.currentTime)
    fade.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.03)
    node.start(0, time, end - time)
    track.playing = {node, fade, offset: time, startedAt: ctx.currentTime}
  }

  /** Stops a sound over 30 ms: stopped dead, it clicks. */
  function hush(track: Track) {
    if (!track.playing || !context) return
    const {node, fade} = track.playing
    const at = context.currentTime
    fade.gain.setValueAtTime(fade.gain.value, at)
    fade.gain.linearRampToValueAtTime(0, at + 0.03)
    node.stop(at + 0.03)
    track.playing = null
  }

  /** Creates and resumes the audio context: within a click or a key, as browsers require. */
  function wake() {
    const Context = window.AudioContext ?? (window as AudioWindow).webkitAudioContext
    if (!Context) return null
    // Through Web Audio, iOS obeys the silent switch unless the page asks for a playback session.
    session('playback')
    // Interrupted by another app while hidden, iOS never runs a context again: a new one does, made in a gesture.
    if (context && (context.state === 'closed' || (stale && performance.now() - gestureAt < 1000))) {
      context.close().catch(() => {})
      for (const track of tracks.values()) hush(track)
      context = new Context()
      for (const track of tracks.values()) {
        track.gain = context.createGain()
        track.gain.connect(context.destination)
      }
      stale = false
    }
    context ??= new Context()
    context.resume().catch(() => {})
    return context
  }

  async function set(value: boolean): Promise<boolean> {
    resumes = false
    if (value === on) return on
    on = value
    movedAt = performance.now()
    moveFor = 0
    leaving = []
    if (!on) {
      update(movedAt)
      changed()
      return false
    }
    const ctx = wake()
    changed()
    if (ctx) {
      const timeout = new Promise((resolve) => setTimeout(resolve, 1000))
      await Promise.race([ctx.resume().catch(() => {}), timeout])
    }
    // Never says the sound is on when nothing can be heard. A context replaced meanwhile has its own call.
    if (on && context === ctx && ctx?.state !== 'running') {
      on = false
      changed()
    }
    return on
  }

  /**
   * iOS lists a page holding a playback session on its lock screen. Hidden, every sound stops and the session is let
   * go; back, both return, or the sound turns off when the browser refuses.
   */
  function followVisibility() {
    if (!context) return
    const ctx = context
    if (document.hidden) {
      for (const track of tracks.values()) hush(track)
      session('auto')
      stale = true
      return void ctx.suspend().catch(() => {})
    }
    if (!on) return
    session('playback')
    const timeout = new Promise((resolve) => setTimeout(resolve, 500))
    void Promise.race([ctx.resume().catch(() => {}), timeout]).then(() => {
      const from = ctx.currentTime
      setTimeout(() => {
        if (document.hidden || !on || context !== ctx) return
        if (ctx.state === 'running' && ctx.currentTime !== from) return
        on = false
        resumes = true
        changed()
      }, 300)
    })
  }

  return {
    get on() {
      return on
    },
    get volume() {
      return volume
    },
    set volume(value) {
      volume = Math.min(Math.max(value, 0), 1)
    },
    crossfade,
    fadingOut,
    update,
    set,
    followVisibility,
    /** Loads these sounds while the sound is on. */
    preload(urls: string[]) {
      ahead = urls.slice(0, KEEP - 2)
    },
    /** A tap or a key: brings back a sound lost to another app or to a phone call. */
    gesture(target: EventTarget | null) {
      gestureAt = performance.now()
      // A button may be the page's own sound switch, which would then turn it off again.
      const button = target instanceof Element && target.closest('button, [role="button"]')
      if (resumes && !button) void set(true)
      else if (stale && on) wake()
      else if (on && context && context.state !== 'running') context.resume().catch(() => {})
    },
    /** `slot` goes away or shows another clip. */
    cut(slot: Slot, gone: boolean) {
      leaving = leaving.filter((out) => out.slot !== slot)
      if (gone && current === slot) current = null
    },
    destroy() {
      on = false
      current = null
      leaving = []
      for (const track of tracks.values()) hush(track)
      tracks.clear()
      if (context) {
        session('auto')
        context.close().catch(() => {})
      }
      context = null
    },
  }
}

export type Sound = ReturnType<typeof createSound>
