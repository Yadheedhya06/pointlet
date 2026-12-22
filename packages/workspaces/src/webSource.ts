import { join } from 'node:path'
import { git } from './workspaceService'
import type { Match } from './website'

// Reject explicit API-only evidence. Unknown frameworks stay eligible, and a
// monorepo with server code plus an actual UI must still be considered.
export function backendOnly(folder: string) {
  try {
    const paths = git(folder, 'ls-files', '-z', '--', '.').split('\0')
    if (
      paths.some((p) =>
        /\.(?:html?|jsx|tsx|vue|svelte|astro|ejs|hbs|pug|twig|erb|liquid|jinja2?|css|scss|razor|cshtml)$/i.test(
          p,
        ),
      )
    )
      return false
    return paths.some((p) =>
      /(^|\/)(nest-cli\.json|schema\.prisma|[^/]+\.controller\.ts|alembic\.ini|manage\.py)$/i.test(p),
    )
  } catch {
    return false
  }
}
export function webCandidates(list: Match[]) {
  const blocked = new Set<string>()
  const usable = list.filter((m) => {
    if (!m.localPath || !backendOnly(join(m.localPath, m.appRoot))) return true
    if (m.repo) blocked.add(m.repo.toLowerCase() + '/' + m.appRoot)
    return false
  })
  return usable.filter(
    (m) => m.localPath || !m.repo || !blocked.has(m.repo.toLowerCase() + '/' + m.appRoot),
  )
}
export function wrongProject(message?: string) {
  return /^\s*POINTLET_PROJECT_MISMATCH\b/.test(message ?? '')
}
