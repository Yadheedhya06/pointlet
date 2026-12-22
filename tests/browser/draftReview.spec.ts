import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  linkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { locateCrop, projectCrop, updatedCrop } from '../../packages/browser/src/renderReview'
import { draftServer } from '../../packages/workspaces/src/draftServer'
import { decodeScreen } from '../../apps/desktop/src/main/screen'
import type { PreparedWorkspace } from '../../packages/contracts/src'

test('blank or repeated regions and undersized clips cannot anchor a review', () => {
  const block = new PNG({ width: 40, height: 30 }),
    strip = new PNG({ width: 40, height: 100 })
  assert.equal(locateCrop(block, strip, 40, 30), undefined)
  for (let i = 0; i < block.data.length; i++) block.data[i] = (i * 57 + Math.floor(i / 7)) % 255
  PNG.bitblt(block, strip, 0, 0, 40, 30, 0, 12)
  assert.equal(locateCrop(block, strip, 40, 30), 12)
  PNG.bitblt(block, strip, 0, 0, 40, 30, 0, 60)
  assert.equal(locateCrop(block, strip, 40, 30), undefined)
  assert.equal(locateCrop(block, strip, 42, 30), undefined)
})
test('local frontend renders the edited pixels at the same Retina size, including a scrolled selection', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-render-')))
  const appRoot = join(root, 'site'),
    pub = join(appRoot, 'public')
  mkdirSync(pub, { recursive: true })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspace = { appRoot } as PreparedWorkspace
  await assert.rejects(draftServer(workspace), /PREVIEW_UNAVAILABLE/)
  writeFileSync(
    join(pub, 'index.html'),
    '<html><link href="/style.css" rel="stylesheet"><body><h1>Custom title 39</h1></body></html>',
  )
  const css = (color: string) =>
    writeFileSync(
      join(pub, 'style.css'),
      'body{height:2300px;margin:0}h1{position:absolute;top:1250px;left:40px;margin:0;font:38px Arial;color:' +
        color +
        '}',
    )
  css('black')
  writeFileSync(join(appRoot, 'private.css'), 'private')
  symlinkSync(join(appRoot, 'private.css'), join(pub, 'leak.css'))
  linkSync(join(appRoot, 'private.css'), join(pub, 'leak2.css'))
  writeFileSync(join(pub, '.env.css'), 'private')
  const s = await draftServer(workspace)
  const other = await draftServer(workspace, '/', Number(new URL(s.url).port))
  t.after(() => {
    s.close()
    other.close()
  })
  assert.notEqual(s.origin, other.origin)
  for (const path of [
    'leak.css',
    'leak2.css',
    '.env.css',
    '%2e%2e%2fprivate.css',
    '%zz',
    'style.css%00.js',
  ]) {
    assert.equal((await fetch(s.url + path)).status, 404)
  }
  assert.equal((await fetch(s.url, { method: 'POST' })).status, 404)
  const frame = { width: 800, height: 720, x: 24, y: 128 }
  const pos = { frame, top: 1235, left: 24, width: 320, height: 80, scale: 2 }
  const bytes = await updatedCrop(s.url, pos)
  const { capture } = decodeScreen({
    type: 'selection',
    browser: true,
    app: 'Browser',
    bundle: 'test.browser',
    url: 'https://example.com/',
    display: '1',
    x: 144,
    y: 328,
    width: 320,
    height: 80,
    widthPx: 640,
    heightPx: 160,
    png: bytes.toString('base64'),
  })
  const projection = await projectCrop(s.url, frame, capture, bytes)
  assert(projection)
  assert.equal(projection.top, pos.top)
  css('red')
  const after = PNG.sync.read(await updatedCrop(s.url, projection))
  assert.deepEqual([after.width, after.height], [640, 160])
  const pixel = (p: PNG) => p.data.findIndex((x, i, a) => i % 4 === 0 && x > 220 && a[i + 1] < 50)
  assert.equal(pixel(PNG.sync.read(bytes)), -1)
  assert(pixel(after) >= 0)
  await assert.rejects(updatedCrop('https://example.com/', pos), /PREVIEW_UNAVAILABLE/)
})

import { locateBands, publicFont } from '../../packages/browser/src/renderReview'
test('partial layout drift requires more than one unique matching stripe, and rejects ties', () => {
  const img = new PNG({ width: 160, height: 320 }),
    strip = new PNG({ width: 160, height: 720 })
  for (let i = 0; i < img.data.length; i++)
    img.data[i] = i % 4 === 3 ? 255 : (i * 173 + Math.floor(i / 191) * 31 + Math.floor(i / 93)) % 255
  PNG.bitblt(img, strip, 0, 0, 160, 80, 0, 38)
  assert.equal(locateBands(img, strip, 160, 320), undefined)
  PNG.bitblt(img, strip, 0, 80, 160, 80, 0, 118)
  assert.equal(locateBands(img, strip, 160, 320), 38)
  PNG.bitblt(img, strip, 0, 160, 160, 160, 0, 429)
  assert.equal(locateBands(img, strip, 160, 320), undefined)
})
test('rendering only admits public stylesheet and font endpoints with bounded queries', () => {
  const url = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap'
  assert(publicFont(new URL(url), 'stylesheet'))
  for (const other of [
    url + '&text=private',
    url.replace('.com/', '.com.example/'),
    url.replace('https', 'http'),
    url.replace('css2', 'api'),
    url.replace('fonts.', 'invalid@fonts.'),
  ])
    assert(!publicFont(new URL(other), 'stylesheet'))
  assert(!publicFont(new URL(url), 'script'))
})

import { affectedArea, updatedReview } from '../../packages/browser/src/renderReview'
import { pageSources } from '../../packages/host/src/pageSources'
import { chromium } from 'playwright'
import { pageImage } from '../../packages/browser/src/pageContext'
import type { FileState } from '../../packages/contracts/src'

test('a scrolled two-column deletion repaints every displaced neighbor, keeping the original selection for Retry', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-grid-')))
  const folder = join(root, 'public', 'projects')
  mkdirSync(folder, { recursive: true })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = 'public/projects/index.html'
  const entries = ['Map', 'Calendar', 'Beacon', 'Echo', 'Library', 'Garden', 'Seabird', 'Station']
  const render = (items: string[]) =>
    writeFileSync(
      join(root, path),
      `<!doctype html><style>
 body{margin:0;padding:780px 0 400px;background:#f6f5f2}
 main{display:grid;grid-template-columns:1fr 1fr;margin:0 40px;gap:20px}
 article{height:100px;background:#dedede;padding:10px}
 h3{margin:0;font:30px Georgia}p{font:15px Arial}</style><main>
 ${items.map((name) => '<article><a href="/item/' + name + '"><h3 id="card-' + name + '">' + name + '</h3></a><p>Explore ' + name + ' resources</p></article>').join('\n')}
 </main>`,
    )
  render(entries)
  const w = { appRoot: root, root } as PreparedWorkspace
  const s = await draftServer(w, '/projects/')
  t.after(() => s.close())
  const frame = { width: 980, height: 700, x: 36, y: 216 }
  const pos = { frame, top: 916, left: 36, width: 438, height: 128, scale: 1 }
  const original = await updatedCrop(s.url, pos)
  const ref = decodeScreen({
    type: 'selection',
    browser: true,
    app: 'Chrome',
    bundle: 'com.google.Chrome',
    url: 'https://sample.example/projects/?token=never',
    display: '2',
    x: -936,
    y: 200,
    width: 438,
    height: 128,
    widthPx: 438,
    heightPx: 128,
    png: original.toString('base64'),
  })
  const projection = await projectCrop(s.url, frame, ref.capture, original)
  assert(projection?.baseline && projection.page?.overview)
  assert.equal(projection.page.position?.scrollY, 700)
  assert.equal(projection.page.overview.role, 'full page')
  assert(projection.page.overview.height > 1500)
  assert(projection.page.targets?.some((t) => t.text === 'Beacon' && t.href === '/item/Beacon'))
  assert(!projection.page.targets?.some((t) => t.text === 'Echo'))
  const hints = pageSources(
    w,
    [{ path, kind: 'regular', byteLength: readFileSync(s.entry).length } as FileState],
    ref.capture.target.url,
    { entry: path, ...projection.page },
  )
  assert.equal(hints?.entry, path)
  assert(
    hints?.matches.some(
      (m) =>
        m.path === path &&
        m.value === 'card-Beacon' &&
        m.line ===
          readFileSync(s.entry, 'utf8')
            .split('\n')
            .findIndex((line) => line.includes('card-Beacon')) +
            1,
    ),
  )
  render(entries.filter((n) => n !== 'Beacon'))
  const result = await updatedReview(s.url, projection)
  assert(result.page?.targets?.some((t) => t.text === 'Echo'))
  assert.equal(result.bytes.readUInt32BE(16), pos.width)
  assert.equal(result.bytes.readUInt32BE(20), pos.height)
  const layer = result.overlay
  assert(layer)
  assert(layer.width > 850 && layer.height > 390)
  const composite = PNG.sync.read(projection.baseline)
  const repaint = PNG.sync.read(layer.bytes)
  PNG.bitblt(
    repaint,
    composite,
    0,
    0,
    layer.width,
    layer.height,
    frame.x + layer.left,
    frame.y + layer.top,
  )
  // Compare the entire reconstructed viewport with an independent rendering.
  const browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  })
  t.after(() => browser.close())
  const independent = await browser.newPage({ viewport: { width: 980, height: 700 } })
  await independent.goto(s.url)
  if (!projection.gutter)
    await independent.addStyleTag({ content: 'html{scrollbar-width:none!important}' })
  await independent.evaluate(() => scrollTo(0, 700))
  const actual = PNG.sync.read(
    await independent.screenshot({
      scale: 'css',
      clip: {
        x: 0,
        y: 0,
        width: await independent.evaluate(() => document.documentElement.clientWidth),
        height: 700,
      },
    }),
  )
  assert.equal(composite.width, actual.width)
  assert.equal(composite.height, actual.height)
  assert(composite.data.equals(actual.data), 'a stale adjacent card remained visible')
  render(entries)
  const reversed = await updatedReview(s.url, projection)
  assert(!reversed.overlay)
})

test('full-page context includes below-fold content, masks private fields and preserves scroll', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  t.after(() => browser.close())
  const p = await browser.newPage({ viewport: { width: 680, height: 440 }, deviceScaleFactor: 2 })
  await p.setContent(
    '<style>body{margin:0;height:1680px}div{position:absolute;top:1300px;width:400px;height:70px;background:red}</style><h1>Public title</h1><div data-private>private page value</div><input value="hide me">',
  )
  await p.evaluate(() => scrollTo(0, 420))
  const image = await pageImage(p, 'selected browser')
  assert(image)
  const png = PNG.sync.read(image.bytes)
  assert.equal(png.width, 680)
  assert.equal(png.height, image.height)
  assert(png.height >= 1680)
  assert.equal(png.data.readUInt32BE((1320 * 680 + 70) * 4), 0x1e2329ff)
  assert.equal(await p.evaluate(() => scrollY), 420)
})

test('a classic scrollbar after a full page capture cannot hide a change in the adjacent column', () => {
  const selection = { x: 20, y: 200, width: 160, height: 70 }
  const left = new PNG({ width: 450, height: 480 }),
    right = new PNG({ width: 435, height: 480 })
  for (let y = 0; y < 480; y++) {
    for (let x = 0; x < 435; x++) {
      for (const png of [left, right])
        png.data.writeUInt32BE((x * 113 + y * 631) >>> 0, (y * png.width + x) * 4)
    }
  }
  const before = PNG.sync.write(left)
  assert.equal(affectedArea(before, PNG.sync.write(right), selection), undefined)
  for (let x = 300; x < 413; x++) right.data.writeUInt32BE(0xffffffff, (415 * 435 + x) * 4)
  const after = PNG.sync.write(right)
  for (const [a, b] of [
    [before, after],
    [after, before],
  ]) {
    assert.deepEqual(affectedArea(a, b, selection), { x: 20, y: 200, width: 397, height: 220 })
  }
})

test('a queued selection uses the original viewport when an earlier deletion moved its subject', async (t) => {
  const { composeProjection } = await import('../../packages/browser/src/renderReview')
  const appRoot = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-reflow-')))
  const html = (offset: number, color: string) =>
    writeFileSync(
      join(appRoot, 'index.html'),
      '<html><body style="margin:0;height:2100px"><h1 style="position:absolute;top:' +
        offset +
        'px;margin:0;color:' +
        color +
        '">Second target</h1></body></html>',
    )
  html(840, 'black')
  const server = await draftServer({ appRoot } as PreparedWorkspace)
  t.after(() => {
    server.close()
    rmSync(appRoot, { recursive: true, force: true })
  })
  const frame = { width: 700, height: 600, x: 0, y: 200 }
  const pos = { frame, top: 830, left: 0, width: 350, height: 90, scale: 1 }
  const bytes = await updatedCrop(server.url, pos)
  const { capture } = decodeScreen({
    type: 'selection',
    app: 'Chrome',
    bundle: 'test.chrome',
    url: 'https://example.com/',
    browser: true,
    display: '1',
    x: 0,
    y: 200,
    width: 350,
    height: 90,
    widthPx: 350,
    heightPx: 90,
    png: bytes.toString('base64'),
  })
  const before = await projectCrop(server.url, frame, capture, bytes)
  assert(before)
  html(790, 'black')
  const next = await projectCrop(server.url, frame, capture, bytes)
  assert(next)
  assert.equal(next.top, 780)
  composeProjection(next, before, true)
  assert.equal(next.top, 830)
  assert.equal(next.baseline, before.baseline)
  html(790, 'red')
  const { updatedReview } = await import('../../packages/browser/src/renderReview')
  const paint = await updatedReview(server.url, next)
  assert(paint.overlay && paint.overlay.top < 0, 'paint should extend above the second selection')
})
