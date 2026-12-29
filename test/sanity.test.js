import assert from 'node:assert/strict'
import {test} from 'node:test'
import {evaluate, parse} from 'groq-js'

import {CLIP, sanityPoster} from '../src/sanity.ts'

const asset = (id) => ({asset: {_type: 'reference', _ref: id}})
const dataset = [
  ...['file-360-mp4', 'file-720-mp4', 'file-sound-m4a', 'image-0-webp'].map((_id) => ({_id, url: `https://cdn.test/${_id}`})),
  {
    _id: 'series',
    video: {
      _type: 'praxi.video',
      duration: 4,
      width: 720,
      height: 900,
      renditions: [
        {width: 360, height: 450, file: asset('file-360-mp4')},
        {width: 720, height: 900, file: asset('file-720-mp4')},
      ],
      posters: [{time: 0, image: asset('image-0-webp')}],
      audio: asset('file-sound-m4a'),
    },
    empty: {_type: 'praxi.video'},
  },
]
const query = async (groq) => (await evaluate(parse(groq), {dataset})).get()

test('the query gives a clip the player reads', async () => {
  assert.deepEqual(await query(`*[_id == "series"][0].video{${CLIP}}`), {
    id: 'file-360-mp4',
    sources: [
      {width: 360, url: 'https://cdn.test/file-360-mp4'},
      {width: 720, url: 'https://cdn.test/file-720-mp4'},
    ],
    posters: [{time: 0, url: 'https://cdn.test/image-0-webp'}],
    audio: 'https://cdn.test/file-sound-m4a',
    duration: 4,
    width: 720,
    height: 900,
  })
})

test('a field without a video gives empty lists', async () => {
  const {sources, posters, audio} = await query(`*[_id == "series"][0].empty{${CLIP}}`)
  assert.deepEqual([sources, posters, audio], [[], [], null])
})

test('a still is asked at the size of its tile', () => {
  assert.equal(sanityPoster('https://cdn.test/a.webp', 360), 'https://cdn.test/a.webp?w=360&fit=max&fm=webp&q=62')
})
