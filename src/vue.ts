import {
  computed,
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import type {ComputedRef, InjectionKey, Plugin, PropType, ShallowRef} from 'vue'

import {createPlayer} from './player.ts'
import {focusById, STILL_STYLE, stillUrl} from './shared.ts'
import type {FocusById} from './shared.ts'
import type {Clip, Player, PlayerOptions, PlayerState, Tile} from './types.ts'

interface Context {
  player: Player
  tiles: Set<Tile>
  state: ShallowRef<PlayerState>
  posterUrl: PlayerOptions['posterUrl']
}

// Global: a bundler can load this file twice, and both copies must meet.
const KEY: InjectionKey<Context> = Symbol.for('praxiloop')

/** Vue plugin: gives the app its player. `app.use(createVideoLoops(options))` */
export function createVideoLoops(options: PlayerOptions = {}): Plugin {
  return {
    install(app) {
      const player = createPlayer(options)
      const state = shallowRef(player.state)
      player.on('change', (next) => (state.value = next))
      app.provide(KEY, {player, tiles: new Set<Tile>(), state, posterUrl: options.posterUrl})
      app.onUnmount(() => player.destroy())
    },
  }
}

function useContext() {
  const context = inject(KEY, null)
  if (!context) throw new Error('praxiloop: call app.use(createVideoLoops()) first')
  return context
}

export interface VideoLoops {
  player: Player
  state: Readonly<ShallowRef<PlayerState>>
  sound: ComputedRef<boolean>
  /** Call it inside a click. Resolves to whether the sound is on. */
  setSound: Player['setSound']
  /** Gives HD and the sound to the tile of a clip, by its id, or to none. */
  focus: FocusById
  preload: Player['preload']
}

/** The player of the app, from any component. */
export function useVideoLoops(): VideoLoops {
  const {player, tiles, state} = useContext()
  return {
    player,
    state,
    sound: computed(() => state.value.sound),
    setSound: player.setSound,
    focus: (id, options) => focusById(player, tiles, id, options),
    preload: player.preload,
  }
}

/** One looping video. Give it a size: it fills its box and brings no other style. */
export const VideoLoop = defineComponent({
  name: 'VideoLoop',
  props: {
    clip: {type: Object as PropType<Clip>, required: true},
    /** Seconds the video starts from: one of the clip's poster times. */
    startAt: {type: Number, default: 0},
    /** Text for screen readers. Without it, the video is decorative. */
    alt: {type: String, default: ''},
    as: {type: String, default: 'div'},
  },
  setup(props, {slots}) {
    const {player, tiles, posterUrl} = useContext()
    const box = useTemplateRef<HTMLElement>('box')
    // Read once: from then on, the player owns the src of the still.
    const src = stillUrl(props.clip, props.startAt, posterUrl)
    let tile: Tile | null = null
    onMounted(() => {
      if (!box.value) return
      tile = player.add(props.clip, {element: box.value, startAt: props.startAt})
      tiles.add(tile)
    })
    watch(
      () => [props.clip, props.startAt] as const,
      ([clip, startAt]) => tile?.load(clip, {startAt}),
    )
    onBeforeUnmount(() => {
      if (!tile) return
      tiles.delete(tile)
      tile.remove()
    })
    return () =>
      h(props.as, {ref: 'box'}, [
        h('img', {src, 'alt': props.alt, 'crossorigin': 'anonymous', 'loading': 'lazy', 'style': STILL_STYLE}),
        slots.default?.(),
      ])
  },
})

export type * from './types.ts'
