import type {Clip, PerPointer, SourceContext} from './types.ts'

/** Download order. The lower goes first; inside a tier, the nearest tile does. */
export const TIER = {
  focusHd: 0,
  poster: 1,
  nextHd: 2,
  nextPoster: 3,
  video: 4,
  nextVideo: 5,
  nearPoster: 6,
  nearVideo: 7,
} as const

const TIER_SIZE = 1e5

export const rankOf = (tier: number, position: number) => tier * TIER_SIZE + Math.min(position, TIER_SIZE - 1)
export const tierOf = (rank: number) => Math.floor(rank / TIER_SIZE)

export const perPointer = (value: PerPointer | undefined, fallback: {fine: number; coarse: number}) =>
  typeof value === 'number' ? {fine: value, coarse: value} : {...fallback, ...value}

const byWidth = (clip: Clip) => [...clip.sources].sort((a, b) => a.width - b.width)

/** The widest source: what a focused tile upgrades to. */
export const hdSource = (clip: Clip) => byWidth(clip).at(-1)

/** Bytes per second (2 Mb/s) under which a tile gets the smallest source. */
const SLOW_LINK = 250e3

/** The smallest source that covers a tile, or simply the smallest on a slow link. The widest is left to HD. */
export function pickSource(
  clip: Clip,
  {width, pixelRatio, saveData, speed, hd}: SourceContext,
): Clip['sources'][number] | undefined {
  const sources = byWidth(clip)
  if (saveData || (speed > 0 && speed < SLOW_LINK)) return sources[0]
  const usable = hd && sources.length > 1 ? sources.slice(0, -1) : sources
  // Past 2x a moving tile gains little, and a source slightly short of the tile does not show.
  const need = width * Math.min(pixelRatio, 2) * 0.85
  return usable.find((source) => source.width >= need) ?? usable.at(-1)
}

export const posterAt = (clip: Clip, time: number) =>
  clip.posters?.find((poster) => poster.time === time) ?? clip.posters?.[0]

export interface Queued {
  kind: 'poster' | 'video' | 'hd'
  state: 'idle' | 'loading' | 'ready' | 'failed'
  rank: number
  retryAt: number
}

/**
 * The files to start now. Stills on screen go before any video, then videos nearly one by one: on a thin connection
 * the first plays twice as soon as when two share it. The tiles coming in wait for every video on screen.
 */
export function pickDownloads<File extends Queued>(
  files: Iterable<File>,
  {now, active, ready, single, full}: {
    now: number
    active: Record<Queued['kind'], number>
    /** Every video on screen is playing. */
    ready: boolean
    /** One video at a time: a phone, or the data saver. */
    single: boolean
    /** The memory budget is spent. */
    full: boolean
  },
): File[] {
  const all = [...files]
  const stillsFirst = all.some(
    ({kind, rank, state}) =>
      kind === 'poster' && tierOf(rank) < TIER.video && (state === 'idle' || state === 'loading'),
  )
  const room = {poster: 4 - active.poster, video: (single ? 1 : 2) - active.video, hd: 1 - active.hd}
  return all
    .filter(
      ({rank, state, retryAt}) =>
        rank < Infinity && (state === 'idle' || (state === 'failed' && now >= retryAt)),
    )
    .sort((a, b) => a.rank - b.rank)
    .filter(({kind, rank}) => {
      const tier = tierOf(rank)
      if (kind === 'video' && (stillsFirst || (tier === TIER.nearVideo && !ready))) return false
      if (full && tier !== TIER.focusHd && tier !== TIER.poster && tier !== TIER.video) return false
      return room[kind]-- > 0
    })
}

export interface Holder {
  /** Holds a video element with a source. */
  attached: boolean
  /** Its video is in memory, ready to attach. */
  loaded: boolean
}

/**
 * The tiles that give their decoder back. Those left behind go first, the farthest first; a tile on screen may also
 * take one from a tile coming in, never the other way round, or they would swap forever.
 * `visible` and `near` are sorted nearest first, `left` too.
 */
export function pickReleases<T extends Holder>(
  {visible, near, left}: {visible: T[]; near: T[]; left: T[]},
  {cap, ready}: {cap: number; ready: boolean},
): T[] {
  const held = (tiles: T[]) => tiles.filter((tile) => tile.attached)
  const waiting = (tiles: T[]) => tiles.filter((tile) => !tile.attached && tile.loaded).length
  const onScreen = waiting(visible)
  const attached = held(visible).length + held(near).length + held(left).length
  const take = (tiles: T[], excess: number) => (excess > 0 ? held(tiles).reverse().slice(0, excess) : [])
  const first = take(left, attached + onScreen + (ready ? waiting(near) : 0) - cap)
  return [...first, ...take(near, attached - first.length + onScreen - cap)]
}
