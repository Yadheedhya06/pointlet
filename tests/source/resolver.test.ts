import test from 'node:test'
import assert from 'node:assert/strict'
import { instrument } from '../../packages/instrumentation/src/sourceManifest'
test('UTF-16 spans on CRLF and reserved collision', () => {
  const source = '// 🚀\r\nfunction A(){return <p>hé</p>}'
  const m = instrument('src/A.tsx', source)
  assert.equal(m.entries[0].span.startLineOneBased, 2)
  assert.equal(m.entries[0].span.startColumnZeroBased, 20)
  assert.ok(m.map.mappings.length)
  assert.throws(() => instrument('src/A.tsx', 'const a=<p data-pl-node="fake"/>'))
  assert.throws(() => instrument('../A.tsx', source))
})
import { presentation } from '../../packages/source/src/scopePolicy'
test('hidden JSX string props never enter the request', () => {
  const x = instrument(
    'src/Test.tsx',
    'const App=()=> <Card title="Private" href="/?key=secret" apiKey="TEST_SENTINEL" variant="regular"/>',
  ).entries[0]
  assert.deepEqual(presentation(x), { variant: 'regular' })
})
