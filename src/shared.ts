import {posterAt} from './plan.ts'
import type {Clip, FocusOptions, Player, PlayerOptions, Tile} from './types.ts'

/** How a picture sits in its box. CSS variables, as the page cannot override an inline style. */
export const FIT = {
  objectFit: 'var(--praxi-fit, cover)' as 'cover',
  objectPosition: 'var(--praxi-position, center)',
}

/** Style of the still the components render, so it fills the box before any script runs. */
export const STILL_STYLE = {display: 'block', width: '100%', height: '100%', ...FIT} as const

/** URL of the still in the server markup, where the size of the tile is unknown: the smallest one. */
export function stillUrl(clip: Clip, startAt: number, posterUrl?: PlayerOptions['posterUrl']) {
  const poster = posterAt(clip, startAt)
  if (!poster) return undefined
  const width = Math.min(...clip.sources.map((source) => source.width))
  return posterUrl && Number.isFinite(width) ? posterUrl(poster.url, width) : poster.url
}

/** Finds the mounted tile of a clip: components know ids, the player knows tiles. */
export function tileById(tiles: Iterable<Tile>, id: string): Tile | null {
  for (const tile of tiles) if (tile.clip.id === id) return tile
  return null
}

export type FocusById = (id: string | null, options?: FocusOptions) => void

export function focusById(player: Player, tiles: Iterable<Tile>, id: string | null, options?: FocusOptions) {
  player.focus(id === null ? null : tileById(tiles, id), options)
}
