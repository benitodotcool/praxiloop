import {posterAt} from './plan.ts'
import type {Clip, FocusOptions, Player, PlayerOptions, Tile} from './types.ts'

/** Style of the still the components render, so it fills the box before any script runs. */
export const STILL_STYLE = {display: 'block', width: '100%', height: '100%', objectFit: 'cover'} as const

/** URL of the still in the server markup, where the size of the tile is unknown: the smallest one. */
export function stillUrl(clip: Clip, startAt: number, posterUrl?: PlayerOptions['posterUrl']) {
  const poster = posterAt(clip, startAt)
  if (!poster) return undefined
  const width = Math.min(...clip.sources.map((source) => source.width))
  return posterUrl && Number.isFinite(width) ? posterUrl(poster.url, width) : poster.url
}

export type FocusById = (id: string | null, options?: FocusOptions) => void

/** Finds the mounted tile of a clip: components know ids, the player knows tiles. */
export function focusById(player: Player, tiles: Iterable<Tile>, id: string | null, options?: FocusOptions) {
  let target: Tile | null = null
  if (id !== null) for (const tile of tiles) if (!target && tile.clip.id === id) target = tile
  player.focus(target, options)
}
