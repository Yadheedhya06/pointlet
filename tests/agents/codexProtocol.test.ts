import test from 'node:test'
import assert from 'node:assert/strict'
import { Lines, chooseModel, denial, classify } from '../../packages/agents/src/codexProcess'
test('fragmentation, unknown server messages and malformed lines fail closed', () => {
  const l = new Lines()
  assert.deepEqual(l.push('{"id":1,'), [])
  assert.equal(l.push('"result":{}}\n')[0].id, 1)
  assert.throws(() => l.push('null\n'))
  assert.throws(() => l.push('{not json}\n'))
  assert.deepEqual(denial('item/commandExecution/requestApproval'), { decision: 'decline' })
  assert.throws(() => denial('unknown'))
})
test('only supported image models and explicit account are used', () => {
  const model = { model: 'a', isDefault: true, inputModalities: ['text'] }
  assert.throws(() => chooseModel([model], null))
  assert.throws(() => chooseModel([{ ...model, inputModalities: ['image'] }], 'other'))
  assert.equal(chooseModel([{ ...model, inputModalities: ['image', 'text'] }], null), 'a')
  assert.equal(classify('usage limit reached'), 'PROVIDER_RATE_LIMIT')
  assert.equal(classify('login required'), 'PROVIDER_NOT_READY')
})
import { turnImages } from '../../packages/agents/src/turnImages'
import { Codex } from '../../packages/agents/src/codexAdapter'
import { Attachments } from '../../packages/storage/src/attachments'
test('the desktop model picker cannot select a model outside the discovered list or change the account', () => {
  const adapter = new Codex(new Attachments(), '/local')
  adapter.models = ['vision-a', 'vision-b']
  assert.throws(() => adapter.pick('invented'), /PROVIDER_NOT_READY/)
  adapter.pick('vision-b')
  assert.equal(adapter.requested, 'vision-b')
  assert.equal(adapter.selected, 'vision-b')
})

import { digest, id, now } from '../../packages/contracts/src/schemas'
import type { ImageAttachment, ChangeRequestId } from '../../packages/contracts/src'
test('each picked model gets high effort on its Codex thread and turn without changing the model', async () => {
  const store = new Attachments()
  const adapter = new Codex(store, process.cwd())
  adapter.models = ['first', 'second']
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const rpc = {
    async call(method: string, params: Record<string, unknown>) {
      calls.push({ method, params })
      if (method === 'thread/start')
        return {
          thread: { id: 'thread' },
          cwd: process.cwd(),
          model: params.model,
          sandbox: { type: 'workspaceWrite', networkAccess: false },
        }
      if (method === 'turn/start') return { turn: { id: 'turn' } }
      throw Error('unexpected request')
    },
    async next() {
      return {
        method: 'turn/completed',
        params: { threadId: 'thread', turn: { id: 'turn', status: 'completed', error: null } },
      }
    },
    async close() {},
  }
  // Replace the local process connection. No external provider turn or real screenshot.
  Object.assign(adapter, { bin: 'fake', open: async () => rpc })
  for (const model of adapter.models) {
    adapter.pick(model)
    const binding = await adapter.openSession({
      sessionId: id(),
      workspaceRoot: process.cwd(),
      modelId: model,
      binding: null,
      instructionPacket: '',
      executionPolicy: {
        approvedWritableRoots: [process.cwd()],
        network: 'disabled',
        approvalMode: 'documented-policy',
      },
    })
    const changeRequestId = id<ChangeRequestId>(),
      bytes = Buffer.from('synthetic')
    const image: ImageAttachment = {
      attachmentId: id(),
      captureId: id(),
      mimeType: 'image/png',
      widthPx: 1,
      heightPx: 1,
      byteLength: bytes.length,
      contentDigest: digest(bytes),
      createdAt: now(),
      storage: 'memory',
      expiresAt: null,
      status: 'available',
    }
    store.put(image.attachmentId, bytes)
    store.grant(image.attachmentId, changeRequestId)
    const content = Buffer.from('full page')
    const page: ImageAttachment = {
      ...image,
      attachmentId: id(),
      contentDigest: digest(content),
      byteLength: content.length,
    }
    store.put(page.attachmentId, content)
    const input = {
      attemptId: id<import('../../packages/contracts/src').ProviderTurn['attemptId']>(),
      changeRequestId,
      binding,
      instruction: 'edit',
      images: [image, page],
      contextPacket: '{}',
    }
    await assert.rejects(turnImages(store, input), /ATTACHMENT_EXPIRED/)
    store.grant(page.attachmentId, changeRequestId)
    for (const invalid of [
      image,
      { ...page, captureId: id<ImageAttachment['captureId']>() },
      { ...page, contentDigest: image.contentDigest },
      { ...page, byteLength: 0 },
    ]) {
      await assert.rejects(
        turnImages(store, { ...input, images: [image, invalid] }),
        /ATTACHMENT_EXPIRED/,
      )
    }
    const events = await Array.fromAsync(
      adapter.runTurn({
        attemptId: id(),
        changeRequestId,
        binding,
        instruction: 'edit',
        images: [image, page],
        contextPacket: '{}',
      }),
    )
    assert.equal(events.at(-1)?.type, 'completed')
    assert.equal(binding.modelId, model)
    assert.equal(binding.reasoningEffort, 'high')
    const [thread, turn] = calls.splice(0)
    assert.equal(thread.params.model, model)
    assert.deepEqual(thread.params.config, { model_reasoning_effort: 'high' })
    assert.equal(turn.params.effort, 'high')
    assert.deepEqual(
      (turn.params.input as { url?: string }[]).slice(2).map((x) => x.url),
      [bytes, content].map((b) => 'data:image/png;base64,' + b.toString('base64')),
    )
    await adapter.closeSession()
  }
})

test('passive warmup starts no thread, releases unused connections and honors the last model choice', async () => {
  const adapter = new Codex(new Attachments(), process.cwd())
  adapter.models = ['a', 'b']
  let opens = 0,
    closes = 0,
    threads = 0
  const fake = async () => {
    opens++
    return {
      async call(method: string, params: { model: string }) {
        assert.equal(method, 'thread/start')
        threads++
        return {
          thread: { id: 'warm' },
          cwd: process.cwd(),
          model: params.model,
          sandbox: { type: 'workspaceWrite', networkAccess: false },
        }
      },
      async close() {
        closes++
      },
    }
  }
  Object.assign(adapter, { bin: 'fake', open: fake })
  adapter.warm()
  adapter.warm()
  await adapter.cool()
  assert.deepEqual([opens, closes, threads], [1, 1, 0])
  adapter.warm()
  adapter.pick('b')
  const session = await adapter.openSession({
    sessionId: id(),
    workspaceRoot: process.cwd(),
    modelId: 'b',
    binding: null,
    instructionPacket: '',
    executionPolicy: {
      approvedWritableRoots: [process.cwd()],
      network: 'disabled',
      approvalMode: 'documented-policy',
    },
  })
  assert.equal(session.modelId, 'b')
  await adapter.cool()
  assert.deepEqual([opens, closes, threads], [2, 1, 1])
  await adapter.closeSession()
  assert.equal(closes, 2)
})

import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { RPC } from '../../packages/agents/src/codexProcess'

test(
  'declining optional Codex permissions keeps the turn alive for local work and Retry',
  { timeout: 10000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'pointlet-rpc-'))
    const bin = join(root, 'simulator.cjs')
    writeFileSync(
      bin,
      `#!/usr/bin/env node
const lines = require('node:readline').createInterface({input:process.stdin})
const send = (msg) => console.log(JSON.stringify(msg))
const methods = ['commandExecution','fileChange','permissions']
let index = 0
function next(){
  if(index===methods.length) {
    send({method:'turn/completed',params:{threadId:'test',turn:{id:'a',status:'completed'}}})
    return
  }
  send({id:'ask-'+index,method:'item/'+methods[index]+'/requestApproval',params:{threadId:'test',turnId:'a'}})
}
lines.on('line', line=>{
  const msg=JSON.parse(line)
  if(msg.method==='initialize') return send({id:msg.id,result:{}})
  if(msg.method==='initialized') return next()
  if(msg.method==='account/read') return send({id:msg.id,result:'alive'})
  if(msg.id!=='ask-'+index) process.exit(2)
  const expected=index===2?{permissions:{},scope:'turn'}:{decision:'decline'}
  require('node:assert/strict').deepEqual(msg.result,expected)
  index++
  next()
})
`,
      { mode: 0o700 },
    )
    const rpc = new RPC(root, bin)
    t.after(async () => {
      await rpc.close()
      rmSync(root, { recursive: true, force: true })
    })
    await rpc.init()
    assert.equal((await rpc.next()).method, 'turn/completed')
    assert.equal(await rpc.call('account/read', { refreshToken: false }), 'alive')
  },
)
