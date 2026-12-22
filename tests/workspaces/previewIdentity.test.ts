import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyPage } from '../../packages/workspaces/src/previewSupervisor'
test('rejectsUnverifiedExistingUrl', () => {
  const a = { origin: 'http://127.0.0.1:4317', workspaceId: 'A', previewId: 'one', generation: 1 }
  assert.throws(() => verifyPage(a, a.origin + '/dashboard', { ...a, workspaceId: 'B' }))
  assert.throws(() => verifyPage(a, 'https://fake.test', a))
  assert.throws(() => verifyPage(a, a.origin, null))
  assert.doesNotThrow(() => verifyPage(a, a.origin + '/dashboard', a))
})
import { prepare } from '../../packages/workspaces/src/projectProfile'
import { startPreview } from '../../packages/workspaces/src/previewSupervisor'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('served module comes only from the isolated workspace', async () => {
  const { w, profile } = await prepare(mkdtempSync(join(tmpdir(), 'pl-')))
  const preview = await startPreview(w, profile)
  try {
    const file = 'src/pages/Dashboard.tsx',
      original = join(profile.repository.localPath, file)
    writeFileSync(
      join(w.root, file),
      readFileSync(original, 'utf8').replace('Monthly requests', 'Isolated sentinel'),
    )
    const served = await (await fetch(preview.current.origin + '/' + file)).text()
    assert.ok(served.includes('Isolated sentinel'))
    assert.ok(!readFileSync(original, 'utf8').includes('Isolated sentinel'))
  } finally {
    await preview.close()
  }
})
