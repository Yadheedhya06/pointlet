import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepare } from '../../packages/workspaces/src/projectProfile'
import { fingerprint, git } from '../../packages/workspaces/src/workspaceService'

test('frozen fixture install preserves committed files and the workspace revision', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-install-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const { w } = await prepare(home)
  assert.equal(git(w.root, 'status', '--porcelain'), '')
  assert.equal(fingerprint(w).workspaceRevision, w.workspaceRevision)
})
