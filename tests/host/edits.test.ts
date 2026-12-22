import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { PNG } from 'pngjs'
import { Edits } from '../../apps/desktop/src/main/edits'
import { decodeScreen } from '../../apps/desktop/src/main/screen'
import { visualDraft } from '../../packages/workspaces/src/visualDraft'
import { Chrome } from '../../packages/browser/src/controlledChrome'
import { Capture } from '../../packages/context/src/captureService'
import { Coordinator } from '../../packages/host/src/coordinator'
import { Store } from '../../packages/storage/src/eventStore'
import { Mock } from '../../packages/agents/src/mockAdapter'
import { Validator } from '../../packages/validation/src/runner'
import type { ProviderTurn, ProviderEvent } from '../../packages/contracts/src'

async function until(fn: () => boolean) {
  const limit = Date.now() + 6000
  while (!fn()) {
    if (Date.now() > limit) throw Error('Timed out')
    await wait(10)
  }
}
async function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'pl-tasks-'))
  const {
    project: { w, profile, preview },
  } = visualDraft(home)
  const db = new Store(join(home, 'history'))
  const cap = new Capture(new Chrome(w, preview, home))
  const calls: ProviderTurn[] = []
  const block = Promise.withResolvers<void>()
  const interrupted = Promise.withResolvers<void>()
  const path = (name: string) => join(w.root, name + '.html')
  class Editor extends Mock {
    writesWorkspace = true
    async *runTurn(turn: ProviderTurn): AsyncIterable<ProviderEvent> {
      calls.push(turn)
      yield { type: 'started', attemptId: turn.attemptId, providerTurnId: turn.instruction }
      writeFileSync(path(turn.instruction), turn.instruction)
      if (turn.instruction === 'wait') await block.promise
      yield { type: 'completed', attemptId: turn.attemptId }
    }
    async interrupt() {
      interrupted.resolve()
      block.resolve()
    }
  }
  const owner = new Coordinator(
    db,
    await db.create(w.projectId, w.workspaceId),
    cap,
    profile,
    new Editor(),
    home,
    new Validator(cap, profile),
  )
  let resolves = 0
  const edits = new Edits({
    native: {
      keep: () => {},
      review: async () => false,
      visible: async () => undefined,
      release: () => {},
    },
    views: {
      owner: () => undefined,
      prepare: async () => ({ owner }),
      present: async () => {},
      release: async () => {},
      connect: async () => {},
    },
    resolve: async () => {
      resolves++
      return { owner }
    },
    writer: () => new Editor(),
    changed: () => {},
    focus: () => {},
    blur: () => {},
    mayShow: () => false,
    saved: async () => {},
    mismatch: () => {},
    notify: () => {},
  })
  t.after(async () => {
    block.resolve()
    await edits.close()
    db.close()
    rmSync(home, { recursive: true, force: true })
  })
  const enqueue = (text: string, url = 'https://site.test/', model = 'one') => {
    const token = randomUUID()
    const draft = decodeScreen({
      type: 'selection',
      token,
      display: '1',
      app: 'Chrome',
      bundle: 'com.google.Chrome',
      browser: true,
      url,
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      widthPx: 20,
      heightPx: 20,
      png: PNG.sync.write(new PNG({ width: 20, height: 20 })).toString('base64'),
    })
    edits.enqueue({ draft, text, choice: { provider: 'codex', model, tier: '', effort: '' } })
    return token
  }
  return { edits, enqueue, calls, block, path, db, interrupted, resolves: () => resolves }
}

test('different tabs and paths reuse one thread, preserve request order and isolate other origins and models', async (t) => {
  const { edits, enqueue, calls, block, resolves, path, db } = await setup(t)
  const first = enqueue('wait')
  await until(() => existsSync(path('wait')))
  const second = enqueue('page', 'https://site.test/pricing')
  const cancelled = enqueue('stale', 'https://site.test/')
  assert.equal(edits.activity.running, 3)
  edits.invalidate(cancelled)
  assert.equal(edits.activity.running, 2)
  block.resolve()
  await until(() => !edits.busy)
  assert.equal(resolves(), 1)
  assert.deepEqual(
    calls.map((c) => c.instruction),
    ['wait', 'page'],
  )
  assert.equal(calls[0].binding.providerSessionId, calls[1].binding.providerSessionId)
  assert.notEqual(calls[0].images[0].captureId, calls[1].images[0].captureId)
  assert.equal(JSON.parse(calls[1].contextPacket).website, 'https://site.test/pricing')
  enqueue('separate', 'https://other.test/')
  enqueue('newmodel', 'https://site.test/', 'two')
  await until(() => !edits.busy)
  assert.equal(new Set(calls.map((c) => c.binding.providerSessionId)).size, 3)
  assert.equal(db.pendingDrafts().length, 4)
  edits.invalidate(first)
  await until(() => !edits.busy)
  assert(!existsSync(path('wait')))
  assert.equal(readFileSync(path('page'), 'utf8'), 'page')
  edits.invalidate(second)
  await until(() => !edits.busy)
  assert.equal(db.pendingDrafts().length, 2)
  await edits.close()
  assert.equal(db.pendingDrafts().length, 0)
})
test('closing the source tab interrupts a writer, rolls back partial bytes and continues the other tab', async (t) => {
  const { edits, enqueue, calls, path, interrupted } = await setup(t)
  const token = enqueue('wait')
  await until(() => existsSync(path('wait')))
  enqueue('second')
  edits.invalidate(token)
  await Promise.race([
    interrupted.promise,
    wait(3000, undefined, { ref: false }).then(() => {
      throw Error('interrupt missing')
    }),
  ])
  await until(() => !edits.busy)
  assert(!existsSync(path('wait')))
  assert.equal(readFileSync(path('second'), 'utf8'), 'second')
  assert.equal(calls.length, 2)
  assert.equal(edits.activity.items.length, 1)
})
