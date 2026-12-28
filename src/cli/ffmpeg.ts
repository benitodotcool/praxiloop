/// <reference types="node" />
import {spawn} from 'node:child_process'
import type {ChildProcess} from 'node:child_process'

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

export const ffmpeg = (args: string[]) =>
  run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args])

export interface Tools {
  still: StillFormat
  toneMap: boolean
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

/** What the ffmpeg of this computer can do: builds differ, and some leave WebP or tone mapping out. */
export async function findTools(): Promise<Tools> {
  try {
    const [encoders, filters] = await Promise.all([
      run('ffmpeg', ['-hide_banner', '-encoders']),
      run('ffmpeg', ['-hide_banner', '-filters']),
      run('ffprobe', ['-version']),
    ])
    if (!/\blibx264\b/.test(encoders)) throw new Error('This ffmpeg cannot encode H.264: it needs libx264')
    const cwebp = () => run('cwebp', ['-version']).then(() => true, () => false)
    return {
      still: /\blibwebp\b/.test(encoders) ? 'webp' : (await cwebp()) ? 'cwebp' : 'jpg',
      toneMap: /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters),
    }
  } catch (error) {
    if (missing(error))
      throw new Error('ffmpeg is not installed. On a Mac: brew install ffmpeg. Elsewhere: https://ffmpeg.org')
    throw error
  }
}

interface ProbeStream {
  codec_type?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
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
  const [x = 1, y = 1] = (video.sample_aspect_ratio ?? '1:1').split(':').map((part) => Number(part) || 1)
  const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0
  const stored = {width: Math.round((video.width * x) / y), height: video.height}
  const turned = Math.abs(rotation) % 180 === 90
  return {
    width: turned ? stored.height : stored.width,
    height: turned ? stored.width : stored.height,
    squarePixels: x === y,
    duration,
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
    hdr: video.color_transfer === 'arib-std-b67' || video.color_transfer === 'smpte2084',
    bt601: video.color_space === 'smpte170m' || video.color_space === 'bt470bg',
  }
}

export const probe = async (file: string) =>
  readProbe(await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]))

const PEAK = 'lavfi.astats.Overall.Peak_level'

/** Whether a sound is pure silence, on which loudnorm fails: a clip filmed or exported muted often has such a track. */
export async function isSilent(file: string) {
  const filter = `astats=metadata=1,ametadata=print:key=${PEAK}:file=-`
  const output = await ffmpeg(['-i', file, '-map', '0:a:0', '-af', filter, '-f', 'null', '-'])
  const last = output.trim().split('\n').at(-1)?.split('=')[1]
  return last === undefined || last === '-inf' || Number(last) < -80
}
