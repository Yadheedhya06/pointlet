import { readdirSync } from 'node:fs'

import { relative } from '../../contracts/src/relative'
import { safePath } from './pathPolicy'

// Resolve a literal public GET route without importing the app, executing Python,
// connecting to its database, reading .env or starting its scheduler.
export function templateRoute(root: string, pathname: string, read: (path: string) => Buffer) {
  const found: { dir: string; entry: string; context: Record<string, string> }[] = []
  const dirs = [
    '',
    ...readdirSync(root, { withFileTypes: true })
      .filter(
        (d) =>
          d.isDirectory() &&
          !d.name.startsWith('.') &&
          !['node_modules', 'dist', 'build'].includes(d.name),
      )
      .map((d) => d.name + '/')
      .slice(0, 100),
  ]
  for (const dir of dirs) {
    let files
    try {
      safePath(root, dir + 'templates')
      files = readdirSync(dir ? safePath(root, dir.slice(0, -1)) : root)
    } catch {
      continue
    }
    for (const file of files.filter((n) => /^[\w-]+\.py$/.test(n)).slice(0, 60)) {
      let source
      try {
        source = read(dir + file).toString('utf8')
      } catch {
        continue
      }
      if (!source.includes('TemplateResponse(') && !source.includes('render_template(')) continue
      for (const m of source.matchAll(/^([ \t]*)@\w+\.(?:get|route)\(\s*["']([^"']+)["'][^\n]*\n/gm)) {
        if (m[2] !== pathname) continue
        const fn = source
          .slice(m.index! + m[0].length)
          .split(new RegExp('^' + m[1] + '(?:@|(?:async )?def |class )', 'm'), 2)
        if (fn[0].trim() || !fn[1]) continue
        const result = fn[1].match(
          /\b(?:TemplateResponse|render_template)\(\s*(?:request\s*,\s*)?(?:name\s*=\s*)?["']([\w./-]+\.html)["']([\s\S]*)/,
        )
        if (!result) continue
        const entry = dir + 'templates/' + relative(result[1])
        const context: Record<string, string> = Object.create(null)
        for (const [, key, value] of result[2].matchAll(
          /["']([a-zA-Z]\w*)["']\s*:\s*["']([^"'\n]{0,200})["']/g,
        ))
          context[key] = value
        found.push({ dir, entry, context })
      }
    }
  }
  if (found.length !== 1) return
  const { dir, entry, context } = found[0]
  return {
    dir,
    entry: entry.slice(dir.length),
    async render() {
      const { Environment } = await import('minijinja-js')
      const env = new Environment()
      try {
        env.fuel = 80000
        env.undefinedBehavior = 'chainable'
        let remaining = 2_000_000,
          count = 0
        env.setLoader((name) => {
          if (++count > 24 || !name.endsWith('.html') || name.split('/').some((p) => p.startsWith('.')))
            return null
          const buf = read(dir + 'templates/' + relative(name))
          remaining -= buf.length
          if (remaining < 0) return null
          return buf.toString('utf8')
        })
        const html = env.renderTemplate(entry.slice((dir + 'templates/').length), {
          ...context,
          request: { url: { path: pathname } },
        })
        if (!/<(?:html|body|main)\b/i.test(html) || html.length > 4_000_000)
          throw Error('PREVIEW_UNAVAILABLE')
        return Buffer.from(html)
      } finally {
        env.free()
      }
    },
  }
}
