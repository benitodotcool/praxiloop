/// <reference types="node" />
import {spawn} from 'node:child_process'
import type {ChildProcess} from 'node:child_process'
import {existsSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'

import {UsageError} from './options.ts'
import type {Origin} from './options.ts'
import type {Probe, StillFormat} from './recipe.ts'

const running = new Set<ChildProcess>()
process.once('exit', () => {
  for (const child of running) child.kill()
})

/** Runs a program and returns what it prints. Fails with the end of its error output. */
export function run(program: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {stdio: ['ignore', 'pipe', 'pipe']})
    running.add(child)
    let output = ''
    let errors = ''
    child.stdout.on('data', (data) => (output += data))
    child.stderr.on('data', (data) => (errors = (errors + data).slice(-4000)))
    child.on('error', reject)
    child.on('close', (code) => {
      running.delete(child)
      if (code === 0) resolve(output)
      else reject(new Error(errors.trim().split('\n').slice(-3).join('\n') || `${program} stopped (${code})`))
    })
  })
}

interface Programs {
  ffmpeg: string
  ffprobe: string
}

export interface Tools extends Programs {
  still: StillFormat
  toneMap: boolean
}

export const ffmpeg = (tools: Programs, args: string[]) =>
  run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args])

const PACKAGE = 'ffmpeg-ffprobe-static'

/** The ffmpeg and ffprobe installed on this computer, or null. */
async function systemPrograms(): Promise<Programs | null> {
  const programs = {ffmpeg: 'ffmpeg', ffprobe: 'ffprobe'}
  try {
    await Promise.all([run(programs.ffmpeg, ['-version']), run(programs.ffprobe, ['-version'])])
    return programs
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** The ones of the npm package, looked for next to praxi, then in the project. Null when it is not installed. */
function packagePrograms(): Programs | null {
  for (const from of [import.meta.url, join(process.cwd(), 'package.json')]) {
    const require = createRequire(from)
    try {
      require.resolve(PACKAGE)
    } catch {
      continue
    }
    const {ffmpegPath, ffprobePath} = require(PACKAGE) as {ffmpegPath: string | null; ffprobePath: string | null}
    if (!ffmpegPath || !ffprobePath) throw new UsageError(`${PACKAGE} has no ffmpeg for this computer`)
    // pnpm, and npm when told to, skip the install script that downloads them.
    if (!existsSync(ffmpegPath) || !existsSync(ffprobePath))
      throw new UsageError(
        `${PACKAGE} is installed, but its download did not run.\n` +
          `Allow its install script (pnpm approve-builds), or run: node "${join(ffmpegPath, '../install.js')}"`,
      )
    return {ffmpeg: ffmpegPath, ffprobe: ffprobePath}
  }
  return null
}

const INSTALL = {
  system: 'install it on this computer: brew install ffmpeg on a Mac, https://ffmpeg.org elsewhere',
  npm: `add it to the project: npm install --save-dev ${PACKAGE}`,
}

async function findPrograms(origin: Origin | null): Promise<Programs> {
  const found =
    origin === 'npm' ? packagePrograms()
    : origin === 'system' ? await systemPrograms()
    : ((await systemPrograms()) ?? packagePrograms())
  if (found) return found
  if (origin) throw new UsageError(`No ffmpeg found. To use --ffmpeg ${origin}, ${INSTALL[origin]}`)
  throw new UsageError(`No ffmpeg found. Two ways to get one:\n- ${INSTALL.system}\n- ${INSTALL.npm}`)
}

/** Finds ffmpeg and what it can do: builds differ, and some leave WebP or tone mapping out. */
export async function findTools(origin: Origin | null): Promise<Tools> {
  const programs = await findPrograms(origin)
  const [encoders, filters] = await Promise.all([
    run(programs.ffmpeg, ['-hide_banner', '-encoders']),
    run(programs.ffmpeg, ['-hide_banner', '-filters']),
  ])
  if (!/\blibx264\b/.test(encoders)) throw new Error('This ffmpeg cannot encode H.264: it needs libx264')
  const cwebp = () => run('cwebp', ['-version']).then(() => true, () => false)
  return {
    ...programs,
    still: /\blibwebp\b/.test(encoders) ? 'webp' : (await cwebp()) ? 'cwebp' : 'jpg',
    toneMap: /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters),
  }
}

interface ProbeStream {
  codec_type?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  avg_frame_rate?: string
  color_transfer?: string
  color_space?: string
  duration?: string
  disposition?: {attached_pic?: number}
  side_data_list?: {rotation?: number}[]
}

/** Reads ffprobe's JSON. */
export function readProbe(json: string): Probe {
  const {streams = [], format = {}} = JSON.parse(json) as {
    streams?: ProbeStream[]
    format?: {duration?: string}
  }
  const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
  if (!video?.width || !video.height) throw new Error('There is no video in this file')
  const duration = Number(video.duration ?? format.duration)
  if (!(duration > 0)) throw new Error('The length of this video is unknown')
  const [frames = 0, seconds = 1] = (video.avg_frame_rate ?? '').split('/').map(Number)
  const fps = frames / seconds
  const [x = 1, y = 1] = (video.sample_aspect_ratio ?? '1:1').split(':').map((part) => Number(part) || 1)
  const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0
  const stored = {width: Math.round((video.width * x) / y), height: video.height}
  const turned = Math.abs(rotation) % 180 === 90
  return {
    width: turned ? stored.height : stored.width,
    height: turned ? stored.width : stored.height,
    squarePixels: x === y,
    duration,
    fps: fps > 0 && fps <= 120 ? fps : 30,
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
    hdr: video.color_transfer === 'arib-std-b67' || video.color_transfer === 'smpte2084',
    bt601: video.color_space === 'smpte170m' || video.color_space === 'bt470bg',
  }
}

export const probe = async (tools: Programs, file: string) =>
  readProbe(await run(tools.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]))

const PEAK = 'lavfi.astats.Overall.Peak_level'

/** Whether a sound is pure silence, on which loudnorm fails: a clip filmed or exported muted often has such a track. */
export async function isSilent(tools: Programs, file: string) {
  const filter = `astats=metadata=1,ametadata=print:key=${PEAK}:file=-`
  const output = await ffmpeg(tools, ['-i', file, '-map', '0:a:0', '-af', filter, '-f', 'null', '-'])
  const last = output.trim().split('\n').at(-1)?.split('=')[1]
  return last === undefined || last === '-inf' || Number(last) < -80
}
