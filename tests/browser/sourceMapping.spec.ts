import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { Capture } from '../../packages/context/src/captureService'
import { Resolver } from '../../packages/source/src/resolver'
import truth from '../../fixtures/react-vite/expectations/source-targets.json'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
test('mapping vs independent targets, ambiguous rows, null source and stale digest', async (t) => {
  const { browser: b, page: p, select, w } = await setup(t),
    cap = new Capture(b),
    resolver = new Resolver(w)
  for (const expected of truth) {
    if (expected.route) await p.goto(b.preview.current.origin + expected.route)
    const s = await select(expected.selector),
      ctx = await cap.extract(s, await cap.capture(s)),
      r = await resolver.resolve(ctx)
    console.log(
      expected.selector,
      r.confidence,
      ctx.owners.map((o) => o.displayName),
      r.candidates.map((x) => x.ownerRole + ' ' + x.targets[0].path),
    )
    if (expected.scope === 'instance') {
      assert.equal(r.confidence, 'verified')
      const call = r.candidates.find((x) => x.id === r.selectedCandidateId)!
      assert.equal(call.targets[0].path, expected.call)
      assert.equal(ctx.owners[0].span?.path, expected.definition)
      assert.ok(resolver.target?.opening.includes(expected.label!))
      if (expected.token) assert.ok(ctx.design.tokenFiles.includes(expected.token as never))
      if (expected.style) assert.ok(ctx.styles.some((x) => x.sourcePath === expected.style))
    } else if (expected.scope === 'layout')
      assert.ok(r.candidates.some((x) => x.ownerRole === 'layout-parent'))
    else assert.equal(r.confidence, expected.scope)
  }
  await p.goto(b.preview.url)
  await p.evaluate(() => {
    const el = document.querySelector('.row button')!
    el.parentElement!.append(el.cloneNode(true))
  })
  const button = await select('.row button')
  assert.equal(
    (await resolver.resolve(await cap.extract(button, await cap.capture(button)))).confidence,
    'ambiguous',
  )
  const s = await select('article'),
    ctx = await cap.extract(s, await cap.capture(s))
  delete ctx.dom[0].attributes.sourceId
  assert.equal((await resolver.resolve(ctx)).confidence, 'unresolved')
  appendFileSync(join(w.root, 'src/pages/Dashboard.tsx'), '\n')
  await assert.rejects(resolver.resolve(ctx), /STALE_SOURCE/)
})
