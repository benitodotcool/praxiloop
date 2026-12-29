import assert from 'node:assert/strict'
import {test} from 'node:test'

import {readProbe} from '../../src/cli/ffmpeg.ts'
import {readCommand, UsageError} from '../../src/cli/options.ts'
import {bitrateOf, cropOf, idOf, posterTimes, renditionsOf, uniqueIds} from '../../src/cli/recipe.ts'

test('crops around the ratio, on even sizes', () => {
  assert.deepEqual(cropOf({width: 1920, height: 1080}, 4 / 5), {width: 864, height: 1080})
  assert.deepEqual(cropOf({width: 720, height: 1280}, 4 / 5), {width: 720, height: 900})
  assert.deepEqual(cropOf({width: 1921, height: 1081}, null), {width: 1920, height: 1080})
})

test('never scales a video up', () => {
  const widths = [720, 360, 540]
  assert.deepEqual(
    renditionsOf({width: 720, height: 900}, widths).map(({width, height}) => [width, height]),
    [
      [360, 450],
      [540, 676],
      [720, 900],
    ],
  )
  assert.deepEqual(
    renditionsOf({width: 400, height: 500}, widths).map(({width}) => width),
    [360, 400],
  )
  assert.equal(renditionsOf({width: 1000, height: 500}, [Infinity]).at(-1).width, 1000)
})

test('the bitrate follows the size', () => {
  const rate = (width, height, options) => bitrateOf({width, height}, {quality: 27, maxSize: null, ...options}, 9)
  assert.equal(rate(360, 450), '600k')
  assert.equal(rate(720, 900), '2400k')
  assert.equal(rate(64, 80), '100k')
  assert.equal(rate(720, 900, {quality: 21}), '4800k', 'finer, so heavier')
  assert.equal(rate(720, 900, {maxSize: 1e6}), '776k', '1 MB over 9 s')
})

test('stills past the end are left out', () => {
  assert.deepEqual(posterTimes([4, 0, 2], 3, 30), [0, 2])
  assert.deepEqual(posterTimes([2], 1, 30), [0])
  assert.deepEqual(posterTimes([0, 2], 2, 30), [0])
  assert.deepEqual(posterTimes([], 2, 30), [])
})

test('file names become ids', () => {
  assert.equal(idOf('Été à Naples (1)'), 'ete-a-naples-1')
  assert.equal(idOf('日本'), 'clip')
  assert.deepEqual(uniqueIds(['beach', 'Beach', 'beach-2']), ['beach', 'beach-2', 'beach-2-2'])
})

const read = (line) => readCommand(line.split(' '))

test('reads the command', () => {
  const command = read('encode a.mp4 b --out public/videos --ratio 4:5 --widths 200,400 --no-audio --jobs 3')
  assert.deepEqual(command.inputs, ['a.mp4', 'b'])
  assert.equal(command.base, '/videos')
  assert.equal(command.jobs, 3)
  assert.deepEqual(command.settings, {
    ...{widths: [200, 400], ratio: 0.8, fps: 30, posters: [0, 2, 4]},
    ...{quality: 27, maxSize: null, audioBitrate: 160, keyframes: 2, audio: false, loudness: true},
  })
  const own = read('encode a --fps source --posters none --keyframes 0.5 --no-loudness').settings
  const heavy = read('encode a --widths 100,200,300,400,source --quality high --max-size 2.5 --audio-bitrate 96').settings
  assert.deepEqual(heavy.widths, [100, 200, 300, 400, Infinity])
  assert.deepEqual([heavy.quality, heavy.maxSize, heavy.audioBitrate], [23, 2.5e6, 96])
  assert.equal(read('encode a --quality 18').settings.quality, 18)
  assert.deepEqual([own.fps, own.posters, own.keyframes, own.loudness], [null, [], 0.5, false])
  assert.equal(read('encode a --base https://cdn.test/v/').base, 'https://cdn.test/v')
  assert.equal(read('--help'), null)
})

test('refuses a command it cannot read', () => {
  for (const line of [
    'encode',
    'decode a',
    'encode a --ratio big',
    'encode a --widths 360,x',
    'encode a --widths 360,,720',
    'encode a --fps 0',
    'encode a --keyframes 0',
    'encode a --quality best',
    'encode a --max-size 0',
    'encode a --size 3',
  ])
    assert.throws(() => read(line), UsageError, line)
})

test('reads a video as it is displayed', () => {
  const probe = (video, others = []) => readProbe(JSON.stringify({streams: [video, ...others], format: {duration: '3'}}))
  const base = {codec_type: 'video', width: 1920, height: 1080}
  assert.deepEqual(probe({...base, side_data_list: [{rotation: -90}]}).width, 1080)
  assert.equal(probe({...base, width: 1440, sample_aspect_ratio: '4:3'}).width, 1920)
  assert.equal(probe({...base, avg_frame_rate: '30000/1001'}).fps.toFixed(2), '29.97')
  assert.equal(probe({...base, avg_frame_rate: '0/0'}).fps, 30)
  assert.equal(probe({...base, color_transfer: 'arib-std-b67'}).hdr, true)
  assert.equal(probe(base, [{codec_type: 'audio'}]).hasAudio, true)
  assert.throws(() => probe({codec_type: 'audio'}), /no video/)
  assert.throws(() => probe({...base, disposition: {attached_pic: 1}}), /no video/)
})

test('takes the first ffmpeg found, unless told which', () => {
  assert.equal(read('encode in')?.origin, null)
  assert.equal(read('encode in --ffmpeg npm')?.origin, 'npm')
  assert.throws(() => read('encode in --ffmpeg wasm'), UsageError)
})
