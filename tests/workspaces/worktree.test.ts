import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Workspaces, git } from '../../packages/workspaces/src/workspaceService'
import { safePath } from '../../packages/workspaces/src/pathPolicy'
import { id } from '../../packages/contracts/src/schemas'
import type { WorkspaceInput } from '../../packages/contracts/src'
test('preparePreservesOriginalIndexAndWorktree and dirtySnapshotIsExplicit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pl test ')),
    service = new Workspaces(root + '-managed')
  const write = (v: string) => writeFileSync(join(root, 'tracked'), v)
  git(root, 'init', '-q')
  write('base')
  git(root, 'add', 'tracked')
  git(root, 'commit', '-qm', 'base')
  write('stage')
  git(root, 'add', 'tracked')
  write('dirty')
  writeFileSync(join(root, 'loose'), 'untracked')
  const before = git(root, 'status', '--porcelain')
  const input: WorkspaceInput = {
    projectId: id(),
    sourceRoot: root,
    baseRef: 'HEAD',
    mode: 'isolated-worktree',
    includeDirtySnapshot: false,
  }
  await assert.rejects(service.prepare({ ...input, includeDirtySnapshot: true }))
  const workspace = await service.prepare(input)
  assert.equal(readFileSync(join(workspace.root, 'tracked'), 'utf8'), 'base')
  const rev = await service.fingerprint(workspace.workspaceId)
  writeFileSync(join(workspace.root, 'tracked'), 'edited')
  assert.equal((await service.verifyRevision(rev)).valid, false)
  symlinkSync(root, join(workspace.root, 'escape'))
  assert.throws(() => safePath(workspace.root, 'escape/tracked'))
  assert.equal(git(root, 'status', '--porcelain'), before)
  assert.equal(git(root, 'show', ':tracked'), 'stage')
  assert.equal(readFileSync(join(root, 'tracked'), 'utf8'), 'dirty')
  assert.equal(readFileSync(join(root, 'loose'), 'utf8'), 'untracked')
})
