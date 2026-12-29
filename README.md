# praxi

**Split a video into light files, and play the right one.**

praxi splits each video into separate files: the picture in several widths, a few stills, and the sound. Its player then loads the one that fits the size on screen, the device and the connection, and changes it when more detail is worth it. It comes without interface, layout or host, so what you build with it is up to you: a single video, a gallery, a full-screen story, a WebGL canvas.

> **Status: in development.** Not on npm yet. The player, its Vue, Nuxt, React and HTML entries and the CLI below work. Playback, HD and sound have been tried on an iPhone; pause, seek and videos that play once have not yet.

- **Files**: plain MP4s, images and audio, on any host. Make them with [the CLI](#make-them-with-one-command), with [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi), or your own way.
- **Player**: no dependency and no design. Play, pause, seek, loop or not, sound on or off: you draw the buttons.
- **Rendering**: in an element of the page, or frame by frame on your own canvas.
- **Rules**: which file to pick, what comes first, how many play at once. Each has a default, and [each can be yours](#change-the-rules).

It suits short videos. Every file is downloaded whole and kept in memory, not streamed in chunks: for a film, use HLS.

## Quick start

```ts
import {createPlayer} from 'praxi'

const player = createPlayer()

const tile = player.add(
  {
    id: 'market',
    sources: [
      {width: 360, url: '/market-360.mp4'},
      {width: 720, url: '/market-720.mp4'},
    ],
    posters: [{time: 0, url: '/market.webp'}],
    audio: '/market.m4a',
  },
  {element: document.querySelector<HTMLElement>('.video')!},
)
```

A **clip** is one video and its files. A **tile** is a place where it shows: add as many as you want to one player, they share the downloads and the limits of the device.

Give the element a size. The player adds an `img` and a `video` that fill it, or uses the ones already there. By default a video plays silently and loops while it is on screen; [all of this can change](#play-pause-seek).

## With your framework

Same player, same options. The components render the still on the server, bring no style beyond filling their box, and pass classes and events to it. Give them a size.

### Nuxt

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['praxi/nuxt'],
  praxi: {maxPlaying: {coarse: 4}},
})
```

```vue
<script setup lang="ts">
const {sound, setSound, focus} = usePraxi()
</script>

<template>
  <PraxiVideo v-for="clip in clips" :key="clip.id" :clip="clip" class="tile" @click="focus(clip.id)" />
  <button @click="setSound(!sound)">{{ sound ? 'Mute' : 'Unmute' }}</button>
</template>
```

`PraxiVideo` and `usePraxi` are auto-imported. A config cannot carry a function to the browser, so `posterUrl`, `pickSource` and `distance` are files here: `posterUrl: '~/poster-url'`, with the function as its default export.

### Vue

```ts
import {createPraxi} from 'praxi/vue'

createApp(App).use(createPraxi({maxPlaying: {coarse: 4}})).mount('#app')
```

Then import `PraxiVideo` and `usePraxi` from `praxi/vue`, and use them as above.

### React and Next.js

```tsx
// app/layout.tsx
import {PraxiProvider} from 'praxi/react'

export default function Layout({children}: {children: React.ReactNode}) {
  return (
    <html>
      <body>
        <PraxiProvider maxPlaying={{coarse: 4}}>{children}</PraxiProvider>
      </body>
    </html>
  )
}
```

```tsx
'use client'
import {type Clip, usePraxi, PraxiVideo} from 'praxi/react'

export function Grid({clips}: {clips: Clip[]}) {
  const {sound, setSound, focus} = usePraxi()
  return (
    <>
      {clips.map((clip) => (
        <PraxiVideo key={clip.id} clip={clip} className="tile" onClick={() => focus(clip.id)} />
      ))}
      <button onClick={() => setSound(!sound)}>{sound ? 'Mute' : 'Unmute'}</button>
    </>
  )
}
```

`PraxiVideo` alone also works in a server component. To pass a function, such as `posterUrl`, wrap the provider in a client component of your own.

### HTML

```html
<script type="module" src="https://esm.sh/praxi/element"></script>

<praxi-video src-360="a-360.mp4" src-720="a-720.mp4" poster="a.webp" audio="a.m4a"></praxi-video>
```

`poster-2="…"` adds a still at 2 seconds, and `start-at="2"` starts there. `once` plays without looping, `paused` waits for `element.tile.play()`, and the element sends an `end` event. Attributes are read when the element enters the page; to change its clip later, set `element.clip`. From a script, `getPlayer()` gives the player of the page: `getPlayer().focus(element.tile)`.

### Sanity

```ts
import {CLIP, sanityPoster} from 'praxi/sanity'

const QUERY = defineQuery(`*[_type == 'series'][0]{'clips': medias[].video{${CLIP}}}`)

createPlayer({posterUrl: sanityPoster})
```

For the fields of [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi). `CLIP` is a plain string: your site does not install the plugin.

### Components

| | Vue, Nuxt | React |
| --- | --- | --- |
| Props of `PraxiVideo` | `clip`, `startAt`, `loop`, `paused`, `alt`, `as` | `clip`, `startAt`, `loop`, `paused`, `alt`, and those of a `div` |
| When a video that does not loop ends | `@end` | `onEnd` |
| `usePraxi()` | `player`, `state`, `sound`, `setSound`, `focus`, `tile`, `preload` | `getPlayer`, `sound`, `setSound`, `focus`, `tile`, `preload` |
| The player's state | `state.value.ready` | `usePraxiState((state) => state.ready)` |

`focus` takes the id of a clip, or `null`, and the options of [`player.focus`](#put-one-first). `tile` takes one too, and gives its [tile](#tile).

## Your files

| Field | What to give |
| --- | --- |
| `sources` | The same video in several widths, **without sound**. The widest is kept for the [focused](#put-one-first) tile, unless your rules say otherwise. One source works too, without HD. |
| `posters` | Stills taken from the video. Optional. A tile can start at any of their `time`s; put a key frame there. |
| `audio` | The sound alone, **exactly as long as the video**. Optional. |

### Make them with one command

```sh
npx praxi encode ./videos --out public/clips --ratio 4:5
```

For each video of the folder, it writes three silent MP4s, the stills and the sound, then lists them all in `public/clips/clips.json`, ready for `player.add`.

```
public/clips/
  clips.json
  market/
    360.mp4  540.mp4  720.mp4
    poster-0.webp  poster-2.webp  poster-4.webp
    audio.m4a
```

#### With or without ffmpeg installed

The encoding is done by [ffmpeg](https://ffmpeg.org). There are two ways to have it:

| | `--ffmpeg system` | `--ffmpeg npm` |
| --- | --- | --- |
| What it uses | The ffmpeg installed on your computer | The one of the npm package [ffmpeg-ffprobe-static](https://github.com/descriptinc/ffmpeg-ffprobe-static) |
| To set up | `brew install ffmpeg` on a Mac, [ffmpeg.org](https://ffmpeg.org) elsewhere | `npm install --save-dev ffmpeg-ffprobe-static` |
| Good for | One install for all your projects | Nothing to install by hand, the same version for the whole team and CI |
| Watch out for | Builds differ: some leave out WebP or HDR conversion | 90 to 260 MB in `node_modules`, depending on the system |

Both follow the same recipe, at the same quality. Without the option, the command takes the one of your computer, then the one of the package.

The package is optional: installing praxi never downloads it. It gets ffmpeg from GitHub in an install script, which pnpm blocks until you run `pnpm approve-builds`. It has its own licence (GPL); praxi runs it as a separate program and does not include it.

#### Options

| Option | Default | |
| --- | --- | --- |
| `--out` | `clips` | Where the files go. A later run adds to the list, and replaces a clip done again |
| `--base` | `/` and the name of `--out` | Put before every URL of `clips.json`: your CDN, for instance |
| `--widths` | `360,540,720` | Widths of the video. A small source is never scaled up |
| `--ratio` | no crop | Crops around the centre, such as `4:5` |
| `--posters` | `0,2,4` | Seconds of the stills, or `none`. Each gets a key frame |
| `--fps` | `30` | Frames per second, or `source` to keep those of the video |
| `--keyframes` | `2` | Seconds between two key frames. Closer ones make seeks quicker and files heavier |
| `--ffmpeg` | `system`, then `npm` | Which ffmpeg to use, see above |
| `--no-audio` | | Leaves the sound out |
| `--no-loudness` | | Keeps the loudness of the source |
| `--jobs` | half the processors | Videos encoded at once |

Sound is brought to one loudness, unless told not to. Metadata is removed, the position of the phone included. HDR is converted to standard colours when ffmpeg has the `zscale` filter, as the npm package does. Without WebP, stills are made by `cwebp` if you have it, or as JPEG.

### Serve them

Files are read with `fetch`, so another domain must send CORS headers. H.264 in MP4 plays everywhere. [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi) makes all of these from one video dropped in Sanity Studio.

## Guide

### Play, pause, seek

```ts
const tile = player.add(clip, {element, loop: false, paused: true})

playButton.onclick = () => (tile.paused ? tile.play() : tile.pause())
slider.oninput = () => (tile.currentTime = slider.valueAsNumber)
tile.on('end', showReplay)
```

`play` lets the video run whenever it is on screen and within the [limits](#createplayeroptions). Without a loop it stops on its last frame, `paused` is true again, and `play` starts it over. One that leaves the screen half way goes on from there when it returns. For a playlist, call `tile.load(nextClip)` on `end`.

### Put one first

```ts
player.focus(tile, {fade: 700, solo: true})
player.focus(null, {fade: 400})
```

The focused tile gets the widest file and the sound, and plays whatever the limit. `hd: false` or `sound: false` leaves one out. `fade` is the length of your own animation: the sound crosses over it and HD waits for its end. `solo` pauses the other tiles once it is over.

### Turn the sound on

```ts
button.onclick = async () => {
  const on = await player.setSound(!player.state.sound)
  button.textContent = on ? 'Mute' : 'Unmute'
}
```

Only the focused tile is heard. Call `setSound` inside a click: browsers refuse it elsewhere, and it then resolves to `false`.

### Load what comes next

```ts
player.preload(nextSeries)               // stills and videos
player.preload([previous, following], {hd: true}) // plus HD and sound, for the clips one step away
```

Each call replaces the last one.

### Change the rules

```ts
import {createPlayer, pickSource} from 'praxi'

createPlayer({
  // The smallest file while the connection is under 1 MB/s, the usual choice above.
  pickSource: (clip, context) =>
    pickSource(clip, {...context, saveData: context.saveData || (context.speed > 0 && context.speed < 1e6)}),
  // From the top of the page down, rather than from the centre of the screen out.
  distance: (box) => box.top,
  // Load two screens ahead.
  margin: '200%',
})
```

`context` holds `width` (CSS pixels of the tile), `pixelRatio`, `saveData`, `speed` (bytes per second, measured on the videos already loaded) and `hd`. A file is picked when it is about to load, and kept while it plays.

### Frame the picture

```css
.video {
  --praxi-fit: contain;
  --praxi-position: top;
}
```

They are the `object-fit` and `object-position` of the stills and videos the player adds.

### Scroll fast

```ts
player.moving = speed > 900
```

While it is true, videos hold their frame and none starts.

### Draw on a canvas

Without an element, say where the tile is and draw `tile.frame`:

```ts
const tile = player.add(clip, {width: 320})

function draw() {
  tile.place({visibility: 'visible', distance: 140}) // 'visible', 'near' or 'hidden'
  const frame = tile.frame
  // `ready` is false during a loop restart: keep the texture you have.
  if (frame?.ready) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame.source)
  requestAnimationFrame(draw)
}
```

`tile.load(otherClip)` reuses a tile for another clip, as an infinite grid does.

### Resize stills with a CDN

```ts
createPlayer({posterUrl: (url, width) => `${url}?w=${width}&fm=webp`})
```

## API

### `createPlayer(options?)`

One per page. Safe to call on a server: it touches the page from the first `add` on.

| Option | Default | |
| --- | --- | --- |
| `maxPlaying` | `{fine: 12, coarse: 6}` | Videos playing at once, nearest to the centre first |
| `maxDecoders` | `{fine: 24, coarse: 10}` | Video elements holding a source at once |
| `maxMemory` | `{fine: 150e6, coarse: 60e6}` | Bytes held before the player frees files nobody looks at and stops loading ahead |
| `adaptive` | `true` | Lowers `maxPlaying` while the page drops frames |
| `hd` | `true` | Keeps the widest source for the focused tile |
| `reducedMotion` | `'respect'` | Stills only for visitors who ask for less motion. `'ignore'` plays anyway |
| `pickSource` | the smallest that covers the tile, or the smallest of all under 2 Mb/s | `(clip, context) => source`. See [Change the rules](#change-the-rules) |
| `distance` | to the centre of the screen | `(box) => number`: the lowest comes first |
| `margin` | `'50%'` | How far around the screen tiles load ahead, as a CSS margin |
| `posterUrl` | none | `(url, width) => url` |

`fine` is a mouse, `coarse` a finger. A single number sets both.

### Player

| Member | |
| --- | --- |
| `add(clip, {element, startAt, width, loop, paused})` | Adds a tile |
| `focus(tile \| null, {fade, solo, hd, sound})` | Puts one tile first |
| `preload(clips, {video, hd})` | Loads clips no tile shows yet |
| `setSound(on)` | Resolves to whether the sound is on |
| `moving` | True while the page moves too fast to watch |
| `state` | `playing`, `loading`, `posters`, `ready`, `blocked`, `sound`, `bytes` |
| `on('change', listener)` | Called when `state` changes. Returns the function that stops it |
| `destroy()` | Stops everything and frees the memory |

`state.posters` is true once every still on screen is loaded, `state.ready` once every video that may play does: handy to time an intro. `state.blocked` is true when the browser refuses autoplay, as iOS does in Low Power Mode; the videos then start on the next tap.

### Tile

| Member | |
| --- | --- |
| `clip`, `frame` | What it shows now |
| `play()`, `pause()` | |
| `playing`, `paused` | Whether it runs right now, and whether it was told to hold |
| `currentTime`, `duration` | In seconds. Set `currentTime` to seek |
| `on('end', listener)` | Called when a video that does not loop ends. Returns the function that stops it |
| `place({visibility, distance, width})` | Only without an element |
| `load(clip, {startAt})` | Shows another clip |
| `remove()` | Frees the tile, and removes what the player added |

## How it works

See [docs/architecture.md](./docs/architecture.md): the modules, the download order, and the iOS behaviours the code works around.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
