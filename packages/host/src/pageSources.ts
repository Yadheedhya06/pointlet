import { relative } from 'node:path'
import { lstatSync } from 'node:fs'
import type { FileState, PreparedWorkspace } from '../../contracts/src'
import type { PageEvidence } from '../../browser/src/pageContext'
import { safePath, read } from '../../workspaces/src/pathPolicy'
import { secret } from '../../workspaces/src/workspaceService'

// Only suggest files present in the current app's checkpoint. A route
// convention is weaker evidence than the document the renderer actually served.
export function pageSources(w: PreparedWorkspace, files: FileState[], url: string, page?: PageEvidence) {
  let route: string
  try {
    route = decodeURIComponent(new URL(url).pathname).replace(/^\/+|\/+$/g, '')
  } catch {
    return
  }
  if (route.split('/').some((s) => s === '..' || s.startsWith('.')) || route.includes('\\')) return
  const prefix = relative(w.root, w.appRoot)
  const local = files
    .filter(
      (f) => f.kind === 'regular' && (!prefix || f.path.startsWith(prefix + '/')) && !secret(f.path),
    )
    .map((f) => ({
      path: prefix ? f.path.slice(prefix.length + 1) : String(f.path),
      size: f.byteLength ?? Infinity,
    }))
    .filter((f) => !f.path.split('/').some((part) => part.startsWith('.') || part === 'node_modules'))
  const entry = local.find((f) => f.path === page?.entry)?.path
  const handler = local.find((f) => f.path === page?.handler)?.path
  const path = route ? route + '/' : ''
  const names = new Set([
    path + 'index.html',
    'public/' + path + 'index.html',
    ...(route ? [route, route + '.html', 'public/' + route + '.html'] : []),
  ])
  for (const ext of ['tsx', 'jsx', 'ts', 'js', 'astro', 'vue', 'svelte', 'mdx']) {
    for (const base of ['', 'src/']) {
      names.add(base + 'app/' + path + 'page.' + ext)
      names.add(base + 'pages/' + (route || 'index') + '.' + ext)
      names.add(base + 'pages/' + path + 'index.' + ext)
      names.add(base + 'routes/' + path + '+page.' + ext)
    }
  }
  const candidates = local
    .filter((f) => names.has(f.path) && f.path !== entry)
    .map((f) => f.path)
    .slice(0, 8)
  const anchors = [
    ...new Set(
      (page?.targets ?? [])
        .flatMap((t) => [t.id, t.href, t.text])
        .filter((v): v is string => !!v && v.length >= 4),
    ),
  ].slice(0, 18)
  const matches: { path: string; line: number; value: string }[] = []
  if (anchors.length) {
    let remaining = 3_000_000
    const priority = (f: (typeof local)[number]) =>
      f.path === entry ? 0 : candidates.includes(f.path) ? 1 : 2
    for (const file of local.sort((a, b) => priority(a) - priority(b)).slice(0, 220)) {
      if (matches.length >= 10) break
      if (
        /(?:^|\/)(?:package-lock|composer.lock|npm-shrinkwrap|tsconfig|yarn.lock)\.json$/i.test(
          file.path,
        ) ||
        file.size > Math.min(remaining, 900000) ||
        !/[.](?:html?|[cm]?[jt]sx?|astro|svelte|vue|mdx?|json|py)$/i.test(file.path)
      )
        continue
      try {
        const stat = lstatSync(safePath(w.appRoot, file.path))
        if (stat.nlink !== 1 || stat.size !== file.size || !stat.isFile()) continue
        remaining -= stat.size
        const text = read(w.appRoot, file.path).toString('utf8')
        for (const value of anchors) {
          const i = text.indexOf(value)
          if (i < 0 || text.indexOf(value, i + 1) !== -1) continue
          matches.push({ path: file.path, line: text.slice(0, i).split('\n').length, value })
          if (matches.length >= 10) break
        }
        if (file.path === entry && matches.length) break
      } catch {}
    }
  }
  return { entry, handler, candidates, matches }
}
