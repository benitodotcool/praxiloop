# How praxi works

One loop runs per animation frame. Each frame decides what plays. Every 120 ms, it also makes a plan: what to download, and which tiles hold a decoder.

## Modules

| File | Role |
| --- | --- |
| `player.ts` | The public API, the tiles, the loop. Wires the others together |
| `plan.ts` | The rules, as pure functions: which source, which download, which decoder to give back |
| `files.ts` | Downloads: one per URL, shared by the tiles, retried, measured, freed past the memory budget |
| `decoder.ts` | One video element: source, start time, first frame, recovery |
| `hd.ts` | The switch to HD and back |
| `sound.ts` | Web Audio on the clock of the video |
| `controls.ts` | The controls, on the public API of a tile only: a page can write its own the same way |
| `governor.ts` | The play cap that follows dropped frames |

Only `player.ts` knows all the others. A new rule about order or limits belongs in `plan.ts`, where Node can test it.

## Defaults and rules

A behaviour is a default, never a wall: what a page may want otherwise is an option. `pickSource` chooses the file, `distance` the order, `margin` how far ahead, the `max` options how much. The player keeps for itself only what a browser forces on it (one decoder per element, one gesture for autoplay) and what makes a switch invisible.

## Download order

1. HD of the focused tile
2. Stills on screen, nearest first
3. HD of the clips passed to `preload` with `hd`, on a fast link (over 1.5 MB/s, measured on our own downloads)
4. Stills of the preloaded clips
5. Videos on screen, nearest first
6. Videos of the preloaded clips
7. Stills, then videos, of the tiles about to come in

No video starts before the stills on screen are in. Videos go two at a time, or one on a phone: on a thin connection the first plays twice as soon as when two share it. A download nobody needs any more is aborted when another waits. A download silent for 15 s is tried again, later each time, never given up.

A video longer than `wholeUpTo` skips this queue: its element reads the URL, and the browser downloads as it plays. It costs no memory, but may wait after a seek, and says nothing of the speed of the link.

## Decoders

A browser decodes a video only through a video element, and phones allow few of them. A tile keeps its decoder when it leaves the screen, so coming back is instant, until another tile needs the room. A tile coming in never takes one from another tile coming in: they would swap forever.

## First, and heard

`play` and `focus` put a tile first: it gets HD and always plays. One tile is heard at a time. They are two things: a muted video that starts must not cut the sound of another.

## The switch to HD

A second video element plays the HD file, hidden. It seeks a little ahead of the tile, pauses on that frame, and waits. A tile that is paused, or within 2 s of an end without loop, gets no copy: it could never be in step. When the tile gets there, the copy plays, and shows once it has painted. On the way back, the HD frame stays up until the tile has seeked to it. A copy that is not in step after 8 s, or stalls twice, is given up for that clip.

## Sound

The sound starts at the time of the video and is left alone while the two stay within 80 ms. Past that it restarts on the video's time, with a 30 ms fade. When the video stalls, the sound stops: a gap, never a growing lag.

## What browsers do

Each of these is worked around in the code. Most were measured on an iPhone; check there before removing one.

- iOS never finishes a seek asked before the first play. Start times wait for `playing`.
- iOS can freeze a video on a seek, or just before its end. `unstick` asks again after a second.
- iOS refuses autoplay in Low Power Mode, and lifts the refusal per element, inside a gesture.
- iOS stalls a video at every `playbackRate` change. The rate is never touched.
- iOS never resumes an audio context interrupted by another app. A new one is made on the next tap.
- iOS mutes Web Audio with the silent switch, unless the page asks for a playback session.
- Safari plays a blob only if it is typed as a video.
- WebKit can present a first frame at 300x150. A tile shows its video from the second real frame on.
- A video element keeps its decoder until garbage collection, unless its source is removed and `load()` called.

## The entries

`vue.ts`, `react.ts` and `element.ts` only mount tiles; `nuxt.ts` registers the Vue one. What they share is in `shared.ts`. Three rules hold for all:

- The `src` of the still is rendered once. After that the player owns it, so a render of the framework never undoes what the player shows.
- One player per app, created without touching the page: the server renders with it too.
- React makes the player again after a destroy, because Strict Mode mounts everything twice.

## The CLI

`src/cli/` never ships to the browser: the player does not import it.

| File | Role |
| --- | --- |
| `bin.ts` | The command |
| `options.ts` | Reads and checks the arguments |
| `recipe.ts` | The rules, as pure functions: crop, sizes, bitrates, the arguments of ffmpeg |
| `ffmpeg.ts` | Finds ffmpeg and ffprobe, on the computer or in the npm package, and what this build can do. Runs them |
| `encode.ts` | One video after another, then `clips.json` |

`ffmpeg-ffprobe-static` is an optional peer dependency, loaded only when the command needs it: the player keeps no dependency. Both origins are the same program run with the same arguments, so there is one recipe to maintain.

Three details matter to the player:

- A key frame is forced on every poster time, so a tile starts there at once.
- Stills come from a rendition, not from the source, and are written untagged: the still and the video look the same.
- The sound is cut by counting samples. `loudnorm` shifts its timestamps, so a cut by time comes out short, and the loop drifts.
