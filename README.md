# praxiloop

Plays many short looping videos at once, smoothly: preloading, bandwidth, play caps, HD and synced sound. For Vue, Nuxt, React, Next and plain HTML.

> **Status: design.** The API is being settled. Nothing is published on npm yet.

## What it will do

- **Preload** posters first, then the videos on screen, then the ones coming next.
- **Adapt to the connection**: fewer downloads at once on phones, the smallest files in data saver mode.
- **Cap the videos playing at once**, and lower the cap while frames drop.
- **Upgrade the focused video to HD** without a visible cut.
- **Keep the sound in sync**, from a separate audio file, iOS included.

The videos can come from anywhere. For Sanity, [sanity-plugin-praxiloop](https://github.com/benitodotcool/sanity-plugin-praxiloop) encodes them in the Studio.

## License

[MIT](./LICENSE)
