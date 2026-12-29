import assert from 'node:assert/strict'
import {test} from 'node:test'

import {createGovernor} from '../src/governor.ts'
import {loopDistance} from '../src/hd.ts'
import {createPlayer} from '../src/index.ts'
import {perPointer, pickDownloads, pickReleases, posterAt, rankOf, TIER, pickSource} from '../src/plan.ts'
import {gainIn, gainOut} from '../src/sound.ts'

const clip = {
  id: 'a',
  sources: [720, 360, 540].map((width) => ({width, url: `${width}.mp4`})),
  posters: [0, 2].map((time) => ({time, url: `${time}.webp`})),
}
const choose = (options) =>
  pickSource(clip, {width: 200, pixelRatio: 2, saveData: false, speed: 0, hd: true, ...options}).width

test('a tile takes the smallest source that covers it', () => {
  assert.equal(choose({width: 200}), 360)
  assert.equal(choose({width: 300}), 540)
  assert.equal(choose({width: 200, pixelRatio: 3}), 360, 'no more than 2x')
})

test('the widest source is left to HD', () => {
  assert.equal(choose({width: 2000}), 540)
  assert.equal(choose({width: 2000, hd: false}), 720)
  assert.equal(pickSource({id: 'b', sources: [{width: 720, url: ''}]}, {width: 10, pixelRatio: 1, hd: true}).width, 720)
})

test('a rule of the page can start from the one of the player', () => {
  const thrifty = (clip, context) => pickSource(clip, {...context, saveData: context.speed < 5e5})
  const context = {width: 300, pixelRatio: 2, saveData: false, hd: true}
  assert.equal(thrifty(clip, {...context, speed: 1e5}).width, 360)
  assert.equal(thrifty(clip, {...context, speed: 1e6}).width, 540)
})

test('the data saver and a slow link take the smallest', () => {
  assert.equal(choose({width: 2000, saveData: true}), 360)
  assert.equal(choose({width: 2000, speed: 1e5}), 360)
  assert.equal(choose({width: 2000, speed: 1e6}), 540)
})

test('a clip without sources or stills gives nothing', () => {
  assert.equal(pickSource({id: 'c', sources: []}, {width: 10, pixelRatio: 1, hd: true}), undefined)
  assert.equal(posterAt({id: 'c', sources: []}, 0), undefined)
  assert.equal(posterAt(clip, 1).time, 0, 'an unknown time falls back to the first still')
})

test('an option takes one value, or one per pointer', () => {
  const fallback = {fine: 12, coarse: 6}
  assert.deepEqual(perPointer(undefined, fallback), fallback)
  assert.deepEqual(perPointer(3, fallback), {fine: 3, coarse: 3})
  assert.deepEqual(perPointer({coarse: 4}, fallback), {fine: 12, coarse: 4})
})

const file = (kind, tier, n = 0, extra = {}) => ({
  kind,
  rank: rankOf(tier, n),
  state: 'idle',
  retryAt: 0,
  ...extra,
})
const pick = (files, options) =>
  pickDownloads(files, {
    now: 1000,
    active: {poster: 0, video: 0, hd: 0},
    ready: true,
    single: false,
    full: false,
    ...options,
  })

test('stills on screen go before any video', () => {
  const still = file('poster', TIER.poster)
  const video = file('video', TIER.video)
  assert.deepEqual(pick([video, still]), [still])
  still.state = 'loading'
  assert.deepEqual(pick([video, still]), [])
  still.state = 'ready'
  assert.deepEqual(pick([video, still]), [video])
})

test('videos go two at a time, one on a phone, nearest first', () => {
  const videos = [2, 0, 1].map((n) => file('video', TIER.video, n))
  assert.deepEqual(pick(videos), [videos[1], videos[2]])
  assert.deepEqual(pick(videos, {single: true}), [videos[1]])
  assert.deepEqual(pick(videos, {single: true, active: {poster: 0, video: 1, hd: 0}}), [])
})

test('tiles coming in wait for the screen, and for memory', () => {
  const near = file('video', TIER.nearVideo)
  assert.deepEqual(pick([near], {ready: false}), [])
  assert.deepEqual(pick([near], {full: true}), [])
  assert.deepEqual(pick([near]), [near])
  const seen = file('video', TIER.video)
  assert.deepEqual(pick([seen], {full: true}), [seen])
})

test('a failed file waits for its turn, an unwanted one never loads', () => {
  const failed = file('video', TIER.video, 0, {state: 'failed', retryAt: 2000})
  assert.deepEqual(pick([failed]), [])
  assert.deepEqual(pick([failed], {now: 2000}), [failed])
  assert.deepEqual(pick([{...failed, state: 'idle', rank: Infinity}]), [])
})

const holder = (name, attached, loaded = true) => ({name, attached, loaded})
const names = (tiles) => tiles.map(({name}) => name)

test('the tiles left behind give their decoder back first, the farthest first', () => {
  const visible = [holder('a', true), holder('b', false)]
  const near = [holder('c', true)]
  const left = [holder('d', true), holder('e', true)]
  assert.deepEqual(names(pickReleases({visible, near, left}, {cap: 4, ready: true})), ['e'])
  assert.deepEqual(names(pickReleases({visible, near, left}, {cap: 2, ready: true})), ['e', 'd', 'c'])
  assert.deepEqual(names(pickReleases({visible, near, left}, {cap: 9, ready: true})), [])
})

test('a tile coming in never takes the decoder of another', () => {
  const near = [holder('a', false), holder('b', true)]
  assert.deepEqual(names(pickReleases({visible: [], near, left: []}, {cap: 1, ready: true})), [])
})

test('the cap falls while frames drop, and comes back', () => {
  const governor = createGovernor()
  let now = 0
  const run = (seconds, dt) => {
    for (const end = now + seconds * 1000; now < end; now += dt) governor.frame(dt, now, 10, 12)
  }
  run(3, 16)
  assert.equal(governor.cap, Infinity)
  run(1.2, 40)
  assert.equal(governor.cap, 8)
  run(2, 40)
  assert.ok(governor.cap <= 6)
  run(60, 16)
  assert.equal(governor.cap, Infinity)
})

test('distance around a loop', () => {
  assert.equal(loopDistance(1, 3, 4), 2)
  assert.equal(loopDistance(3, 1, 4), 2)
  assert.equal(loopDistance(2, 2, 4), 0)
})

test('two sounds are never heard at once over a move', () => {
  for (let at = 0; at <= 100; at += 5) assert.ok(gainIn(at, 100) < 1e-9 || gainOut(at, 100) < 1e-9)
  assert.equal(gainIn(100, 100), 1)
  assert.equal(gainOut(0, 100), 1)
  assert.equal(gainIn(0, 0), 1)
})

test('a player can be created on a server', () => {
  const player = createPlayer()
  assert.equal(player.state.playing, 0)
  player.preload([clip])
  player.focus(null)
  player.destroy()
})
