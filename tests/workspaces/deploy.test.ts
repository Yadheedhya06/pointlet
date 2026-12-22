import { digest } from '../../packages/contracts/src/schemas'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from '../../packages/workspaces/src/workspaceService'
import { Snapshots } from '../../packages/workspaces/src/checkpoints'
import { deploy, deploymentFiles } from '../../packages/workspaces/src/deploy'
import type { PreparedWorkspace } from '../../packages/contracts/src'

function setup(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-deploy-')))
  const store = mkdtempSync(join(tmpdir(), 'pointlet-snapshot-'))
  t.after(() => {
    for (const dir of [root, store]) rmSync(dir, { recursive: true, force: true })
  })
  const file = join(root, 'page.css')
  writeFileSync(file, 'original')
  git(root, 'init', '-q')
  git(root, 'add', 'page.css')
  git(
    root,
    '-c',
    'user.email=test@example.com',
    '-c',
    'user.name=Fixture',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-qm',
    'base',
  )
  git(root, 'remote', 'add', 'origin', 'https://github.com/test/fixture.git')
  const w = { root, appRoot: root, headOid: git(root, 'rev-parse', 'HEAD') } as PreparedWorkspace
  const s = new Snapshots(root, store, root, true)
  const snapshot = () => s.take()
  const before = snapshot()
  writeFileSync(file, 'reviewed')
  const draft = { w, snapshot, before, after: snapshot() }
  const writes: any[] = []
  const api = async (path: string, body?: object) => {
    if (body) {
      writes.push(body)
      return { data: { createCommitOnBranch: { commit: { oid: 'result' } } } }
    }
    if (path.endsWith('/commits/main')) return { sha: w.headOid }
    assert.equal(path, 'repos/test/fixture')
    return { permissions: { push: true }, full_name: 'test/fixture', default_branch: 'main' }
  }
  return { root, file, draft, writes, api }
}
test('Cancel never publishes. Confirmation binds the reviewed bytes, repo, branch and expected remote SHA', async (t) => {
  const { draft, api, writes } = setup(t)
  assert.equal(await deploy(draft, async () => false, api), false)
  assert.equal(writes.length, 0)
  assert(
    await deploy(
      draft,
      async (repo, branch, paths) => {
        assert.equal(repo, 'test/fixture')
        assert.equal(branch, 'main')
        assert.deepEqual(paths, ['page.css'])
        return true
      },
      api,
    ),
  )
  assert.equal(writes.length, 1)
  const input = writes[0].variables.input
  assert.equal(input.expectedHeadOid, draft.w.headOid)
  assert.deepEqual(input.fileChanges, {
    additions: [{ path: 'page.css', contents: Buffer.from('reviewed').toString('base64') }],
    deletions: [],
  })
})
test('an edit during confirmation or a moved default branch aborts the commit', async (t) => {
  const { file, draft, api, writes } = setup(t)
  await assert.rejects(
    deploy(
      draft,
      async () => true,
      async (p, b) => (p.includes('commits/') ? { sha: 'moved' } : api(p, b)),
    ),
    /DEPLOY_CONFLICT/,
  )
  await assert.rejects(
    deploy(
      draft,
      async () => {
        writeFileSync(file, 'changed')
        return true
      },
      api,
    ),
    /DEPLOY_CONFLICT/,
  )
  assert.deepEqual(writes, [])
})
test('unrelated files, secrets, preexisting edits and links cannot slip into a deployment', (t) => {
  const { root, file, draft } = setup(t)
  const other = join(root, '.env.private')
  writeFileSync(other, 'private')
  assert.throws(() => deploymentFiles(draft))
  unlinkSync(other)
  writeFileSync(file, 'dirty')
  const before = draft.snapshot()
  writeFileSync(file, 'reviewed')
  assert.throws(() => deploymentFiles({ ...draft, before }))
  unlinkSync(file)
  symlinkSync('/etc/hosts', file)
  assert.throws(() => deploymentFiles({ ...draft, after: draft.snapshot() }))
})
test('a previous draft in another file neither blocks nor leaks into the reviewed commit', async (t) => {
  const { draft, root, writes, api } = setup(t)
  writeFileSync(join(root, 'old.css'), 'not part of the selection')
  await deploy(draft, async () => true, api)
  assert.deepEqual(
    writes[0].variables.input.fileChanges.additions.map((x: any) => x.path),
    ['page.css'],
  )
})
test('production branch and newer unrelated commits are supported, overlapping remote changes stop before writing', async (t) => {
  const { draft, writes, api } = setup(t)
  const sha = 'b'.repeat(40)
  let data = 'original'
  const remote = async (path: string, body?: object): Promise<any> => {
    if (path.includes('deployments?'))
      return [{ production_environment: true, ref: 'refs/heads/live', sha, id: 73 }]
    if (path.includes('/statuses?')) return [{ state: 'success' }]
    if (path.endsWith('branches/live')) return { name: 'live' }
    if (path.endsWith('commits/live')) return { sha }
    if (path.includes('/git/trees/'))
      return {
        tree: [
          { type: 'blob', mode: '100644', path: 'page.css', size: data.length, sha: 'c'.repeat(40) },
        ],
      }
    if (path.includes('/git/blobs/'))
      return { encoding: 'base64', content: Buffer.from(data).toString('base64') }
    return api(path, body)
  }
  assert(await deploy(draft, async (_r, branch) => branch === 'live', remote))
  const input = writes[0].variables.input
  assert.equal(input.expectedHeadOid, sha)
  assert.equal(input.branch.branchName, 'live')
  data = 'a concurrent writer'
  await assert.rejects(
    deploy(draft, async () => true, remote),
    /DEPLOY_FILE_CHANGED/,
  )
  assert.equal(writes.length, 1)
})

import { applyLocal } from '../../packages/workspaces/src/deploy'
import { readFileSync, existsSync } from 'node:fs'
test('local application transfers only reviewed files, never stages, and refuses intervening edits', (t) => {
  const { root, draft } = setup(t)
  git(root, 'remote', 'remove', 'origin')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'local apply-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'user folder')
  git(root, 'worktree', 'add', '--detach', source, 'HEAD')
  const contents = join(source, 'page.css')
  const blobs = join(dir, 'blobs')
  new Snapshots(root, blobs, root, true).take()
  writeFileSync(contents, 'independent')
  assert.throws(() => applyLocal(draft, source, blobs), /DEPLOY_CONFLICT/)
  assert.equal(readFileSync(contents, 'utf8'), 'independent')
  writeFileSync(contents, 'original')
  writeFileSync(join(source, 'new.txt'), 'preserve')
  assert(applyLocal(draft, source, blobs))
  assert(!existsSync(join(blobs, digest(Buffer.from('preserve')))))
  assert.equal(readFileSync(contents, 'utf8'), 'reviewed')
  assert.equal(readFileSync(join(source, 'new.txt'), 'utf8'), 'preserve')
  assert.equal(git(source, 'diff', '--cached', '--name-only'), '')
})

test('selective deployment publishes the chosen change only and rechecks the combined draft', async (t) => {
  const { draft, api, writes, file } = setup(t)
  const { planEdits } = await import('../../packages/workspaces/src/previewStack')
  const store = mkdtempSync(join(tmpdir(), 'selective-'))
  t.after(() => rmSync(store, { recursive: true, force: true }))
  const snapshots = new Snapshots(draft.w.root, store, draft.w.root, true)
  const take = (v: string) => {
    writeFileSync(file, v)
    return snapshots.take()
  }
  const a = take('original'),
    b = take('original + first'),
    c = take('second + first')
  const first = { before: a, after: b },
    second = { before: b, after: c }
  const plan = planEdits(snapshots, [first, second], new Set([second]), true)
  const selected = {
    ...draft,
    before: plan.base,
    after: plan.selected,
    projection: { snapshots, current: plan.live },
  }
  await deploy(selected, async () => true, api)
  assert.deepEqual(writes[0].variables.input.fileChanges.additions, [
    { path: 'page.css', contents: Buffer.from('second').toString('base64') },
  ])
  await assert.rejects(
    deploy(
      selected,
      async () => {
        writeFileSync(file, 'external')
        return true
      },
      api,
    ),
    /DEPLOY_CONFLICT/,
  )
  assert.equal(writes.length, 1)
})
