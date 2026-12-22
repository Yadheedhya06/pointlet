import { templateRoute } from './templatePreview'
import { createServer } from 'node:http'
import { join, dirname, extname, relative as relativePath } from 'node:path'
import { constants, openSync, readFileSync, closeSync, fstatSync, realpathSync } from 'node:fs'
import { safePath } from './pathPolicy'
import { secret } from './workspaceService'
import type { PreparedWorkspace } from '../../contracts/src'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}
function asset(root: string, path: string, source = false) {
  const type = source && /\.(?:py|js|ts)$/.test(path) ? 'text/plain' : types[extname(path).toLowerCase()]
  if (
    !type ||
    !path ||
    path.startsWith('/') ||
    path.includes('\\') ||
    secret(path) ||
    path.split('/').some((p) => !p || p.startsWith('.') || p === 'node_modules')
  )
    throw Error('Invalid asset')
  const fd = openSync(
    safePath(root, path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.size > (source ? 2 : 24) * 1024 * 1024 || st.nlink !== 1)
      throw Error('Not a public file')
    return { type, data: readFileSync(fd) }
  } finally {
    closeSync(fd)
  }
}
const siteFolders = ['frontend', 'web', 'client', 'site']
type DocumentRoot = { root: string; entry: string; assets?: string; handler?: string }

// Resolve a raw HTML import for a literal GET route without executing the
// handler. Only accept files inside known public-facing project folders.
function importedPage(app: string, route: string) {
  const path = route.replace(/^\/+|\/+$/g, '')
  const hits: { file: string; handler: string }[] = []
  for (const base of ['app', 'src/app'])
    for (const ext of ['ts', 'js']) {
      const handler = join(base, path, 'route.' + ext)
      try {
        const source = asset(app, handler, true).data.toString('utf8')
        const returned = source.match(
          /\bexport\s+(?:async\s+)?function\s+GET\s*\([^)]*\)\s*\{\s*return\s+(?:new\s+)?[\w.]+\s*\(\s*(\w+)\s*[,)]/,
        )
        if (!returned) continue
        for (const match of source.matchAll(
          /^\s*import\s+(\w+)\s+from\s+['"](\.{1,2}\/[\w./-]+\.html)\?raw['"]/gm,
        )) {
          if (returned[1] !== match[1]) continue
          const file = join(dirname(handler), match[2])
          if (siteFolders.includes(file.split('/')[0])) hits.push({ file, handler })
        }
      } catch {}
    }
  if (hits.length === 1) return hits[0]
}

function staticDocument(app: string, pathname: string): DocumentRoot | undefined {
  const page = pathname.slice(1) + (pathname.endsWith('/') ? 'index.html' : '')
  const pages = [page, page + '/index.html', page + '.html']
  function documentIn(sub: string, paths: string[]): DocumentRoot | undefined {
    let root: string
    try {
      root = sub ? safePath(app, sub) : app
    } catch {
      return
    }
    for (const entry of paths) {
      if (extname(entry) !== '.html') continue
      try {
        const html = asset(root, entry).data.toString('utf8')
        if (
          !/<(?:body|html|main)\b/i.test(html) ||
          /<script[^>]+src=['"]\/?src\/.*?\.[tj]sx?['"]/i.test(html)
        )
          continue
        return { root, entry }
      } catch {}
    }
  }
  const withAssets = (site: DocumentRoot) => {
    try {
      site.assets = safePath(app, 'public')
    } catch {}
    return site
  }
  const route = importedPage(app, pathname)
  if (route) {
    const [sub, ...parts] = route.file.split('/')
    const site = documentIn(sub, [parts.join('/')])
    if (site) return withAssets({ ...site, handler: route.handler })
  }
  for (const sub of ['public', 'dist', 'build', 'out', '']) {
    const found = documentIn(sub, pages)
    if (found) return found
  }
  // With no declared route, never guess between sibling sites.
  const nested = siteFolders.flatMap((sub) => documentIn(sub, pages) ?? [])
  if (nested.length === 1) return withAssets(nested[0])
}

// Serve a declared static document directly. Never run discovered build scripts,
// start the site's backend, install dependencies or serve its environment.
export async function draftServer(
  w: PreparedWorkspace,
  route = '/',
  preferred = 0,
  baseline?: (path: string) => Buffer,
) {
  const pathname = new URL(route, 'http://localhost').pathname
  const decoded = decodeURIComponent(pathname)
  if (decoded.includes('\\') || decoded.split('/').some((part) => part === '..' || part === '.'))
    throw Error('PREVIEW_UNAVAILABLE')
  const document = staticDocument(w.appRoot, decoded)
  let { root = '', entry = '' } = document ?? {}
  const template = !root
    ? templateRoute(w.appRoot, decoded, (path) => {
        const data = asset(w.appRoot, path, true).data
        return baseline ? baseline(relativePath(w.root, join(w.appRoot, path))) : data
      })
    : undefined
  if (template) {
    root = template.dir ? safePath(w.appRoot, template.dir.slice(0, -1)) : w.appRoot
    entry = template.entry
  }
  if (!root) throw Error('PREVIEW_UNAVAILABLE')
  let origin = ''
  const server = createServer(async (req, res) => {
    try {
      if (
        'http://' + req.headers.host !== origin ||
        !['GET', 'HEAD'].includes(req.method ?? '') ||
        realpathSync(root) !== root
      )
        throw Error()
      const path = decodeURIComponent((req.url ?? '').split('?')[0])
      const relative =
        path === decoded ? entry : path.slice(1) + (path.endsWith('/') ? 'index.html' : '')
      if (root === w.appRoot && /^(?:src|scripts|server|tests?|config|prisma)\//.test(relative))
        throw Error()
      const pageRequest = path === decoded
      if (template && !pageRequest && !relative.startsWith('static/')) throw Error()
      // The authored file takes priority over an old copy produced by a build.
      // Only a second verified public directory can supply missing assets.
      let from = root,
        selected
      try {
        selected = asset(root, relative)
      } catch {
        const assets = document?.assets
        if (pageRequest || !assets || realpathSync(assets) !== assets || relative.endsWith('.html'))
          throw Error()
        from = assets
        selected = asset(from, relative)
      }
      const { type, data } = selected
      const output =
        template && pageRequest
          ? await template.render()
          : baseline
            ? baseline(relativePath(w.root, join(from, relative)))
            : data
      res
        .writeHead(200, {
          'Content-Type': type,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; connect-src 'none'; worker-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        })
        .end(req.method === 'HEAD' ? undefined : output)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((ok, fail) => {
    server.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE' && preferred) {
        preferred = 0
        server.listen(0, '127.0.0.1')
      } else fail(e)
    })
    server.once('listening', ok)
    server.listen(preferred, '127.0.0.1')
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('PREVIEW_UNAVAILABLE')
  origin = 'http://127.0.0.1:' + addr.port
  return {
    origin,
    url: origin + pathname,
    root,
    entry: join(root, entry),
    handler: document?.handler,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
