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
import {focusById, STILL_STYLE, stillUrl} from './shared.ts'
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

export interface VideoLoopsProviderProps extends PlayerOptions {
  children?: ReactNode
}

/** Gives its children their player. The options are read once, on mount. */
export function VideoLoopsProvider({children, ...options}: VideoLoopsProviderProps) {
  const [store] = useState(() => createStore(options))
  useEffect(() => () => store.destroy(), [store])
  return createElement(Context.Provider, {value: store}, children)
}

function useStore() {
  const store = useContext(Context)
  if (!store) throw new Error('praxiloop: wrap the page in <VideoLoopsProvider>')
  return store
}

/** Part of the player's state, such as `useVideoLoopsState((state) => state.ready)`. Select a plain value. */
export function useVideoLoopsState<T>(select: (state: PlayerState) => T): T {
  const store = useStore()
  const read = () => select(store.player().state)
  const [subscribe] = useState(() => (listener: () => void) => store.player().on('change', listener))
  return useSyncExternalStore(subscribe, read, read)
}

export interface VideoLoops {
  /** The player itself. Call it in an effect or a handler, not while rendering. */
  getPlayer: () => Player
  sound: boolean
  /** Call it inside a click. Resolves to whether the sound is on. */
  setSound: Player['setSound']
  /** Gives HD and the sound to the tile of a clip, by its id, or to none. */
  focus: FocusById
  preload: Player['preload']
}

/** The player of the provider above. */
export function useVideoLoops(): VideoLoops {
  const store = useStore()
  const sound = useVideoLoopsState((state) => state.sound)
  const actions = useMemo(
    () => ({
      getPlayer: store.player,
      setSound: (on: boolean) => store.player().setSound(on),
      focus: ((id, options) => focusById(store.player(), store.tiles, id, options)) as FocusById,
      preload: (clips: Clip[], options?: PreloadOptions) => store.player().preload(clips, options),
    }),
    [store],
  )
  return {...actions, sound}
}

export interface VideoLoopProps extends HTMLAttributes<HTMLDivElement> {
  clip: Clip
  /** Seconds the video starts from: one of the clip's poster times. */
  startAt?: number
  /** Text for screen readers. Without it, the video is decorative. */
  alt?: string
}

/** One looping video. Give it a size: it fills its box and brings no other style. */
export const VideoLoop = forwardRef<HTMLDivElement, VideoLoopProps>(function VideoLoop(
  {clip, startAt = 0, alt = '', children, ...rest},
  ref,
) {
  const store = useStore()
  const box = useRef<HTMLDivElement>(null)
  const tile = useRef<Tile | null>(null)
  const shown = useRef({clip, startAt})
  // Read once: from then on, the player owns the src of the still.
  const [src] = useState(() => stillUrl(clip, startAt, store.posterUrl))
  useImperativeHandle(ref, () => box.current!, [])

  useEffect(() => {
    shown.current = {clip, startAt}
    tile.current?.load(clip, {startAt})
  }, [clip, startAt])

  useEffect(() => {
    if (!box.current) return
    const added = store.player().add(shown.current.clip, {element: box.current, startAt: shown.current.startAt})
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
