/// <reference types="node" />
import {availableParallelism} from 'node:os'
import {parseArgs} from 'node:util'

import {QUALITY} from './recipe.ts'
import type {Settings} from './recipe.ts'

export const HELP = `praxi encode <videos or folders...> [options]

Makes the files praxi plays: silent MP4s, stills, the sound, and a clips.json that lists them.
Needs ffmpeg: the one of this computer, or the one of the npm package ffmpeg-ffprobe-static.

  --out <folder>       Where the files go                         (default: clips)
  --base <url>         Put before every URL of clips.json         (default: /<out>)
  --widths <list>      Widths of the video, as many as you want.
                       source is the one of the video             (default: 360,540,720)
  --quality <level>    low, medium, high, or a CRF from 0 to 51   (default: medium)
  --max-size <MB>      The most each video file may weigh         (default: no limit)
  --ratio <w:h>        Crops around the centre, such as 4:5       (default: no crop)
  --posters <list>     Seconds of the stills, or none             (default: 0,2,4)
  --fps <number>       Frames per second, or source               (default: 30)
  --keyframes <number> Seconds between two key frames             (default: 2)
  --audio-bitrate <n>  Kilobits per second of the sound           (default: 160)
  --no-audio           Leaves the sound out
  --no-loudness        Keeps the loudness of the source
  --jobs <number>      Videos encoded at once                     (default: half the processors)
  --ffmpeg <which>     system: the one of this computer. npm: the one of the package
                                                                  (default: system, then npm)
  --help
`

/** A mistake in the command, to show without a stack. */
export class UsageError extends Error {}

/** Where ffmpeg comes from: installed on the computer, or the npm package. */
export type Origin = 'system' | 'npm'

export interface Command {
  inputs: string[]
  out: string
  base: string
  jobs: number
  /** Null: the first one found, the computer's first. */
  origin: Origin | null
  settings: Settings
}

function numbers(name: string, value: string, valid: (n: number) => boolean) {
  const list = value.split(',').map((part) => (part.trim() ? Number(part) : NaN))
  if (!list.every((n) => Number.isFinite(n) && valid(n))) throw new UsageError(`--${name}: cannot read "${value}"`)
  return list
}

function number(name: string, value: string, valid: (n: number) => boolean) {
  const [first, ...rest] = numbers(name, value, valid)
  if (first === undefined || rest.length) throw new UsageError(`--${name}: one number expected`)
  return first
}

function ratioOf(value: string) {
  const [, w, h] = /^(\d+(?:\.\d+)?)[:/](\d+(?:\.\d+)?)$/.exec(value) ?? []
  const ratio = Number(w) / Number(h)
  if (!Number.isFinite(ratio) || ratio <= 0) throw new UsageError(`--ratio: "${value}" is not like 4:5`)
  return ratio
}

function originOf(value: string): Origin {
  if (value !== 'system' && value !== 'npm') throw new UsageError(`--ffmpeg: "${value}" is neither system nor npm`)
  return value
}

function widthsOf(value: string) {
  const parts = value.split(',').map((part) => (part.trim() === 'source' ? 'Infinity' : part))
  return parts.map((part) =>
    part === 'Infinity' ? Infinity : number('widths', part, (n) => isWhole(n) && n >= 16),
  )
}

function qualityOf(value: string) {
  if (Object.hasOwn(QUALITY, value)) return QUALITY[value as keyof typeof QUALITY]
  return number('quality', value, (n) => n >= 0 && n <= 51)
}

const isWhole = (n: number) => Number.isInteger(n) && n > 0

/** Reads the arguments. Returns null when the help is asked for. */
export function readCommand(argv: string[]): Command | null {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'out': {type: 'string', default: 'clips'},
        'base': {type: 'string'},
        'widths': {type: 'string', default: '360,540,720'},
        'quality': {type: 'string', default: 'medium'},
        'max-size': {type: 'string'},
        'audio-bitrate': {type: 'string', default: '160'},
        'ratio': {type: 'string'},
        'posters': {type: 'string', default: '0,2,4'},
        'fps': {type: 'string', default: '30'},
        'keyframes': {type: 'string', default: '2'},
        'no-loudness': {type: 'boolean', default: false},
        'no-audio': {type: 'boolean', default: false},
        'jobs': {type: 'string'},
        'ffmpeg': {type: 'string'},
        'help': {type: 'boolean', short: 'h', default: false},
      },
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
  const {values, positionals} = parsed
  const [command, ...inputs] = positionals
  if (values.help || !command) return null
  if (command !== 'encode') throw new UsageError(`Unknown command "${command}"`)
  if (!inputs.length) throw new UsageError('Which videos? Give files or folders')
  const {out} = values
  return {
    inputs,
    out,
    base: (values.base ?? `/${out.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? ''}`).replace(/\/+$/, ''),
    jobs: values.jobs ? number('jobs', values.jobs, isWhole) : Math.max(1, Math.floor(availableParallelism() / 2)),
    origin: values.ffmpeg === undefined ? null : originOf(values.ffmpeg),
    settings: {
      widths: widthsOf(values.widths),
      quality: qualityOf(values.quality),
      maxSize: values['max-size'] ? number('max-size', values['max-size'], (n) => n > 0) * 1e6 : null,
      audioBitrate: number('audio-bitrate', values['audio-bitrate'], (n) => n >= 8 && n <= 512),
      ratio: values.ratio ? ratioOf(values.ratio) : null,
      fps: values.fps === 'source' ? null : number('fps', values.fps, (n) => n > 0 && n <= 120),
      posters: values.posters === 'none' ? [] : numbers('posters', values.posters, (n) => n >= 0),
      keyframes: number('keyframes', values.keyframes, (n) => n > 0),
      audio: !values['no-audio'],
      loudness: !values['no-loudness'],
    },
  }
}
