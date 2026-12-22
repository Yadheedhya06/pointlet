import { createServer } from 'node:http'
import { extname } from 'node:path'
import { safePath } from './pathPolicy'
import { constants, createReadStream, openSync, fstatSync, closeSync } from 'node:fs'
import { pipeline } from 'node:stream'

// The host sends materialized HTML only. The server keeps the project CWD
// for localhost discovery without retaining another compiler and AST.
const [, , , app, workspaceId, previewId, preferred] = process.argv
let generation = 0
let pages = new Map<string, string>()
const types: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt',
  '.txt': 'text/plain',
}
const server = createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw Error()
    if (req.headers.host !== '127.0.0.1:' + port) throw Error()
    let path = decodeURIComponent((req.url ?? '').split('?')[0].slice(1))
    if (!path || path.endsWith('/')) path += 'index.html'
    if (!/^[\w/-][\w./-]*$/.test(path) || path.includes('..') || path.includes('/.')) throw Error()
    const type = types[extname(path)]
    if (!type) throw Error()
    const headers = {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'none'",
    }
    if (extname(path) === '.html') {
      const stamp = JSON.stringify({ workspaceId, previewId, generation })
      const body = pages
        .get(path)
        ?.replace(/<head>/i, '<head><meta name="pointlet" content=\'' + stamp + "'>")
      if (!body) throw Error()
      res.writeHead(200, headers).end(body)
      return
    }
    // Stream large assets with backpressure. Stop reading on tab close or navigation.
    const file = safePath(app, 'dist/' + path)
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let streaming = false
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile()) throw Error()
      res.writeHead(200, { ...headers, 'Content-Length': stat.size })
      if (req.method === 'HEAD' || !stat.size) {
        res.end()
        return
      }
      const stream = createReadStream(file, { fd, end: stat.size - 1 })
      streaming = true
      pipeline(stream, res, () => {})
    } finally {
      if (!streaming) closeSync(fd)
    }
  } catch {
    if (res.headersSent) res.destroy()
    else res.writeHead(404).end()
  }
})
let port = Number(preferred)
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE' || !port) throw e
  port = 0
  server.listen(0, '127.0.0.1')
})
server.on('listening', () => {
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error()
  port = addr.port
  process.send?.({ port, generation })
})
process.on('message', (rows: [string, string][]) => {
  pages = new Map(rows)
  generation++
  if (generation === 1) server.listen(port, '127.0.0.1')
  else process.send?.({ port, generation, refreshed: true })
})
process.once('disconnect', () => process.exit())
