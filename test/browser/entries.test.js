import assert from 'node:assert/strict'
import {after, afterEach, before, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import * as playwright from 'playwright'

import {serve} from './server.js'

const engine = process.env.BROWSER ?? 'chromium'
const ROOT = fileURLToPath(new URL('../..', import.meta.url))

let browser, server, page
const errors = []

before(async () => {
  server = await serve({h264: engine === 'webkit'})
  browser = await playwright[engine].launch()
})
after(async () => {
  await browser?.close()
  server?.close()
})
afterEach(async () => {
  await page.context().close()
  // WebKit logs the video files it was still reading when the player frees them.
  assert.deepEqual(errors.splice(0).filter((error) => !error.includes('WebKitBlobResource')), [])
})

const HELPERS = `
  const clipOf = (n) => ({
    id: String(n),
    sources: [64, 128, 320].map((width) => ({width, url: '/media/' + width + '.webm?' + n})),
    posters: [0, 2].map((time) => ({time, url: '/media/' + time + '.jpg?' + n})),
  })
  const style = {width: '100px', height: '125px', float: 'left'}
`

/** Runs a script written as an app would be, with bare imports. */
async function open(source) {
  const {outputFiles} = await build({
    stdin: {contents: HELPERS + source, resolveDir: ROOT},
    bundle: true,
    write: false,
    format: 'iife',
    define: {'process.env.NODE_ENV': '"development"', '__VUE_OPTIONS_API__': 'true', '__VUE_PROD_DEVTOOLS__': 'false', '__VUE_PROD_HYDRATION_MISMATCH_DETAILS__': 'true'},
  })
  page = await (await browser.newContext({viewport: {width: 600, height: 500}})).newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && errors.push(message.text()))
  await page.goto(server.origin)
  await page.evaluate(outputFiles[0].text)
}

const until = (check, arg) => page.waitForFunction(check, arg, {timeout: 30_000})
/**
 * The same page for Vue and React: three clips, a way to focus, to change a clip and to leave. Not adaptive: a slow
 * machine would rightly play fewer than three.
 */
async function behaves() {
  await until(() => window.loops?.playing() === 3)
  assert.equal(await page.evaluate(() => document.querySelectorAll('img').length), 3, 'the rendered stills are used')
  await page.evaluate(() => loops.focus('1'))
  await until(() => [...document.querySelectorAll('video')].some((video) => !video.paused && video.videoWidth === 320))
  assert.ok(server.requests.includes('320.webm?1'))
  await page.evaluate(() => loops.tile('0').pause())
  // Not a count: the clip that plays once may end meanwhile on a slow machine.
  await until(() => !loops.tile('0').playing && loops.tile('1').playing)
  await page.evaluate(() => loops.tile('0').play())
  await until(() => loops.tile('0').playing)
  await page.evaluate(() => (loops.tile('2').currentTime = 3.5))
  await until(() => window.ended === 1 && loops.tile('2').paused)
  await page.evaluate(() => loops.show([4, 2]))
  await until(() => loops.playing() === 1)
  await until(() => document.querySelector('img').src.endsWith('/media/0.jpg?4'))
  assert.equal(await page.evaluate(() => document.querySelectorAll('.tile').length), 2)
  assert.deepEqual(errors, [], 'nothing is logged while the player runs')
  await page.evaluate(() => loops.unmount())
  assert.equal(await page.evaluate(() => document.querySelectorAll('video[src]').length), 0)
}

test('Vue: server markup, focus by id, another clip in a tile, unmount', async () => {
  await open(`
    import {createSSRApp, h, ref, shallowRef} from 'vue'
    import {renderToString} from 'vue/server-renderer'
    import {createPraxi, usePraxi, PraxiVideo} from './dist/vue.js'
    const clips = ref([0, 1, 2])
    window.ended = 0
    let api
    const Page = {setup() {
      api = usePraxi()
      return () => clips.value.map((n, key) => h(PraxiVideo, {key, clip: clipOf(n), class: 'tile', style, loop: n === 2 ? false : undefined, onEnded: () => ended++}))
    }}
    const make = () => createSSRApp(Page).use(createPraxi({adaptive: false, autoplay: true, loop: true}))
    const main = document.querySelector('main')
    renderToString(make()).then((html) => {
      main.innerHTML = html
      window.markup = html
      const app = make()
      app.mount(main)
      window.loops = {
        playing: () => api.state.value.playing,
        focus: api.focus,
        tile: api.tile,
        show: (list) => (clips.value = list),
        unmount: () => app.unmount(),
      }
    })
  `)
  await until(() => window.markup)
  assert.match(await page.evaluate(() => markup), /<img src="\/media\/0\.jpg\?0" alt crossorigin="anonymous"/)
  await behaves()
})

test('React, in Strict Mode: server markup, focus by id, another clip in a tile, unmount', async () => {
  await open(`
    import {createElement as h, StrictMode, useState} from 'react'
    import {hydrateRoot} from 'react-dom/client'
    import {renderToString} from 'react-dom/server.browser'
    import {usePraxi, usePraxiState, PraxiVideo, PraxiProvider} from './dist/react.js'
    let api, show, count
    window.ended = 0
    function Page() {
      const [clips, set] = useState([0, 1, 2])
      api = usePraxi()
      show = set
      count = usePraxiState((state) => state.playing)
      return clips.map((n, key) => h(PraxiVideo, {key, clip: clipOf(n), className: 'tile', style, loop: n === 2 ? false : undefined, onEnded: () => ended++}))
    }
    const app = h(StrictMode, null, h(PraxiProvider, {adaptive: false, autoplay: true, loop: true}, h(Page)))
    const main = document.querySelector('main')
    window.markup = main.innerHTML = renderToString(app)
    const root = hydrateRoot(main, app)
    window.loops = {
      playing: () => count,
      focus: (id) => api.focus(id),
      tile: (id) => api.tile(id),
      show: (list) => show(list),
      unmount: () => root.unmount(),
    }
  `)
  assert.match(await page.evaluate(() => markup), /<img src="\/media\/0\.jpg\?0"/)
  await behaves()
})

test('HTML: clips from attributes or a script, one player for the page', async () => {
  await open(`
    import {getPlayer} from './dist/element.js'
    window.player = getPlayer({autoplay: true, loop: true, adaptive: false})
    document.querySelector('main').innerHTML =
      '<praxi-video style="width:100px;height:125px" src-64="/media/64.webm?a" src-320="/media/320.webm?a" ' +
      'poster="/media/0.jpg?a" poster-2="/media/2.jpg?a" start-at="2"></praxi-video><praxi-video style="width:100px;height:125px"></praxi-video>'
    document.querySelector('praxi-video:last-child').clip = clipOf('b')
  `)
  await until(() => player.state.playing === 2)
  const [first, second] = await page.evaluate(() =>
    [...document.querySelectorAll('praxi-video')].map(({tile, style}) => ({clip: tile.clip, display: style.display})),
  )
  assert.deepEqual(first.clip.sources.map(({width}) => width), [64, 320])
  assert.deepEqual(first.clip.posters.map(({time}) => time), [0, 2])
  assert.equal(first.display, 'block')
  assert.equal(second.clip.id, 'b')
  assert.match(await page.evaluate(() => document.querySelector('img').src), /2\.jpg\?a/)
  // Moved, then removed.
  await page.evaluate(() => document.body.prepend(document.querySelector('praxi-video')))
  await until(() => player.state.playing === 2)
  await page.evaluate(() => document.querySelectorAll('praxi-video').forEach((element) => element.remove()))
  await until(() => player.state.playing === 0)
})

test('HTML: the attributes and events of a standard video', async () => {
  await open(`
    import './dist/element.js'
    document.querySelector('main').innerHTML =
      '<praxi-video controls style="width:100px;height:125px" src-64="/media/64.webm?c" poster="/media/0.jpg?c"></praxi-video>'
    window.told = []
    window.element = document.querySelector('praxi-video')
    for (const type of ['play', 'pause', 'ended']) element.addEventListener(type, () => told.push(type))
  `)
  await until(() => element.querySelector('img')?.src)
  assert.equal(await page.evaluate(() => element.tile.paused), true)
  await page.getByRole('button', {name: 'Play'}).click()
  await until(() => element.tile.playing)
  await page.getByRole('button', {name: 'Pause'}).click()
  await until(() => !element.tile.playing)
  await page.evaluate(() => ((element.tile.currentTime = 3.5), element.tile.play()))
  await until(() => told.join() === 'play,pause,play,ended')
})
