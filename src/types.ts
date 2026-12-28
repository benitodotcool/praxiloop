/** One looping video and the files it can be delivered in. */
export interface Clip {
  id: string
  /** Silent renditions of the same video, in any number of widths. */
  sources: {width: number; url: string}[]
  /** Stills of the video. A tile can start on any of these times (seconds). */
  posters?: {time: number; url: string}[]
  /** The sound as its own file, exactly as long as the video. */
  audio?: string | null
  duration?: number | null
  width?: number | null
  height?: number | null
}

/** One value for every device, or one per pointer: `fine` (mouse) and `coarse` (touch). */
export type PerPointer = number | {fine?: number; coarse?: number}

export interface PlayerOptions {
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
  /** `respect` shows stills only when the visitor asks for less motion. Default: `respect`. */
  reducedMotion?: 'respect' | 'ignore'
  /** Turns the URL of a still into the one to load at `width` pixels, for an image CDN. */
  posterUrl?: (url: string, width: number) => string
}

export type Visibility = 'visible' | 'near' | 'hidden'

export interface TileOptions {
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
  readonly playing: boolean
  /** Says where the tile is. Only for a tile without an element. */
  place(placement: Placement): void
  /** Shows another clip in the same tile. */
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
  /** Every video on screen that may play is playing. */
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
  add(clip: Clip, options?: TileOptions): Tile
  /** Gives HD and the sound to one tile, or to none. */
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
