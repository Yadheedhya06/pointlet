// Deliberately separate from every default test gate. One synthetic request, no retries.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { copySite, original } from '../tests/support/copySite'
import { git } from '../packages/workspaces/src/workspaceService'

if (process.argv.length !== 2)
  throw Error('This command only supports the built-in synthetic copy fixture')
const stamp = new Date().toISOString().replaceAll(':', '-')
const dir = join('.private', 'experiments', stamp)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const info = {
  stamp,
  case: 'TC-LIVE-COPY-001',
  commit: git(process.cwd(), 'rev-parse', 'HEAD'),
  budget: 1,
}
const save = (data: object) =>
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...info, ...data }, null, 2), { mode: 0o600 })
save({ status: 'started' })
console.log('Synthetic evidence', dir)
const { stage, co, source, untouched, b, close, db } = await copySite(true)
try {
  await stage('#status', 0.65, true)
  const req = await co.request('remove this line')
  assert.equal(req.scope.mode, 'workspace')
  assert.equal(source(), original)
  assert.equal(db.history(co.session.sessionId).length, 0)
  await co.submit(req)
  await co.done
  const run = co.latest!
  assert.equal(run.binding?.provider, 'codex')
  const summary = {
    model: run.binding.modelId,
    version: run.binding.runtimeVersion,
    turns: run.turn ? 1 : 0,
    usage: run.usage,
    state: run.state,
    issue: run.issue,
    checks: run.validation?.checks,
  }
  save({ status: 'checking', ...summary })
  assert.equal(run.state, 'ready-to-review', JSON.stringify(summary))
  assert.notEqual(source(), original)
  assert.equal(await b.page.locator('#status').count(), 0)
  assert.equal(await b.page.locator('#next').count(), 1)
  assert.equal(await b.page.locator('ul').getAttribute('aria-describedby'), 'next')
  await b.refresh()
  assert.equal(await b.page.locator('#status').count(), 0)
  const undo = await co.undo(req.changeRequestId)
  assert.equal(undo.decision, 'ready-to-review')
  assert.equal(source(), original)
  assert.equal(untouched(), original)
  await stage('#status', 0.65, true)
  assert.equal(co.ctx!.capture.image.contentDigest, run.context!.capture.image.contentDigest)
  assert.equal(db.history(co.session.sessionId).length, 1)
  save({ status: 'passed', ...summary, undo: undo.decision, sourceAndCropRestored: true })
  console.log('PASS', JSON.stringify(summary), undo.decision)
} catch (error) {
  save({
    status: 'failed',
    issue: co.latest?.issue,
    state: co.latest?.state,
    turns: co.latest?.turn ? 1 : 0,
    usage: co.latest?.usage,
  })
  throw error
} finally {
  await close()
}
