import { Store } from '../../packages/storage/src/eventStore'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { id } from '../../packages/contracts/src/schemas'
import type { ChangeRequest } from '../../packages/contracts/src'
test('duplicate command, conflict, transactional rollback, ordered reconnect, restart and stale attempt', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'pl-store-')), 'db')
  let db = new Store(path)
  const s = await db.create(id(), id())
  const req = {
    commandId: id(),
    sessionId: s.sessionId,
    workspaceId: s.workspaceId,
    projectId: s.projectId,
    changeRequestId: id(),
    instruction: 'Compact',
  } as ChangeRequest
  const a = db.accept(req)
  assert.equal(db.accept(req).receipt.duplicateOf, req.commandId)
  assert.throws(() => db.accept({ ...req, instruction: 'Other' }))
  assert.throws(() => db.accept({ ...req, commandId: id(), changeRequestId: id() }), /BUSY/)
  assert.equal(db.history(s.sessionId).length, 1)
  db.record(a.run, 'running', { effect: 'claimed' })
  const old = a.run
  db.close()
  db = new Store(path)
  assert.equal(db.history(s.sessionId)[0].state, 'recovery-required')
  assert.throws(() => db.record(old, 'ready-to-review'))
  const events = await Array.fromAsync(db.events(s.sessionId, 1))
  assert.deepEqual(
    events.map((x) => x.type),
    ['running', 'recovery-required'],
  )
  assert.equal(db.accept(req).receipt.duplicateOf, req.commandId)
  db.close()
  db = new Store(path)
  assert.equal(db.history(s.sessionId)[0].state, 'recovery-required')
  assert.throws(() => db.record(old, 'ready-to-review'))
  assert.ok(db.accept({ ...req, commandId: id(), changeRequestId: id() }).receipt.accepted)
  db.close()
})
