# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.3] - 2026-12-30

### Internal

Nothing changes for users.

- ci: remove the signature of Claude from pull requests

## [0.1.2] - 2026-12-30

### Internal

Nothing changes for users.

- ci: publish on every merge
- ci: test on Node 26 too
- docs: say who can merge

## [0.1.1] - 2026-12-29

### Changed

- Published from GitHub Actions, with npm provenance: anyone can check which commit a version was built from. The code is the same as in 0.1.0.

## [0.1.0] - 2026-12-29

### Added

- `createPlayer`: the source that fits, download order, play and decoder caps, memory budget, HD on the focused tile, synced sound, for DOM elements or for a canvas.
- A standard player: play, pause, seek, sound, volume, `autoplay`, `loop`, `muted`, `preload`, and controls that can be restyled, translated or replaced.
- Long videos play while they download.
- Photos next to videos: a clip without `sources` shows its poster.
- `pickSource`, `distance` and `margin`: the rules of the player, replaced by those of the page.
- `@brun-network/praxi/vue`, `@brun-network/praxi/nuxt`, `@brun-network/praxi/react` and `@brun-network/praxi/element`: the player as components, with the still in the server markup.
- `@brun-network/praxi/sanity`: the GROQ projection of the fields of `@brun-network/sanity-plugin-praxi`, and stills resized by Sanity's CDN.
- `praxi encode`: makes the MP4s, stills and sound of a folder of videos and lists them in a `clips.json`. It runs the ffmpeg of the computer, or the one of the npm package `ffmpeg-ffprobe-static` (`--ffmpeg system` or `npm`). Any number of widths, a quality and a maximum size.

[Unreleased]: https://github.com/brun-network/praxi/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/brun-network/praxi/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/brun-network/praxi/compare/v0.1.1...v0.1.2
