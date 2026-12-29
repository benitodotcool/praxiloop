import type {ControlLabels, Tile} from './types.ts'

const LABELS: ControlLabels = {
  play: 'Play',
  pause: 'Pause',
  mute: 'Mute',
  unmute: 'Unmute',
  seek: 'Seek',
  fullscreen: 'Full screen',
}

const ICONS = {
  play: 'M7 4v16l13-8z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  mute: 'M4 9v6h4l5 5V4L8 9zM16 8v8q3-4 0-8z',
  unmute: 'M4 9v6h4l5 5V4L8 9zM15 9l1.4-1.4L22 13.2l-1.4 1.4zM15 13.2l5.6-5.6L22 9l-5.6 5.6z',
  fullscreen: 'M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z',
}

const STYLE = `
:host { position: absolute; inset: 0; z-index: 1; overflow: hidden; container-type: inline-size; font: 12px/1 system-ui, sans-serif; color: var(--praxi-color, #fff); }
[part=surface] { position: absolute; inset: 0; cursor: pointer; }
[part=bar] { position: absolute; inset: auto 0 0; display: flex; align-items: center; gap: 4px; padding: 24px 8px 8px;
  background: var(--praxi-background, linear-gradient(transparent, #000a)); transition: opacity .2s; }
:host([data-idle]) [part=bar]:not(:focus-within) { opacity: 0; }
:host([data-idle]) [part=surface] { cursor: none; }
button { all: unset; box-sizing: border-box; flex: none; width: 36px; height: 36px; padding: 6px; cursor: pointer; }
button:focus-visible, input:focus-visible { outline: 2px solid; outline-offset: -2px; }
button[hidden] { display: none; }
svg { display: block; width: 24px; height: 24px; fill: currentColor; }
input { flex: 1; min-width: 0; height: 24px; margin: 0; accent-color: var(--praxi-color, #fff); cursor: pointer; }
[part=time] { font-variant-numeric: tabular-nums; white-space: nowrap; padding: 0 4px; }
@container (width < 260px) { [part=time] { display: none; } }
@container (width < 180px) { [part=seek], [part=fullscreen] { display: none; } [part=mute] { margin-left: auto; } }
:host([data-busy]) [part=play] { animation: busy 1s .3s infinite alternate; }
@keyframes busy { to { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { [part=bar] { transition: none; } }
`

const IDLE_MS = 2500

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The controls of a video, over `element`. In a shadow root, so neither they nor the page restyle each other. */
export function createControls(element: HTMLElement, tile: Tile, labels: Partial<ControlLabels> = {}) {
  const text = {...LABELS, ...labels}
  const host = document.createElement('div')
  const root = host.attachShadow({mode: 'open'})
  const style = document.createElement('style')
  style.textContent = STYLE
  const part = <Name extends keyof HTMLElementTagNameMap>(name: Name, called: string) => {
    const node = document.createElement(name)
    node.setAttribute('part', called)
    return node
  }

  function button(called: string, press: () => void) {
    const node = part('button', called)
    node.type = 'button'
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    svg.append(path)
    node.append(svg)
    node.addEventListener('click', press)
    let shown = ''
    const show = (icon: keyof typeof ICONS) => {
      if (icon === shown) return
      shown = icon
      path.setAttribute('d', ICONS[icon])
      node.setAttribute('aria-label', text[icon])
    }
    return {node, show}
  }

  const toggle = () => (tile.paused ? tile.play() : tile.pause())
  const surface = part('div', 'surface')
  surface.addEventListener('click', toggle)
  const play = button('play', toggle)
  const mute = button('mute', () => (tile.muted = !tile.muted))
  const full = button('fullscreen', () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else element.requestFullscreen().catch(() => {})
  })
  full.show('fullscreen')
  // An iPhone gives full screen to native players only.
  full.node.hidden = !document.fullscreenEnabled
  const seek = part('input', 'seek')
  Object.assign(seek, {type: 'range', min: '0', max: '0', step: '0.01', value: '0'})
  seek.setAttribute('aria-label', text.seek)
  seek.addEventListener('input', () => (tile.currentTime = seek.valueAsNumber))
  seek.addEventListener('keydown', (event) => {
    const step = {ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5}[event.key]
    if (!step) return
    event.preventDefault()
    tile.currentTime = Math.min(Math.max(tile.currentTime + step, 0), tile.duration ?? 0)
  })
  const time = part('span', 'time')
  const bar = part('div', 'bar')
  bar.append(play.node, seek, time, mute.node, full.node)
  root.append(style, surface, bar)
  element.append(host)

  let movedAt = performance.now()
  const stop = new AbortController()
  for (const type of ['pointermove', 'pointerdown', 'keydown'])
    element.addEventListener(type, () => (movedAt = performance.now()), {signal: stop.signal})
  // The whole picture in full screen, however the page crops it.
  document.addEventListener(
    'fullscreenchange',
    () => {
      if (document.fullscreenElement === element) element.style.setProperty('--praxi-fit', 'contain')
      else element.style.removeProperty('--praxi-fit')
    },
    {signal: stop.signal},
  )

  let written = ''
  return {
    /** Runs once per frame while the tile is on screen. */
    update(now: number) {
      const {paused, playing, currentTime, duration, muted, clip} = tile
      play.show(paused ? 'play' : 'pause')
      mute.show(muted ? 'unmute' : 'mute')
      mute.node.hidden = !clip.audio
      host.toggleAttribute('data-busy', !paused && !playing)
      host.toggleAttribute('data-idle', playing && now - movedAt > IDLE_MS)
      const length = duration ?? 0
      if (seek.max !== String(length)) seek.max = String(length)
      if (Math.abs(seek.valueAsNumber - currentTime) > 0.02) seek.value = String(currentTime)
      const label = `${clock(currentTime)} / ${clock(length)}`
      if (label === written) return
      written = time.textContent = label
      seek.setAttribute('aria-valuetext', label)
    },
    remove() {
      stop.abort()
      host.remove()
    },
  }
}

export type Controls = ReturnType<typeof createControls>
