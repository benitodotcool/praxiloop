import {serve} from '../test/browser/server.js'

const {origin} = await serve({port: 4173})
console.log(`${origin}/demo/index.html`)
