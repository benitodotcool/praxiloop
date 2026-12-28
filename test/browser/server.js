import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TYPES = {'.js': 'text/javascript', '.webm': 'video/webm', '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.jpg': 'image/jpeg', '.html': 'text/html'}

// WebKit on a Mac without a VP9 decoder needs H.264, which the Chromium of Playwright leaves out.
const H264 = {'64.webm': '64.mp4', '128.webm': '128.mp4', '320.webm': '320.mp4', 'sound.webm': 'sound.m4a'}

/** Serves the build and the fixtures, and logs every media request. `h264` answers with the same clips in H.264. */
export async function serve({port = 0, h264 = false} = {}) {
  const requests = []
  const missing = new Set()
  // Only a media element asks for a range: the player downloads whole files.
  const streamed = new Set()
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    if (url.pathname === '/') {
      response.setHeader('content-type', 'text/html')
      return response.end('<!doctype html><style>body{margin:0}button{position:absolute;z-index:1}</style><button>sound</button><main></main>')
    }
    const media = url.pathname.startsWith('/media/')
    if (media) requests.push(url.pathname.slice(7) + url.search)
    if (media && request.headers.range) streamed.add(url.pathname.slice(7) + url.search)
    if (missing.has(url.pathname + url.search)) return response.writeHead(404).end()
    const path = media ? join('test/browser/fixtures', (h264 && H264[url.pathname.slice(7)]) || url.pathname.slice(7)) : url.pathname
    try {
      const body = await readFile(join(ROOT, path))
      response.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream')
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(port, resolve))
  return {origin: `http://localhost:${server.address().port}`, requests, streamed, missing, close: () => server.close()}
}
