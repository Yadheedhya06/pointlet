import { once } from 'node:events'
import example from '../../examples/pointlet.project.example.json'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from '../../packages/workspaces/src/workspaceService'
import { findSites, website } from '../../packages/workspaces/src/website'

test('drop URL secrets, reject credentials, malformed schemes and misleading site names', () => {
  assert.equal(website('www.Example.com/shop?a=b#private').url, 'https://www.example.com/shop')
  assert.equal(website('localhost:4455/home').local, true)
  assert.equal(website('shop.localhost:4455').local, true)
  assert.equal(website('0.0.0.0:4300').local, true)
  assert.equal(website('http://[::1]:444/').local, true)
  assert.equal(website('https://localhost.evil.test/').local, false)
  for (const bad of [
    'https://me:pass@site.test',
    'javascript:alert(1)',
    'ftp://site.test',
    'file:///etc',
    'https://',
    '--help',
    '/tmp',
    'data:text/html,ok',
  ])
    assert.throws(() => website(bad))
})
test('a local URL resolves only by listening process, including spaces and nested app folders', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pointlet site '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  git(root, 'init', '-q')
  const site = join(root, 'apps/home')
  mkdirSync(site, { recursive: true })
  const res = await findSites('http://127.0.0.1:9088/?token=secret', {
    roots: [],
    listener: async (port) => {
      assert.equal(port, 9088)
      return [site, site]
    },
    github: async () => {
      throw Error('Local lookup contacted GitHub')
    },
  })
  assert.equal(res.matches.length, 1)
  assert.equal(res.matches[0].appRoot, 'apps/home')
  assert.equal(res.matches[0].reason, 'Listening server')
  assert(!JSON.stringify(res).includes('secret'))
  assert.equal(
    (await findSites('localhost:4050', { roots: [root], listener: async () => [] })).matches.length,
    0,
  )
})
test('public match uses canonical domains, GitHub homepage and remote identity. A name is only a hint', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'site-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const repo = (name: string) => {
    const root = join(home, name)
    mkdirSync(root)
    git(root, 'init', '-q')
    return root
  }
  const root = repo('mywork'),
    app = join(root, 'apps/site')
  mkdirSync(app, { recursive: true })
  writeFileSync(join(app, 'build.mjs'), '<link rel="canonical" href="https://www.target.test${path}">')
  git(root, 'remote', 'add', 'origin', 'git@github.com:Owner/Work.git')
  repo('target')
  const decoy = repo('other')
  writeFileSync(
    join(decoy, 'package.json'),
    JSON.stringify({ homepage: 'https://target.test.evil.test/' }),
  )
  writeFileSync(join(decoy, 'index.html'), '<a href="https://target.test">link</a>')
  symlinkSync(join(app, 'build.mjs'), join(decoy, 'build.mjs'))
  const github = async () => [
    { nameWithOwner: 'owner/work', homepageUrl: 'https://target.test' },
    { nameWithOwner: 'owner/another', homepageUrl: 'https://target.test' },
    { nameWithOwner: '--bad/repo', homepageUrl: 'https://target.test' },
  ]
  const { matches } = await findSites('https://target.test', { roots: [home], github })
  assert.equal(matches.length, 3)
  assert.equal(matches[0].appRoot, 'apps/site')
  assert.equal(matches[0].repo, 'Owner/Work')
  assert.equal(matches[1].repo, 'owner/another')
  assert.equal(matches[1].localPath, null)
  assert.equal(matches[2].reason, 'Similar name')
  assert.equal(
    (
      await findSites('https://target.test', {
        roots: [home],
        github: async () => {
          throw Error('offline')
        },
      })
    ).matches.length,
    2,
  )
})
test(
  'a real Mac listener resolves its working directory and cannot be reused after shutdown',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { spawn } = await import('node:child_process')
    const { realpathSync } = await import('node:fs')
    const { SiteProjects } = await import('../../packages/workspaces/src/siteProject')
    const { prepare } = await import('../../packages/workspaces/src/projectProfile')
    const { referencePreview } = await import('../../packages/workspaces/src/siteProject')
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'pl-listener-')))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const root = join(home, 'root'),
      app = join(root, 'web app')
    mkdirSync(app, { recursive: true })
    git(root, 'init', '-q')
    writeFileSync(join(app, 'index.html'), 'a page')
    git(root, 'add', '.')
    git(
      root,
      '-c',
      'user.name=Pointlet',
      '-c',
      'user.email=test@localhost',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'page',
    )
    const child = spawn(
      process.execPath,
      [
        '-e',
        "const s=require('node:http').createServer().listen(0,'127.0.0.1',()=>console.log(s.address().port))",
      ],
      { cwd: app, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    t.after(() => {
      if (child.exitCode === null && !child.signalCode) child.kill()
    })
    const [line] = await once(child.stdout, 'data')
    const url = 'http://127.0.0.1:' + Number(line)
    const result = await findSites(url)
    assert.deepEqual(
      result.matches.map((m) => [m.localPath, m.appRoot]),
      [[root, 'web app']],
    )
    const config = join(home, 'config.json')
    writeFileSync(
      config,
      JSON.stringify({
        ...example,
        repository: { ...example.repository, localPath: root, baseRef: 'HEAD' },
        frontend: { ...example.frontend, appRoot: '.', install: null },
      }),
    )
    const other = await prepare(home, config)
    const projects = new SiteProjects(home, {
      ...other,
      preview: referencePreview(other.w, website('https://fixture.test')),
    })
    const stale = await projects.lookup(url)
    await projects.lookup(url)
    await assert.rejects(projects.open(stale.matches[0].key), /STALE_SOURCE/)
    const fresh = await projects.lookup(url)
    const draft = await projects.open(fresh.matches[0].key)
    assert.equal(draft.profile.repository.localPath, root)
    assert.equal(draft.preview.reference, true)
    assert.notEqual(draft.w.root, root)
    writeFileSync(join(draft.w.appRoot, 'index.html'), 'draft')
    assert.equal(git(root, 'status', '--porcelain'), '')
    const closed = await projects.lookup(url)
    const exit = once(child, 'exit')
    child.kill()
    await exit
    await assert.rejects(projects.open(closed.matches[0].key), /DOCUMENT_CHANGED/)
  },
)
