import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, baselineState, repairAllowed } from '../../packages/validation/src/runner'
test('no-op, sibling drift, runtime and wrong-generation cannot pass a visual gate', () => {
  const before = {
    value: '28px',
    others: ['28px', '16px'],
    errors: 0,
    generation: 1,
    workspace: 'one',
    image: 'a',
  }
  const after = { ...before, value: '16px', generation: 2, image: 'b' }
  assert.ok(judge(before, after))
  for (const patch of [
    { value: '28px' },
    { others: ['16px', '16px'] },
    { generation: 1 },
    { workspace: 'two' },
    { errors: 1 },
    { image: 'a' },
  ])
    assert.equal(judge(before, { ...after, ...patch }), false)
  assert.equal(baselineState(false, false), 'pre-existing-failure')
  assert.equal(baselineState(true, false), 'clean')
  assert.equal(repairAllowed(0, 1, 'PROVIDER_RATE_LIMIT'), false)
  assert.equal(repairAllowed(1, 1, 'VALIDATION_FAILED'), false)
})
import { matchesRequest } from '../../packages/validation/src/runner'
test('increasing the grid gap cannot pass through a card padding change', () => {
  const a = '28px|28px|28px|28px|15px|0px|normal|14px|white|black'
  const b = '16px|16px|16px|16px|15px|0px|normal|14px|white|black'
  assert.equal(matchesRequest('Increase gap between cards', a, b), false)
  assert.equal(matchesRequest('Increase the padding', a, b), false)
  assert.equal(matchesRequest('Reduce padding to 8px', a, b), false)
  assert.equal(matchesRequest('Reduce padding to match compact card', a, b), true)
})
test('specified background requires the right value and property, and flex normal gap starts at zero', () => {
  const base = '31px|4px|31px|4px|16px|0px|normal|0px|white|black'
  const text = 'Set background color to #d5e9ff'
  assert.equal(matchesRequest(text, base, base.replace('white', 'rgb(213, 233, 255)')), true)
  assert.equal(matchesRequest(text, base, base.replace('white', 'rgb(0, 0, 0)')), false)
  assert.equal(matchesRequest(text, base, base.replace('black', 'rgb(213, 233, 255)')), false)
  assert.equal(matchesRequest('Increase gap to 8px', base, base.replace('normal', '8px')), true)
})
