import test from 'node:test'
import assert from 'node:assert/strict'
import { Guidance } from '../../packages/skills/src/router'
test('routes a scoped layout request and records versioned local instructions', async () => {
  const layout = await new Guidance().select('Reduce padding')
  const mobile = await new Guidance().select('Change mobile layout')
  assert.equal(layout[0].task, 'layout')
  assert.equal(mobile[0].task, 'responsive')
  assert.notEqual(mobile[0].contentDigest, layout[0].contentDigest)
  assert.equal(layout[0].mode, 'instructions')
})
