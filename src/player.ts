import {createControls} from './controls.ts'
import type {Controls} from './controls.ts'
import {createDecoder, createVideo, HAVE_CURRENT_DATA} from './decoder.ts'
import type {Autoplay, Slot} from './decoder.ts'
import {createFiles} from './files.ts'
import type {MediaFile} from './files.ts'
import {createGovernor} from './governor.ts'
import {createHd} from './hd.ts'
import {hdSource, perPointer, pickDownloads, pickReleases, pickSource as smallestSource, posterAt, rankOf, TIER} from './plan.ts'
import {FIT} from './shared.ts'
import {createSound} from './sound.ts'
import type {Clip, Frame, Player, PlayerOptions, PlayerState, PreloadOptions, Tile, TileOptions} from './types.ts'

const PLAN_MS = 120
/** Bytes per millisecond (1.5 MB/s) above which the HD files one step away load ahead. */
const FAST_LINK = 1500
/** The box an image or a video fills when the player creates it. */
const FILL = `position:absolute;inset:0;width:100%;height:100%;object-fit:${FIT.objectFit};object-position:${FIT.objectPosition}`

const toCentre = ({left, top, width, height}: DOMRect) =>
  Math.hypot(left + width / 2 - innerWidth / 2, top + height / 2 - innerHeight / 2)

const matches = (query: string) => window.matchMedia(query).matches
const savesData = () => !!(navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData

/** Creates a player. Safe to call on a server: it touches the page from the first tile on. */
export function createPlayer(options: PlayerOptions = {}): Player {
  const maxPlaying = perPointer(options.maxPlaying, {fine: 12, coarse: 6})
  const maxDecoders = perPointer(options.maxDecoders, {fine: 24, coarse: 10})
  const maxMemory = perPointer(options.maxMemory, {fine: 150e6, coarse: 60e6})
  const {adaptive = true, hd: useHd = true, reducedMotion = 'respect', posterUrl = (url) => url} = options
  const {pickSource = smallestSource, distance: distanceOf = toCentre, margin = '50%', wholeUpTo = 30} = options

  const slots = new Set<Slot>()
  const slotOf = new WeakMap<Tile, Slot>()
  const byElement = new WeakMap<Element, Slot>()
  const listeners = new Set<(state: PlayerState) => void>()
  const controls = new Map<Slot, Controls>()
  const tileListeners = new WeakMap<Slot, Map<string, Set<() => void>>>()
  const autoplay: Autoplay = {blocked: false, blockedAt: 0}
  const replan = () => void (planAt = 0)

  const files = createFiles(replan)
  const governor = createGovernor()
  const decoder = createDecoder(autoplay, replan, ended)
  const hd = createHd(decoder, ended)
  const sound = createSound((slot) => hd.shown(slot) ?? slot.video, emit)

  let page: AbortController | null = null
  let observer: IntersectionObserver | null = null
  let frame = 0
  let lastFrame = 0
  let planAt = 0
  let moving = false
  let destroyed = false
  let ready = false
  let posters = false
  /** The slots that may play: the nearest ones on screen. */
  let allowed = new Set<Slot>()
  let focused: Slot | null = null
  let focusHd = false
  /** The one tile that may be heard. */
  let voice: Slot | null = null
  let landsAt = 0
  let solo = false
  let soloAt = 0
  let next: {clips: Clip[]; video: boolean; hd: boolean} = {clips: [], video: false, hd: false}
  let lastWidth = 0
  let state = snapshot()

  function snapshot(): PlayerState {
    return {
      playing: playingCount(),
      loading: files.active.poster + files.active.video + files.active.hd,
      posters,
      ready,
      blocked: autoplay.blocked,
      sound: sound.on,
      bytes: files.bytes,
    }
  }

  function emit() {
    const current = snapshot()
    const keys = Object.keys(current) as (keyof PlayerState)[]
    if (keys.every((key) => current[key] === state[key])) return
    state = current
    for (const listener of [...listeners]) listener(state)
  }

  /* Page */

  function start() {
    if (destroyed) throw new Error('praxi: this player was destroyed')
    if (page) return
    page = new AbortController()
    const {signal} = page
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const slot = byElement.get(entry.target)
          if (slot) slot.observed = entry.isIntersecting
        }
        replan()
      },
      {rootMargin: margin},
    )
    document.addEventListener(
      'visibilitychange',
      () => {
        const now = performance.now()
        // Time spent hidden is not a source failing to answer, nor a slow frame.
        if (!document.hidden) {
          for (const slot of slots) if (slot.phase === 'loading') slot.since = now
          hd.pageShown(now)
          governor.reset(now)
          lastFrame = 0
        }
        update(now)
        sound.followVisibility()
      },
      {signal},
    )
    window.addEventListener(
      'online',
      () => {
        files.retryNow()
        replan()
      },
      {signal},
    )
    // A touchstart is not a gesture WebKit trusts for playback, so pointerdown is left out.
    for (const type of ['pointerup', 'keydown'])
      window.addEventListener(type, (event) => gesture(event.composedPath()[0] ?? null), {signal, capture: true})
    frame = requestAnimationFrame(tick)
  }

  const unlocked = new WeakSet<HTMLVideoElement>()

  /** WebKit lifts its playback restriction per element, on a play() inside a gesture: each video gets one. */
  function gesture(target: EventTarget | null) {
    const {blocked} = autoplay
    autoplay.blocked = false
    sound.gesture(target)
    for (const video of [...[...slots].map((slot) => slot.video), hd.video]) {
      // Played again, a video at its end would go back to its start.
      if (!video?.src || !video.paused || video.ended || (unlocked.has(video) && !blocked)) continue
      unlocked.add(video)
      video.play().catch(() => {})
      video.pause()
    }
    if (blocked) update(performance.now())
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick)
    if (adaptive && lastFrame && slots.size)
      governor.frame(now - lastFrame, now, playingCount(), slots.size)
    lastFrame = now
    // Event times and frame times differ by a few milliseconds: everything else reads one clock.
    update(performance.now())
  }

  function playingCount() {
    let count = 0
    for (const slot of slots) if (hd.shown(slot) ? !slot.paused : slot.playing) count++
    return count
  }

  /* Plan: what to load, and which tiles hold a decoder */

  /** The visitor asks for less motion: nothing plays unless asked for. */
  const calm = () => reducedMotion === 'respect' && matches('(prefers-reduced-motion: reduce)')
  const isSolo = (now: number) => solo && focused !== null && now >= soloAt

  function posterFile(clip: Clip, time: number, width: number, drawn: boolean) {
    const poster = posterAt(clip, time)
    if (!poster) return null
    const file = files.fileOf(posterUrl(poster.url, width), 'poster')
    file.wantsBitmap ||= drawn
    return file
  }

  function chooseSource(clip: Clip, width: number) {
    const speed = files.speed * 1000
    return pickSource(clip, {width, pixelRatio: devicePixelRatio || 1, saveData: savesData(), speed, hd: useHd})
  }

  function playable(clip: Clip, file: MediaFile) {
    if (file.state === 'idle') file.direct = (clip.duration ?? 0) > wholeUpTo
    return file
  }

  function videoFile(clip: Clip, url: string) {
    const fallback = hdSource(clip)?.url ?? ''
    return playable(clip, files.fileOf(url, 'video', fallback === url ? '' : fallback))
  }

  /** `held` is the URL its tile already plays: `pickSource` may have given it the widest. */
  function hdFile(clip: Clip, held = '') {
    const widest = hdSource(clip)
    if (widest?.url === held) return null
    if (!useHd || !widest || clip.sources.length < 2 || savesData()) return null
    return playable(clip, files.fileOf(widest.url, 'hd'))
  }

  /** A still follows the video over it: without a video, it covers the tile. */
  const stillWidth = (source: {width: number} | undefined, width: number) =>
    source?.width ?? Math.ceil(width * Math.min(devicePixelRatio || 1, 2))

  /** Picks the files of a tile for its size. They hold still while its video is attached. */
  function chooseFiles(slot: Slot) {
    if (slot.src) return
    const source = chooseSource(slot.clip, slot.width)
    slot.file = source ? videoFile(slot.clip, source.url) : null
    slot.poster = posterFile(slot.clip, slot.startAt, stillWidth(source, slot.width), !slot.element)
  }

  /** Reads where the tiles with an element are. */
  function measure() {
    for (const slot of slots) {
      if (!slot.element) continue
      slot.visibility = 'hidden'
      if (!slot.observed) continue
      const box = slot.element.getBoundingClientRect()
      if (!box.width || !box.height) continue
      const seen = box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight
      slot.width = box.width
      slot.visibility = seen ? 'visible' : 'near'
      slot.distance = distanceOf(box)
    }
  }

  function plan(now: number) {
    planAt = now + PLAN_MS
    const coarse = matches('(pointer: coarse)')
    const pointer = coarse ? 'coarse' : 'fine'
    const still = calm()
    const alone = isSolo(now)
    measure()

    const visible: Slot[] = []
    const near: Slot[] = []
    const left: Slot[] = []
    for (const slot of slots) {
      // Behind a tile shown alone the others keep what they hold, and get nothing new.
      if (alone ? slot === focused : slot.visibility === 'visible') visible.push(slot)
      else if (!alone && slot.visibility === 'near') near.push(slot)
      else left.push(slot)
      if (slot.visibility !== 'hidden' || slot === focused) chooseFiles(slot)
    }
    const byDistance = (a: Slot, b: Slot) => a.distance - b.distance
    visible.sort(byDistance)
    near.sort(byDistance)
    left.sort(byDistance)
    lastWidth = visible[0]?.width || lastWidth

    allowed = new Set(visible.filter(({paused}) => !paused).slice(0, Math.min(maxPlaying[pointer], governor.cap)))
    if (focused) allowed.add(focused)
    if (voice) allowed.add(voice)
    // A tile held on its still, by the cap or by the page, is done waiting: it must not hold back the videos coming in.
    const settled = (slot: Slot) =>
      !slot.file || slot.paused || (still && slot.auto) || !allowed.has(slot) || slot.painted || slot.phase === 'failed' || slot.file?.state === 'failed'
    ready = visible.every(settled)
    posters = visible.every(({poster}) => !poster || poster.state === 'ready' || poster.state === 'failed')

    rank(visible, near, still)
    download(now, coarse)

    hd.unstick(now)
    if (autoplay.blocked && now - autoplay.blockedAt > 3000) autoplay.blocked = false
    for (const slot of slots) {
      if (slot.visibility !== 'hidden') showPoster(slot)
      decoder.watch(slot, now)
    }
    assignDecoders(visible, near, left, {still, alone, coarse, cap: maxDecoders[pointer]})
    files.trim(maxMemory[pointer], isShown)
    emit()
  }

  function rank(visible: Slot[], near: Slot[], still: boolean) {
    const thrifty = savesData()
    const loads = (slot: Slot) => (slot.paused ? slot.preload && !thrifty : !(still && slot.auto))
    for (const file of files.all()) file.rank = Infinity
    const need = (file: MediaFile | null, tier: number, position: number) => {
      if (file) file.rank = Math.min(file.rank, rankOf(tier, position))
    }
    visible.forEach((slot, n) => {
      need(slot.poster, TIER.poster, n)
      if (loads(slot)) need(slot.file, TIER.video, n)
    })
    // Ranked even while the screen still loads, so a tile coming in does not lose its download.
    near.forEach((slot, n) => {
      need(slot.poster, TIER.nearPoster, n)
      if (loads(slot) && !thrifty) need(slot.file, TIER.nearVideo, n)
    })
    if (focused && focusHd && !(still && focused.auto)) need(hdFile(focused.clip, focused.file?.url), TIER.focusHd, 0)
    const drawn = [...slots].some((slot) => !slot.element)
    next.clips.forEach((clip, n) => {
      const source = chooseSource(clip, lastWidth)
      need(posterFile(clip, 0, stillWidth(source, lastWidth), drawn), TIER.nextPoster, n)
      if (!source) return
      if (!still && next.video) need(videoFile(clip, source.url), TIER.nextVideo, n)
      if (next.hd && files.speed > FAST_LINK) need(hdFile(clip), TIER.nextHd, n)
    })
  }

  function download(now: number, coarse: boolean) {
    const context = {
      now,
      active: files.active,
      ready,
      single: coarse || savesData(),
      full: files.held() >= maxMemory[coarse ? 'coarse' : 'fine'],
    }
    const waiting = [...files.all()].some(
      (file) => file.rank < Infinity && (file.state === 'idle' || (file.state === 'failed' && now >= file.retryAt)),
    )
    // A download nobody needs any more gives its bandwidth back to one that is waiting.
    if (waiting) for (const file of files.all()) if (file.abort && file.rank === Infinity) file.abort.abort()
    for (const file of pickDownloads(files.all(), context))
      void files.load(file, file.rank < rankOf(TIER.nextHd, 0) ? 'high' : 'low')
  }

  function assignDecoders(
    visible: Slot[],
    near: Slot[],
    left: Slot[],
    {still, alone, coarse, cap}: {still: boolean; alone: boolean; coarse: boolean; cap: number},
  ) {
    const barred = (slot: Slot) => still && slot.auto
    for (const slot of slots) if (slot.src && barred(slot)) detach(slot)
    const limit = Math.min(visible.length + (coarse ? 2 : 6), cap)
    // Behind a tile shown alone nothing is dropped, so the focused one may always add its own.
    if (!alone) {
      const holder = (slot: Slot) => ({slot, attached: !!slot.src, loaded: slot.file?.state === 'ready'})
      const holders = {visible: visible.map(holder), near: near.map(holder), left: left.map(holder)}
      for (const {slot} of pickReleases(holders, {cap: limit, ready})) detach(slot)
    }
    if (moving) return
    let loading = 0
    let count = 0
    for (const slot of slots) {
      if (slot.phase === 'loading') loading++
      if (slot.src) count++
    }
    const room = alone ? count + 1 : limit
    for (const slot of ready ? [...visible, ...near] : visible) {
      if (loading >= (coarse ? 2 : 4) || count >= room) break
      if (slot.src || slot.file?.state !== 'ready' || barred(slot)) continue
      slot.file.usedAt = performance.now()
      decoder.attach(slot, slot.file)
      loading++
      count++
    }
  }

  function detach(slot: Slot) {
    hd.cut(slot)
    decoder.detach(slot)
  }

  const isShown = (file: MediaFile) => {
    if (hd.uses(file.url)) return true
    for (const slot of slots) {
      if (slot.src === file.url) return true
      if (slot.poster === file && slot.visibility !== 'hidden') return true
    }
    return false
  }

  function showPoster(slot: Slot) {
    const {image, poster} = slot
    // An image already on the page (rendered by the server) stays until the player's own is loaded.
    if (!image || !poster?.image || image.src === poster.image.src) return
    // Asked for the same way as the player's own, or the browser downloads it a second time.
    image.crossOrigin = 'anonymous'
    image.src = poster.image.src
  }

  /* Playback, once per frame */

  function update(now: number) {
    if (now >= planAt) plan(now)
    const alone = isSolo(now)
    for (const slot of slots) {
      const kept = slot === focused || slot === voice || sound.fadingOut(slot)
      const play =
        slot.phase === 'ready' &&
        !slot.paused &&
        !document.hidden &&
        slot.visibility === 'visible' &&
        (kept || (!alone && !moving && allowed.has(slot))) &&
        !hd.shown(slot)
      if (play !== slot.playing && !(play && autoplay.blocked)) decoder.play(slot, play)
    }
    // The HD copy of a tile whose sound fades out keeps playing until the fade ends.
    const held = [...slots].find((slot) => slot !== focused && hd.holds(slot) && sound.fadingOut(slot))
    const target = held ?? (focusHd && focused?.visibility === 'visible' ? focused : null)
    hd.update(target, target && hdFile(target.clip, target.file?.url), held !== undefined || now >= landsAt, now)
    sound.update(now)
    for (const [slot, drawn] of controls) if (slot.visibility === 'visible') drawn.update(now)
  }

  /* Tiles */

  function tell(slot: Slot, type: 'play' | 'pause' | 'ended') {
    for (const listener of [...(tileListeners.get(slot)?.get(type) ?? [])]) listener()
  }

  function hold(slot: Slot) {
    slot.over = false
    if (slot.paused) return
    slot.paused = true
    replan()
    tell(slot, 'pause')
  }

  /** Gives the sound to one tile, over `fade` ms. */
  function hear(slot: Slot | null, fade = 0) {
    voice = slot
    sound.crossfade(slot, fade)
  }

  function ended(slot: Slot) {
    if (slot.paused) return
    slot.paused = slot.over = true
    slot.playing = false
    replan()
    tell(slot, 'ended')
  }

  /** The video whose clock counts, or null before the first play: iOS never finishes a seek asked that early. */
  const clockOf = (slot: Slot) => hd.shown(slot) ?? (slot.ran && slot.aimed ? slot.video : null)

  function add(
    clip: Clip,
    {element, startAt = 0, width = 0, ...given}: TileOptions = {},
  ): Tile {
    const {autoplay: auto = options.autoplay ?? false, loop = options.loop ?? false} = given
    const {muted = options.muted ?? auto, preload = options.preload ?? true} = given
    start()
    const made: HTMLElement[] = []
    let image: HTMLImageElement | null = null
    let video: HTMLVideoElement | null = null
    if (element) {
      image = element.querySelector('img')
      video = element.querySelector('video')
      if ((!image || !video) && getComputedStyle(element).position === 'static')
        element.style.position = 'relative'
      if (!image) {
        image = document.createElement('img')
        image.alt = ''
        image.style.cssText = FILL
        element.append(image)
        made.push(image)
      }
      if (!video) {
        video = createVideo()
        video.style.cssText = FILL
        image.after(video)
        made.push(video)
      }
      video.style.opacity = '0'
    }
    const slot: Slot = {
      clip,
      startAt,
      from: startAt,
      loop,
      muted,
      preload,
      auto,
      paused: !auto,
      over: false,
      ran: false,
      element: element ?? null,
      width,
      visibility: 'hidden',
      distance: Infinity,
      observed: false,
      image,
      video: video ?? createVideo(),
      poster: null,
      file: null,
      src: '',
      phase: 'empty',
      token: 0,
      since: 0,
      aimed: true,
      painted: false,
      playing: false,
    }
    decoder.bind(slot)
    slots.add(slot)
    if (element) {
      byElement.set(element, slot)
      observer?.observe(element)
    }
    replan()

    const tile: Tile = {
      get clip() {
        return slot.clip
      },
      get frame() {
        return frameOf(slot)
      },
      get playing() {
        const copy = hd.shown(slot)
        return copy ? !copy.paused : slot.playing
      },
      get paused() {
        return slot.paused
      },
      get currentTime() {
        return clockOf(slot)?.currentTime ?? slot.from
      },
      set currentTime(time) {
        const video = clockOf(slot)
        if (video) video.currentTime = time
        else {
          slot.from = time
          slot.aimed = false
        }
      },
      get duration() {
        const {duration} = slot.video
        return Number.isFinite(duration) ? duration : (slot.clip.duration ?? null)
      },
      get muted() {
        // Playing without being the one heard is silence too.
        return voice === slot ? !sound.on : slot.muted || !slot.paused
      },
      set muted(value) {
        slot.muted = value
        if (value) {
          if (voice === slot) hear(null)
        } else if (slots.has(slot)) {
          hear(slot)
          void sound.set(true)
        }
      },
      play({focus: first = true} = {}) {
        if (!slots.has(slot)) return
        const started = slot.paused
        slot.auto = slot.paused = slot.over = false
        const video = clockOf(slot)
        if (video?.ended) video.currentTime = slot.startAt
        if (first) {
          if (focused !== slot) solo = false
          focused = slot
          focusHd = true
          landsAt = 0
          if (!slot.muted) {
            if (voice && voice !== slot && !voice.muted) hold(voice)
            hear(slot)
            void sound.set(true)
          }
        }
        // At once: a browser that wants a gesture looks at the click this runs in.
        planAt = 0
        update(performance.now())
        if (started) tell(slot, 'play')
      },
      pause: () => hold(slot),
      on(type, listener) {
        const byType = tileListeners.get(slot) ?? new Map<string, Set<() => void>>()
        tileListeners.set(slot, byType)
        const heard = byType.get(type) ?? new Set()
        byType.set(type, heard.add(listener))
        return () => void heard.delete(listener)
      },
      place({visibility, distance = 0, width: placed}) {
        if (slot.element) throw new Error('praxi: a tile with an element places itself')
        if (visibility !== slot.visibility) replan()
        slot.visibility = visibility
        slot.distance = distance
        if (placed) slot.width = placed
      },
      load(nextClip, {startAt: from = 0} = {}) {
        if (!slots.has(slot)) return
        const same = nextClip.id === slot.clip.id && from === slot.startAt
        slot.clip = nextClip
        if (same) return
        hd.cut(slot)
        sound.cut(slot, false)
        if (slot.src) decoder.detach(slot)
        slot.startAt = slot.from = from
        if (slot.over) slot.paused = slot.over = false
        slot.poster = slot.file = null
        slot.image?.removeAttribute('src')
        // A still already in memory shows at once.
        if (slot.visibility !== 'hidden') chooseFiles(slot)
        replan()
      },
      remove() {
        if (!slots.delete(slot)) return
        if (focused === slot) focused = null
        if (voice === slot) voice = null
        controls.get(slot)?.remove()
        controls.delete(slot)
        hd.cut(slot)
        sound.cut(slot, true)
        decoder.detach(slot)
        decoder.unbind(slot)
        if (element) {
          observer?.unobserve(element)
          byElement.delete(element)
        }
        for (const node of made) node.remove()
        replan()
      },
    }
    slotOf.set(tile, slot)
    if (element && (given.controls ?? options.controls))
      controls.set(slot, createControls(element, tile, options.labels))
    return tile
  }

  function frameOf(slot: Slot): Frame | null {
    const video = hd.over(slot) ?? (slot.painted ? slot.video : null)
    if (video?.videoWidth)
      return {
        type: 'video',
        source: video,
        width: video.videoWidth,
        height: video.videoHeight,
        ready: video.readyState >= HAVE_CURRENT_DATA && !video.seeking,
      }
    const still = slot.poster?.bitmap ?? slot.poster?.image
    if (!still) return null
    const width = still instanceof HTMLImageElement ? still.naturalWidth : still.width
    const height = still instanceof HTMLImageElement ? still.naturalHeight : still.height
    return {type: 'poster', source: still, width, height, ready: true}
  }

  return {
    get state() {
      return state
    },
    get moving() {
      return moving
    },
    set moving(value) {
      moving = value
    },
    get volume() {
      return sound.volume
    },
    set volume(value) {
      sound.volume = value
    },
    add,
    focus(tile, {fade = 0, solo: alone = false, hd: sharp = true, sound: heard = true} = {}) {
      const slot = tile ? (slotOf.get(tile) ?? null) : null
      const target = slot && slots.has(slot) ? slot : null
      const now = performance.now()
      if (alone && target && !(solo && focused)) soloAt = now + fade
      solo = alone && target !== null
      if (target !== focused) landsAt = now + fade
      focused = target
      focusHd = sharp
      hear(heard ? target : null, fade)
      replan()
    },
    preload(clips: Clip[], {video = true, hd: withHd = false}: PreloadOptions = {}) {
      next = {clips: [...clips], video, hd: withHd}
      sound.preload(withHd ? clips.flatMap(({audio}) => audio ?? []) : [])
      replan()
    },
    setSound: (on) => (destroyed ? Promise.resolve(false) : sound.set(on)),
    on(_type, listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      listeners.clear()
      if (!page) return
      cancelAnimationFrame(frame)
      page.abort()
      observer?.disconnect()
      for (const slot of slots) {
        hd.cut(slot)
        decoder.detach(slot)
        decoder.unbind(slot)
      }
      for (const drawn of controls.values()) drawn.remove()
      controls.clear()
      slots.clear()
      sound.destroy()
      files.destroy()
    },
  }
}
