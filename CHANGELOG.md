# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `createPlayer`: download order, play and decoder caps, memory budget, HD on the focused tile, synced sound, for DOM elements or for a canvas.
- `praxiloop/vue`, `praxiloop/nuxt`, `praxiloop/react` and `praxiloop/element`: the player as components, with the still in the server markup.
- `praxiloop/sanity`: the GROQ projection of the fields of `sanity-plugin-praxiloop`, and stills resized by Sanity's CDN.
- `praxiloop encode`: makes the MP4s, stills and sound of a folder of videos and lists them in a `clips.json`. It runs the ffmpeg of the computer, or the one of the npm package `ffmpeg-ffprobe-static` (`--ffmpeg system` or `npm`).
