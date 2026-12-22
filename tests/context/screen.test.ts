import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { decodeScreen } from '../../apps/desktop/src/main/screen'
test('native capture preserves negative display coordinates and strips queries without inventing DOM identity', () => {
  const image = PNG.sync.write(new PNG({ width: 15, height: 20 }))
  const raw = {
    type: 'selection',
    app: 'Browser',
    bundle: 'dev.browser',
    browser: true,
    url: 'https://site.test/store?token=secret#page',
    x: -220,
    y: -10,
    width: 15,
    height: 20,
    display: '17',
    png: image.toString('base64'),
    widthPx: 15,
    heightPx: 20,
  }
  const result = decodeScreen(raw)
  assert(result.bytes.equals(image))
  assert.equal(result.capture.target.url, 'https://site.test/store')
  assert.equal(result.capture.screenRegion.x, -220)
  assert.equal(result.capture.sourceIdentity, 'unconnected')
  assert(!('documentId' in result.capture))
  for (const change of [
    { widthPx: 99 },
    { heightPx: 0 },
    { png: 'invalid' },
    { url: 'javascript://hi' },
    { x: Infinity },
  ])
    assert.throws(() => decodeScreen({ ...raw, ...change }))
})
