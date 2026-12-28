# praxiloop

**Many video loops on one page, all smooth.**

A page full of videos stutters, eats bandwidth, and breaks on phones. praxiloop decides what to load, what to play and when to switch to HD, so a grid of loops feels light on any connection. Your files stay plain MP4s on any host: no streaming service, no dependency, no imposed design.

> **Status: in development.** Not on npm yet. The player, its Vue, Nuxt, React and HTML entries and the CLI below work; it has not been checked on a real iPhone yet.

- **Loads in the right order**: stills on screen, then videos on screen from the centre out, then what is about to come in.
- **Plays only what it can**: a cap on the videos playing and on the decoders held, lowered while the page drops frames.
- **Follows the connection**: one video at a time on phones, the smallest files with the data saver on, HD ahead of time on a fast link only.
- **HD without a cut**: the focused tile switches to its widest file once that one runs in step.
- **Sound in sync**: a separate file per clip, played on the clock of the video. Videos stay muted, so iOS never refuses them.
- **DOM or WebGL**: fill an element, or draw the current frame yourself.

## Quick start

```ts
import {createPlayer} from 'praxiloop'

const player = createPlayer()

for (const element of document.querySelectorAll<HTMLElement>('.tile')) {
  player.add(
    {
      id: 'market',
      sources: [
        {width: 360, url: '/market-360.mp4'},
        {width: 720, url: '/market-720.mp4'},
      ],
      posters: [{time: 0, url: '/market.webp'}],
      audio: '/market.m4a',
    },
    {element},
  )
}
```

Give the elements a size. The player adds an `img` and a `video` that fill them, or uses the ones already there.

## With your framework

Same player, same options. The components render the still on the server, bring no style beyond filling their box, and pass classes and events to it. Give them a size.

### Nuxt

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['praxiloop/nuxt'],
  videoLoops: {maxPlaying: {coarse: 4}},
})
```

```vue
<script setup lang="ts">
const {sound, setSound, focus} = useVideoLoops()
</script>

<template>
  <VideoLoop v-for="clip in clips" :key="clip.id" :clip="clip" class="tile" @click="focus(clip.id)" />
  <button @click="setSound(!sound)">{{ sound ? 'Mute' : 'Unmute' }}</button>
</template>
```

`VideoLoop` and `useVideoLoops` are auto-imported. A config cannot carry a function to the browser, so `posterUrl` is a file here: `posterUrl: '~/poster-url'`, with the function as its default export.

### Vue

```ts
import {createVideoLoops} from 'praxiloop/vue'

createApp(App).use(createVideoLoops({maxPlaying: {coarse: 4}})).mount('#app')
```

Then import `VideoLoop` and `useVideoLoops` from `praxiloop/vue`, and use them as above.

### React and Next.js

```tsx
// app/layout.tsx
import {VideoLoopsProvider} from 'praxiloop/react'

export default function Layout({children}: {children: React.ReactNode}) {
  return (
    <html>
      <body>
        <VideoLoopsProvider maxPlaying={{coarse: 4}}>{children}</VideoLoopsProvider>
      </body>
    </html>
  )
}
```

```tsx
'use client'
import {type Clip, useVideoLoops, VideoLoop} from 'praxiloop/react'

export function Grid({clips}: {clips: Clip[]}) {
  const {sound, setSound, focus} = useVideoLoops()
  return (
    <>
      {clips.map((clip) => (
        <VideoLoop key={clip.id} clip={clip} className="tile" onClick={() => focus(clip.id)} />
      ))}
      <button onClick={() => setSound(!sound)}>{sound ? 'Mute' : 'Unmute'}</button>
    </>
  )
}
```

`VideoLoop` alone also works in a server component. To pass `posterUrl`, a function, wrap the provider in a client component of your own.

### HTML

```html
<script type="module" src="https://esm.sh/praxiloop/element"></script>

<video-loop src-360="a-360.mp4" src-720="a-720.mp4" poster="a.webp" audio="a.m4a"></video-loop>
```

`poster-2="…"` adds a still at 2 seconds, and `start-at="2"` starts there. Attributes are read when the element enters the page; to change its clip later, set `element.clip`. From a script, `getPlayer()` gives the player of the page: `getPlayer().focus(element.tile)`.

### Sanity

```ts
import {CLIP, sanityPoster} from 'praxiloop/sanity'

const QUERY = defineQuery(`*[_type == 'series'][0]{'clips': medias[].video{${CLIP}}}`)

createPlayer({posterUrl: sanityPoster})
```

For the fields of [sanity-plugin-praxiloop](https://github.com/benitodotcool/sanity-plugin-praxiloop). `CLIP` is a plain string: your site does not install the plugin.

### Components

| | Vue, Nuxt | React |
| --- | --- | --- |
| Props of `VideoLoop` | `clip`, `startAt`, `alt`, `as` | `clip`, `startAt`, `alt`, and those of a `div` |
| `useVideoLoops()` | `player`, `state`, `sound`, `setSound`, `focus`, `preload` | `getPlayer`, `sound`, `setSound`, `focus`, `preload` |
| The player's state | `state.value.ready` | `useVideoLoopsState((state) => state.ready)` |

`focus` takes the id of a clip, or `null`, and the options of [`player.focus`](#open-a-tile).

## Your files

| Field | What to give |
| --- | --- |
| `sources` | The same video in several widths, **without sound**. The widest is kept for the focused tile. One source works too, without HD. |
| `posters` | Stills taken from the video. A tile can start at any of their `time`s; put a key frame there. |
| `audio` | The sound alone, **exactly as long as the video**. Optional. |

### Make them with one command

```sh
npx praxiloop encode ./videos --out public/clips --ratio 4:5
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

The package is optional: installing praxiloop never downloads it. It gets ffmpeg from GitHub in an install script, which pnpm blocks until you run `pnpm approve-builds`. It has its own licence (GPL); praxiloop runs it as a separate program and does not include it.

#### Options

| Option | Default | |
| --- | --- | --- |
| `--out` | `clips` | Where the files go. A later run adds to the list, and replaces a clip done again |
| `--base` | `/` and the name of `--out` | Put before every URL of `clips.json`: your CDN, for instance |
| `--widths` | `360,540,720` | Widths of the video. A small source is never scaled up |
| `--ratio` | no crop | Crops around the centre, such as `4:5` |
| `--posters` | `0,2,4` | Seconds of the stills. Each gets a key frame |
| `--fps` | `30` | Frames per second |
| `--ffmpeg` | `system`, then `npm` | Which ffmpeg to use, see above |
| `--no-audio` | | Leaves the sound out |
| `--jobs` | half the processors | Videos encoded at once |

Sound is brought to one loudness. Metadata is removed, the position of the phone included. HDR is converted to standard colours when ffmpeg has the `zscale` filter, as the npm package does. Without WebP, stills are made by `cwebp` if you have it, or as JPEG.

### Serve them

Files are read with `fetch`, so another domain must send CORS headers. H.264 in MP4 plays everywhere. [sanity-plugin-praxiloop](https://github.com/benitodotcool/sanity-plugin-praxiloop) will make all of these from one video dropped in Sanity Studio.

## Guide

### Open a tile

```ts
player.focus(tile, {fade: 700, solo: true})
player.focus(null, {fade: 400})
```

The focused tile gets HD and the sound. `fade` is the length of your own animation: the sound crosses over it and HD waits for its end. `solo` pauses the other tiles once it is over.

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
| `posterUrl` | none | `(url, width) => url` |

`fine` is a mouse, `coarse` a finger. A single number sets both.

### Player

| Member | |
| --- | --- |
| `add(clip, {element, startAt, width})` | Adds a tile |
| `focus(tile \| null, {fade, solo})` | Gives HD and the sound to one tile |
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
| `clip`, `playing`, `frame` | What it shows now |
| `place({visibility, distance, width})` | Only without an element |
| `load(clip, {startAt})` | Shows another clip |
| `remove()` | Frees the tile, and removes what the player added |

## How it works

See [docs/architecture.md](./docs/architecture.md): the modules, the download order, and the iOS behaviours the code works around.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
