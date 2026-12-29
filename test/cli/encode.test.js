import assert from 'node:assert/strict'
import {execFile, spawnSync} from 'node:child_process'
import {mkdtemp, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, before, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const exec = promisify(execFile)
const BIN = fileURLToPath(new URL('../../src/cli/bin.ts', import.meta.url))
const skip = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg is not installed' : false

let folder
const source = (name, args) =>
  exec('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=25', ...args, join(folder, 'in', name)])
const praxi = (...args) => praxiWith({}, ...args)
const praxiWith = (env, ...args) =>
  exec(process.execPath, ['--experimental-strip-types', '--no-warnings', BIN, ...args], {
    cwd: folder,
    env: {...process.env, ...env},
  }).then(
    ({stdout}) => ({code: 0, output: stdout}),
    (error) => ({code: error.code, output: error.stdout + error.stderr}),
  )
const ffprobe = async (file, ...args) =>
  JSON.parse((await exec('ffprobe', ['-v', 'error', '-of', 'json', ...args, join(folder, file)])).stdout)
const clips = async (file = 'out/clips.json') => JSON.parse(await readFile(join(folder, file), 'utf8'))

before(async () => {
  if (skip) return
  folder = await mkdtemp(join(tmpdir(), 'praxi-'))
  await exec('mkdir', [join(folder, 'in')])
  const sine = ['-f', 'lavfi', '-i', 'sine=440:duration=3']
  const tags = ['-metadata', 'location=+48.85+002.35/', '-movflags', 'use_metadata_tags']
  await Promise.all([
    source('2 Été.mp4', [...sine, '-t', '5', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', ...tags]),
    // A silent track, as a phone or an editor leaves on a muted clip.
    source('10 mute.mp4', ['-f', 'lavfi', '-i', 'anullsrc', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast']),
    writeFile(join(folder, 'in', 'broken.mp4'), 'not a video'),
    writeFile(join(folder, 'in', 'notes.txt'), 'not a video either'),
  ])
})
after(() => folder && rm(folder, {recursive: true, force: true}))

test('makes the files of every video in a folder', {skip}, async () => {
  const args = ['encode', 'in', '--out', 'out', '--widths', '96,160', '--ratio', '4:5']
  const {code, output} = await praxi(...args)
  assert.equal(code, 1, 'one of the videos is broken')
  assert.match(output, /✗ broken\.mp4/)
  assert.match(output, /2 of 3 encoded/)

  const [summer, mute] = await clips()
  const {duration, ...rest} = summer
  assert.deepEqual(rest, {
    id: '2-ete',
    sources: [
      {width: 96, url: '/out/2-ete/96.mp4'},
      {width: 160, url: '/out/2-ete/160.mp4'},
    ],
    posters: [0, 2, 4].map((time) => ({time, url: `/out/2-ete/poster-${time}.webp`})),
    audio: '/out/2-ete/audio.m4a',
    width: 160,
    height: 200,
  })
  assert.equal(mute.audio, null)
  assert.deepEqual(mute.posters.map(({time}) => time), [0])
  assert.deepEqual((await readdir(join(folder, 'out'))).sort(), ['10-mute', '2-ete', 'clips.json'])

  const video = await ffprobe('out/2-ete/160.mp4', '-show_streams', '-show_format')
  assert.deepEqual(video.streams.map(({codec_name, color_space}) => [codec_name, color_space]), [['h264', 'bt709']])
  assert.ok(!JSON.stringify(video.format.tags).includes('48.85'), 'the position is gone')
  const {packets} = await ffprobe('out/2-ete/160.mp4', '-show_entries', 'packet=pts_time,flags')
  const keys = packets.filter(({flags}) => flags.startsWith('K')).map(({pts_time}) => Number(pts_time))
  for (const time of [0, 2, 4]) assert.ok(keys.includes(time), `a key frame at ${time} s`)
  // The source's sound is 2 s short: it is padded to the sample.
  const sound = await ffprobe('out/2-ete/audio.m4a', '-show_streams')
  assert.ok(Math.abs(Number(sound.streams[0].duration) - duration) < 0.001)
})

test('a still has the colours of its video', {skip}, async () => {
  const average = async (file, ...seek) => {
    const args = ['-v', 'error', ...seek, '-i', join(folder, file), '-frames:v', '1']
    const {stdout} = await exec('ffmpeg', [...args, '-vf', 'format=gbrp,format=rgb24', '-f', 'rawvideo', '-'], {
      encoding: 'buffer',
    })
    return stdout
  }
  const [still, frame] = await Promise.all([
    average('out/2-ete/poster-2.webp'),
    average('out/2-ete/96.mp4', '-ss', '2'),
  ])
  assert.equal(still.length, frame.length)
  let difference = 0
  for (let n = 0; n < still.length; n++) difference += still[n] - frame[n]
  assert.ok(Math.abs(difference / still.length) < 2, `${difference / still.length} levels apart`)
})

test('works without ffmpeg on the computer, with the npm package', {skip}, async () => {
  const args = ['encode', 'in/2 Été.mp4', '--widths', '96', '--posters', '0']
  const none = {PATH: folder}
  const [system, npm, found, missing] = await Promise.all([
    praxi(...args, '--out', 'system', '--ffmpeg', 'system'),
    praxiWith(none, ...args, '--out', 'npm', '--ffmpeg', 'npm'),
    praxiWith(none, ...args, '--out', 'found'),
    praxiWith(none, ...args, '--out', 'missing', '--ffmpeg', 'system'),
  ])
  assert.deepEqual([system.code, npm.code, found.code, missing.code], [0, 0, 0, 1], npm.output)
  assert.match(missing.output, /No ffmpeg found\. To use --ffmpeg system/)
  const [a, b] = await Promise.all([clips('system/clips.json'), clips('npm/clips.json')])
  assert.deepEqual(JSON.parse(JSON.stringify(b).replaceAll('/npm/', '/system/')), a)
})

test('keeps the frame rate and the loudness of the source, without stills, when asked', {skip}, async () => {
  const own = ['--fps', 'source', '--posters', 'none', '--keyframes', '1', '--no-loudness']
  const {code, output} = await praxi('encode', 'in/2 Été.mp4', '--out', 'own', '--widths', '96', ...own)
  assert.equal(code, 0, output)
  const [clip] = await clips('own/clips.json')
  assert.deepEqual(clip.posters, [])
  const video = await ffprobe('own/2-ete/96.mp4', '-show_streams', '-show_entries', 'packet=pts_time,flags')
  assert.equal(video.streams[0].avg_frame_rate, '25/1')
  const keys = video.packets.filter(({flags}) => flags.startsWith('K')).map(({pts_time}) => Number(pts_time))
  for (const time of [0, 1, 2, 3, 4]) assert.ok(keys.includes(time), `a key frame at ${time} s`)
  const loudness = async (file) => {
    const {stderr} = await exec('ffmpeg', ['-i', join(folder, file), '-vn', '-af', 'ebur128', '-f', 'null', '-'])
    return Number(/Integrated loudness:\s+I:\s+(\S+) LUFS/.exec(stderr)[1])
  }
  const [before, after] = await Promise.all([loudness('in/2 Été.mp4'), loudness('own/2-ete/audio.m4a')])
  assert.ok(Math.abs(before - after) < 1, `${before} LUFS, then ${after} LUFS`)
})

test('keeps every video under the size asked, up to the width of the source', {skip}, async () => {
  const {code, output} = await praxi('encode', 'in/2 Été.mp4', '--out', 'small', '--widths', '96,200,300,source', '--max-size', '0.1')
  assert.equal(code, 0, output)
  const [clip] = await clips('small/clips.json')
  assert.deepEqual(clip.sources.map(({width}) => width), [96, 200, 300, 480])
  for (const {width} of clip.sources) {
    const {size} = await stat(join(folder, `small/2-ete/${width}.mp4`))
    assert.ok(size <= 1e5, `${width}: ${size} bytes`)
  }
})

test('a later run adds to the list, and replaces a clip done again', {skip}, async () => {
  const args = ['--out', 'out', '--widths', '64', '--base', 'https://cdn.test']
  const {code} = await praxi('encode', 'in/10 mute.mp4', ...args)
  assert.equal(code, 0)
  const list = await clips()
  assert.deepEqual(list.map(({id}) => id), ['2-ete', '10-mute'])
  assert.equal(list[1].sources[0].url, 'https://cdn.test/10-mute/64.mp4')
})

test('never writes over a clips.json it did not make', {skip}, async () => {
  await exec('mkdir', [join(folder, 'other')])
  await writeFile(join(folder, 'other/clips.json'), '{"mine": true}')
  const {code, output} = await praxi('encode', 'in/10 mute.mp4', '--out', 'other')
  assert.equal(code, 1)
  assert.match(output, /not a list of clips/)
  assert.equal(await readFile(join(folder, 'other/clips.json'), 'utf8'), '{"mine": true}')
})
