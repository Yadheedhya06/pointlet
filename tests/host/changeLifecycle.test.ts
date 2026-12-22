import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../browser/setup'
import { Capture } from '../../packages/context/src/captureService'
import { Store } from '../../packages/storage/src/eventStore'
import { Mock } from '../../packages/agents/src/mockAdapter'
import { Coordinator } from '../../packages/host/src/coordinator'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
test('host applies once, checks before Keep, restores and reconciles failed providers', async (t) => {
  const { browser: b, select, w, home, profile } = await setup(t),
    cap = new Capture(b)
  const store = new Store(join(home, 'db')),
    session = await store.create(w.projectId, w.workspaceId)
  const file = join(w.root, 'src/pages/Dashboard.tsx'),
    base = readFileSync(file, 'utf8')
  const mock = new Mock(),
    co = new Coordinator(store, session, cap, profile, mock, home, {
      baseline: async () => [],
      verify: async (run, undo) => ({
        changeRequestId: run.req.changeRequestId,
        decision: 'ready-to-review',
        checks: [],
        repairAttemptsUsed: 0,
      }),
    })
  const stage = async () => {
    await b.refresh()
    const s = await select('article')
    await co.stage(await cap.extract(s, await cap.capture(s)))
    return co.request('Reduce padding')
  }
  const req = await stage()
  assert.equal(mock.calls, 0)
  await co.submit(req)
  assert.equal((await co.submit(req)).duplicateOf, req.commandId)
  await assert.rejects(co.submit({ ...req, commandId: crypto.randomUUID() as never }), /BUSY/)
  await co.done
  assert.equal(mock.calls, 1)
  assert.equal(co.latest!.state, 'ready-to-review')
  assert.match(readFileSync(file, 'utf8'), /Monthly requests.*variant="compact"/)
  await co.keep(req.changeRequestId)
  await co.undo(req.changeRequestId)
  assert.equal(readFileSync(file, 'utf8'), base)
  for (const mode of ['empty', 'disconnect', 'rate', 'auth', 'outside', 'cancel'] as const) {
    mock.mode = mode
    const next = await stage()
    await co.submit(next)
    if (mode === 'cancel') {
      await mock.written
      await co.cancel(next.changeRequestId)
    }
    await co.done
    const run = co.latest!
    assert.notEqual(run.state, 'ready-to-review')
    if (mode === 'disconnect') assert.equal(run.effect, 'outcome-unknown')
    if (mode === 'outside' || mode === 'cancel') {
      assert.ok(run.diff)
      await co.undo(next.changeRequestId)
      assert.equal(readFileSync(file, 'utf8'), base)
    } else assert.ok(run.issue)
  }
  mock.mode = 'empty'
  const manual = await stage()
  const unrelated = join(w.root, 'later.txt')
  const originalTurn = mock.runTurn.bind(mock)
  mock.runTurn = async function* (turn) {
    writeFileSync(unrelated, 'other writer')
    writeFileSync(file, base + '// in-flight user edit')
    yield* originalTurn(turn)
  }
  await co.submit(manual)
  await co.done
  await assert.rejects(co.undo(manual.changeRequestId), /UNDO_CONFLICT/)
  assert.equal(readFileSync(unrelated, 'utf8'), 'other writer')
  assert.equal(readFileSync(file, 'utf8'), base + '// in-flight user edit')
  store.close()
})
test('restart after host rename recovers only the intended digest and preserves later work', async (t) => {
  const { browser: b, select, w, home, profile } = await setup(t)
  const cap = new Capture(b),
    path = join(home, 'events.db'),
    mock = new Mock()
  const checks = {
    baseline: async () => [],
    verify: async () => {
      throw Error('No runtime validation in recovery test')
    },
  }
  let db = new Store(path)
  const session = await db.create(w.projectId, w.workspaceId)
  let co = new Coordinator(db, session, cap, profile, mock, home, checks)
  const s = await select('article'),
    ctx = await cap.extract(s, await cap.capture(s))
  await co.stage(ctx)
  const req = await co.request('Reduce padding'),
    { run } = db.accept(req, ctx)
  const before = co.snapshots.take(),
    p = req.scope.allowedPaths[0],
    record = before.find((x) => x.path === p)!
  const { digest, id } = await import('../../packages/contracts/src/schemas')
  const original = readFileSync(join(w.root, p)),
    patch = Buffer.concat([original, Buffer.from('\n')])
  db.record(run, 'reconciling', {
    checkpoint: {
      workspaceId: w.workspaceId,
      checkpointId: id(),
      changeRequestId: req.changeRequestId,
      before,
      after: [],
      beforeFence: s.fence,
      afterFence: null,
      status: 'captured',
    },
    intent: { path: p, hash: digest(patch), mode: record.mode! },
  })
  co.snapshots.write(p, patch, record.mode!, record.digest)
  db.close()
  writeFileSync(join(w.root, 'other.txt'), 'someone else')
  db = new Store(path)
  co = new Coordinator(db, session, cap, profile, mock, home, checks)
  assert.equal(co.latest?.state, 'recovery-required')
  assert.equal(mock.calls, 0)
  await co.undo(req.changeRequestId)
  assert.deepEqual(readFileSync(join(w.root, p)), original)
  assert.equal(readFileSync(join(w.root, 'other.txt'), 'utf8'), 'someone else')
  assert.equal(co.latest?.undoValidation?.decision, 'needs-review')
  db.close()
})
