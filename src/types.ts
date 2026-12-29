/** One video and the files it can be delivered in. */
export interface Clip {
  id: string
  /** Silent renditions of the same video, in any number of widths. None for a still image: the tile shows its poster. */
  sources: {width: number; url: string}[]
  /** Stills of the video. A tile can start on any of these times (seconds). */
  posters?: {time: number; url: string}[]
  /** The sound as its own file, exactly as long as the video. */
  audio?: string | null
  /** Seconds. A long video plays while it downloads: without this, it is loaded whole first. */
  duration?: number | null
  width?: number | null
  height?: number | null
}

/** One value for every device, or one per pointer: `fine` (mouse) and `coarse` (touch). */
export type PerPointer = number | {fine?: number; coarse?: number}

/** What a source is picked for. */
export interface SourceContext {
  /** CSS width of the tile, 0 while it is unknown. */
  width: number
  pixelRatio: number
  /** The visitor asks for less data. */
  saveData: boolean
  /** Bytes per second measured on the videos loaded so far, 0 before the first one. */
  speed: number
  /** The `hd` option: the widest source is loaded on focus. */
  hd: boolean
}

/** How a video behaves, with the names and the defaults of the HTML `video`. */
export interface Playback {
  /** Plays on its own when it comes on screen. Default: false. */
  autoplay?: boolean
  /** Default: false. */
  loop?: boolean
  /** Plays without its sound. Default: the value of `autoplay`, as browsers refuse sound before a tap. */
  muted?: boolean
  /** Draws a play button, a timeline, the time, the sound and full screen. Needs an element. Default: false. */
  controls?: boolean
  /** Loads the video before it is played. False loads its still only. Default: true. */
  preload?: boolean
}

/** What the controls say to screen readers. */
export interface ControlLabels {
  play: string
  pause: string
  mute: string
  unmute: string
  seek: string
  fullscreen: string
}

/** The playback options given here are the defaults of every tile. */
export interface PlayerOptions extends Playback {
  /** Videos playing at once, nearest first. The others hold their frame. Default: 12, 6 on touch. */
  maxPlaying?: PerPointer
  /** Video elements holding a source at once. Default: 24, 10 on touch. */
  maxDecoders?: PerPointer
  /** Bytes of videos and stills kept in memory for tiles nobody looks at. Default: 150 MB, 60 MB on touch. */
  maxMemory?: PerPointer
  /** Lowers `maxPlaying` while the page drops frames. Default: true. */
  adaptive?: boolean
  /** The focused tile upgrades to the widest source; the other tiles never use it. Default: true. */
  hd?: boolean
  /** `respect` starts nothing on its own when the visitor asks for less motion: `play()` still works. Default: `respect`. */
  reducedMotion?: 'respect' | 'ignore'
  /** Picks the source of a tile, each time it is about to load. Default: `pickSource`. */
  pickSource?: (clip: Clip, context: SourceContext) => Clip['sources'][number] | undefined
  /** Which elements come first: the lower the number, the sooner. Default: the distance to the centre of the screen. */
  distance?: (box: DOMRect) => number
  /** How far around the screen tiles load ahead, as a CSS margin. Default: `50%`. */
  margin?: string
  /** Seconds. A longer video plays while it downloads, a shorter one is loaded whole and kept. Default: 30. */
  wholeUpTo?: number
  /** The words of the controls, in your language. */
  labels?: Partial<ControlLabels>
  /** Turns the URL of a still into the one to load at `width` pixels, for an image CDN. */
  posterUrl?: (url: string, width: number) => string
}

export type Visibility = 'visible' | 'near' | 'hidden'

export interface TileOptions extends Playback {
  /** The box to fill. An `img` or a `video` already in it is used as is. Without one, draw `tile.frame` yourself. */
  element?: HTMLElement
  /** Seconds the video starts from: one of the clip's poster times, so the still and the video match. */
  startAt?: number
  /** CSS width of the tile, when there is no element to measure. */
  width?: number
}

export interface Placement {
  visibility: Visibility
  /** Distance to the point that matters most, usually the centre of the screen. Any unit. */
  distance?: number
  /** CSS width of the tile. */
  width?: number
}

/** What a tile shows right now, to draw on a canvas. */
export interface Frame {
  type: 'video' | 'poster'
  source: HTMLVideoElement | HTMLImageElement | ImageBitmap
  width: number
  height: number
  /** False while the video has no frame to give (a loop restart): keep the one drawn last. */
  ready: boolean
}

export interface Tile {
  readonly clip: Clip
  /** What to draw, or null while nothing is loaded. */
  readonly frame: Frame | null
  /** The video runs right now. */
  readonly playing: boolean
  /** Waiting for `play()`: not started, paused, or ended. */
  readonly paused: boolean
  /** Whether it is silent. Setting it to false turns the sound on: do it inside a click. */
  muted: boolean
  /** Seconds. Set it to seek. */
  currentTime: number
  /** Seconds, or null while unknown. */
  readonly duration: number | null
  /**
   * Plays, from the start once ended, and puts the tile first: `focus` with its sound, unless muted. Another video
   * playing with sound is paused. `{focus: false}` only plays it, silently, within the caps.
   */
  play(options?: {focus?: boolean}): void
  pause(): void
  /** Calls `listener` when the video is asked to play, is paused, or ends. Returns the function that stops it. */
  on(type: 'play' | 'pause' | 'ended', listener: () => void): () => void
  /** Says where the tile is. Only for a tile without an element. */
  place(placement: Placement): void
  /** Shows another clip in the same tile. It plays, unless the tile was paused. */
  load(clip: Clip, options?: {startAt?: number}): void
  remove(): void
}

export interface PlayerState {
  /** Videos playing. */
  playing: number
  /** Downloads in progress. */
  loading: number
  /** Every still on screen is loaded. */
  posters: boolean
  /** Every video on screen that may play does. */
  ready: boolean
  /** The browser refuses autoplay: the videos start on the next tap or key. */
  blocked: boolean
  sound: boolean
  /** Bytes of video downloaded so far. */
  bytes: number
}

export interface FocusOptions {
  /** Milliseconds of the move to the tile: the sound crosses over it, HD waits for its end. Default: 0. */
  fade?: number
  /** Pauses every other tile once the move ends, for a tile opened above the others. Default: false. */
  solo?: boolean
  /** Loads the widest source for it. Default: true. */
  hd?: boolean
  /** Lets it be heard, once the sound is on. Default: true. */
  sound?: boolean
}

export interface PreloadOptions {
  /** Default: true. False loads the stills only. */
  video?: boolean
  /** Also loads the HD file and the sound, on a fast connection. For the clips one step away. Default: false. */
  hd?: boolean
}

export interface Player {
  readonly state: PlayerState
  /** Set it while the page moves too fast to watch a video: they pause and none starts. */
  moving: boolean
  /** From 0 to 1. */
  volume: number
  add(clip: Clip, options?: TileOptions): Tile
  /** Puts one tile first, with HD and the sound, or none. */
  focus(tile: Tile | null, options?: FocusOptions): void
  /** Loads clips before any tile shows them. Each call replaces the last one. */
  preload(clips: Clip[], options?: PreloadOptions): void
  /** Turns the sound on or off. Call it inside a click. Resolves to whether the sound is on. */
  setSound(on: boolean): Promise<boolean>
  /** Calls `listener` when the state changes. Returns the function that stops it. */
  on(type: 'change', listener: (state: PlayerState) => void): () => void
  /** Stops everything and frees the memory. */
  destroy(): void
}
