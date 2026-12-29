'use client'

import {
  createContext,
  createElement,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type {HTMLAttributes, ReactNode} from 'react'

import {createPlayer} from './player.ts'
import {focusById, STILL_STYLE, stillUrl, tileById} from './shared.ts'
import type {FocusById} from './shared.ts'
import type {Clip, Player, PlayerOptions, PlayerState, PreloadOptions, Tile} from './types.ts'

interface Store {
  /** The player, made again after a destroy: Strict Mode unmounts and mounts every component once. */
  player(): Player
  destroy(): void
  tiles: Set<Tile>
  posterUrl: PlayerOptions['posterUrl']
}

function createStore(options: PlayerOptions): Store {
  let player: Player | null = null
  return {
    player: () => (player ??= createPlayer(options)),
    destroy() {
      player?.destroy()
      player = null
    },
    tiles: new Set(),
    posterUrl: options.posterUrl,
  }
}

const Context = createContext<Store | null>(null)

export interface PraxiProviderProps extends PlayerOptions {
  children?: ReactNode
}

/** Gives its children their player. The options are read once, on mount. */
export function PraxiProvider({children, ...options}: PraxiProviderProps) {
  const [store] = useState(() => createStore(options))
  useEffect(() => () => store.destroy(), [store])
  return createElement(Context.Provider, {value: store}, children)
}

function useStore() {
  const store = useContext(Context)
  if (!store) throw new Error('praxi: wrap the page in <PraxiProvider>')
  return store
}

/** Part of the player's state, such as `usePraxiState((state) => state.ready)`. Select a plain value. */
export function usePraxiState<T>(select: (state: PlayerState) => T): T {
  const store = useStore()
  const read = () => select(store.player().state)
  const [subscribe] = useState(() => (listener: () => void) => store.player().on('change', listener))
  return useSyncExternalStore(subscribe, read, read)
}

export interface Praxi {
  /** The player itself. Call it in an effect or a handler, not while rendering. */
  getPlayer: () => Player
  sound: boolean
  /** Call it inside a click. Resolves to whether the sound is on. */
  setSound: Player['setSound']
  /** Puts the tile of a clip first, by its id, or none. */
  focus: FocusById
  /** The mounted tile of a clip, by its id: to play, pause or seek it. */
  tile: (id: string) => Tile | null
  preload: Player['preload']
}

/** The player of the provider above. */
export function usePraxi(): Praxi {
  const store = useStore()
  const sound = usePraxiState((state) => state.sound)
  const actions = useMemo(
    () => ({
      getPlayer: store.player,
      setSound: (on: boolean) => store.player().setSound(on),
      focus: ((id, options) => focusById(store.player(), store.tiles, id, options)) as FocusById,
      tile: (id: string) => tileById(store.tiles, id),
      preload: (clips: Clip[], options?: PreloadOptions) => store.player().preload(clips, options),
    }),
    [store],
  )
  return {...actions, sound}
}

export interface PraxiVideoProps extends HTMLAttributes<HTMLDivElement> {
  clip: Clip
  /** Seconds the video starts from: one of the clip's poster times. */
  startAt?: number
  /** Text for screen readers. Without it, the video is decorative. */
  alt?: string
  /** False plays the video once. Default: true. Read on mount. */
  loop?: boolean
  paused?: boolean
  /** A video that does not loop has ended. */
  onEnd?: () => void
}

/** One video. Give it a size: it fills its box and brings no other style. */
export const PraxiVideo = forwardRef<HTMLDivElement, PraxiVideoProps>(function PraxiVideo(
  {clip, startAt = 0, alt = '', loop = true, paused = false, onEnd, children, ...rest},
  ref,
) {
  const store = useStore()
  const box = useRef<HTMLDivElement>(null)
  const tile = useRef<Tile | null>(null)
  const shown = useRef({clip, startAt, loop, paused})
  const end = useRef(onEnd)
  // Read once: from then on, the player owns the src of the still.
  const [src] = useState(() => stillUrl(clip, startAt, store.posterUrl))
  useImperativeHandle(ref, () => box.current!, [])

  useEffect(() => {
    Object.assign(shown.current, {clip, startAt})
    tile.current?.load(clip, {startAt})
  }, [clip, startAt])

  useEffect(() => {
    shown.current.paused = paused
    if (paused) tile.current?.pause()
    else tile.current?.play()
  }, [paused])

  useEffect(() => {
    end.current = onEnd
  }, [onEnd])

  useEffect(() => {
    if (!box.current) return
    const {clip: first, ...options} = shown.current
    const added = store.player().add(first, {element: box.current, ...options})
    added.on('end', () => end.current?.())
    tile.current = added
    store.tiles.add(added)
    return () => {
      tile.current = null
      store.tiles.delete(added)
      added.remove()
    }
  }, [store])

  return createElement(
    'div',
    {...rest, ref: box},
    createElement('img', {src, alt, crossOrigin: 'anonymous', loading: 'lazy', style: STILL_STYLE}),
    children,
  )
})

export type * from './types.ts'
