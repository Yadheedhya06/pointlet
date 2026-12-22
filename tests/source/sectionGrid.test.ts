import test from 'node:test'
import assert from 'node:assert/strict'
import { digest, relative } from '../../packages/contracts/src/schemas'
import type { Entry } from '../../packages/instrumentation/src/sourceManifest'
import { gridPlan } from '../../packages/source/src/sectionGrid'
import { propose, options } from '../../packages/source/src/scopePolicy'

const css = '.intro { color: black; }\n'
const entry: Entry = {
  scopedSelector: '#panel',
  grid: { tag: 'ul', listBlock: 2, items: 6 },
  host: true,
  key: 'one',
  tag: 'section',
  opening: '',
  start: css.length,
  end: css.length,
  literals: {},
  repeated: false,
  spread: false,
  span: {
    path: relative('site.css'),
    fileDigest: digest(css),
    symbol: '#panel',
    startLineOneBased: 2,
    startColumnZeroBased: 0,
    endLineOneBased: null,
    endColumnZeroBased: null,
  },
}
const instruction = 'Place the items in a 3×2 grid to the right'
const choice = (value: string) => JSON.stringify({ property: 'sectionGrid', value })
test('only the requested, site-scoped grid can be written', () => {
  const plan = options(entry, instruction)
  assert.deepEqual(plan.properties, ['sectionGrid'])
  assert.deepEqual(plan.values, ['right:3x2'])
  const update = propose(entry, choice('right:3x2'), css, instruction)
  assert.ok(update.startsWith(css))
  assert.match(update, /#panel > div:nth-child\(2\) > ul/)
  for (const value of ['left:3x2', 'right:2x3', 'right:3x2;}body{color:red']) {
    assert.throws(() => propose(entry, choice(value), css, instruction), /SCOPE_EXPANSION_REQUIRED/)
  }
  assert.throws(
    () => propose(entry, choice('right:3x2'), css, 'Change the spacing'),
    /SCOPE_EXPANSION_REQUIRED/,
  )
  assert.throws(
    () => propose(entry, '{"property":"gap","value":"8px"}', css, instruction),
    /SCOPE_EXPANSION_REQUIRED/,
  )
  assert.throws(
    () => propose({ ...entry, scopedSelector: '#panel, body' }, choice('right:3x2'), css, instruction),
    /SCOPE_EXPANSION_REQUIRED/,
  )
  assert.throws(() => propose(entry, choice('right:3x2'), css + ' ', instruction), /STALE_SOURCE/)
})
test('layout preflight checks dimensions, responsive width and explicit side', () => {
  assert.equal(gridPlan(entry, '2 columns and 3 rows on the left', 1200)?.value, 'left:2x3')
  assert.equal(gridPlan(entry, '3 by 2 grid on the right', 1200)?.value, 'right:3x2')
  assert.throws(() => gridPlan(entry, instruction, 920), /GRID_VIEWPORT_TOO_SMALL/)
  assert.throws(
    () => gridPlan({ ...entry, grid: undefined }, instruction, 1200),
    /GRID_SELECTION_REQUIRED/,
  )
  assert.throws(() => gridPlan(entry, '2x2 on the right', 1200), /GRID_SIZE_MISMATCH/)
})
