import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join} from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const TYPES = {'.js': 'text/javascript', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.html': 'text/html'}

/** Serves the build and the fixtures, and logs every media request. */
export async function serve(port = 0) {
  const requests = []
  const missing = new Set()
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    if (url.pathname === '/') {
      response.setHeader('content-type', 'text/html')
      return response.end('<!doctype html><style>body{margin:0}button{position:absolute;z-index:1}</style><button>sound</button><main></main>')
    }
    const media = url.pathname.startsWith('/media/')
    if (media) requests.push(url.pathname.slice(7) + url.search)
    if (missing.has(url.pathname + url.search)) return response.writeHead(404).end()
    const path = media ? join('test/browser/fixtures', url.pathname.slice(7)) : url.pathname
    try {
      const body = await readFile(join(ROOT, path))
      response.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream')
      response.end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve) => server.listen(port, resolve))
  return {origin: `http://localhost:${server.address().port}`, requests, missing, close: () => server.close()}
}
