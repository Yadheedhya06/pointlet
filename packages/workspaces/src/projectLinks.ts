import { backendOnly } from './webSource'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join, basename, dirname, relative, isAbsolute } from 'node:path'
import { readFileSync, renameSync, writeFileSync, realpathSync, statSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import {
  website,
  domainIn,
  domainEvidence,
  repoName,
  children,
  metadata,
  roots,
  findSites,
  type Site,
  type Match,
} from './website'
import { env, git } from './workspaceService'
import { safePath } from './pathPolicy'
const run = promisify(execFile)
const repoPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_][a-z\d_.-]*$/i
export function githubRepo(input: string) {
  const raw = input
    .trim()
    .replace(/^(?:https:\/\/)?github\.com\//i, '')
    .replace(/\/?$/, '')
    .replace(/\.git$/i, '')
  if (!repoPattern.test(raw) || raw.includes('..')) throw Error('INVALID_REPOSITORY')
  return raw
}
export type Origin = { app: string; bundle: string; browser: boolean; url: string }
export function identity(o: Origin) {
  if (o.browser) {
    if (!o.url) return ''
    const site = website(o.url)
    return new URL(site.url).origin
  }
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(o.bundle) ? 'app:' + o.bundle : ''
}
const mapping = z.object({
  key: z.string().min(1),
  app: z.string(),
  localPath: z.string(),
  appRoot: z.string(),
  repo: z.string().nullable(),
  manual: z.boolean(),
  marker: z.string(),
  githubHome: z.boolean().optional(),
})
export type Mapping = z.infer<typeof mapping>
function marker(root: string) {
  const st = statSync(join(root, '.git'), { bigint: true })
  return [st.dev, st.ino].join(':')
}
export function localMatch(folder: string): Match {
  const path = realpathSync(folder)
  const root = realpathSync(git(path, 'rev-parse', '--show-toplevel'))
  const appRoot = relative(root, path) || '.'
  if (isAbsolute(appRoot) || appRoot.startsWith('..') || !statSync(path).isDirectory())
    throw Error('INVALID_REPOSITORY')
  if (appRoot !== '.') safePath(root, appRoot)
  return { localPath: root, appRoot, reason: 'Chosen folder', score: 100, repo: null }
}
export class ProjectLinks {
  private path: string
  entries: Mapping[] = []
  constructor(home: string) {
    this.path = join(home, 'project-links.json')
    try {
      this.entries = z.array(mapping).parse(JSON.parse(readFileSync(this.path, 'utf8')))
    } catch {}
  }
  forget(target: Origin, root: string, appRoot: string) {
    const key = identity(target)
    if (this.entries.some((m) => m.key === key && m.localPath === root && m.appRoot === appRoot))
      this.remove(key)
  }
  pruneBackends() {
    for (const m of this.entries) {
      if (!m.key.startsWith('http')) continue
      try {
        if (m.marker === marker(m.localPath) && backendOnly(join(m.localPath, m.appRoot)))
          this.remove(m.key)
      } catch {
        /* Offline drives are not evidence of a mismatch. */
      }
    }
  }
  async lookup(target: Origin, signal?: AbortSignal): Promise<Match | undefined> {
    const key = identity(target)
    if (!key || (target.browser && website(target.url).local)) return
    const found = this.entries.find((m) => m.key === key)
    if (!found) return
    try {
      const m = localMatch(join(found.localPath, found.appRoot))
      if (
        m.localPath !== found.localPath ||
        m.appRoot !== found.appRoot ||
        found.marker !== marker(found.localPath) ||
        (await repoName(found.localPath)) !== found.repo
      )
        return
      if (target.browser && backendOnly(join(found.localPath, found.appRoot))) {
        this.forget(target, found.localPath, found.appRoot)
        return
      }
      if (!found.manual && !(await exact(target, join(found.localPath, found.appRoot)))) {
        if (!found.githubHome || !found.repo || !target.url) return
        const r = await verifiedRepo(found.repo, signal, target)
        if (r.reason !== 'GitHub homepage') return
      }
      return { ...m, repo: found.repo, reason: 'Saved project' }
    } catch {
      return
    }
  }
  async save(target: Origin, match: Match, manual = false) {
    const key = identity(target)
    if (!key || !match.localPath) return
    const folder = realpathSync(match.localPath)
    if (target.browser && backendOnly(join(folder, match.appRoot))) {
      this.forget(target, folder, match.appRoot)
      return
    }
    const entry: Mapping = {
      key,
      app: target.browser ? website(target.url).host : target.app,
      localPath: folder,
      appRoot: match.appRoot,
      repo: await repoName(folder),
      manual,
      marker: marker(folder),
      githubHome: match.reason === 'GitHub homepage',
    }
    this.persist([entry, ...this.entries.filter((x) => x.key !== key)])
  }
  remove(key: string) {
    this.persist(this.entries.filter((m) => m.key !== key))
  }
  private persist(next: Mapping[]) {
    const tmp = this.path + '.' + randomUUID()
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx', flush: true })
    renameSync(tmp, this.path)
    this.entries = next
  }
}
export type AgentResult = { match?: Match; suggestions: Match[] }
type SearchAgent = (signal: AbortSignal) => Promise<AgentResult>
// Both workers start before either result is consumed. A suggestion never
// cancels the other worker or becomes permission to edit.
export async function raceAgents(
  github: SearchAgent,
  mac: SearchAgent,
  parent: AbortSignal,
): Promise<AgentResult> {
  parent.throwIfAborted()
  const cancel = new AbortController()
  const signal = AbortSignal.any([parent, cancel.signal])
  const suggestions: Match[] = []
  return new Promise((resolve, reject) => {
    const abort = () => reject(Error('CANCELLED'))
    parent.addEventListener('abort', abort, { once: true })
    let remaining = 2
    for (const worker of [github, mac]) {
      Promise.resolve()
        .then(() => worker(signal))
        .catch((): AgentResult => ({ suggestions: [] }))
        .then((result) => {
          if (signal.aborted) return
          suggestions.push(...result.suggestions)
          if (result.match?.score === 100 || !--remaining) {
            parent.removeEventListener('abort', abort)
            cancel.abort()
            resolve({
              match: result.match?.score === 100 ? result.match : undefined,
              suggestions: result.match?.score === 100 ? [] : suggestions,
            })
          }
        })
    }
  })
}
const gh = async (args: string[], signal?: AbortSignal) =>
  (
    await run('gh', args, {
      cwd: '/',
      env: { ...env(), GH_PROMPT_DISABLED: '1' },
      signal,
      timeout: 10000,
      maxBuffer: 4_000_000,
    })
  ).stdout.trim()
export async function githubAccount() {
  try {
    return (await gh(['api', 'user', '--jq', '.login'])).match(/^[a-z\d-]+$/i)?.[0] ?? ''
  } catch {
    return ''
  }
}
function sameHomepage(o: Origin, url?: string) {
  try {
    return !!(
      o.browser &&
      o.url &&
      url &&
      website(url).host === website(o.url).host &&
      new URL(website(url).url).pathname === '/'
    )
  } catch {
    return false
  }
}
export async function verifiedRepo(
  input: string,
  signal?: AbortSignal,
  target?: Origin,
): Promise<Match> {
  const repo = githubRepo(input)
  const data = JSON.parse(
    await gh(
      [
        'api',
        'repos/' + repo,
        '--jq',
        '{name:.full_name,write:.permissions.push,archived:.archived,homepage:.homepage}',
      ],
      signal,
    ),
  )
  if (!data.write || data.archived || data.name.toLowerCase() !== repo.toLowerCase())
    throw Error('INVALID_REPOSITORY')
  return {
    localPath: null,
    appRoot: '.',
    repo: data.name,
    reason: target && sameHomepage(target, data.homepage) ? 'GitHub homepage' : 'GitHub repository',
    score: 100,
  }
}
async function exact(o: Origin, dir: string) {
  if (o.browser) return !!o.url && domainIn(dir, website(o.url).host)
  return bundleEvidence(o, (p) => metadata(dir, p))
}
async function bundleEvidence(o: Origin, load: (path: string) => Promise<string>) {
  if (!identity(o)) return false
  const [pkg, config, plist, appConfig] = await Promise.all(
    ['package.json', 'src-tauri/tauri.conf.json', 'Info.plist', 'app.json'].map(load),
  )
  const parse = (v: string) => {
    try {
      return JSON.parse(v)
    } catch {
      return null
    }
  }
  return [
    parse(pkg)?.build?.appId,
    parse(config)?.identifier,
    parse(appConfig)?.expo?.ios?.bundleIdentifier,
    plist.match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/)?.[1],
  ].includes(o.bundle)
}
async function candidates(o: Origin, root: string, signal: AbortSignal) {
  const sub = ['.', 'web', 'site', 'frontend', 'desktop', 'macos', 'src-tauri']
  for (const f of ['apps', 'packages', 'sites']) {
    const dir = join(root, f)
    if ((await lstat(dir).catch(() => null))?.isDirectory())
      for (const name of (await children(dir)).slice(0, 50)) sub.push(join(f, name))
  }
  signal.throwIfAborted()
  const matches: string[] = []
  for (const appRoot of new Set(sub)) {
    signal.throwIfAborted()
    const dir = join(root, appRoot)
    if ((await lstat(dir).catch(() => null))?.isDirectory() && (await exact(o, dir)))
      matches.push(appRoot)
  }
  const repo = await repoName(root)
  return (matches.length ? matches : ['.']).map((appRoot) => ({
    repo,
    appRoot,
    localPath: root,
    score: matches.length ? 100 : 20,
    reason: matches.length ? (o.browser ? 'Project domain' : 'Bundle identifier') : 'Possible folder',
  }))
}
function unique(list: Match[]): AgentResult {
  const matches = list.filter((x) => x.score === 100)
  return matches.length === 1
    ? { match: matches[0], suggestions: [] }
    : { suggestions: matches.length ? matches : list }
}
function similar(name: string, o: Origin) {
  const term = o.browser && o.url ? website(o.url).host.split('.')[0] : o.app
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  return norm(term).length > 2 && norm(name).includes(norm(term))
}
export async function localAgent(
  o: Origin,
  primary: string,
  home: string,
  signal: AbortSignal,
  only?: string[],
): Promise<AgentResult> {
  // The explicitly connected checkout gets first priority over incidental copies.
  if (!only) {
    const primaryResult = await candidates(o, primary, signal)
    if (primaryResult.some((x) => x.score === 100)) return unique(primaryResult)
  }
  const dirs = only ?? [
    join(homedir(), 'Developer'),
    join(homedir(), 'Projects'),
    join(homedir(), 'Code'),
    join(homedir(), 'src'),
    join(home, 'repositories'),
  ]
  const projectRoots = new Set(await roots(dirs, signal))
  if (!only) {
    // Use Spotlight to find manifests outside common project roots. No whole-disk file reads.
    const output = await run(
      '/usr/bin/mdfind',
      [
        '-onlyin',
        homedir(),
        'kMDItemFSName == "package.json" || kMDItemFSName == "Info.plist" || kMDItemFSName == "CNAME" || kMDItemFSName == "tauri.conf.json" || kMDItemFSName == "Cargo.toml"',
      ],
      { signal, timeout: 3500, maxBuffer: 6_000_000 },
    ).catch(() => null)
    const pending = new Set<string>()
    for (const file of output?.stdout.split('\n') ?? []) {
      if (
        !file.startsWith(homedir() + '/') ||
        /\/(\.|node_modules\/|Library\/|dist\/|vendor\/|DerivedData\/|build\/)/.test(file)
      )
        continue
      pending.add(dirname(file))
      if (pending.size >= 1600) break
    }
    for (const path of pending) {
      signal.throwIfAborted()
      let dir = path
      for (let i = 0; i < 5 && dir !== homedir() && dir !== '/'; i++, dir = dirname(dir)) {
        if (projectRoots.has(dir)) break
        if ((await lstat(join(dir, '.git')).catch(() => null))?.isDirectory()) {
          projectRoots.add(dir)
          break
        }
      }
    }
  }
  const list: Match[] = []
  if (!only)
    list.push({
      localPath: primary,
      repo: await repoName(primary),
      appRoot: '.',
      score: similar(basename(primary), o) ? 20 : 0,
      reason: 'Possible folder',
    })
  const queue = [...projectRoots]
    .filter((p) => only || p !== primary)
    .sort((a, b) => Number(similar(basename(b), o)) - Number(similar(basename(a), o)))
  async function scan() {
    let root
    while ((root = queue.shift())) {
      signal.throwIfAborted()
      const hits = await candidates(o, root, signal).catch(() => [])
      list.push(
        ...hits.map((m) =>
          m.score === 100 || similar(basename(m.localPath), o) ? m : { ...m, score: 0 },
        ),
      )
    }
  }
  await Promise.all(Array.from({ length: 5 }, scan))
  return unique(list)
}
// Look only at small manifest blobs from a writable candidate. Never execute
// repository code or treat names, mentions or OCR hits as a binding.
export async function remoteEvidence(o: Origin, repo: string, signal: AbortSignal, api = gh) {
  const base = 'repos/' + githubRepo(repo) + '/git/'
  const tree = await api(
    [
      'api',
      base + 'trees/HEAD?recursive=1',
      '--jq',
      'if .truncated then [] else [.tree[] | select(.type=="blob" and .mode=="100644" and .size<512000) | {path,sha}] end',
    ],
    signal,
  )
  const files = new Map(
    z
      .array(z.object({ path: z.string(), sha: z.string().regex(/^[a-f0-9]{40}$/) }))
      .parse(JSON.parse(tree))
      .map((m) => [m.path, m.sha]),
  )
  const paths = o.browser
    ? ['CNAME', 'public/CNAME', 'package.json', 'index.html', 'public/index.html', 'build.mjs']
    : ['package.json', 'Info.plist', 'src-tauri/tauri.conf.json', 'app.json']
  const dirs = new Set<string>()
  for (const path of files.keys()) {
    const prefix =
      path.match(/^(?:(?:apps|packages|sites)\/[\w.-]+|desktop|web|site|frontend|macos)\//)?.[0] ?? ''
    if (paths.includes(path.slice(prefix.length)) && !prefix.includes('..')) dirs.add(prefix)
  }
  if (dirs.size > 8) return []
  const hits: string[] = []
  const blobs = new Map<string, string>()
  const queue = [
    ...new Set(
      [...dirs].flatMap((prefix) =>
        paths.map((p) => files.get(prefix + p)).filter((sha): sha is string => !!sha),
      ),
    ),
  ]
  if (queue.length > 10) return []
  const fetchNext = async () => {
    let sha
    while ((sha = queue.shift())) {
      signal.throwIfAborted()
      const raw = await api(['api', base + 'blobs/' + sha, '--jq', '.content'], signal)
      blobs.set(sha, Buffer.from(raw, 'base64').toString('utf8'))
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, fetchNext))
  for (const prefix of dirs) {
    signal.throwIfAborted()
    const load = async (p: string) => blobs.get(files.get(prefix + p) ?? '') ?? ''
    if (
      o.browser
        ? o.url && (await domainEvidence(website(o.url).host, load))
        : await bundleEvidence(o, load)
    )
      hits.push(prefix.slice(0, -1) || '.')
  }
  return hits
}
export async function githubAgent(o: Origin, signal: AbortSignal): Promise<AgentResult> {
  const output = await gh(
    [
      'api',
      '--paginate',
      'user/repos?per_page=100&affiliation=owner,collaborator,organization_member',
      '--jq',
      '.[]|select(.permissions.push and (.archived|not))|[.full_name,(.homepage//"")]|@tsv',
    ],
    signal,
  )
  const list: Match[] = []
  for (const row of output.split('\n')) {
    const [repo, url] = row.split('\t')
    if (!repoPattern.test(repo)) continue
    const same = sameHomepage(o, url)
    list.push({
      repo,
      appRoot: '.',
      localPath: null,
      score: same ? 100 : similar(repo.split('/')[1], o) ? 20 : 0,
      reason: same ? 'GitHub homepage' : 'Possible repository',
    })
  }
  if (!list.some((m) => m.score === 100)) {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(4400)])
    await Promise.all(
      list
        .filter((m) => m.score === 20)
        .slice(0, 3)
        .map(async (m) => {
          const hits = await remoteEvidence(o, m.repo!, bounded).catch(() => [])
          for (const appRoot of hits) list.push({ ...m, appRoot, score: 100, reason: 'GitHub manifest' })
        }),
    )
  }
  return unique(list)
}
export function filterSuggestions(list: Match[], tokens: string[]) {
  const words = new Set(tokens.map((w) => w.toLowerCase()))
  return list.filter((m) => {
    if (m.score > 0) return true
    const labels = [m.localPath ? basename(m.localPath) : '', m.repo?.split('/')[1] ?? '']
    return labels.some((name) =>
      name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .some((part) => part.length >= 5 && words.has(part)),
    )
  })
}
export async function locate(
  o: Origin,
  links: ProjectLinks,
  primary: string,
  home: string,
  signal: AbortSignal,
  github = true,
  recognize?: () => Promise<string[]>,
): Promise<AgentResult> {
  signal.throwIfAborted()
  if (o.browser && o.url && website(o.url).local) return unique((await findSites(o.url)).matches)
  const saved = await links.lookup(o, signal)
  if (saved) return { match: saved, suggestions: [] }
  const result = await raceAgents(
    (s) => (github ? githubAgent(o, s) : Promise.resolve({ suggestions: [] })),
    (s) => localAgent(o, primary, home, s),
    signal,
  )
  if (result.match) return result
  signal.throwIfAborted()
  const tokens = recognize ? await recognize() : []
  signal.throwIfAborted()
  return { suggestions: filterSuggestions(result.suggestions, tokens) }
}
