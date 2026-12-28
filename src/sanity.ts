/**
 * GROQ projection that turns a `videoLoop` field of sanity-plugin-praxiloop into a `Clip`:
 * `*[_type == "series"][0]{"clips": medias[].video{${CLIP}}}`
 */
export const CLIP = `
  "id": coalesce(renditions[0].file.asset._ref, ""),
  "sources": coalesce(renditions[defined(file.asset)]{width, "url": file.asset->url}, []),
  "posters": coalesce(posters[defined(image.asset)]{time, "url": image.asset->url}, []),
  "audio": audio.asset->url,
  duration,
  width,
  height
`

/** Asks Sanity's image CDN for a still at the size of its tile. Pass it as `posterUrl`. */
export const sanityPoster = (url: string, width: number) => `${url}?w=${width}&fit=max&fm=webp&q=62`

export type {Clip} from './types.ts'
