import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, join, relative } from 'node:path'
import { homedir } from 'node:os'
import { lstat, readdir, readFile, realpath, mkdir, mkdtemp } from 'node:fs/promises'
import { env } from './workspaceService'

const run = promisify(execFile)
const githubName = /^[\w][\w-]*\/[\w][\w.-]*$/
export function website(value: string) {
  const raw = value.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw)) throw Error('INVALID_SITE')
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw) || raw.startsWith('/')) throw Error('INVALID_SITE')
  const u = new URL(
    /^https?:\/\//i.test(raw)
      ? raw
      : (/^((?:[a-z0-9-]+\.)?localhost|0\.0\.0\.0|127\.[\d.]+|\[::1\])([:/]|$)/i.test(raw)
          ? 'http://'
          : 'https://') + raw,
  )
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  const local =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    (/^127\./.test(host) && /^[0-9.]+$/.test(host))
  if (
    u.username ||
    u.password ||
    (!local && (!host.includes('.') || host.startsWith('-'))) ||
    !['http:', 'https:'].includes(u.protocol)
  )
    throw Error('INVALID_SITE')
  return {
    url: u.origin + u.pathname,
    host: host.replace(/^www\./, ''),
    local,
    port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)),
  }
}
export type Site = ReturnType<typeof website>
export type Match = {
  localPath: string | null
  appRoot: string
  repo: string | null
  reason: string
  score: number
}
type Remote = { nameWithOwner: string; homepageUrl?: string | null }
type Search = {
  roots?: string[]
  github?: () => Promise<Remote[]>
  listener?: (port: number) => Promise<string[]>
}

export async function listeners(port: number) {
  const opts = { env: env(), timeout: 3500 }
  const out = await run('/usr/sbin/lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fpn'], opts)
  const pids = new Set<string>()
  let pid = ''
  for (const line of out.stdout.split('\n')) {
    if (/^p\d+$/.test(line)) pid = line.slice(1)
    if (pid && /^n(127\.[\d.]+|\[::1\]|\*):\d+$/.test(line)) pids.add(pid)
  }
  const dirs: string[] = []
  for (const id of pids) {
    const data = await run('/usr/sbin/lsof', ['-a', '-p', id, '-d', 'cwd', '-Fn'], opts)
    const dir = data.stdout.split('\n').find((s) => s.startsWith('n/'))
    if (dir) dirs.push(dir.slice(1))
  }
  return dirs
}
async function repositories(): Promise<Remote[]> {
  const { stdout } = await run(
    'gh',
    ['repo', 'list', '--limit', '300', '--json', 'nameWithOwner,homepageUrl'],
    { env: env(), timeout: 12000 },
  )
  return JSON.parse(stdout)
}
export async function cloneMatch(home: string, match: Match, signal?: AbortSignal) {
  if (match.localPath || !match.repo || !githubName.test(match.repo)) throw Error('INVALID_SITE')
  const base = join(home, 'repositories')
  await mkdir(base, { recursive: true, mode: 0o700 })
  const path = join(await mkdtemp(join(base, 'source-')), match.repo.split('/')[1])
  await run(
    'gh',
    [
      'repo',
      'clone',
      match.repo,
      path,
      '--',
      '--no-recurse-submodules',
      '-c',
      'core.hooksPath=/dev/null',
    ],
    { env: env(), timeout: 120000, signal },
  )
  return path
}
async function gitRead(cwd: string, ...args: string[]) {
  return (
    await run('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: env(), timeout: 4000 })
  ).stdout.trimEnd()
}
export async function repoName(cwd: string) {
  const value = await gitRead(cwd, 'config', '--get', 'remote.origin.url').catch(() => '')
  const name = value
    .match(
      /^(?:https:\/\/github.com\/|git@github.com:|ssh:\/\/git@github.com\/)([^/]+\/[^/]+?)\/?$/i,
    )?.[1]
    ?.replace(/\.git$/i, '')
  return name && githubName.test(name) ? name : null
}
export async function children(dir: string) {
  return (await readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter(
      (e) =>
        e.isDirectory() &&
        !e.name.startsWith('.') &&
        !['node_modules', 'dist', 'build', 'vendor', 'coverage', 'Library'].includes(e.name),
    )
    .slice(0, 250)
    .map((e) => e.name)
}
export async function roots(paths: string[], signal?: AbortSignal) {
  const pending = paths.map((p) => ({ dir: p, depth: 0 })),
    found = new Set<string>(),
    seen = new Set<string>()
  while (pending.length && seen.size < 800 && found.size < 160) {
    signal?.throwIfAborted()
    const { dir, depth } = pending.shift()!
    if (seen.has(dir)) continue
    seen.add(dir)
    const info = await lstat(dir).catch(() => null)
    if (!info?.isDirectory()) continue
    const marker = await lstat(join(dir, '.git')).catch(() => null)
    if (marker) {
      // Skip incidental linked worktrees in the recursive search.
      if (marker.isDirectory() || (!depth && marker.isFile())) found.add(await realpath(dir))
    } else if (depth < 3)
      for (const name of await children(dir)) pending.push({ dir: join(dir, name), depth: depth + 1 })
  }
  return [...found]
}
export async function metadata(root: string, path: string) {
  try {
    const file = join(root, path),
      stat = await lstat(file)
    if (!stat.isFile() || stat.size > 512000 || (await realpath(file)) !== file) return ''
    return await readFile(file, 'utf8')
  } catch {
    return ''
  }
}
const sameHost = (url: unknown, host: string) => {
  try {
    return typeof url === 'string' && website(url).host === host
  } catch {
    return false
  }
}
export async function domainIn(dir: string, host: string) {
  return domainEvidence(host, (path) => metadata(dir, path))
}
export async function domainEvidence(host: string, load: (path: string) => Promise<string>) {
  const [cname, manifest, ...html] = await Promise.all(
    ['CNAME', 'package.json', 'index.html', 'build.mjs', 'public/CNAME', 'public/index.html'].map(
      (file) => load(file),
    ),
  )
  if ([cname, html[2]].some((v) => sameHost(v.trim(), host))) return true
  try {
    if (sameHost(JSON.parse(manifest).homepage, host)) return true
  } catch {}
  for (const text of html)
    for (const [tag] of text.matchAll(/<link\b[^>]{0,1500}>/gi)) {
      if (!/\brel\s*=\s*["']canonical["']/i.test(tag)) continue
      const href = tag.match(/\bhref\s*=\s*["'](https?:\/\/[^"'$\s]+)/i)?.[1]
      if (sameHost(href, host)) return true
    }
  return false
}
export async function findSites(value: string, options: Search = {}) {
  const site = website(value),
    matches: Match[] = []
  if (site.local) {
    const dirs = await (options.listener ?? listeners)(site.port).catch(() => [])
    for (const dir of new Set(dirs)) {
      try {
        const cwd = await realpath(dir)
        const root = await realpath(await gitRead(cwd, 'rev-parse', '--show-toplevel'))
        const appRoot = relative(root, cwd) || '.'
        if (!appRoot.startsWith('..'))
          matches.push({
            localPath: root,
            appRoot,
            repo: await repoName(root),
            reason: 'Listening server',
            score: 100,
          })
      } catch {
        /* A process can disappear during lookup. */
      }
    }
    return { site, matches, github: 'unused' }
  }
  const remote = (options.github ?? repositories)().catch(() => null)
  const paths = await roots(
    options.roots ?? [join(homedir(), 'Developer/Projects'), join(homedir(), 'Projects')],
  )
  const remotes = await remote
  const linked = (remotes ?? []).filter((x) => githubName.test(x.nameWithOwner))
  const partial = site.host.split('.').slice(0, -1)
  const similar = (name: string) => partial.includes(name.toLowerCase())
  const known = new Set<string>()
  for (const root of paths) {
    const repo = await repoName(root)
    const key = repo?.toLowerCase()
    const gh = linked.find((x) => x.nameWithOwner.toLowerCase() === key)
    if (key) known.add(key)
    const sub = ['.']
    for (const folder of ['apps', 'packages', 'sites']) {
      const parent = join(root, folder)
      if ((await lstat(parent).catch(() => null))?.isDirectory())
        for (const name of (await children(parent)).slice(0, 40)) sub.push(join(folder, name))
    }
    const exact = (
      await Promise.all(
        sub.map(async (app) => ((await domainIn(join(root, app), site.host)) ? app : null)),
      )
    ).filter((app) => app !== null)
    const home = sameHost(gh?.homepageUrl, site.host)
    if (exact.length)
      for (const appRoot of exact)
        matches.push({
          localPath: root,
          appRoot,
          repo,
          reason: home ? 'Domain and GitHub homepage' : 'Project domain',
          score: home ? 95 : 90,
        })
    else if (home || similar(basename(root)) || similar(repo?.split('/')[1] ?? ''))
      matches.push({
        localPath: root,
        appRoot: '.',
        repo,
        reason: home ? 'GitHub homepage' : 'Similar name',
        score: home ? 85 : 30,
      })
  }
  for (const x of linked) {
    if (known.has(x.nameWithOwner.toLowerCase())) continue
    const home = sameHost(x.homepageUrl, site.host)
    if (home || similar(x.nameWithOwner.split('/')[1]))
      matches.push({
        localPath: null,
        appRoot: '.',
        repo: x.nameWithOwner,
        reason: home ? 'GitHub homepage' : 'Similar name',
        score: home ? 80 : 20,
      })
  }
  return {
    site,
    matches: matches.sort((a, b) => b.score - a.score),
    github: remotes ? 'searched' : 'unavailable',
  }
}
