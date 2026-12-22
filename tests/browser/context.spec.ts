import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { Capture } from '../../packages/context/src/captureService'
test('bounded DOM, computed and authored CSS, sensitive omissions and stale context rejection', async (t) => {
  const { browser: b, page: p, select } = await setup(t),
    cap = new Capture(b)
  let s = await select('article'),
    c = await cap.capture(s),
    ctx = await cap.extract(s, c)
  assert.equal(ctx.dom[0].tag, 'article')
  assert.ok(ctx.dom.some((d) => d.classes.includes('grid')))
  assert.ok(ctx.styles.some((r) => r.property === 'padding-top' && r.computedValue === '28px'))
  assert.ok(ctx.styles.some((r) => r.variableChain.includes('--roomy')))
  assert.ok(ctx.budget.serializedBytes <= 65536)
  await p
    .locator('article')
    .first()
    .evaluate((e) => (e.textContent = 'different'))
  await assert.rejects(cap.extract(s, c), /UNSTABLE/)
  await p.goto(b.preview.current.origin + '/forms')
  s = await select('[data-private]')
  c = await cap.capture(s)
  ctx = await cap.extract(s, c)
  assert.doesNotMatch(JSON.stringify(ctx), /PRIVATE_SENTINEL|FAKE_PASSWORD/)
})
