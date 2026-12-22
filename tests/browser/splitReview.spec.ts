import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { chromium } from 'playwright'
import { draftServer } from '../../packages/workspaces/src/draftServer'
import type { PreparedWorkspace } from '../../packages/contracts/src'
import { projectCrop, updatedReview } from '../../packages/browser/src/renderReview'
import { decodeScreen } from '../../apps/desktop/src/main/screen'

function site(t: import('node:test').TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-split-site-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (name: string, data: string) => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data)
  }
  const w = { root, appRoot: root } as PreparedWorkspace
  return { root, w, write }
}
test('a nested frontend uses its authored files and sibling public assets without a prebuild', async (t) => {
  const { root, w, write } = site(t)
  write('frontend/index.html', '<!doctype html><body>Original</body>')
  write('frontend/styles.css', 'body{color:plum}')
  write('frontend/app.js', '// script')
  write('public/assets/image.svg', '<svg/>')
  write('public/assets/font.woff2', 'font')
  write('server/private.css', 'private')
  write('public/.env.css', 'private')
  symlinkSync(join(root, 'server/private.css'), join(root, 'public/assets/bad.css'))
  const server = await draftServer(w)
  t.after(() => server.close())
  assert.equal(server.entry, join(root, 'frontend/index.html'))
  const load = (path: string) => fetch(server.origin + path)
  assert.match(await (await load('/')).text(), /Original/)
  write('public/styles.css', 'stale build')
  assert.equal(await (await load('/styles.css?version=1')).text(), 'body{color:plum}')
  assert.equal(await (await load('/app.js')).text(), '// script')
  assert.equal(await (await load('/assets/image.svg')).text(), '<svg/>')
  assert.equal((await load('/assets/font.woff2')).headers.get('content-type'), 'font/woff2')
  for (const file of [
    '/server/private.css',
    '/.env.css',
    '/assets/bad.css',
    '/%2e%2e%2fserver/private.css',
  ]) {
    assert.equal((await load(file)).status, 404)
  }
  const seen: string[] = []
  const snapshot = await draftServer(w, '/', 0, (path) => {
    seen.push(path)
    return Buffer.from('snapshot')
  })
  t.after(() => snapshot.close())
  for (const path of ['/', '/assets/font.woff2', '/styles.css'])
    assert.equal(await (await fetch(snapshot.origin + path)).text(), 'snapshot')
  assert.deepEqual(seen, ['frontend/index.html', 'public/assets/font.woff2', 'frontend/styles.css'])
})

test('literal GET import disambiguates two sites and wins over stale generated pages', async (t) => {
  const { w, write, root } = site(t)
  write('web/offer/index.html', '<html>Different site</html>')
  write('client/offer/index.html', '<html>Offer</html>')
  await assert.rejects(draftServer(w, '/offer/'), /PREVIEW_UNAVAILABLE/)
  write('public/offer/index.html', '<html>Stale</html>')
  write(
    'app/offer/route.ts',
    "import view from '../../client/offer/index.html?raw'\nexport function GET() { return html(view) }",
  )
  const server = await draftServer(w, '/offer/')
  t.after(() => server.close())
  assert.equal(server.entry, join(root, 'client/offer/index.html'))
  assert.equal(server.handler, 'app/offer/route.ts')
  assert.match(await (await fetch(server.url)).text(), /Offer/)
  assert.equal((await fetch(server.origin + '/app/offer/route.ts')).status, 404)
})

test('a scrolled section hidden until intersection is located, sent in context and rerendered after the copy changes', async (t) => {
  const { w, write } = site(t)
  const render = (text: string) =>
    write(
      'frontend/index.html',
      `<!doctype html><link rel=stylesheet href="/layout.css"><main><section><h3>Member benefits</h3><p>${text}</p></section></main><script src="/app.js"></script>`,
    )
  render('The following benefits are available to everyone with a membership.')
  write(
    'frontend/layout.css',
    'body{margin:0;font:20px Arial} main{padding:1500px 40px 850px}section{height:140px;width:490px}h3,p{margin:0 0 15px}@media(prefers-reduced-motion:no-preference){section:not(.shown){opacity:0;transform:translateY(18px)}}',
  )
  write(
    'frontend/app.js',
    "new IntersectionObserver(es=>{if(es[0].isIntersecting)es[0].target.classList.add('shown')}).observe(document.querySelector('section'))",
  )
  const server = await draftServer(w)
  t.after(() => server.close())
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  t.after(() => browser.close())
  const p = await browser.newPage({ viewport: { width: 1040, height: 750 } })
  await p.goto(server.url)
  await p.evaluate(() => scrollTo(0, 1160))
  await p.waitForSelector('section.shown')
  const clip = { x: 26, y: 330, width: 535, height: 144 }
  const bytes = await p.screenshot({ clip })
  const ref = decodeScreen({
    type: 'selection',
    app: 'Chrome',
    bundle: 'com.google.Chrome',
    url: 'https://test.example/',
    browser: true,
    display: '2',
    ...clip,
    widthPx: clip.width,
    heightPx: clip.height,
    png: bytes.toString('base64'),
  })
  const projection = await projectCrop(
    server.url,
    { width: 1040, height: 750, x: 26, y: 330 },
    ref.capture,
    bytes,
  )
  assert(projection?.page?.overview)
  assert.equal(projection.page.overview.role, 'full page')
  assert(projection.page.targets?.some((t) => t.text === 'Member benefits'))
  render('Members get a guide to local parks.')
  const review = await updatedReview(server.url, projection)
  assert(review.page?.targets?.some((t) => t.text === 'Members get a guide to local parks.'))
  await p.reload()
  await p.evaluate(() => scrollTo(0, 1160))
  await p.waitForSelector('section.shown')
  assert.deepEqual(review.bytes, await p.screenshot({ clip }))
})
