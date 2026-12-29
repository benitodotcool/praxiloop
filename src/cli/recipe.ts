/** The rules of an encode, as pure functions: sizes, bitrates and the arguments of ffmpeg. */

export interface Settings {
  /** Infinity is the width of the source. */
  widths: number[]
  /** CRF of the renditions: the lower, the finer. The widest gets 3 less, as it is seen large. */
  quality: number
  /** Bytes a rendition may weigh, or null. */
  maxSize: number | null
  /** Kilobits per second of the sound. */
  audioBitrate: number
  /** Width over height of the centred crop, or null to keep the whole picture. */
  ratio: number | null
  /** Null: the rate of the source. */
  fps: number | null
  /** Seconds of the stills, or none. A key frame is forced on each, so a tile starts on the still it shows. */
  posters: number[]
  /** Seconds between two key frames: closer ones make seeks quicker and files heavier. */
  keyframes: number
  audio: boolean
  /** Brings every sound to one loudness. */
  loudness: boolean
}

/** What ffprobe says of a source. */
export interface Probe {
  /** As displayed: rotated, with square pixels. */
  width: number
  height: number
  squarePixels: boolean
  duration: number
  fps: number
  hasAudio: boolean
  hdr: boolean
  /** Standard definition colours, to convert to the HD ones every rendition is tagged with. */
  bt601: boolean
}

export interface Size {
  width: number
  height: number
}

const SAMPLE_RATE = 48_000
/** Bits per second and per pixel of the picture: about 600 kb/s at 360x450, 2.4 Mb/s at 720x900. */
const BITS_PER_PIXEL = 3.7
export const QUALITY = {low: 31, medium: 27, high: 23}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)
const evenFloor = (value: number) => Math.max(2, Math.floor(value / 2) * 2)

/** The centred part of the picture that has the asked ratio. */
export function cropOf({width, height}: Size, ratio: number | null): Size {
  if (!ratio) return {width: evenFloor(width), height: evenFloor(height)}
  return width / height > ratio
    ? {width: evenFloor(height * ratio), height: evenFloor(height)}
    : {width: evenFloor(width), height: evenFloor(width / ratio)}
}

/** The size of each rendition, narrowest first. A source is never scaled up. */
export function renditionsOf(crop: Size, widths: number[]): Size[] {
  const unique = new Set(widths.map((width) => even(Math.min(width, crop.width))))
  return [...unique]
    .sort((a, b) => a - b)
    .map((width) => ({width, height: even((width * crop.height) / crop.width)}))
}

/** The highest rate of a rendition: it follows the size and the quality, and keeps the file under `maxSize`. */
export function bitrateOf(
  {width, height}: Size,
  {quality, maxSize}: Pick<Settings, 'quality' | 'maxSize'>,
  duration: number,
): string {
  // Six CRF points halve or double the weight.
  const bits = width * height * BITS_PER_PIXEL * 2 ** ((QUALITY.medium - quality) / 6)
  const usual = Math.max(1, Math.round(bits / 100_000)) * 100
  // One second more for the buffer the encoder may fill, and 3 % for the container.
  const most = maxSize ? Math.floor((maxSize * 8 * 0.97) / (duration + 1) / 1000) : Infinity
  return `${Math.max(1, Math.min(usual, most))}k`
}

/** The poster times that exist in the clip: always one, unless none is asked for. */
export function posterTimes(times: number[], duration: number, fps: number): number[] {
  if (!times.length) return []
  const inside = [...new Set(times)].filter((time) => time <= duration - 1 / fps).sort((a, b) => a - b)
  return inside.length ? inside : [0]
}

const BT709 = 'colorspace=bt709:color_primaries=bt709:color_trc=bt709'
const TONE_MAP =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p'

export function videoArgs(
  source: string,
  target: string,
  {probe, settings, crop, size, widest, toneMap, times}: {
    probe: Probe
    settings: Settings
    crop: Size
    size: Size
    widest: boolean
    toneMap: boolean
    times: number[]
  },
): string[] {
  const fps = settings.fps ?? probe.fps
  const colours = probe.bt601 ? ':in_color_matrix=bt601:out_color_matrix=bt709' : ''
  const filters = [
    ...(probe.squarePixels ? [] : [`scale=${probe.width}:${probe.height}`, 'setsar=1']),
    `crop=${crop.width}:${crop.height}`,
    `fps=${fps}`,
    `scale=${size.width}:${size.height}:flags=lanczos${colours}`,
    ...(toneMap ? [TONE_MAP] : []),
    'format=yuv420p',
    `setparams=${BT709}`,
  ]
  const rate = bitrateOf(size, settings, probe.duration)
  return [
    ...['-i', source, '-map', '0:V:0', '-an', '-vf', filters.join(',')],
    // The source's metadata can hold the position of the phone.
    ...['-map_metadata', '-1', '-map_chapters', '-1'],
    ...['-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high'],
    ...['-crf', String(Math.max(0, settings.quality - (widest ? 3 : 0))), '-maxrate', rate, '-bufsize', rate],
    ...['-g', String(Math.max(1, Math.round(fps * settings.keyframes)))],
    ...(times.length ? ['-force_key_frames', times.join(',')] : []),
    ...['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'],
    ...['-movflags', '+faststart', target],
  ]
}

export type StillFormat = 'webp' | 'cwebp' | 'jpg'

/**
 * A still of a rendition. The RGB frame is untagged on purpose: a colour tag would be applied a second time by the
 * image encoder, and leave the still brighter than the video.
 */
export function stillArgs(video: string, target: string, time: number, format: StillFormat): string[] {
  const untagged = 'setparams=color_trc=unknown:color_primaries=unknown:colorspace=unknown'
  const encoder = {
    webp: ['-c:v', 'libwebp', '-quality', '62', '-compression_level', '6'],
    cwebp: ['-c:v', 'png'],
    jpg: ['-c:v', 'mjpeg', '-q:v', '5'],
  }[format]
  const pixels = {webp: 'bgra', cwebp: 'rgb24', jpg: 'rgb24'}[format]
  const last = format === 'jpg' ? ',format=yuvj420p' : ''
  return [
    ...['-ss', String(time), '-i', video, '-frames:v', '1', '-update', '1'],
    ...['-vf', `format=${pixels},${untagged}${last}`, ...encoder, target],
  ]
}

/**
 * The sound, brought to one loudness if asked, and cut to the length of the video. The cut counts samples, not seconds:
 * loudnorm shifts its timestamps, so a cut by time comes out short.
 */
export function audioArgs(source: string, target: string, duration: number, settings: Settings): string[] {
  const samples = Math.round(duration * SAMPLE_RATE)
  const filters = [
    ...(settings.loudness ? ['loudnorm=I=-16:TP=-1.5:LRA=11'] : []),
    `aresample=${SAMPLE_RATE}`,
    'asetpts=N/SR/TB',
    'apad',
    `atrim=end_sample=${samples}`,
  ]
  return [
    ...['-i', source, '-map', '0:a:0', '-vn', '-af', filters.join(',')],
    ...['-map_metadata', '-1', '-map_chapters', '-1'],
    ...['-c:a', 'aac', '-b:a', `${settings.audioBitrate}k`, '-ac', '2', '-movflags', '+faststart', target],
  ]
}

/** A file name as an id safe in a URL. */
export function idOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || 'clip'
}

/** One id per name, in order: a second `beach` becomes `beach-2`. */
export function uniqueIds(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const id = idOf(name)
    let free = id
    for (let n = 2; taken.has(free); n++) free = `${id}-${n}`
    taken.add(free)
    return free
  })
}
