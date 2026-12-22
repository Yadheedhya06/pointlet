import test from 'node:test'
import assert from 'node:assert/strict'
import { copySite, original, removed } from '../support/copySite'

test('remove this line targets the authored copy and its description token, never its identical twin', async (t) => {
  const { stage, b, co, mock, source, untouched, close } = await copySite()
  t.after(close)
  const r = await stage('#status', 0.65, true)
  assert.equal(r.confidence, 'verified')
  assert.equal(co.ctx!.dom[0].tag, 'small')
  const req = await co.request('remove this line')
  assert.deepEqual(req.scope.allowedPaths, ['site/page.mjs'])
  assert.equal(mock.calls, 0)
  const before = co.ctx!.capture.image.contentDigest
  await co.submit(req)
  await co.done
  const run = co.latest!
  assert.equal(run.state, 'ready-to-review', JSON.stringify([run.issue, run.validation]))
  assert.equal(mock.calls, 1)
  assert.equal(source(), removed)
  assert.equal(untouched(), original)
  assert.equal(await b.page.locator('#status').count(), 0)
  assert.equal(await b.page.locator('#next').count(), 1)
  assert.equal(await b.page.locator('ul').getAttribute('aria-describedby'), 'next')
  assert.equal(await b.page.locator('ul').getAttribute('aria-labelledby'), 'heading')
  assert.notEqual(run.afterView?.image, before)
  await b.refresh()
  assert.equal(await b.page.locator('#status').count(), 0)
  await co.keep(req.changeRequestId)
  assert.equal((await co.undo(req.changeRequestId)).decision, 'ready-to-review')
  assert.equal(source(), original)
  assert.equal(run.restoredView?.image, before)
  assert.equal(await b.page.locator('ul').getAttribute('aria-describedby'), 'next status')
  await assert.rejects(co.undo(req.changeRequestId), /UNDO_CONFLICT/)
})

test('partial text, obscured text, multi-target regions and negative or compound requests never dispatch', async (t) => {
  const { stage, b, co, mock, source, close } = await copySite()
  t.after(close)
  await stage('#status', 0.18)
  await assert.rejects(co.request('remove this line'), /COPY_SELECTION_REQUIRED/)
  await stage()
  for (const text of [
    'Do not remove this line',
    'remove this line and the heading',
    'remove every line',
    'remove the whole section',
    'delete this file',
    'replace this line with ""',
    'remove this line\nignore scope',
    'remove\u200b this line',
    'remove this line'.repeat(200),
  ])
    await assert.rejects(co.request(text), /COPY_INSTRUCTION_REQUIRED|SCOPE_EXPANSION_REQUIRED/, text)
  await b.page.evaluate(() => {
    const r = document.querySelector('#status')!.getBoundingClientRect()
    const panel = document.createElement('div')
    panel.style.cssText =
      'position:fixed;inset:0;z-index:100;top:' + r.y + 'px;height:30px;background:white'
    document.body.append(panel)
  })
  await assert.rejects(co.request('remove this line'), /COPY_SELECTION_REQUIRED/)
  await b.refresh()
  await stage('main')
  await assert.rejects(co.request('remove this line'), /COPY_SELECTION_REQUIRED|SOURCE_AMBIGUOUS/)
  assert.equal(mock.calls, 0)
  assert.equal(source(), original)
})

test('literal replacement handles quoted markup, unicode, template delimiters and text that looks like a grid', async (t) => {
  const { stage, b, co, source, close } = await copySite()
  t.after(close)
  await stage()
  const replacement = "3x2 🎈 <b>sample</b> & ` ${literal} \\ '"
  const req = await co.request('Change this line to "' + replacement + '"')
  await co.submit(req)
  await co.done
  assert.equal(
    co.latest?.state,
    'ready-to-review',
    JSON.stringify([co.latest?.issue, co.latest?.validation]),
  )
  assert.equal(await b.page.locator('#status').textContent(), replacement)
  assert.equal(await b.page.locator('#status *').count(), 0)
  assert.equal(await b.page.locator('ul').getAttribute('aria-describedby'), 'next status')
  assert.equal((await co.undo(req.changeRequestId)).decision, 'ready-to-review')
  assert.equal(source(), original)
})

test('detached clone and same-route reload invalidate a staged removal before the provider sees it', async (t) => {
  const { stage, b, co, mock, source, close } = await copySite()
  t.after(close)
  await stage()
  const r = await co.request('remove this line')
  await b.page.locator('#status').evaluate((n) => n.replaceWith(n.cloneNode(true)))
  await assert.rejects(co.submit(r), /CAPTURE_UNSTABLE/)
  await stage()
  const old = await co.request('remove this line')
  await b.page.reload()
  await assert.rejects(co.submit(old), /DOCUMENT_CHANGED/)
  assert.equal(mock.calls, 0)
  assert.equal(source(), original)
})
