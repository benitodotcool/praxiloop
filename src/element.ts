import {createPlayer} from './player.ts'
import type {Clip, Player, PlayerOptions, Tile} from './types.ts'

let player: Player | null = null

/** The player every `<praxi-video>` of the page shares. The options count on the first call only. */
export function getPlayer(options?: PlayerOptions): Player {
  return (player ??= createPlayer(options))
}

const numbered = (element: Element, prefix: string) =>
  [...element.attributes].flatMap(({name, value}) => {
    const number = name.startsWith(prefix) ? Number(name.slice(prefix.length) || NaN) : NaN
    return Number.isFinite(number) ? [{number, url: value}] : []
  })

/** Reads `src-360`, `poster`, `poster-2` and `audio`. */
function readClip(element: Element): Clip | null {
  const sources = numbered(element, 'src-').map(({number, url}) => ({width: number, url}))
  if (!sources.length) return null
  const posters = numbered(element, 'poster-').map(({number, url}) => ({time: number, url}))
  const poster = element.getAttribute('poster')
  if (poster) posters.unshift({time: 0, url: poster})
  return {
    id: element.id || sources[0]!.url,
    sources,
    posters,
    audio: element.getAttribute('audio'),
    duration: Number(element.getAttribute('duration')) || null,
  }
}

// The class extends HTMLElement, which a server does not have.
const Base = (globalThis.HTMLElement ?? class {}) as typeof HTMLElement

/** `<praxi-video src-360="a-360.mp4" src-720="a-720.mp4" poster="a.webp" audio="a.m4a">`, and `autoplay`, `loop`, `muted`, `controls`. */
export class PraxiVideoElement extends Base {
  #clip: Clip | null = null
  #tile: Tile | null = null

  /** What the player gave this element, to pass to `getPlayer().focus()`. Null while it is not in the page. */
  get tile() {
    return this.#tile
  }

  /** The clip, when it comes from a script rather than from the attributes. */
  get clip(): Clip | null {
    return this.#clip ?? readClip(this)
  }

  set clip(clip: Clip | null) {
    this.#clip = clip
    if (!this.isConnected) return
    if (clip && this.#tile) this.#tile.load(clip, {startAt: this.#startAt})
    else this.#show()
  }

  get #startAt() {
    return Number(this.getAttribute('start-at')) || 0
  }

  connectedCallback() {
    // Set by a script that ran before this one: it hides the setter.
    if (Object.hasOwn(this, 'clip')) {
      const {clip} = this
      delete (this as {clip?: Clip | null}).clip
      this.#clip = clip
    }
    if (getComputedStyle(this).display === 'inline') this.style.display = 'block'
    this.#show()
  }

  disconnectedCallback() {
    this.#tile?.remove()
    this.#tile = null
  }

  #show() {
    this.#tile?.remove()
    const {clip} = this
    if (!clip) return void (this.#tile = null)
    this.#tile = getPlayer().add(clip, {
      element: this,
      startAt: this.#startAt,
      // Left out rather than false, so the defaults given to `getPlayer` stand.
      autoplay: this.hasAttribute('autoplay') || undefined,
      loop: this.hasAttribute('loop') || undefined,
      muted: this.hasAttribute('muted') || undefined,
      controls: this.hasAttribute('controls') || undefined,
      preload: this.getAttribute('preload') === 'none' ? false : undefined,
    })
    for (const type of ['play', 'pause', 'ended'] as const)
      this.#tile.on(type, () => this.dispatchEvent(new Event(type)))
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'praxi-video': PraxiVideoElement
  }
}

if (globalThis.customElements && !customElements.get('praxi-video'))
  customElements.define('praxi-video', PraxiVideoElement)

export type * from './types.ts'
