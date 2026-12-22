import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { Capture } from '../../packages/context/src/captureService'
import { Store } from '../../packages/storage/src/eventStore'
import { Mock } from '../../packages/agents/src/mockAdapter'
import { Coordinator } from '../../packages/host/src/coordinator'
import { Validator } from '../../packages/validation/src/runner'
import { join } from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'
test('build, reload, scoped padding, peer regression gate, persisted Keep and Undo', async (t) => {
  const { browser: b, select, w, home, profile } = await setup(t),
    cap = new Capture(b)
  const store = new Store(join(home, 'db')),
    session = await store.create(w.projectId, w.workspaceId)
  const co = new Coordinator(store, session, cap, profile, new Mock(), home, new Validator(cap, profile))
  const s = await select('article')
  await co.stage(await cap.extract(s, await cap.capture(s)))
  const req = await co.request('Reduce padding')
  await co.submit(req)
  await co.done
  const run = co.latest!
  assert.equal(run.state, 'ready-to-review', JSON.stringify([run.issue, run.validation]))
  assert.ok(run.afterView!.value.startsWith('16px|'))
  assert.ok(run.afterView!.others[0].startsWith('28px|'))
  await co.keep(req.changeRequestId)
  assert.equal(store.history(session.sessionId)[0].state, 'accepted')
  const result = await co.undo(req.changeRequestId)
  assert.equal(result.decision, 'ready-to-review', JSON.stringify(result))
  for (const file of readdirSync(join(w.root, 'dist/assets')))
    assert.doesNotMatch(
      readFileSync(join(w.root, 'dist/assets', file), 'utf8'),
      /data-pl-node|pointlet-preview/,
    )
  store.close()
})
