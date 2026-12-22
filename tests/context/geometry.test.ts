import { crop } from '../../packages/context/src/geometry'
import test from 'node:test'
import assert from 'node:assert/strict'
test('cropMatchesSelectionAtSupportedZoom and clamps offscreen margin', () => {
  const vp = { widthCss: 600, heightCss: 400 }
  assert.deepEqual(crop({ x: 10, y: 50, width: 40, height: 20 }, vp, 1200, 800), {
    x: 0,
    y: 52,
    width: 148,
    height: 136,
    space: 'image-pixel',
  })
  assert.throws(() => crop({ x: 10, y: 50, width: 2, height: 2 }, vp, 1200, 800))
  assert.throws(() => crop({ x: 10, y: 50, width: 40, height: 20 }, vp, 1200, 700))
})

test('2,000 seeded fractional drags across scaled viewport edges always contain all visible selected pixels', () => {
  let seed = 0xc17ad
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < 2000; ++i) {
    const widthCss = 4 * (300 + Math.floor(random() * 250)),
      heightCss = 4 * (180 + Math.floor(random() * 160))
    const ratio = [1, 1.25, 1.5, 2][i % 4]
    const x = random() * (widthCss + 40) - 40,
      y = random() * (heightCss + 40) - 40,
      width = 45 + random() * 500,
      height = 45 + random() * 400
    const c = crop({ x, y, width, height }, { widthCss, heightCss }, widthCss * ratio, heightCss * ratio)
    assert.ok(c.x >= 0 && c.y >= 0 && c.width > 0 && c.height > 0)
    assert.ok(c.x + c.width <= widthCss * ratio && c.y + c.height <= heightCss * ratio)
    assert.ok(c.x <= Math.max(0, x * ratio) && c.y <= Math.max(0, y * ratio))
    assert.ok(
      c.x + c.width >= Math.min(widthCss, x + width) * ratio &&
        c.y + c.height >= Math.min(heightCss, y + height) * ratio,
    )
  }
})
test('non-finite drag coordinates and invalid bitmap dimensions never form a crop', () => {
  const box = { x: 4, y: 5, width: 20, height: 12 }
  for (const key of Object.keys(box))
    for (const value of [NaN, Infinity, -Infinity])
      assert.throws(() => crop({ ...box, [key]: value }, { widthCss: 100, heightCss: 100 }, 100, 100))
  for (const size of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => crop(box, { widthCss: 100, heightCss: 100 }, size, size))
})
