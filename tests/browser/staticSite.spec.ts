import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import example from '../../examples/pointlet.project.example.json'
import { git } from '../../packages/workspaces/src/workspaceService'
import { prepare } from '../../packages/workspaces/src/projectProfile'
import { startPreview } from '../../packages/workspaces/src/previewSupervisor'
import { Chrome } from '../../packages/browser/src/controlledChrome'
import { Capture } from '../../packages/context/src/captureService'
import { Store } from '../../packages/storage/src/eventStore'
import { Mock } from '../../packages/agents/src/mockAdapter'
import { Coordinator } from '../../packages/host/src/coordinator'
import { Validator } from '../../packages/validation/src/runner'

test('static build proves a single template and CSS declaration, rejects shared classes, reloads and restores', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-static-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'project'),
    site = join(root, 'apps/site'),
    recipe = join(home, 'config.json')
  mkdirSync(site, { recursive: true })
  writeFileSync(join(root, '.gitignore'), 'dist/\n')
  writeFileSync(join(root, '.env.example'), 'EXAMPLE=omit')
  writeFileSync(
    join(site, 'build.mjs'),
    `
    import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
    function front() { return '<a class="listen" href="#listen"><b>♫</b> Listen</a><a class="more">More</a>' }
    function list(){return '<section class="policies"><ul aria-labelledby="list-title"><li><a href="#one">One</a></li><li><a href="#two">Two</a></li><li><a href="#three">Three</a></li></ul></section>'}
    function features(){return '<section id="benefits"><div><h2>Benefits</h2><a href="#more">Read more</a><p>Compare choices</p></div><div><h3>Choices</h3><ul>'+Array.from('ABCDEF',c=>'<li><a href="#choice">'+c+'</a></li>').join('')+'</ul><small>Terms apply</small></div></section>'}
    mkdirSync('dist',{recursive:true})
    writeFileSync('dist/index.html','<html><head><link rel="stylesheet" href="/styles.css?v=2"></head><body class="front">'+front()+list()+features()+'</body></html>')
    writeFileSync('dist/elsewhere.html','<html><body class="front"><button class="more">Elsewhere</button></body></html>')
    writeFileSync('dist/styles.css', 'a{display:inline-flex}\\n'+readFileSync('style.css','utf8'))
  `,
  )
  const css =
    '.front .listen { gap: 8px; }\n.front .more { gap: 5px; } .listen b{ transition:transform .25s } .listen:hover b{transform:scale(1.3)} .policies ul{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;padding:0} .policies a{display:flex;padding:20px} .policies li{display:grid}' +
    '\n#benefits{padding-block:80px} #benefits ul{display:grid;grid-template-columns:repeat(6,1fr);padding:0;list-style:none} #benefits li{background:#ddd;padding:16px}'
  writeFileSync(join(site, 'style.css'), css)
  git(root, 'init', '-q')
  git(root, 'add', '.')
  git(
    root,
    '-c',
    'user.name=Pointlet',
    '-c',
    'user.email=test@localhost',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'test',
  )
  writeFileSync(
    recipe,
    JSON.stringify({
      ...example,
      name: 'Static test',
      repository: { ...example.repository, localPath: root },
      frontend: {
        ...example.frontend,
        framework: 'custom',
        appRoot: 'apps/site',
        install: null,
        start: { executable: 'node', args: ['build.mjs'] },
        route: '/',
        readinessPath: '/',
      },
      validation: [{ name: 'build', executable: 'node', args: ['build.mjs'], required: true }],
    }),
  )
  const { w, profile } = await prepare(home, recipe)
  const preview = await startPreview(w, profile)
  const b = new Chrome(w, preview, join(home, 'chrome'), true)
  const db = new Store(join(home, 'db'))
  t.after(async () => {
    db.close()
    await b.close()
    await preview.close()
  })
  const video = Buffer.alloc(1024 * 1024 + 1, 0x47)
  video[video.length - 1] = 0x21
  writeFileSync(join(w.appRoot, 'dist', 'demo.mp4'), video)
  const asset = new URL('/demo.mp4', preview.url)
  const head = await fetch(asset, { method: 'HEAD' })
  assert.equal(Number(head.headers.get('content-length')), video.length)
  assert.equal(head.body, null)
  const interrupted = await fetch(asset)
  await interrupted.body?.cancel()
  const again = await fetch(asset)
  assert(Buffer.from(await again.arrayBuffer()).equals(video))
  await b.launch(w, preview.url)
  const cap = new Capture(b),
    mock = new Mock()
  const co = new Coordinator(
    db,
    await db.create(w.projectId, w.workspaceId),
    cap,
    profile,
    mock,
    home,
    new Validator(cap, profile),
  )
  async function stage(sel: string) {
    const r = (await b.page.locator(sel).boundingBox())!
    await b.begin()
    await b.page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    const s = await b.result()
    return co.stage(await cap.extract(s, await cap.capture(s)))
  }
  assert.equal((await stage('.more')).confidence, 'ambiguous')
  await assert.rejects(co.request('Increase gap to 12px'))
  assert.equal(mock.calls, 0)
  const resolution = await stage('.listen')
  assert.equal(
    await b.page.locator('.listen b').evaluate((el) => getComputedStyle(el).transform),
    'none',
  )
  assert.equal(resolution.confidence, 'verified', JSON.stringify(resolution.reasons))
  assert.equal(
    resolution.candidates.find((c) => c.ownerRole === 'definition')?.targets[0].symbol,
    'front',
  )
  await assert.rejects(co.request('Reduce font size to 14px'))
  const req = await co.request('Increase gap to 12px')
  await co.submit(req)
  await co.done
  assert.equal(
    co.latest?.state,
    'ready-to-review',
    JSON.stringify([co.latest?.issue, co.latest?.validation]),
  )
  assert.equal(readFileSync(join(w.appRoot, 'style.css'), 'utf8'), css.replace('8px', '12px'))
  assert.equal((await co.undo(req.changeRequestId)).decision, 'ready-to-review')
  assert.equal(git(w.root, 'status', '--porcelain'), '')
  assert.equal(readFileSync(join(site, 'style.css'), 'utf8'), css)
  assert.doesNotMatch(readFileSync(join(w.appRoot, 'dist/index.html'), 'utf8'), /data-pl-node|pointlet/)
  const drag = async (sel: string, inset = 3, expected = 'verified') => {
    const r = (await b.page.locator(sel).boundingBox())!
    await b.begin()
    await b.page.mouse.move(r.x + 3, r.y + inset)
    await b.page.mouse.down()
    await b.page.mouse.move(r.x + r.width - 3, r.y + r.height - inset, { steps: 6 })
    await b.page.mouse.up()
    const s = await b.result()
    assert.equal(s.kind, 'region')
    const ctx = await cap.extract(s, await cap.capture(s))
    const rsl = await co.stage(ctx)
    if (expected === 'verified' && ctx.dom[0].tag === 'section') {
      const list = ctx.dom.find((n) => n.tag === 'ul')
      assert.ok(
        list &&
          ctx.styles.some((s) => s.nodeHandle === list.handle && s.property === 'grid-template-columns'),
      )
    }
    assert.equal(rsl.confidence, expected, JSON.stringify([ctx.dom[0].tag, rsl.reasons]))
    return ctx.dom[0].tag
  }
  assert.equal(await drag('.policies ul'), 'ul')
  const row = await co.request('Increase the gap between the cards to 12px')
  await co.submit(row)
  await co.done
  assert.equal(
    co.latest?.state,
    'ready-to-review',
    JSON.stringify([co.latest?.issue, co.latest?.validation]),
  )
  assert.equal(await b.page.locator('.policies ul').evaluate((e) => getComputedStyle(e).gap), '12px')
  assert.equal((await co.undo(row.changeRequestId)).decision, 'ready-to-review')
  assert.equal(await drag('.policies li:nth-child(2) a'), 'a')
  const single = await co.request('Set padding to 12px')
  await co.submit(single)
  await co.done
  assert.equal(
    co.latest?.state,
    'ready-to-review',
    JSON.stringify([co.latest?.issue, co.latest?.validation]),
  )
  assert.deepEqual(
    await b.page
      .locator('.policies a')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).padding)),
    ['20px', '12px', '20px'],
  )
  assert.equal((await co.undo(single.changeRequestId)).decision, 'ready-to-review')
  const prompt = 'Arrange this section like a grid, choices must be 3x2 to right side'
  const calls = mock.calls
  await drag('body', 3, 'ambiguous')
  await assert.rejects(co.request(prompt), /SOURCE_AMBIGUOUS/)
  await drag('#benefits', 140, 'ambiguous')
  await assert.rejects(co.request(prompt), /SOURCE_AMBIGUOUS/)
  await drag('#benefits ul')
  await assert.rejects(co.request(prompt), /GRID_SELECTION_REQUIRED/)
  assert.equal(await drag('#benefits', 58), 'section')
  await assert.rejects(co.request('A 4x2 grid on the right'), /GRID_SIZE_MISMATCH/)
  assert.equal(mock.calls, calls)
  const section = await co.request(prompt)
  await co.submit(section)
  await co.done
  assert.equal(
    co.latest?.state,
    'ready-to-review',
    JSON.stringify([co.latest?.issue, co.latest?.validation]),
  )
  assert.equal(mock.calls, calls + 1)
  const measure = () =>
    b.page.locator('#benefits').evaluate((el) => {
      const cards = Array.from(el.querySelectorAll('li'), (n) => n.getBoundingClientRect())
      return [
        new Set(cards.map((c) => c.x)).size,
        new Set(cards.map((c) => c.y)).size,
        el.children[0].getBoundingClientRect().right <= cards[0].left,
      ]
    })
  assert.deepEqual(await measure(), [3, 2, true])
  await b.page.setViewportSize({ width: 720, height: 850 })
  assert.deepEqual(await measure(), [6, 1, false])
  await b.page.setViewportSize({ width: 1200, height: 850 })
  assert.equal((await co.undo(section.changeRequestId)).decision, 'ready-to-review')
  assert.deepEqual(await measure(), [6, 1, false])
  assert.equal(readFileSync(join(w.appRoot, 'style.css'), 'utf8'), css)
  assert.equal(git(w.root, 'status', '--porcelain'), '')
  assert.equal((await fetch(preview.current.origin + '/.env.example')).status, 404)
})
