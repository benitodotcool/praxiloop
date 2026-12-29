/// <reference types="node" />
import {rmSync} from 'node:fs'
import {mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises'
import {basename, extname, join} from 'node:path'

import type {Clip} from '../types.ts'
import {ffmpeg, findTools, isSilent, probe, run} from './ffmpeg.ts'
import type {Tools} from './ffmpeg.ts'
import {UsageError} from './options.ts'
import type {Command} from './options.ts'
import {audioArgs, cropOf, posterTimes, renditionsOf, stillArgs, uniqueIds, videoArgs} from './recipe.ts'
import type {Settings} from './recipe.ts'

const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|mts)$/i

/** The videos of the inputs: files as given, folders in name order. */
async function findVideos(inputs: string[]): Promise<string[]> {
  const videos: string[] = []
  for (const input of inputs) {
    const info = await stat(input).catch(() => null)
    if (!info) throw new UsageError(`"${input}" does not exist`)
    if (!info.isDirectory()) {
      videos.push(input)
      continue
    }
    const names = (await readdir(input)).filter((name) => VIDEO.test(name) && !name.startsWith('.'))
    names.sort((a, b) => a.localeCompare(b, 'en', {numeric: true}))
    videos.push(...names.map((name) => join(input, name)))
  }
  if (!videos.length) throw new UsageError('There is no video in there')
  return videos
}

/** Encodes one video into `folder`. The URLs of the clip are the names of the files in it. */
async function encodeVideo(
  source: string,
  folder: string,
  {id, settings, tools, warn}: {id: string; settings: Settings; tools: Tools; warn: (message: string) => void},
): Promise<Clip> {
  const info = await probe(tools, source)
  const crop = cropOf(info, settings.ratio)
  const sizes = renditionsOf(crop, settings.widths)
  const fps = settings.fps ?? info.fps
  const times = posterTimes(settings.posters, info.duration, fps)
  if (info.hdr && !tools.toneMap) warn('HDR, and this ffmpeg has no zscale filter: its colours may look flat')

  const sources: Clip['sources'] = []
  for (const size of sizes) {
    const url = `${size.width}.mp4`
    const options = {
      ...{probe: info, settings, crop, size, times},
      widest: size === sizes.at(-1),
      toneMap: info.hdr && tools.toneMap,
    }
    await ffmpeg(tools, videoArgs(source, join(folder, url), options))
    sources.push({width: size.width, url})
  }

  const widest = sizes.at(-1)!
  const encoded = await probe(tools, join(folder, `${widest.width}.mp4`))
  // Taken from a rendition, not from the source, so a still and the first frame of its video are the same.
  const still = sizes.at(-2) ?? widest
  const posters: NonNullable<Clip['posters']> = []
  for (const time of posterTimes(times, encoded.duration, fps)) {
    const name = `poster-${time}`
    const url = `${name}.${tools.still === 'jpg' ? 'jpg' : 'webp'}`
    const target = join(folder, tools.still === 'cwebp' ? `${name}.png` : url)
    await ffmpeg(tools, stillArgs(join(folder, `${still.width}.mp4`), target, time, tools.still))
    if (tools.still === 'cwebp') {
      await run('cwebp', ['-quiet', '-m', '6', '-q', '62', target, '-o', join(folder, url)])
      await rm(target)
    }
    posters.push({time, url})
  }

  let audio: string | null = null
  if (settings.audio && info.hasAudio && !(await isSilent(tools, source))) {
    audio = 'audio.m4a'
    await ffmpeg(tools, audioArgs(source, join(folder, audio), encoded.duration, settings.loudness))
  }
  return {id, sources, posters, audio, duration: encoded.duration, width: widest.width, height: widest.height}
}

const withBase = (clip: Clip, base: string): Clip => ({
  ...clip,
  sources: clip.sources.map((source) => ({...source, url: `${base}/${source.url}`})),
  posters: clip.posters?.map((poster) => ({...poster, url: `${base}/${poster.url}`})) ?? [],
  audio: clip.audio ? `${base}/${clip.audio}` : null,
})

/** The clips already listed, so a later run adds to them. */
async function readClips(file: string): Promise<Clip[]> {
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return []
  try {
    const clips: unknown = JSON.parse(text)
    if (Array.isArray(clips)) return clips as Clip[]
  } catch {}
  throw new UsageError(`${file} is not a list of clips: move it, or choose another --out`)
}

/** Runs the command. Resolves to the number of videos that failed; the others are done. */
export async function encode({inputs, out, base, jobs, origin, settings}: Command, log: (line: string) => void) {
  const videos = await findVideos(inputs)
  const tools = await findTools(origin)
  const list = join(out, 'clips.json')
  const known = await readClips(list)
  const ids = uniqueIds(videos.map((video) => basename(video, extname(video))))
  await mkdir(out, {recursive: true})

  const made = new Map<string, Clip>()
  let failed = 0
  // Ctrl+C included: an interrupted run leaves nothing behind.
  const unfinished = new Set<string>()
  const clean = () => {
    for (const folder of unfinished) rmSync(folder, {recursive: true, force: true})
  }
  process.once('exit', clean)
  const queue = videos.map((video, n) => ({video, id: ids[n]!}))
  const work = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const {video, id} = job
      const started = performance.now()
      const folder = await mkdtemp(join(out, '.encoding-'))
      unfinished.add(folder)
      try {
        const warn = (message: string) => log(`! ${basename(video)}: ${message}`)
        const clip = await encodeVideo(video, folder, {id, settings, tools, warn})
        // Moved once complete: a failure never leaves half a clip in place of a good one.
        await mkdir(join(out, id), {recursive: true})
        for (const name of await readdir(folder)) await rename(join(folder, name), join(out, id, name))
        made.set(id, withBase(clip, `${base}/${id}`))
        log(`✓ ${basename(video)} -> ${join(out, id)} (${((performance.now() - started) / 1000).toFixed(1)} s)`)
      } catch (error) {
        failed++
        log(`✗ ${basename(video)}: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        await rm(folder, {recursive: true, force: true})
        unfinished.delete(folder)
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(jobs, videos.length)}, work))
  process.off('exit', clean)

  const kept = known.map((clip) => made.get(clip.id) ?? clip)
  const added = ids.flatMap((id) => (known.some((clip) => clip.id === id) ? [] : (made.get(id) ?? [])))
  if (made.size) {
    await writeFile(list, `${JSON.stringify([...kept, ...added], null, 2)}\n`)
    log(`${made.size} of ${videos.length} encoded, listed in ${list}`)
  }
  return failed
}
