import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { copySite, original } from '../support/copySite'
import { Mock } from '../../packages/agents/src/mockAdapter'
import type { ProviderSessionInput, ProviderTurn, ProviderEvent } from '../../packages/contracts/src'

class CodingAgent extends Mock {
  readonly writesWorkspace = true
  cwd = ''
  message = ''
  handler: (t: ProviderTurn) => Promise<void> = async () => {}
  override async openSession(input: ProviderSessionInput) {
    this.cwd = input.workspaceRoot
    assert.deepEqual(input.executionPolicy.approvedWritableRoots, [this.cwd])
    return super.openSession(input)
  }
  override async *runTurn(t: ProviderTurn): AsyncIterable<ProviderEvent> {
    this.calls++
    this.message = t.instruction
    const attemptId = t.attemptId
    yield { type: 'started', attemptId, providerTurnId: 'synthetic-agent' }
    await this.handler(t)
    yield { type: 'text', attemptId, text: 'Updated the layout in the selected project.' }
    yield { type: 'completed', attemptId }
  }
}
const prompt = 'Remove the lines on both sides, align the words to left and make them grey'
test('hands the original words, selected pixels, pseudo-elements and folder to a writer and shows its actual changes', async (t) => {
  const agent = new CodingAgent()
  const { stage, b, co, source, untouched, close, w, cap } = await copySite(false, agent)
  t.after(close)
  const css = () => readFileSync(join(w.appRoot, 'page.css'), 'utf8')
  const base = css()
  const measure = () =>
    b.page.locator('#heading').evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return [
        getComputedStyle(el).color,
        Math.round(range.getBoundingClientRect().x - el.getBoundingClientRect().x),
        getComputedStyle(el, '::before').content,
        getComputedStyle(el, '::after').content,
        el.textContent,
      ]
    })
  const before = await measure()
  assert(Number(before[1]) > 150)
  await stage('#heading', 1, true)
  const req = await co.request(prompt)
  let overview: ProviderTurn['images'][number] | undefined
  agent.handler = async (turn) => {
    overview = turn.images[1]
    assert.equal(agent.cwd, w.appRoot)
    assert.equal(turn.instruction, prompt)
    assert.equal(turn.images.length, 2)
    assert.equal(turn.images[0].captureId, turn.images[1].captureId)
    assert.notEqual(turn.images[0].attachmentId, turn.images[1].attachmentId)
    assert(turn.images[1].heightPx > turn.images[0].heightPx)
    assert.equal(JSON.parse(turn.contextPacket).images[1].role, 'full page')
    assert.match(turn.contextPacket, /::before/)
    assert.match(turn.contextPacket, /::after/)
    assert(
      (await cap.store.readAuthorized(turn.images[0].attachmentId, turn.changeRequestId)).length > 100,
    )
    writeFileSync(
      join(agent.cwd, 'page.css'),
      base +
        '\n#heading {display:block;text-align:left;color:#686868}#heading::before,#heading::after{content:none}',
    )
  }
  await co.submit(req)
  await co.done
  assert(overview)
  assert.throws(() => cap.store.local(overview!.attachmentId), /ATTACHMENT_EXPIRED/)
  assert(!co.latest?.sentPrompt?.includes('iVBORw0KGgo'))
  assert.equal(agent.calls, 1, co.latest?.issue)
  assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
  assert.equal(co.latest?.validation, undefined)
  assert.match(co.latest?.agentMessage ?? '', /Updated the layout/)
  assert.equal(source(), original)
  assert.equal(untouched(), original)
  assert.equal(await b.page.locator('ul').getAttribute('aria-labelledby'), 'heading')
  assert.deepEqual(await measure(), ['rgb(104, 104, 104)', 0, 'none', 'none', before[4]])
  await co.keep(req.changeRequestId)
  await co.undo(req.changeRequestId)
  assert.equal(css(), base)
  assert.deepEqual(await measure(), before)
})
test('unknown requests and multi-element selections go straight through, multi-file Undo preserves unrelated work', async (t) => {
  const agent = new CodingAgent()
  const { stage, b, co, source, close, w } = await copySite(false, agent)
  t.after(close)
  const first = join(w.appRoot, 'page.mjs'),
    second = join(w.appRoot, 'parts.mjs')
  const prior = join(w.appRoot, 'local.txt')
  writeFileSync(prior, 'earlier draft')
  await b.refresh()
  await stage('main')
  const instruction = 'Swap in an accordion with a per-item count. Use whatever structure fits. 整理一下'
  const req = await co.request(instruction)
  agent.handler = async () => {
    writeFileSync(second, 'export const part = "<details><summary>Open</summary>More</details>"')
    writeFileSync(
      first,
      'import {part} from "./parts.mjs"\n' + original.replace('</main>', '${part}</main>'),
    )
  }
  await co.submit(req)
  await co.done
  assert.equal(agent.message, instruction)
  assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
  await b.page.locator('summary').click()
  assert(await b.page.locator('details[open]').count())
  assert.match(co.latest!.diff!, /parts.mjs/)
  writeFileSync(prior, 'later draft')
  await co.undo(req.changeRequestId)
  assert.equal(source(), original)
  assert(!existsSync(second))
  assert.equal(readFileSync(prior, 'utf8'), 'later draft')
  assert.equal(await b.page.locator('details').count(), 0)
})

test('one submission survives repeat Enter and waits for the provider, including a reply without a diff', async (t) => {
  const agent = new CodingAgent()
  const { co, stage, db, close } = await copySite(false, agent)
  t.after(close)
  const started = Promise.withResolvers<void>(),
    end = Promise.withResolvers<void>()
  agent.handler = async () => {
    started.resolve()
    await end.promise
  }
  co.guidance.custom = { typography: 'local font preference' }
  writeFileSync(join(co.cap.b.w.appRoot, '.env.example'), 'do-not-store')
  await stage('ul')
  const instruction = '  Explain how these interact.\n' + '💬'.repeat(1300) + '  '
  const req = await co.request(instruction)
  const receipt = await co.submit(req)
  await started.promise
  try {
    assert.equal(co.busy, true)
    assert.equal((await co.submit(req)).duplicateOf, receipt.commandId)
    await assert.rejects(co.request('second'), /BUSY/)
    assert.equal(agent.calls, 1)
  } finally {
    end.resolve()
  }
  await co.done
  assert.equal(agent.message, instruction)
  assert.equal(co.latest?.state, 'ready-to-review')
  assert.equal(co.latest?.diff, '')
  assert.equal(co.latest?.validation, undefined)
  assert.equal(db.history(co.session.sessionId).length, 1)
  assert(co.latest?.sentPrompt?.includes(instruction))
  assert(!JSON.stringify(db.history(co.session.sessionId)).includes('local font preference'))
  assert(!co.latest?.checkpoint?.before.some((f) => f.path.includes('.env')))
  await assert.rejects(co.undo(req.changeRequestId), /UNDO_CONFLICT/)
})
test('broken source does not kill the preview worker, Undo can recover without another model call', async (t) => {
  const agent = new CodingAgent()
  const { co, stage, b, source, file, close } = await copySite(false, agent)
  t.after(close)
  agent.handler = async () => {
    writeFileSync(file, 'export function (')
  }
  await stage()
  const req = await co.request('Try a layered transition here')
  await co.submit(req)
  await co.done
  assert.equal(co.latest?.issue, 'REFRESH_FAILED')
  assert.equal(co.latest?.state, 'ready-to-review')
  assert.notEqual(source(), original)
  await co.undo(req.changeRequestId)
  assert.equal(co.latest?.issue, undefined)
  assert.equal(source(), original)
  assert.equal(await b.page.locator('#status').count(), 1)
  assert.equal(agent.calls, 1)
})
test('disconnect after partial write supports Undo, later edits to the same file block restoration of every file', async (t) => {
  const agent = new CodingAgent()
  const { co, stage, source, file, close, w } = await copySite(false, agent)
  t.after(close)
  const extra = join(w.appRoot, 'fresh.css')
  agent.handler = async () => {
    writeFileSync(file, original + '\n// first update')
    writeFileSync(extra, 'main { color:red }')
    throw Error('PROVIDER_DISCONNECTED')
  }
  await stage()
  const req = await co.request('Rework this using a separate stylesheet')
  await co.submit(req)
  await co.done
  assert.equal(co.latest?.issue, 'PROVIDER_DISCONNECTED')
  assert.equal(co.latest?.state, 'recovery-required')
  assert.equal(co.latest?.agentPaths?.length, 2)
  writeFileSync(extra, '/* independent work */')
  await assert.rejects(co.undo(req.changeRequestId), /UNDO_CONFLICT/)
  assert.match(source(), /first update/)
  assert.equal(readFileSync(extra, 'utf8'), '/* independent work */')
  assert.equal(agent.calls, 1)
})
test('stop after partial write keeps the agent edits available to undo', async (t) => {
  const agent = new CodingAgent()
  const { co, stage, source, file, close } = await copySite(false, agent)
  t.after(close)
  const started = Promise.withResolvers<void>(),
    end = Promise.withResolvers<void>()
  agent.handler = async () => {
    writeFileSync(file, original + '\n// partial update')
    started.resolve()
    await end.promise
  }
  await stage()
  const req = await co.request('Use stacked rows')
  await co.submit(req)
  await started.promise
  try {
    await co.cancel(req.changeRequestId)
  } finally {
    end.resolve()
  }
  await co.done
  assert.equal(co.latest?.state, 'cancelled')
  assert.equal(co.latest?.issue, 'CANCELLED_WITH_PARTIAL_CHANGE')
  await co.undo(req.changeRequestId)
  assert.equal(source(), original)
  assert.equal(agent.calls, 1)
})
test('a reference page needs no instrumentation. A submitted edit switches to the matching local preview and stays there after Undo', async (t) => {
  const { createServer } = await import('node:http')
  const { referencePreview } = await import('../../packages/workspaces/src/siteProject')
  const { website } = await import('../../packages/workspaces/src/website')
  const { Chrome } = await import('../../packages/browser/src/controlledChrome')
  const { Capture } = await import('../../packages/context/src/captureService')
  const { Coordinator } = await import('../../packages/host/src/coordinator')
  const { Validator } = await import('../../packages/validation/src/runner')
  const agent = new CodingAgent()
  const primary = await copySite(false, agent)
  const { w, db, home, close, file } = primary
  t.after(close)
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<main><h1>Collections 🎨</h1><span>Public</span></main>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  const site = website('http://127.0.0.1:' + addr.port + '/?session=never-send')
  const preview = referencePreview(w, site, primary.b.preview)
  const b = new Chrome(w, preview, join(home, 'ref'), true)
  t.after(async () => {
    await b.close()
  })
  await b.launch(w, preview.url)
  const cap = new Capture(b),
    profile = primary.co.profile
  const co = new Coordinator(
    db,
    primary.co.session,
    cap,
    profile,
    agent,
    home,
    new Validator(cap, profile),
  )
  await b.begin()
  await b.page.mouse.click(70, 35)
  const selection = await b.result()
  await co.stage(await cap.extract(selection, await cap.capture(selection)))
  assert.equal(co.resolution?.confidence, 'unresolved')
  await b.page.evaluate(() => window.scrollBy(0, 10))
  const instruction = 'Call it a gallery instead'
  agent.handler = async (turn) => {
    const packet = JSON.parse(turn.contextPacket)
    assert.equal(packet.website, site.url)
    assert.equal(packet.folder, w.appRoot)
    assert.doesNotMatch(turn.contextPacket, /never-send/)
    writeFileSync(file, original.replace('Collections', 'Gallery'))
  }
  const req = await co.request(instruction)
  await co.submit(req)
  await co.done
  assert.equal(co.latest?.issue, undefined)
  assert.equal(b.page.url(), primary.b.preview.url)
  assert.equal(await b.page.locator('#heading').textContent(), 'Gallery 🎨')
  assert.equal((await fetch(site.url)).ok, true)
  await co.undo(req.changeRequestId)
  assert.equal(await b.page.locator('#heading').textContent(), 'Collections 🎨')
})

test('shows a saved change before the writer finishes, ignores generated output, and commits only the final checkpoint', async (t) => {
  const agent = new CodingAgent()
  const { co, b, close, file, stage, source, w } = await copySite(false, agent)
  t.after(close)
  await stage('#heading')
  const req = await co.request('Revise the wording and the typography')
  const finish = Promise.withResolvers<void>()
  agent.handler = async () => {
    writeFileSync(file, original.replace('Collections', 'New gallery'))
    await finish.promise
  }
  const start = b.preview.current.generation
  await co.submit(req)
  try {
    await b.page.getByText('New gallery', { exact: false }).waitFor({ timeout: 6000 })
    assert.equal(co.busy, true)
    assert.equal(co.latest?.state, 'running')
    assert.equal(co.latest?.checkpoint?.status, 'captured')
    assert.equal(b.preview.current.generation, start + 1)
    writeFileSync(join(w.appRoot, 'dist', 'generated.txt'), 'test')
    await b.page.waitForTimeout(550)
    assert.equal(b.preview.current.generation, start + 1)
    await assert.rejects(co.undo(req.changeRequestId), /UNDO_CONFLICT/)
  } finally {
    finish.resolve()
    await co.done
  }
  assert(co.latest?.previewAt)
  assert.equal(b.preview.current.generation, start + 1)
  assert.equal(co.latest?.state, 'ready-to-review')
  await co.undo(req.changeRequestId)
  assert.equal(source(), original)
  assert.equal(agent.calls, 1)
})
test('a broken intermediate save is recoverable, and a late second write is shown before Undo', async (t) => {
  const agent = new CodingAgent()
  const { co, b, close, file, stage, source } = await copySite(false, agent)
  t.after(close)
  await stage()
  const req = await co.request('Use two passes')
  const finish = Promise.withResolvers<void>()
  agent.handler = async () => {
    writeFileSync(file, 'export function (')
    await new Promise((r) => setTimeout(r, 850))
    writeFileSync(file, original.replace('Collections', 'Intermediate'))
    await finish.promise
    writeFileSync(file, original.replace('Collections', 'Finished'))
  }
  await co.submit(req)
  try {
    await b.page.getByText('Intermediate', { exact: false }).waitFor({ timeout: 7000 })
  } finally {
    finish.resolve()
    await co.done
  }
  assert.equal(co.latest?.issue, undefined)
  assert.equal(await b.page.locator('#heading').textContent(), 'Finished 🎨')
  await co.undo(req.changeRequestId)
  assert.equal(source(), original)
})

test('a native screenshot binds only after resolution, supplies no fabricated DOM, and shares the preview and Undo', async (t) => {
  const agent = new CodingAgent()
  const { co, b, cap, close, source, file, db } = await copySite(false, agent)
  t.after(close)
  const { decodeScreen } = await import('../../apps/desktop/src/main/screen')
  const { PNG } = await import('pngjs')
  const data = PNG.sync.write(new PNG({ width: 88, height: 120 }))
  const raw = {
    type: 'selection',
    app: 'Test',
    bundle: 'dev.sample.app',
    browser: false,
    url: '',
    x: 0,
    y: 4,
    width: 88,
    height: 120,
    display: '123',
    widthPx: 88,
    heightPx: 120,
    png: data.toString('base64'),
  }
  const { capture, bytes } = decodeScreen(raw)
  await assert.rejects(co.submitReference(capture, 'Edit'), /ATTACHMENT_EXPIRED/)
  cap.store.put(capture.image.attachmentId, bytes)
  agent.handler = async (t) => {
    assert.equal(t.instruction, 'Edit this header')
    assert.equal(JSON.parse(t.contextPacket).bundle, 'dev.sample.app')
    assert(!t.contextPacket.includes('possibleSources'))
    assert(bytes.equals(await cap.store.readAuthorized(capture.image.attachmentId, t.changeRequestId)))
    writeFileSync(file, original.replace('Collections', 'New heading'))
  }
  await co.submitReference(capture, 'Edit this header')
  await co.done
  assert.equal(agent.calls, 1)
  assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
  assert.equal(co.latest?.context, undefined)
  assert.equal(db.latest(co.session.sessionId)?.reference?.captureId, capture.captureId)
  assert.equal(await b.page.locator('#heading').textContent(), 'New heading 🎨')
  await co.undo(co.latest!.req.changeRequestId)
  assert.equal(source(), original)
})

for (const provider of [
  'gemini',
  'grok',
  'kiro',
  'muse',
  'fx',
  'copilot',
  'opencode',
  'antigravity',
  'acp',
] as const)
  test(
    provider +
      ' ACP session switches to a reported model, receives the crop and full page and supports Undo',
    async (t) => {
      const { Gemini, geminiCatalog } = await import('../../packages/agents/src/geminiAdapter')
      const { defaultChoice } = await import('../../packages/agents/src/catalog')
      const { co, b, home, cap, stage, close, source } = await copySite()
      t.after(close)
      const session = {
        sessionId: 'acp-sample',
        models: {
          currentModelId: 'default',
          availableModels: [
            { modelId: 'default', name: 'Default' },
            { modelId: 'selected', name: 'Selected' },
          ],
        },
      }
      const bin = join(home, provider + '.cjs')
      writeFileSync(
        bin,
        `#!/usr/bin/env node
const {readFileSync,writeFileSync}=require('node:fs')
const assert=require('node:assert/strict')
assert.equal(process.argv[2],${JSON.stringify(provider === 'gemini' || provider === 'copilot' ? '--acp' : 'acp')})
const session=${JSON.stringify(session)}
let chosen=false
require('node:readline').createInterface({input:process.stdin}).on('line',raw=>{
 const {method,params,id}=JSON.parse(raw)
 function reply(result){console.log(JSON.stringify({jsonrpc:'2.0',id,result}))}
 if(method==='initialize')reply({protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true}},authMethods:[]})
 else if(method==='session/new'){
  assert.equal(params.cwd,process.cwd())
  reply(session)
 }else if(method==='session/set_model'){
  assert.equal(params.modelId,'selected')
  chosen=true
  reply({})
 }else if(method==='session/prompt'){
  assert(chosen)
  assert.equal(params.sessionId,session.sessionId)
  const images=params.prompt.filter(x=>x.type==='image')
  assert.equal(images.length,2)
  assert(images[1].data.startsWith('iVBOR'))
  assert.notEqual(images[1].data,images[0].data)
  assert(images[0].data.startsWith('iVBOR'))
  writeFileSync('page.mjs',readFileSync('page.mjs','utf8').replace('Collections','Catalog'))
  console.log(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{sessionId:session.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Done'}}}}))
  reply({stopReason:'end_turn'})
 }else process.exit(4)
})
`,
        { mode: 0o700 },
      )
      const catalog = geminiCatalog(session, provider)
      co.adapter = new Gemini(
        cap.store,
        b.w.appRoot,
        { bin, provider, version: 'synthetic', catalog },
        defaultChoice(catalog[1]),
      )
      co.profile.agent.model = 'selected'
      await stage('#heading', 1, true)
      const req = await co.request('Rename this heading')
      await co.submit(req)
      await co.done
      assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
      assert.equal(co.latest?.binding?.provider, provider)
      assert.equal(co.latest?.agentMessage, 'Done')
      assert.equal(await b.page.locator('#heading').textContent(), 'Catalog 🎨')
      await co.undo(req.changeRequestId)
      assert.equal(source(), original)
    },
  )

test('Retry re-extracts the same rectangle with fresh pixels after refresh and rejects a resized page', async (t) => {
  const agent = new CodingAgent()
  const { stage, b, cap, co, close, file } = await copySite(false, agent)
  t.after(close)
  await stage('#heading', 1, true)
  const previous = co.ctx!
  const request = await co.request('Change this heading')
  agent.handler = async () => {
    writeFileSync(file, original.replace('Collections', 'New title'))
  }
  await co.submit(request)
  await co.done
  assert.equal(co.latest?.state, 'ready-to-review')
  await b.outline(previous.selection.bounds, true)
  const ring = b.page.locator('[data-pointlet-frame]')
  assert.equal(await ring.evaluate((e) => getComputedStyle(e).outlineColor), 'rgb(245, 47, 134)')
  const closed = b.handle.evaluate((a) => a.frameClosed())
  await b.page.keyboard.press('Escape')
  await closed
  assert.equal(await ring.count(), 0)
  await b.outline(previous.selection.bounds, true)
  const removed = b.handle.evaluate((a) => a.frameClosed())
  await ring.evaluate((el) => el.remove())
  await removed
  const retry = await b.reselect(previous.selection)
  assert.deepEqual(retry.bounds, previous.selection.bounds)
  assert.notEqual(retry.selectionRequestId, previous.selection.selectionRequestId)
  assert.notEqual((await cap.capture(retry)).image.contentDigest, previous.capture.image.contentDigest)
  await b.page.setViewportSize({ width: 615, height: 482 })
  await assert.rejects(b.reselect(previous.selection), /DOCUMENT_CHANGED/)
  await co.undo(request.changeRequestId)
})

test('Retry keeps one provider conversation and cumulative edits. A new selection releases the thread, screenshot and undeployed bytes', async (t) => {
  const agent = new CodingAgent()
  const { stage, co, close, w, cap, b } = await copySite(false, agent)
  t.after(close)
  const ids: string[] = []
  let closed = 0
  agent.closeSession = async () => {
    closed++
  }
  const file = join(w.appRoot, 'page.css'),
    extra = join(w.appRoot, 'extra.css'),
    other = join(w.appRoot, 'independent.txt')
  const original = readFileSync(file, 'utf8')
  agent.handler = async (turn) => {
    ids.push(turn.binding.providerSessionId!)
    if (ids.length === 1) writeFileSync(file, original + '\nh2{color:red}')
    if (ids.length === 2) writeFileSync(extra, 'h2{font-size:30px}')
  }
  const send = async () => {
    await stage('#heading', 1, true)
    const req = await co.request('Update the heading')
    await co.submit(req)
    await co.done
    assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
    return co.latest!
  }
  co.startSelection()
  const first = await send()
  writeFileSync(other, 'protected')
  await b.refresh()
  const retry = await send()
  assert.equal(first.selectionId, retry.selectionId)
  assert.equal(ids[0], ids[1])
  assert.equal(closed, 0)
  assert.match(retry.diff!, /extra.css/)
  assert.match(retry.diff!, /page.css/)
  assert(!retry.diff!.includes('independent.txt'))
  const noop = await send()
  assert.equal(noop.binding?.providerSessionId, ids[0])
  assert.deepEqual(noop.agentPaths?.slice().sort(), ['site/extra.css', 'site/page.css'])
  await co.endSelection()
  assert.equal(readFileSync(file, 'utf8'), original)
  assert(!existsSync(extra))
  assert.equal(readFileSync(other, 'utf8'), 'protected')
  assert.throws(() => cap.store.local(noop.context!.capture.image.attachmentId), /EXPIRED/)
  assert.equal(closed, 1)
  assert.deepEqual(co.db.pendingDrafts(), [])
  co.startSelection()
  const fresh = await send()
  assert.notEqual(ids.at(-1), ids[0])
  assert.notEqual(first.selectionId, fresh.selectionId)
  await co.endSelection()
  assert.equal(closed, 2)
})
test('discard refuses to clobber a concurrent change in a reviewed file', async (t) => {
  const agent = new CodingAgent()
  const { stage, co, close, w } = await copySite(false, agent)
  t.after(close)
  const file = join(w.appRoot, 'page.css')
  const base = readFileSync(file, 'utf8')
  co.startSelection()
  await stage('#heading', 1, true)
  agent.handler = async () => {
    writeFileSync(file, base + '\nh2 {color:red}')
  }
  await co.submit(await co.request('change color'))
  await co.done
  writeFileSync(file, base + '\nh2 {color:green}')
  await assert.rejects(co.endSelection(), /UNDO_CONFLICT/)
  assert.match(readFileSync(file, 'utf8'), /green/)
})
test('Pi RPC ignores text-only backends, resolves effort for the chosen model, sends the image and restores edits', async (t) => {
  const { Gemini, readOptions } = await import('../../packages/agents/src/geminiAdapter')
  const { connectPi } = await import('../../packages/agents/src/pi')
  const { defaultChoice } = await import('../../packages/agents/src/catalog')
  const { co, b, home, cap, stage, close, source } = await copySite()
  t.after(close)
  const bin = join(home, 'pi.cjs')
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const assert=require('node:assert/strict')
const fs=require('node:fs')
const model={id:'visual',name:'Visual',provider:'test',input:['text','image']}
let level='medium'
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,type,...params}=JSON.parse(line)
 function reply(data={}){console.log(JSON.stringify({id,type:'response',command:type,success:true,data}))}
 if(type==='get_available_models')reply({models:[model,{...model,id:'other',input:['text']}]})
 else if(type==='set_model'){assert.equal(params.modelId,'visual');reply(model)}
 else if(type==='get_state')reply({model,thinkingLevel:level})
 else if(type==='get_available_thinking_levels')reply({levels:['medium','high']})
 else if(type==='set_thinking_level'){level=params.level;reply()}
 else if(type==='prompt'){
   assert.equal(level,'high')
   assert.equal(params.images.length,2)
   assert(params.images[1].data.startsWith('iVBOR'))
   assert(params.images[0].data.startsWith('iVBOR'))
   fs.writeFileSync('page.mjs',fs.readFileSync('page.mjs','utf8').replace('Collections','New name'))
   reply()
   console.log(JSON.stringify({type:'agent_end',messages:[{role:'assistant',stopReason:'stop',content:[{type:'text',text:'Done'}]}]}))
 }else process.exit(3)
})`,
    { mode: 0o700 },
  )
  const discovery = await connectPi(bin, home, { PATH: process.env.PATH })
  discovery.close()
  assert.equal(discovery.catalog.length, 1)
  const info = { provider: 'pi' as const, bin, version: 'fixture', catalog: discovery.catalog }
  const row = await readOptions(info, defaultChoice(info.catalog[0]))
  info.catalog = [row]
  co.adapter = new Gemini(cap.store, b.w.appRoot, info, defaultChoice(row))
  co.profile.agent.model = row.model
  await stage('#heading', 1, true)
  const req = await co.request('Rename it')
  await co.submit(req)
  await co.done
  assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
  assert.equal(co.latest?.agentMessage, 'Done')
  await co.undo(req.changeRequestId)
  assert.equal(source(), original)
})

test('a submitted managed request keeps its captured selection and wide views across a Pointlet refresh', async (t) => {
  const { submittedPage } = await import('../../packages/browser/src/pageContext')
  const agent = new CodingAgent()
  const { stage, b, co, source, close, file } = await copySite(false, agent)
  t.after(close)
  await b.page.evaluate(() => (document.body.style.minHeight = '1800px'))
  const resolution = await stage('#heading', 1, true)
  const ctx = co.ctx!
  const images = await submittedPage(
    b.page,
    b.handle.evaluate((bridge) => bridge.describe()),
  )
  assert(images.overview)
  assert(images.visible)
  assert(images.layout?.length)
  let leaves = 0
  b.onLeave = () => {
    leaves++
  }
  await b.refresh()
  assert.equal(leaves, 0)
  agent.handler = async (turn) => {
    assert.match(turn.contextPacket, /::before/)
    assert.equal(turn.images[0].attachmentId, ctx.capture.image.attachmentId)
    assert.equal(turn.images.length, 3)
    writeFileSync(file, original.replace('Collections', 'Workspace'))
  }
  await co.submitCaptured(ctx, resolution, 'Update this title', images)
  await co.done
  assert.equal(co.latest?.state, 'ready-to-review', co.latest?.issue)
  assert.match(source(), /Workspace/)
  assert.equal(leaves, 0)
  await b.page.reload()
  assert.equal(leaves, 1)
})
