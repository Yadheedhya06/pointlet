import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  githubRepo,
  localMatch,
  localAgent,
  ProjectLinks,
  identity,
  raceAgents,
} from '../../packages/workspaces/src/projectLinks'
import { git } from '../../packages/workspaces/src/workspaceService'
const target = {
  app: 'Browser',
  bundle: 'org.example.browser',
  browser: true,
  url: 'https://example.org/products?q=private#abc',
}
const match = {
  appRoot: '.',
  repo: 'user/account',
  reason: 'Connected',
  score: 100,
  localPath: '/project',
}
test('the first verified match cancels the other search, never a future request', async () => {
  for (const ghFirst of [true, false]) {
    const order: string[] = []
    let aborted = false
    const slow = async (s: AbortSignal) => {
      order.push('slow')
      return new Promise<{ suggestions: never[] }>((resolve) =>
        s.addEventListener('abort', () => {
          aborted = true
          resolve({ suggestions: [] })
        }),
      )
    }
    const fast = async () => {
      order.push('fast')
      return { match, suggestions: [] }
    }
    const signal = new AbortController().signal
    const result = await raceAgents(ghFirst ? fast : slow, ghFirst ? slow : fast, signal)
    assert.equal(result.match, match)
    assert.deepEqual(order, ghFirst ? ['fast', 'slow'] : ['slow', 'fast'])
    assert(aborted && !signal.aborted)
  }
})
test('weak suggestions, search errors, aborts and late completions never select a repository', async () => {
  const weak = async () => ({ match: { ...match, score: 99 }, suggestions: [match] })
  const ctrl = new AbortController()
  const result = await raceAgents(
    weak,
    async () => {
      throw Error('offline')
    },
    ctrl.signal,
  )
  assert.equal(result.match, undefined)
  const wait = Promise.withResolvers<{ match: typeof match; suggestions: never[] }>()
  const request = raceAgents(
    () => wait.promise,
    () => wait.promise,
    ctrl.signal,
  )
  ctrl.abort()
  wait.resolve({ match, suggestions: [] })
  await assert.rejects(request, /CANCELLED/)
})
test('a domain must match exactly, ties stay unresolved, moved roots and changed remotes invalidate maps', async (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'pointlet-links-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const make = (n: string, domain: string) => {
    const path = join(home, n)
    const app = join(path, 'apps/site')
    mkdirSync(app, { recursive: true })
    git(path, 'init', '-q')
    writeFileSync(join(app, 'CNAME'), domain)
    return { app, path }
  }
  const real = make('product', 'example.org'),
    lookalike = make('example', 'example.org.evil.com')
  const search = () => localAgent(target, '', home, new AbortController().signal, [home])
  assert.equal((await search()).match?.appRoot, 'apps/site')
  // The post-clone verification deliberately restricts search to the just-opened checkout.
  const clone = await localAgent(target, real.path, home, new AbortController().signal, [real.path])
  assert.equal(clone.match?.appRoot, 'apps/site')
  assert.equal(identity(target), 'https://example.org')
  const links = new ProjectLinks(home)
  await links.save(target, localMatch(real.app))
  const restored = new ProjectLinks(home)
  assert.equal((await restored.lookup(target))?.localPath, real.path)
  assert.equal(await restored.lookup({ ...target, url: 'https://example.org.evil.com' }), undefined)
  writeFileSync(join(lookalike.app, 'CNAME'), 'example.org')
  assert.equal((await search()).match, undefined)
  git(real.path, 'remote', 'add', 'origin', 'https://github.com/elsewhere/example.git')
  assert.equal(await restored.lookup(target), undefined)
  await links.save(target, localMatch(real.app))
  renameSync(real.path, real.path + '.old')
  make('product', 'example.org')
  assert.equal(await links.lookup(target), undefined)
  links.remove(identity(target))
  assert.equal(new ProjectLinks(home).entries.length, 0)
})
test('bundle IDs resolve apps without trusting app names, symlink manifests or browser names', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pointlet-bundle-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'sample')
  mkdirSync(project)
  git(project, 'init', '-q')
  const o = { app: 'Mail', bundle: 'dev.sample.desktop', browser: false, url: '' }
  const search = () => localAgent(o, '', root, new AbortController().signal, [project])
  writeFileSync(join(root, 'decoy'), JSON.stringify({ build: { appId: o.bundle } }))
  symlinkSync(join(root, 'decoy'), join(project, 'package.json'))
  assert.equal((await search()).match, undefined)
  rmSync(join(project, 'package.json'))
  writeFileSync(join(project, 'package.json'), JSON.stringify({ build: { appId: o.bundle } }))
  assert.equal((await search()).match?.localPath, project)
  assert.equal(identity({ ...target, url: '' }), '')
})
test('rejects forged GitHub links, options, redirects, paths, and credential-bearing inputs', () => {
  for (const input of [
    'https://github.com.attacker.dev/x/y',
    'https://user@github.com/x/y',
    '--help/x',
    'owner/../x',
    'file:///tmp/repo',
    'owner/repo?ref',
    'a/b/pulls',
    'a/b..c',
  ])
    assert.throws(() => githubRepo(input))
  assert.equal(githubRepo('https://github.com/owner/name.git'), 'owner/name')
})

import { filterSuggestions } from '../../packages/workspaces/src/projectLinks'
import { suggestProject } from '../../packages/agents/src/projectRank'
test('screen words can suggest but never auto-select even a perfect name match', async () => {
  const derived = { ...match, score: 0, repo: 'org/example-mobile', localPath: null }
  assert.deepEqual(filterSuggestions([derived], ['mobile1', 'exam']), [])
  assert.deepEqual(filterSuggestions([derived], ['EXAMPLE']), [derived])
  const s = new AbortController().signal
  assert.equal((await suggestProject(target, [derived], s))?.score, 0)
  assert.equal(githubRepo('github.com/org/name'), 'org/name')
})
test('ranking receives only project labels and host. Malformed or late decisions cannot change authority', async () => {
  const signal = new AbortController().signal
  const choices = [
    { ...match, score: 20, localPath: '/Users/example/secret-folder/app', repo: 'personal/alpha' },
    { ...match, score: 20, localPath: null, repo: 'org/beta' },
  ]
  const result = await suggestProject(target, choices, signal, async (prompt) => {
    assert(!/Users|personal|secret-folder|private|products/.test(prompt))
    assert(prompt.includes('example.org'))
    return '{"index":1}'
  })
  assert.equal(result, choices[1])
  for (const text of [
    '{"index":99}',
    '{"index":0,"url":"https://malicious.example"}',
    '{"index":"1"}',
    '{"index":-1}',
    'go ahead!',
  ]) {
    assert.equal(await suggestProject(target, choices, signal, async () => text), undefined)
  }
  const parent = new AbortController()
  const pending = suggestProject(target, choices, parent.signal, async () => new Promise(() => {}))
  parent.abort()
  await assert.rejects(pending, /abort/i)
})
test('a remote alone cannot preserve a removed domain, and localhost bindings never follow a reused port', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'pointlet-identity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-q')
  git(dir, 'remote', 'add', 'origin', 'https://github.com/user/example.git')
  const m = localMatch(dir)
  const links = new ProjectLinks(dir)
  writeFileSync(join(dir, 'CNAME'), 'example.org')
  await links.save(target, m)
  assert(await links.lookup(target))
  writeFileSync(join(dir, 'CNAME'), 'different.example.org')
  assert.equal(await links.lookup(target), undefined)
  const loop = { ...target, url: 'http://localhost:3398/' }
  await links.save(loop, m, true)
  assert.equal(await links.lookup(loop), undefined)
})

import { remoteEvidence } from '../../packages/workspaces/src/projectLinks'
test('GitHub-only nested web and desktop projects require exact metadata, with no path-derived commands', async () => {
  const targetApp = { browser: false, url: '', app: 'Calendar', bundle: 'dev.calendar.desktop' }
  const files = ['apps/site/public/CNAME', 'apps/native/package.json', 'apps/../Info.plist', 'README.md']
  const data = ['example.org', '{"build":{"appId":"dev.calendar.desktop"}}', '', '']
  const requests: string[] = []
  const api = async (args: string[]) => {
    requests.push(args[1])
    if (args[1].includes('trees/'))
      return JSON.stringify(files.map((path, i) => ({ path, sha: String(i).repeat(40) })))
    return Buffer.from(data[Number(args[1].at(-1))]).toString('base64')
  }
  const s = new AbortController().signal
  assert.deepEqual(await remoteEvidence(targetApp, 'o/app', s, api), ['apps/native'])
  assert.deepEqual(await remoteEvidence(target, 'o/app', s, api), ['apps/site'])
  assert.deepEqual(
    await remoteEvidence({ ...target, url: 'https://example.org.evil.example' }, 'o/app', s, api),
    [],
  )
  assert(!requests.some((s) => s.endsWith('2') || s.endsWith('3')))
  await assert.rejects(remoteEvidence(targetApp, '../file', s, api))
})

import { backendOnly, webCandidates, wrongProject } from '../../packages/workspaces/src/webSource'
test('an API suggestion and its remote twin cannot link a page, a frontend in the same repo can', async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'web-source-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const service = join(dir, 'service')
  mkdirSync(service)
  git(service, 'init', '-q')
  const links = new ProjectLinks(dir)
  const candidate = { ...match, localPath: service }
  await links.save(target, candidate, true)
  assert.equal(links.entries.length, 1)
  writeFileSync(join(service, 'nest-cli.json'), '{}')
  git(service, 'add', 'nest-cli.json')
  assert.equal(backendOnly(service), true)
  assert.deepEqual(webCandidates([candidate, { ...candidate, localPath: null }]), [])
  links.pruneBackends()
  assert.equal(new ProjectLinks(dir).entries.length, 0)
  await links.save(target, candidate, true)
  assert.equal(links.entries.length, 0)
  writeFileSync(join(service, 'App.tsx'), 'export default ()=><main/>')
  git(service, 'add', 'App.tsx')
  assert.equal(backendOnly(service), false)
  await links.save(target, candidate, true)
  links.forget(target, service, 'apps/other')
  assert.equal(links.entries.length, 1)
  links.forget(target, service, '.')
  assert.equal(links.entries.length, 0)
  assert(!wrongProject('Done. POINTLET_PROJECT_MISMATCH quoted from the page'))
  assert(wrongProject('POINTLET_PROJECT_MISMATCH — this is a data service'))
})
