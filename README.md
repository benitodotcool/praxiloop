# praxi

**Video on your site, without streaming.**

praxi splits a video into light files: the picture in as many sizes as you want, a few stills, and the sound. Its player shows a still at once, then loads the file that fits the screen and the connection, and switches to a finer one without a cut. It looks and behaves like any video player, and your files stay plain files, on any host.

> **Status: 0.x.** Names and options may still change from one minor version to the next, and the [changelog](https://github.com/brun-network/praxi/blob/main/CHANGELOG.md) says when. Tried on an iPhone, alone and on a real site; videos over 30 s have not been tried there yet.

- **You choose the files**: how many sizes, which ones, their quality, their weight. Make them with [the CLI](#make-them-with-one-command), with [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi), or your own way.
- **A standard player**: play, pause, seek, sound, full screen, loop or autoplay if you ask. Use its controls, restyle them, or [draw your own](#draw-your-own-controls).
- **Made for a whole page too**: many videos share one player, which loads and plays them in a sensible order.
- **Every rule can be yours**: which file to pick, what loads first, how much plays at once. See [Change the rules](#change-the-rules).
- **No dependency.**

### How it differs from streaming

A streaming service cuts a video into hundreds of segments of a few seconds, and changes quality from one to the next. praxi keeps one whole file per size, and changes file. That needs no service, no playlist and no special server, and suits videos from a few seconds to a few minutes. For films or live video, use HLS.

## Quick start

```sh
npm install @brun-network/praxi
```

```ts
import {createPlayer} from '@brun-network/praxi'

const player = createPlayer()

const tile = player.add(
  {
    id: 'market',
    sources: [
      {width: 360, url: '/market-360.mp4'},
      {width: 720, url: '/market-720.mp4'},
      {width: 1080, url: '/market-1080.mp4'},
    ],
    posters: [{time: 0, url: '/market.webp'}],
    audio: '/market.m4a',
    duration: 24,
  },
  {element: document.querySelector<HTMLElement>('.video')!, controls: true},
)
```

A **clip** is one video and its files. A **tile** is a place where it shows. One player serves every tile of the page.

Give the element a size. The player adds an `img` and a `video` that fill it, or uses the ones already there.

## With your framework

Same player, same options, with the names of the HTML `video`: `autoplay`, `loop`, `muted`, `controls`, `preload`. The components render the still on the server, bring no style beyond filling their box, and pass classes and events to it. Give them a size.

### Nuxt

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@brun-network/praxi/nuxt'],
  praxi: {controls: true},
})
```

```vue
<script setup lang="ts">
const {tile} = usePraxi()
</script>

<template>
  <PraxiVideo :clip="film" class="video" @ended="showNext" />
  <button @click="tile(film.id)?.play()">Watch</button>
  <PraxiVideo :clip="background" class="video" autoplay loop :controls="false" />
</template>
```

What the config sets is the default of every video, and each can say otherwise.

`PraxiVideo` and `usePraxi` are auto-imported. A config cannot carry a function to the browser, so `posterUrl`, `pickSource` and `distance` are files here: `posterUrl: '~/poster-url'`, with the function as its default export.

### Vue

```ts
import {createPraxi} from '@brun-network/praxi/vue'

createApp(App).use(createPraxi({controls: true})).mount('#app')
```

Then import `PraxiVideo` and `usePraxi` from `@brun-network/praxi/vue`, and use them as above.

### React and Next.js

```tsx
// app/layout.tsx
import {PraxiProvider} from '@brun-network/praxi/react'

export default function Layout({children}: {children: React.ReactNode}) {
  return (
    <html>
      <body>
        <PraxiProvider controls>{children}</PraxiProvider>
      </body>
    </html>
  )
}
```

```tsx
'use client'
import {type Clip, usePraxi, PraxiVideo} from '@brun-network/praxi/react'

export function Film({film, background}: {film: Clip; background: Clip}) {
  const {tile} = usePraxi()
  return (
    <>
      <PraxiVideo clip={film} className="video" onEnded={showNext} />
      <button onClick={() => tile(film.id)?.play()}>Watch</button>
      <PraxiVideo clip={background} className="video" autoplay loop controls={false} />
    </>
  )
}
```

`PraxiVideo` alone also works in a server component. To pass a function, such as `posterUrl`, wrap the provider in a client component of your own.

### HTML

```html
<script type="module" src="https://esm.sh/@brun-network/praxi/element"></script>

<praxi-video controls src-360="a-360.mp4" src-720="a-720.mp4" poster="a.webp" audio="a.m4a" duration="24"></praxi-video>
```

`poster-2="…"` adds a still at 2 seconds, and `start-at="2"` starts there. It takes `autoplay`, `loop`, `muted`, `controls` and `preload="none"`, and sends `play`, `pause` and `ended`. Attributes are read when the element enters the page; to change its clip later, set `element.clip`. From a script, `getPlayer()` gives the player of the page: `getPlayer().focus(element.tile)`, or simply `element.tile.play()`.

### Sanity

```ts
import {CLIP, sanityPoster} from '@brun-network/praxi/sanity'

const QUERY = defineQuery(`*[_type == 'series'][0]{'clips': medias[].video{${CLIP}}}`)

createPlayer({posterUrl: sanityPoster})
```

For the `praxi.video` fields of [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi). `CLIP` is a plain string: your site does not install the plugin.

### Components

| | Vue, Nuxt | React |
| --- | --- | --- |
| Props of `PraxiVideo` | `clip`, `startAt`, `alt`, `as`, and the [playback options](#playback) | `clip`, `startAt`, `alt`, the [playback options](#playback), and those of a `div` |
| When a video that does not loop ends | `@ended` | `onEnded` |
| `usePraxi()` | `player`, `state`, `sound`, `setSound`, `focus`, `tile`, `preload` | `getPlayer`, `sound`, `setSound`, `focus`, `tile`, `preload` |
| The player's state | `state.value.ready` | `usePraxiState((state) => state.ready)` |

`focus` takes the id of a clip, or `null`, and the options of [`player.focus`](#put-one-first). `tile` takes one too, and gives its [tile](#tile).

## Your files

| Field | What to give |
| --- | --- |
| `sources` | The same video in as many widths as you want, **without sound**. The widest is kept for the video being watched. One works too, without HD. None (`[]`) for a photo: the tile shows its poster, next to the videos. |
| `posters` | Stills taken from the video. Optional. A tile can start at any of their `time`s; put a key frame there. |
| `audio` | The sound alone, **exactly as long as the video**. Optional. |
| `duration` | In seconds. Over 30 s ([your choice](#createplayeroptions)), the video plays while it downloads. Shorter, it is loaded whole and kept, so it never waits again. |

### Make them with one command

```sh
npx @brun-network/praxi encode ./videos --out public/clips --ratio 4:5
```

For each video of the folder, it writes silent MP4s, three unless you ask otherwise, the stills and the sound, then lists them all in `public/clips/clips.json`, ready for `player.add`.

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
| `--widths` | `360,540,720` | Widths of the video, as many as you want. `source` is its own. A small one is never scaled up |
| `--quality` | `medium` | `low`, `medium`, `high`, or a CRF from 0 (best) to 51 |
| `--max-size` | no limit | The most each video file may weigh, in MB. Quality gives way |
| `--ratio` | no crop | Crops around the centre, such as `4:5` |
| `--posters` | `0,2,4` | Seconds of the stills, or `none`. Each gets a key frame |
| `--fps` | `30` | Frames per second, or `source` to keep those of the video |
| `--keyframes` | `2` | Seconds between two key frames. Closer ones make seeks quicker and files heavier |
| `--ffmpeg` | `system`, then `npm` | Which ffmpeg to use, see above |
| `--audio-bitrate` | `160` | Kilobits per second of the sound |
| `--no-audio` | | Leaves the sound out |
| `--no-loudness` | | Keeps the loudness of the source |
| `--jobs` | half the processors | Videos encoded at once |

Sound is brought to one loudness, unless told not to. Metadata is removed, the position of the phone included. HDR is converted to standard colours when ffmpeg has the `zscale` filter, as the npm package does. Without WebP, stills are made by `cwebp` if you have it, or as JPEG.

### Serve them

Files are read with `fetch`, so another domain must send CORS headers. H.264 in MP4 plays everywhere. [sanity-plugin-praxi](https://github.com/brun-network/sanity-plugin-praxi) makes all of these from one video dropped in Sanity Studio.

## Guide

### Draw your own controls

```ts
const tile = player.add(clip, {element})

playButton.onclick = () => (tile.paused ? tile.play() : tile.pause())
muteButton.onclick = () => (tile.muted = !tile.muted)
slider.oninput = () => (tile.currentTime = slider.valueAsNumber)
tile.on('ended', showReplay)
```

`play` puts the video first: finest file, its sound, and any other with sound is paused. Call it inside a click, as browsers refuse sound elsewhere; the video then plays silently. `play({focus: false})` only starts it, for a preview on hover.

A video plays only while it is on screen, and goes on from where it was when it returns. For a playlist, call `tile.load(nextClip)` on `ended`.

### Restyle the ones of the player

```css
.video {
  --praxi-color: gold;
  --praxi-background: none;
}
praxi-video::part(time) {
  display: none;
}
```

The parts are `surface`, `bar`, `play`, `seek`, `time`, `mute` and `fullscreen`. Without `<praxi-video>`, select them with `.video > div::part(time)`. `labels` gives their names in your language: `createPlayer({labels: {play: 'Lecture'}})`. An iPhone offers no full screen to this kind of player: the button is then left out.

### Put one first

```ts
player.focus(tile, {fade: 700, solo: true})
player.focus(null, {fade: 400})
```

`play` does this on its own. Call `focus` for videos that already play, such as a gallery on autoplay where one opens. The focused tile gets the widest file and the sound, and plays whatever the limit. `hd: false` or `sound: false` leaves one out. `fade` is the length of your own animation: the sound crosses over it and HD waits for its end. `solo` pauses the other tiles once it is over.

### Turn the sound on

```ts
button.onclick = async () => {
  const on = await player.setSound(!player.state.sound)
  button.textContent = on ? 'Mute' : 'Unmute'
}
```

One switch for the page. Only one tile is heard at a time. Call `setSound` inside a click: browsers refuse it elsewhere, and it then resolves to `false`.

### Load what comes next

```ts
player.preload(nextSeries)               // stills and videos
player.preload([previous, following], {hd: true}) // plus HD and sound, for the clips one step away
```

Each call replaces the last one.

### Change the rules

```ts
import {createPlayer, pickSource} from '@brun-network/praxi'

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
| `autoplay`, `loop`, `muted`, `controls`, `preload` | as below | The [playback](#playback) of every tile, unless it says otherwise |
| `labels` | English | The words of the controls |
| `wholeUpTo` | `30` | Seconds. A longer video plays while it downloads, a shorter one is loaded whole and kept in memory |
| `maxPlaying` | `{fine: 12, coarse: 6}` | Videos playing at once, nearest to the centre first |
| `maxDecoders` | `{fine: 24, coarse: 10}` | Video elements holding a source at once |
| `maxMemory` | `{fine: 150e6, coarse: 60e6}` | Bytes held before the player frees files nobody looks at and stops loading ahead |
| `adaptive` | `true` | Lowers `maxPlaying` while the page drops frames |
| `hd` | `true` | Keeps the widest source for the focused tile |
| `reducedMotion` | `'respect'` | Nothing starts on its own for visitors who ask for less motion. `'ignore'` autoplays anyway |
| `pickSource` | the smallest that covers the tile, or the smallest of all under 2 Mb/s | `(clip, context) => source`. See [Change the rules](#change-the-rules) |
| `distance` | to the centre of the screen | `(box) => number`: the lowest comes first |
| `margin` | `'50%'` | How far around the screen tiles load ahead, as a CSS margin |
| `posterUrl` | none | `(url, width) => url` |

`fine` is a mouse, `coarse` a finger. A single number sets both, `Infinity` removes the limit.

### Playback

| Option | Default | |
| --- | --- | --- |
| `autoplay` | `false` | Plays on its own on screen |
| `loop` | `false` | |
| `muted` | as `autoplay` | Plays without its sound |
| `controls` | `false` | Draws the controls |
| `preload` | `true` | Loads the video before it is played. `false` loads its still only |

### Player

| Member | |
| --- | --- |
| `add(clip, {element, startAt, width})` | Adds a tile. Takes the [playback](#playback) options too |
| `focus(tile \| null, {fade, solo, hd, sound})` | Puts one tile first |
| `preload(clips, {video, hd})` | Loads clips no tile shows yet |
| `setSound(on)` | Resolves to whether the sound is on |
| `volume` | From 0 to 1 |
| `moving` | True while the page moves too fast to watch |
| `state` | `playing`, `loading`, `posters`, `ready`, `blocked`, `sound`, `bytes` |
| `on('change', listener)` | Called when `state` changes. Returns the function that stops it |
| `destroy()` | Stops everything and frees the memory |

`state.posters` is true once every still on screen is loaded, `state.ready` once every video that may play does: handy to time an intro. `state.blocked` is true when the browser refuses autoplay, as iOS does in Low Power Mode; the videos then start on the next tap.

### Tile

| Member | |
| --- | --- |
| `clip`, `frame` | What it shows now |
| `play({focus})`, `pause()` | |
| `muted` | Whether it is silent. Set it to change it |
| `playing`, `paused` | Whether it runs right now, and whether it waits for `play` |
| `currentTime`, `duration` | In seconds. Set `currentTime` to seek |
| `on('play' \| 'pause' \| 'ended', listener)` | Called when that happens. Returns the function that stops it |
| `place({visibility, distance, width})` | Only without an element |
| `load(clip, {startAt})` | Shows another clip |
| `remove()` | Frees the tile, and removes what the player added |

## How it works

See [docs/architecture.md](./docs/architecture.md): the modules, the download order, and the iOS behaviours the code works around.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
