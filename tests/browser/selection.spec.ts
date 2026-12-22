import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { Registry } from '../../packages/host/src/previewRegistry'
import { id } from '../../packages/contracts/src/schemas'
test('firstDocumentClaimWins and expired claims cannot replay', () => {
  const r = new Registry(),
    a = id(),
    b = id()
  r.arm(a, 100)
  assert.equal(r.claim(a, 'A', 50), true)
  assert.equal(r.claim(a, 'B', 51), false)
  r.arm(b, 120)
  assert.equal(r.claim(a, 'A', 60), false)
  assert.equal(r.claim(b, 'B', 121), false)
})
test('clickSelectsWithoutActivatingProduct, escapeDisarms, regionIncludesMultipleTargets', async (t) => {
  const { browser: b, page: p, select } = await setup(t)
  const button = p.locator('.row button')
  await button.scrollIntoViewIfNeeded()
  const target = await select('.row button span')
  assert.equal(target.kind, 'element')
  assert.equal(await p.locator('body').getAttribute('data-activated'), null)
  assert.equal(await p.locator('body').getAttribute('data-clicked'), null)
  await b.begin()
  await p.keyboard.press('Escape')
  await button.click()
  assert.equal(await p.locator('body').getAttribute('data-clicked'), 'yes')
  await p.evaluate(() => scrollTo(0, 0))
  const box = await p.locator('.grid').boundingBox()
  const wait = b.begin()
  await wait
  await p.mouse.move(box!.x + box!.width - 10, box!.y + 100)
  await p.mouse.down()
  await p.mouse.move(box!.x + 10, box!.y + 10)
  await p.mouse.up()
  const s = await b.result()
  assert.equal(s.kind, 'region')
  assert.ok(s.nodeHandles.length >= 2)
})
test('a build arriving between handshake and bridge installation cannot rebind stale DOM', async (t) => {
  const { browser: b, page: p } = await setup(t)
  const evaluate = p.evaluateHandle.bind(p)
  p.evaluateHandle = async function (...args: Parameters<typeof evaluate>) {
    const handle = await evaluate(...args)
    b.preview.current.generation++
    return handle
  } as typeof p.evaluateHandle
  await assert.rejects(b.connect(), /STALE_SOURCE|WORKSPACE_MISMATCH/)
})
