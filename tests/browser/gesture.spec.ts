import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { Capture } from '../../packages/context/src/captureService'
import { Resolver } from '../../packages/source/src/resolver'
import type { SelectionRecord } from '../../packages/contracts/src'

test('S drag works without arming, preserves normal clicks, cancels, pauses and survives reload', async (t) => {
  const { browser: b, page: p, w } = await setup(t)
  const received: SelectionRecord[] = []
  const errors: unknown[] = []
  b.onGesture(async (s) => {
    try {
      received.push(await s)
    } catch (e) {
      errors.push(e)
    }
  })
  const loc = p.locator('.row button').first()
  await loc.scrollIntoViewIfNeeded()
  const r = (await loc.boundingBox())!
  async function drag(cancel = false) {
    await p.keyboard.down('s')
    await p.mouse.move(r.x + 3, r.y + 2)
    await p.mouse.down()
    await p.mouse.move(r.x + r.width - 2, r.y + r.height - 2, { steps: 4 })
    if (cancel) await p.keyboard.press('Escape')
    await p.mouse.up()
    await p.keyboard.up('s')
  }
  await p.evaluate(() =>
    window.dispatchEvent(new PointerEvent('pointerdown', { altKey: true, button: 0 })),
  )
  await drag(true)
  await p.waitForTimeout(100)
  assert.equal(received.length, 0)
  await drag()
  await p.waitForTimeout(250)
  assert.equal(received.length, 1, JSON.stringify(errors))
  assert.equal(received[0].kind, 'region')
  assert.equal(await p.locator('body').getAttribute('data-clicked'), null)
  assert.equal(await p.locator('body').getAttribute('data-activated'), null)
  const cap = new Capture(b),
    s = received[0]
  const ctx = await cap.extract(s, await cap.capture(s))
  assert.equal((await new Resolver(w).resolve(ctx)).confidence, 'verified')
  await b.outline(s.bounds)
  const frame = p.locator('[data-pointlet-frame]')
  assert.equal(await frame.count(), 1)
  assert.equal(await frame.evaluate((n) => getComputedStyle(n).pointerEvents), 'none')
  await b.outline(null)
  assert.equal(await frame.count(), 0)
  assert.equal((await cap.capture(s)).image.contentDigest, ctx.capture.image.contentDigest)
  await b.pauseGestures(true)
  await drag()
  assert.equal(received.length, 1)
  await loc.click()
  assert.equal(await p.locator('body').getAttribute('data-clicked'), 'yes')
  await b.pauseGestures(false)
  await p.reload()
  await p.waitForTimeout(350)
  await drag()
  await p.waitForTimeout(300)
  assert.equal(received.length, 2)
  assert.notEqual(received[0].documentId, received[1].documentId)
})
test('horizontal and vertical sweeps produce capturable bounds', async (t) => {
  const { browser: b, page: p } = await setup(t)
  const r = (await p.locator('article').first().boundingBox())!
  for (const [dx, dy] of [
    [120, 0],
    [0, 80],
  ]) {
    await b.begin()
    await p.mouse.move(r.x + 5, r.y + 5)
    await p.mouse.down()
    await p.mouse.move(r.x + 5 + dx, r.y + 5 + dy)
    await p.mouse.up()
    const s = await b.result()
    assert.ok(s.bounds.width >= 4 && s.bounds.height >= 4)
    await new Capture(b).capture(s)
  }
})

test('S plus left-click picks without activation. Typing S, Alt, key release and untrusted events do not arm', async (t) => {
  const { browser: b, page: p } = await setup(t)
  const received: SelectionRecord[] = []
  b.onGesture(async (s) => {
    received.push(await s)
  })
  const button = p.locator('.row button').first()
  await button.scrollIntoViewIfNeeded()
  await p.evaluate(() => {
    const field = document.createElement('input')
    field.id = 'typing'
    document.body.append(field)
    field.focus({ preventScroll: true })
  })
  await p.keyboard.down('s')
  assert.equal(await p.locator('#typing').inputValue(), 's')
  await button.click()
  await p.keyboard.up('s')
  await p.keyboard.press('s')
  await button.click()
  await button.click({ modifiers: ['Alt'] })
  await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's' })))
  await button.click()
  await p.waitForTimeout(150)
  assert.equal(received.length, 0)
  assert.equal(await p.locator('body').getAttribute('data-clicked'), 'yes')
  await p.evaluate(() => {
    delete document.body.dataset.clicked
    delete document.body.dataset.activated
  })
  await p.keyboard.down('s')
  await button.click()
  await p.keyboard.up('s')
  await p.waitForTimeout(250)
  assert.equal(received.length, 1)
  assert.equal(received[0].kind, 'element')
  assert.equal(await p.locator('body').getAttribute('data-clicked'), null)
  assert.equal(await p.locator('body').getAttribute('data-activated'), null)
})

test('closing the preview tab can reconnect in the same dedicated Chrome profile with S selection intact', async (t) => {
  const { browser: b, page: p, w } = await setup(t)
  const received: SelectionRecord[] = []
  b.onGesture(async (s) => {
    received.push(await s)
  })
  const previous = b.conn.documentId
  const spare = await b.context.newPage()
  await p.close()
  await b.launch(w, b.preview.url)
  assert.notEqual(b.conn.documentId, previous)
  assert.ok(!spare.isClosed() && spare.url() === 'about:blank')
  await b.page.keyboard.down('s')
  await b.page.locator('article').first().click()
  await b.page.keyboard.up('s')
  await b.page.waitForTimeout(250)
  assert.equal(received.length, 1)
  assert.equal(received[0].documentId, b.conn.documentId)
})
