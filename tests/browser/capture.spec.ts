import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './setup'
import { PNG } from 'pngjs'
import { Capture } from '../../packages/context/src/captureService'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
test('overlayAbsentFromCapture, sensitiveFieldMasked, noDesktopOrClipboardSideEffect, scroll and movement', async (t) => {
  const { browser: b, page: p, select } = await setup(t),
    cap = new Capture(b)
  const desktop = () =>
    readdirSync(homedir() + '/Desktop')
      .filter((x) => x.endsWith('.png'))
      .sort()
  const files = desktop()
  await p.goto(b.preview.current.origin + '/edge-cases')
  const target = await select('.marker')
  const shot = await cap.capture(target)
  assert.ok(shot.viewport.scrollYCss > 0)
  const png = PNG.sync.read(cap.store.local(shot.image.attachmentId))
  const center = (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4
  assert.deepEqual([...png.data.slice(center, center + 3)], [254, 99, 45])
  assert.equal(png.width, 208)
  await p.locator('.marker').evaluate((n) => (n.style.margin = '80px'))
  await assert.rejects(cap.capture(target), /UNSTABLE/)
  await p.goto(b.preview.current.origin + '/forms')
  await assert.rejects(cap.capture(target), /DOCUMENT_CHANGED/)
  const privateShot = await cap.capture(await select('[data-private]'))
  assert.ok(privateShot.redactions.length)
  const image = PNG.sync.read(cap.store.local(privateShot.image.attachmentId))
  assert.deepEqual(
    [...image.data.slice(4 * (image.width * 35 + 35), 4 * (image.width * 35 + 35) + 3)],
    [30, 35, 41],
  )
  assert.deepEqual(desktop(), files)
  await assert.rejects(cap.store.readAuthorized(privateShot.image.attachmentId, 'wrong' as never))
  await cap.store.expire(privateShot.image.attachmentId)
  assert.throws(() => cap.store.local(privateShot.image.attachmentId))
})

import { chromium } from 'playwright'
for (const scale of [1, 2, 1.25]) {
  test('scrolled capture matches a full compositor crop at ' + scale + 'x', async (t) => {
    // Use a real compositor scale. A temporary emulation override can reset
    // when a separate screenshot session detaches in Chromium.
    const launch = chromium.launchPersistentContext.bind(chromium)
    t.mock.method(
      chromium,
      'launchPersistentContext',
      (dir: string, opts: NonNullable<Parameters<typeof launch>[1]>) =>
        launch(dir, {
          ...opts,
          deviceScaleFactor: scale,
          args: [...(opts.args ?? []), '--force-device-scale-factor=' + scale],
        }),
    )
    const { browser: b, page: p, select } = await setup(t)
    await p.goto(b.preview.current.origin + '/edge-cases')
    const cap = new Capture(b)
    const target = await select('.marker')
    assert(target.viewport.scrollYCss > 0)
    assert.equal(target.viewport.devicePixelRatio, scale)
    const shot = await cap.capture(target)
    const image = PNG.sync.read(cap.store.local(shot.image.attachmentId))
    const session = await b.context.newCDPSession(p)
    const surface = await session.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
      fromSurface: true,
    })
    const r = shot.cropBounds
    const expected = new PNG({ width: r.width, height: r.height })
    PNG.bitblt(
      PNG.sync.read(Buffer.from(surface.data, 'base64')),
      expected,
      r.x,
      r.y,
      r.width,
      r.height,
      0,
      0,
    )
    assert(image.data.equals(expected.data), 'crop differed at ' + scale)
    await session.detach()
  })
}
