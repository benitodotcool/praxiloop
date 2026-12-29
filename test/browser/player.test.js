import assert from 'node:assert/strict'
import {after, afterEach, before, beforeEach, test} from 'node:test'
import * as playwright from 'playwright'

import {serve} from './server.js'

// BROWSER=webkit runs the same tests on the engine of Safari.
const engine = process.env.BROWSER ?? 'chromium'
const args = engine === 'chromium' ? ['--autoplay-policy=document-user-activation-required'] : []

let browser, server, page
const errors = []

before(async () => {
  server = await serve({h264: engine === 'webkit'})
  browser = await playwright[engine].launch({args})
})
after(async () => {
  await browser?.close()
  server?.close()
})

beforeEach(() => open())
afterEach(async () => {
  await page.context().close()
  assert.deepEqual(errors.splice(0), [])
})

async function open(options = {}) {
  await page?.context().close()
  server.requests.length = 0
  server.streamed.clear()
  server.missing.clear()
  page = await (await browser.newContext({viewport: {width: 600, height: 500}, ...options})).newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.origin)
  await page.evaluate(async () => {
    const {createPlayer} = await import('/dist/index.js')
    // Most tests are about videos that play on their own. `standard` keeps the defaults.
    window.standard = createPlayer
    window.createPlayer = (options) => createPlayer({autoplay: true, loop: true, ...options})
    window.clipOf = (n) => ({
      id: String(n),
      sources: [64, 128, 320].map((width) => ({width, url: `/media/${width}.webm?${n}`})),
      posters: [0, 2].map((time) => ({time, url: `/media/${time}.jpg?${n}`})),
      audio: `/media/sound.webm?${n}`,
    })
    window.box = (style = '') => {
      const element = document.createElement('div')
      element.style.cssText = `width:100px;height:125px;float:left;${style}`
      document.querySelector('main').append(element)
      return element
    }
  })
}

const until = (check, arg) => page.waitForFunction(check, arg, {timeout: 30_000})
const wait = (ms) => page.waitForTimeout(ms)

test('plays the nearest tiles up to the cap, stills first, and never loads the HD file', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({maxPlaying: 4, adaptive: false})
    window.tiles = Array.from({length: 40}, (_, n) => player.add(clipOf(n), {element: box()}))
  })
  await until(() => player.state.playing === 4 && player.state.ready)
  await wait(500)
  const {playing, attached} = await page.evaluate(() => ({
    playing: tiles.flatMap((tile, n) => (tile.playing ? [n] : [])),
    attached: [...document.querySelectorAll('video')].filter((video) => video.src).length,
  }))
  // Six columns and four rows on screen: the centre is between the tiles 8, 9, 14 and 15.
  assert.deepEqual(playing, [8, 9, 14, 15])
  assert.ok(attached <= 24, `${attached} decoders`)
  const firstVideo = server.requests.findIndex((url) => url.includes('webm'))
  const before = server.requests.slice(0, firstVideo)
  for (let n = 0; n < 24; n++) assert.ok(before.includes(`0.jpg?${n}`), `the still of tile ${n} goes first`)
  assert.equal(server.requests.filter((url) => url.startsWith('320')).length, 0)
  assert.equal(server.requests.filter((url) => url.startsWith('sound')).length, 0)
  // A video its element could not open within 4 s is asked again, by the element itself.
  const fetched = server.requests.filter((url) => !server.streamed.has(url))
  const twice = fetched.filter((url, n) => fetched.indexOf(url) !== n)
  assert.deepEqual(twice, [], 'each file is downloaded once')
})

test('follows the scroll', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({adaptive: false})
    window.first = player.add(clipOf(0), {element: box()})
    box('height:3000px')
    window.last = player.add(clipOf(1), {element: box('clear:both')})
  })
  await until(() => first.playing && !last.playing)
  assert.ok(!server.requests.some((url) => url.endsWith('?1')), 'nothing loads for a tile far away')
  await page.evaluate(() => scrollTo(0, 1e5))
  await until(() => last.playing && !first.playing)
})

test('starts on the poster it shows', async () => {
  await page.evaluate(() => {
    window.player = createPlayer()
    window.element = box()
    window.tile = player.add(clipOf(0), {element, startAt: 2})
  })
  await until(() => element.querySelector('video').style.opacity === '1')
  assert.ok((await page.evaluate(() => element.querySelector('video').currentTime)) >= 2)
  assert.ok(server.requests.includes('2.jpg?0') && !server.requests.includes('0.jpg?0'))
})

/** Notes the clock of what the tile shows, once per frame. */
function watchClock() {
  window.times = []
  const watch = () => {
    const {source} = tile.frame ?? {}
    if (source?.currentTime !== undefined) times.push([performance.now(), source.currentTime, source.videoWidth])
    requestAnimationFrame(watch)
  }
  watch()
}

/** Seconds skipped (or gone back, below 0) at each switch between two videos. A slow frame or a pause is no jump. */
function jumpsOf() {
  const found = []
  for (let n = 1; n < times.length; n++) {
    const [at, time, width] = times[n]
    const [lastAt, lastTime, lastWidth] = times[n - 1]
    if (width === lastWidth) continue
    const loop = 4
    const step = ((time - lastTime + loop * 1.5) % loop) - loop / 2
    found.push(step < 0 ? step : Math.max(0, step - (at - lastAt) / 1000))
  }
  return found
}

test('hands the focused tile over to HD in step, then back', async () => {
  await page.evaluate(() => {
    window.player = createPlayer()
    window.element = box()
    window.tile = player.add(clipOf(0), {element})
  })
  await until(() => tile.playing)
  await page.evaluate(watchClock)
  await page.evaluate(() => player.focus(tile))
  await until(() => tile.frame?.width === 320)
  const [own, copy] = await page.evaluate(() =>
    [...element.querySelectorAll('video')].map((video) => {
      const {x, y, width, height} = video.getBoundingClientRect()
      const {objectFit, objectPosition} = getComputedStyle(video)
      return {x, y, width, height, objectFit, objectPosition}
    }),
  )
  assert.deepEqual(copy, own, 'HD is framed as the tile')
  await wait(300)
  await page.evaluate(() => player.focus(null))
  await until(() => tile.frame?.width === 128 && document.querySelectorAll('video').length === 1)
  await wait(300)
  const jumps = await page.evaluate(jumpsOf)
  assert.equal(jumps.length, 2, 'one switch to HD, one back')
  for (const jump of jumps) assert.ok(Math.abs(jump) < 0.15, `the clock jumped ${jump.toFixed(3)} s`)
})

test('waits for a copy that is slow to start rather than jump back', async () => {
  await page.evaluate(() => {
    const {play} = HTMLMediaElement.prototype
    const played = new WeakSet()
    // The HD copy plays once to aim, and from then on takes half a second to start.
    HTMLMediaElement.prototype.play = function () {
      if (this.videoWidth !== 320 || !played.has(this)) return played.add(this), play.call(this)
      return new Promise((resolve) => setTimeout(resolve, 500)).then(() => play.call(this))
    }
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {element: box()})
  })
  await until(() => tile.playing)
  await page.evaluate(watchClock)
  await page.evaluate(() => player.focus(tile))
  await until(() => tile.frame?.width === 320)
  await wait(100)
  const jumps = await page.evaluate(jumpsOf)
  assert.equal(jumps.length, 1)
  assert.ok(Math.abs(jumps[0]) < 0.15, `the clock jumped ${jumps[0].toFixed(3)} s`)
})

test('plays the sound of the focused tile on the clock of its video', async () => {
  await page.evaluate(() => {
    window.starts = []
    const {start} = AudioBufferSourceNode.prototype
    AudioBufferSourceNode.prototype.start = function (when, offset, length) {
      starts.push({offset, video: tile.frame.source.currentTime, at: this.context.currentTime})
      return start.call(this, when, offset, length)
    }
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {element: box()})
    window.states = []
    player.on('change', ({sound}) => states.push(sound))
    document.querySelector('button').onclick = async () => (window.result = await player.setSound(!player.state.sound))
  })
  await until(() => tile.playing)
  await page.click('button')
  await until(() => window.result === true)
  await wait(300)
  assert.equal(await page.evaluate(() => starts.length), 0, 'no sound without a focused tile')
  await page.evaluate(() => player.focus(tile))
  await until(() => starts.length > 0)
  // Past one loop, and past the switch to HD.
  await wait(4500)
  const starts = await page.evaluate(() => window.starts)
  for (const {offset, video} of starts) assert.ok(Math.abs(offset - video) < 0.05, `${offset} for ${video}`)
  // A slow machine stalls the video, and the sound rightly starts again: never where it already was, though.
  const needless = starts.filter(({offset, at}, n) => n && Math.abs(starts[n - 1].offset + at - starts[n - 1].at - offset) < 0.07)
  assert.deepEqual(needless, [], 'no cut in a sound that is in step')
  await page.click('button')
  await until(() => window.result === false)
  assert.equal(await page.evaluate(() => player.state.sound), false)
})

test('says the sound is off when the browser refuses it', async () => {
  // Playwright runs every script as a gesture, so the refusal is played by the page.
  const on = await page.evaluate(async () => {
    AudioContext.prototype.resume = () => new Promise(() => {})
    Object.defineProperty(AudioContext.prototype, 'state', {get: () => 'suspended'})
    window.player = createPlayer()
    return player.setSound(true)
  })
  assert.equal(on, false)
  assert.equal(await page.evaluate(() => player.state.sound), false)
})

test('starts the videos on the first gesture when autoplay is refused', async () => {
  await page.evaluate(() => {
    const {play} = HTMLMediaElement.prototype
    window.refused = true
    addEventListener('pointerup', () => (refused = false), {capture: true})
    HTMLMediaElement.prototype.play = function () {
      return refused ? Promise.reject(new DOMException('', 'NotAllowedError')) : play.call(this)
    }
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {element: box()})
  })
  await until(() => player.state.blocked)
  assert.equal(await page.evaluate(() => tile.frame.type), 'poster')
  await page.mouse.click(400, 400)
  await until(() => tile.playing && tile.frame.type === 'video' && !player.state.blocked)
})

test('gives the frames of a tile drawn on a canvas', async () => {
  await page.evaluate(() => {
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {width: 100})
    window.types = new Set()
    const watch = () => (types.add(tile.frame?.type), requestAnimationFrame(watch))
    watch()
  })
  await wait(300)
  assert.equal(server.requests.length, 0, 'nothing loads before the tile is placed')
  await page.evaluate(() => tile.place({visibility: 'visible', distance: 0}))
  await until(() => tile.frame?.type === 'video')
  assert.deepEqual(await page.evaluate(() => [...types]), [undefined, 'poster', 'video'])
  assert.equal(
    await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl')
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tile.frame.source)
      // A virtual Mac has no GPU, and loses every WebGL context at once.
      return gl.isContextLost() ? 0 : gl.getError()
    }),
    0,
  )
  const pixels = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d')
    context.drawImage(tile.frame.source, 0, 0, 8, 8)
    return [...context.getImageData(0, 0, 8, 8).data]
  })
  assert.ok(pixels.some((value, n) => n % 4 < 3 && value > 0), 'the frame can be read, and is not black')
  await page.evaluate(() => tile.place({visibility: 'hidden'}))
  await until(() => !tile.playing)
})

test('shows a photo among the videos, and a still in memory at once', async () => {
  await page.evaluate(() => {
    window.widths = []
    window.player = createPlayer({posterUrl: (url, width) => (widths.push(width), url)})
    const photo = {id: 'photo', sources: [], posters: [{time: 0, url: '/media/2.jpg?photo'}]}
    window.tile = player.add(photo, {width: 100})
    window.other = player.add(clipOf(0), {width: 100})
    for (const placed of [tile, other]) placed.place({visibility: 'visible'})
    player.preload([{...photo, id: 'next', posters: [{time: 0, url: '/media/0.jpg?next'}]}])
  })
  await until(() => player.state.ready && tile.frame?.type === 'poster' && other.playing)
  assert.ok(await page.evaluate(() => widths.includes(Math.ceil(100 * Math.min(devicePixelRatio, 2)))))
  await until(() => player.state.loading === 0)
  assert.ok(server.requests.includes('0.jpg?next'))
  // Read in the same task: a canvas would otherwise draw an empty tile for a frame.
  const type = await page.evaluate(() => {
    tile.load({id: 'next', sources: [], posters: [{time: 0, url: '/media/0.jpg?next'}]})
    return tile.frame?.type
  })
  assert.equal(type, 'poster')
})

test('pauses while the page moves, and pauses the others behind a tile shown alone', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({adaptive: false})
    window.tiles = [0, 1, 2].map((n) => player.add(clipOf(n), {element: box()}))
  })
  await until(() => player.state.playing === 3)
  await page.evaluate(() => (player.moving = true))
  await until(() => player.state.playing === 0)
  await page.evaluate(() => (player.moving = false))
  await until(() => player.state.playing === 3)
  await page.evaluate(() => player.focus(tiles[1], {solo: true, fade: 200}))
  await until(() => !tiles[0].playing && tiles[1].playing && !tiles[2].playing)
  await page.evaluate(() => player.focus(null))
  await until(() => tiles.every((tile) => tile.playing))
})

test('preloads clips no tile shows yet, and shows another clip in a tile', async () => {
  await page.evaluate(() => {
    window.player = createPlayer()
    window.element = box()
    window.tile = player.add(clipOf(0), {element})
    player.preload([clipOf(1)])
  })
  await until(() => tile.playing)
  await until(() => player.state.loading === 0)
  await wait(300)
  const before = server.requests.length
  assert.ok(server.requests.includes('128.webm?1') && server.requests.includes('0.jpg?1'))
  await page.evaluate(() => tile.load(clipOf(1)))
  await until(() => tile.playing && tile.frame?.type === 'video')
  assert.ok(!server.requests.slice(before).some((url) => url.includes('webm')), 'the video was in memory')
})

test('falls back to the widest source when one is missing', async () => {
  server.missing.add('/media/128.webm?0')
  await page.evaluate(() => {
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {element: box()})
  })
  await until(() => tile.playing && tile.frame?.width === 320)
})

test('frees the videos nobody looks at past its memory budget', async () => {
  await page.evaluate(() => {
    window.live = 0
    const {createObjectURL, revokeObjectURL} = URL
    URL.createObjectURL = (blob) => (live++, createObjectURL.call(URL, blob))
    URL.revokeObjectURL = (url) => (live--, revokeObjectURL.call(URL, url))
    window.player = createPlayer({maxMemory: 1})
    window.tile = player.add(clipOf(0), {width: 100})
    tile.place({visibility: 'visible'})
  })
  for (const n of [1, 2, 3]) {
    await until(() => tile.playing)
    await page.evaluate((id) => tile.load(clipOf(id)), n)
  }
  await until(() => tile.playing)
  await wait(300)
  assert.equal(await page.evaluate(() => live), 1)
  await page.evaluate(() => player.destroy())
  assert.equal(await page.evaluate(() => live), 0)
})

test('shows stills only when the visitor asks for less motion', async () => {
  await open({reducedMotion: 'reduce'})
  await page.evaluate(() => {
    window.player = createPlayer()
    window.tile = player.add(clipOf(0), {element: box()})
  })
  await until(() => player.state.posters && player.state.ready && tile.frame?.type === 'poster')
  await wait(400)
  assert.ok(!server.requests.some((url) => url.includes('webm')))
  await page.evaluate(() => tile.play())
  await until(() => tile.playing)
})

test('waits for play, holds on pause, and seeks', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({adaptive: false})
    window.tile = player.add(clipOf(0), {element: box(), autoplay: false})
  })
  await until(() => player.state.ready && player.state.loading === 0)
  await wait(300)
  assert.deepEqual(await page.evaluate(() => [tile.playing, tile.paused, tile.frame.type]), [false, true, 'poster'])
  await page.evaluate(() => ((tile.currentTime = 1.5), tile.play({focus: false})))
  await until(() => tile.playing && tile.frame.type === 'video')
  assert.ok((await page.evaluate(() => tile.currentTime)) >= 1.5, 'a seek asked before the first play is kept')
  await page.evaluate(() => tile.pause())
  await until(() => !tile.playing)
  const held = await page.evaluate(() => tile.currentTime)
  await wait(300)
  assert.equal(await page.evaluate(() => tile.currentTime), held)
  assert.equal(await page.evaluate(() => tile.frame.type), 'video', 'it holds its frame')
  await page.evaluate(() => (tile.currentTime = 0.5))
  await until(() => tile.frame.ready && Math.abs(tile.currentTime - 0.5) < 0.05)
  assert.equal(Math.round(await page.evaluate(() => tile.duration)), 4)
  // Held in HD too.
  await page.evaluate(() => tile.play())
  await until(() => tile.frame.width === 320)
  await page.evaluate(() => tile.pause())
  await until(() => !tile.playing && player.state.playing === 0)
  await wait(300)
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('video')].filter((video) => !video.paused).length), 0)
  await page.evaluate(() => tile.play())
  await until(() => tile.playing && tile.frame.width === 320)
})

test('plays a video once, in HD or not, and again when asked', async () => {
  for (const hd of [false, true]) {
    await page.evaluate((sharp) => {
      window.player?.destroy()
      document.querySelector('main').replaceChildren()
      window.player = createPlayer({adaptive: false})
      window.tile = player.add(clipOf(0), {element: box(), loop: false})
      window.ends = 0
      tile.on('ended', () => ends++)
      if (sharp) player.focus(tile)
    }, hd)
    if (hd) await until(() => tile.frame?.width === 320)
    await until(() => ends === 1)
    await wait(500)
    const {time, ...rest} = await page.evaluate(() => ({ends, paused: tile.paused, playing: tile.playing, time: tile.currentTime}))
    assert.deepEqual(rest, {ends: 1, paused: true, playing: false})
    assert.ok(time > 3.8, `held at ${time}`)
    await page.mouse.click(400, 400)
    await wait(200)
    assert.ok((await page.evaluate(() => tile.currentTime)) > 3.8, 'a tap does not start it again')
    await page.evaluate(() => tile.play({focus: false}))
    await until(() => tile.playing && tile.currentTime > 0.2 && tile.currentTime < 3)
    await page.evaluate(() => (tile.currentTime = 3.5))
    await until(() => ends === 2)
    await page.evaluate(() => tile.load(clipOf(1)))
    await until(() => tile.playing && tile.clip.id === '1')
  }
})

test('holds the last frame when the browser is slow to say a video ended', async () => {
  await page.evaluate(() => {
    window.late = (event) => {
      if (!event.isTrusted) return
      event.stopImmediatePropagation()
      setTimeout(() => event.target.dispatchEvent(new Event('ended')), 300)
    }
    document.addEventListener('ended', late, true)
  })
  for (const hd of [false, true]) {
    await page.evaluate((sharp) => {
      window.player?.destroy()
      document.querySelector('main').replaceChildren()
      window.player = createPlayer({adaptive: false})
      window.tile = player.add(clipOf(0), {element: box(), loop: false})
      window.ends = 0
      tile.on('ended', () => ends++)
      if (sharp) player.focus(tile)
    }, hd)
    if (hd) await until(() => tile.frame?.width === 320)
    await until(() => ends === 1)
    const time = await page.evaluate(() => tile.currentTime)
    assert.ok(time > 3.8, `${hd ? 'HD' : 'tile'} held at ${time}`)
    await page.evaluate(() => tile.play({focus: false}))
    await until(() => tile.playing && tile.currentTime > 0.2 && tile.currentTime < 3)
  }
  await page.evaluate(() => document.removeEventListener('ended', late, true))
})

test('picks up a video that plays once where it left it', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({adaptive: false, maxDecoders: 1, maxPlaying: 1})
    window.tile = player.add(clipOf(0), {width: 100, loop: false})
    window.other = player.add(clipOf(1), {width: 100})
    tile.place({visibility: 'visible'})
  })
  await until(() => tile.currentTime > 1)
  await page.evaluate(() => (tile.place({visibility: 'hidden'}), other.place({visibility: 'visible'})))
  await until(() => other.playing && tile.frame?.type !== 'video')
  const left = await page.evaluate(() => tile.currentTime)
  assert.ok(left > 1)
  await page.evaluate(() => (other.place({visibility: 'hidden'}), tile.place({visibility: 'visible'})))
  await until(() => tile.playing && tile.frame.type === 'video')
  assert.ok((await page.evaluate(() => tile.currentTime)) >= left)
})

test('follows the rules of the page: source, order, margin, framing, focus', async () => {
  await page.evaluate(() => {
    window.asked = []
    window.player = createPlayer({
      adaptive: false,
      maxPlaying: 1,
      margin: '0px',
      distance: ({left}) => -left,
      pickSource: (clip, context) => (asked.push(context), clip.sources[2]),
    })
    document.querySelector('main').style.setProperty('--praxi-fit', 'contain')
    window.tiles = [0, 1, 2].map((n) => player.add(clipOf(n), {element: box()}))
    box('clear:both;height:450px')
    window.below = player.add(clipOf(3), {element: box('clear:both')})
  })
  await until(() => tiles[2].playing && tiles[2].frame.type === 'video' && player.state.loading === 0)
  assert.deepEqual(await page.evaluate(() => tiles.map(({playing}) => playing)), [false, false, true])
  assert.equal(await page.evaluate(() => tiles[2].frame.width), 320)
  assert.ok(!server.requests.some((url) => url.endsWith('?3')), 'nothing loads past the margin')
  const context = await page.evaluate(() => asked.at(-1))
  assert.deepEqual(Object.keys(context).sort(), ['hd', 'pixelRatio', 'saveData', 'speed', 'width'])
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('main img, main video')].slice(0, 2).map((node) => getComputedStyle(node).objectFit)), ['contain', 'contain'])
  // Already in its widest source, a tile needs no copy.
  await page.evaluate(() => player.focus(tiles[2]))
  await wait(500)
  assert.equal(await page.evaluate(() => document.querySelectorAll('video').length), 4)
})

test('focuses a tile without HD', async () => {
  await page.evaluate(() => {
    window.player = createPlayer({adaptive: false})
    window.tile = player.add(clipOf(0), {element: box()})
    player.focus(tile, {hd: false})
  })
  await until(() => tile.playing)
  await wait(500)
  assert.ok(!server.requests.some((url) => url.startsWith('320')))
  await page.evaluate(() => player.focus(tile))
  await until(() => tile.frame.width === 320)
})

test('behaves as a standard player: a click plays with sound, once, one video at a time', async () => {
  await page.evaluate(() => {
    window.player = standard()
    window.told = []
    window.tiles = [0, 1].map((n) => player.add(clipOf(n), {element: box('width:240px'), controls: true}))
    tiles.forEach((tile, n) => ['play', 'pause', 'ended'].forEach((type) => tile.on(type, () => told.push(type + n))))
  })
  await until(() => player.state.loading === 0 && player.state.ready)
  await wait(300)
  assert.deepEqual(await page.evaluate(() => [player.state.playing, player.state.sound, tiles[0].muted]), [0, false, false])
  await page.getByRole('button', {name: 'Play'}).first().click()
  await until(() => tiles[0].playing && player.state.sound && !tiles[0].muted)
  await until(() => tiles[0].frame.width === 320)
  await page.getByRole('button', {name: 'Mute', exact: true}).first().click()
  assert.equal(await page.evaluate(() => tiles[0].muted), true)
  await page.getByRole('button', {name: 'Unmute'}).first().click()
  assert.equal(await page.evaluate(() => tiles[0].muted), false)
  // The second takes over: a click on the picture plays it.
  await page.mouse.click(300, 40)
  await until(() => tiles[1].playing && tiles[0].paused && !tiles[0].playing)
  await page.getByRole('slider').last().focus()
  await page.keyboard.press('ArrowRight')
  await until(() => tiles[1].paused)
  assert.deepEqual(await page.evaluate(() => told), ['play0', 'pause0', 'play1', 'ended1'])
  await page.evaluate(() => tiles[0].remove())
  assert.equal(await page.evaluate(() => document.querySelector('main div').children.length), 0, 'the controls are gone too')
})

test('plays a long video from its URL, while it downloads', async () => {
  await page.evaluate(() => {
    window.player = createPlayer()
    window.tile = player.add({...clipOf(0), duration: 31}, {element: box()})
  })
  await until(() => tile.playing && tile.frame.type === 'video')
  const srcs = await page.evaluate(() => [...document.querySelectorAll('video')].map(({src}) => src))
  assert.match(srcs[0], /^http.*128\.webm/)
  assert.equal(await page.evaluate(() => player.state.bytes), 0, 'nothing is held in memory')
  await page.evaluate(() => player.focus(tile))
  await until(() => tile.frame.width === 320)
})

test('falls back to the widest source for a long video too', async () => {
  server.missing.add('/media/128.webm?0')
  await page.evaluate(() => {
    window.player = createPlayer()
    window.tile = player.add({...clipOf(0), duration: 31}, {element: box()})
  })
  await until(() => tile.playing && tile.frame?.width === 320)
})

test('loads the still only before play, without preload', async () => {
  await page.evaluate(() => {
    window.player = standard({preload: false})
    window.tile = player.add(clipOf(0), {element: box()})
  })
  await until(() => player.state.posters)
  await wait(400)
  assert.ok(!server.requests.some((url) => url.includes('webm')))
  await page.evaluate(() => tile.play())
  await until(() => tile.playing)
})

test('uses the elements already in the box, and leaves the page as it was', async () => {
  const html = '<img src="/media/0.jpg?0" alt="A clip" class="still"><video class="film"></video>'
  await page.evaluate((markup) => {
    window.player = createPlayer()
    window.element = box()
    element.innerHTML = markup
    window.tile = player.add(clipOf(0), {element})
    window.bare = box()
    window.other = player.add(clipOf(1), {element: bare})
  }, html)
  await until(() => tile.playing && other.playing)
  assert.equal(await page.evaluate(() => element.querySelectorAll('img, video').length), 2)
  assert.equal(await page.evaluate(() => bare.children.length), 2)
  await page.evaluate(() => (tile.remove(), other.remove()))
  assert.equal(await page.evaluate(() => element.children.length), 2)
  assert.equal(await page.evaluate(() => bare.children.length), 0)
})
