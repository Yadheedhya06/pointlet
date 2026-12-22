import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, writeFileSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import { visualDraft } from '../../packages/workspaces/src/visualDraft'
import { renderVisual } from '../../packages/browser/src/visualDraft'
import { createServer } from 'node:http'

test('unlinked design renders the requested region offline without scripts, requests or reading local files', async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'preview with spaces-')))
  const tmp = visualDraft(base),
    other = visualDraft(base)
  t.after(() => {
    rmSync(base, { recursive: true, force: true })
  })
  assert.notEqual(tmp.project.w.workspaceId, other.project.w.workspaceId)
  const root = tmp.project.w.appRoot
  const file = join(root, 'index.html')
  let contacts = 0
  const server = createServer((req, res) => {
    contacts++
    res.end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const port = (server.address() as { port: number }).port
  const crop = new PNG({ width: 200, height: 60 })
  crop.data.fill(255)
  const original = PNG.sync.write(crop)
  writeFileSync(
    file,
    `<!doctype html><style>body{background:black url(/selection.png) center/cover;margin:0}aside{background:#df157c;height:30px}</style><aside></aside><script>document.body.innerHTML=''</script><img src="http://127.0.0.1:${port}/ping">`,
  )
  const frame = { width: 200, height: 60 }
  const out = PNG.sync.read(await renderVisual(root, frame, original))
  assert.deepEqual([out.width, out.height], [400, 120])
  assert.deepEqual([...out.data.subarray(0, 4)], [223, 21, 124, 255])
  assert.deepEqual([...out.data.subarray(-4)], [255, 255, 255, 255])
  assert.equal(contacts, 0)
  await assert.rejects(renderVisual(root, { width: 90000, height: 800 }, original))
  rmSync(file)
  symlinkSync(join(other.project.w.appRoot, 'index.html'), file)
  await assert.rejects(renderVisual(root, frame, original))
  tmp.dispose()
  assert(!existsSync(tmp.dir))
  assert(existsSync(other.dir))
  other.dispose()
})

test('a stuck startup has a deadline and retries once before a page can be rendered', async (t) => {
  const { chromium } = await import('playwright')
  const { offscreen } = await import('../../packages/browser/src/offscreen')
  let calls = 0
  t.mock.method(chromium, 'launchPersistentContext', async (dir: string, opts: { timeout: number }) => {
    assert.equal(dir, '')
    assert(opts.timeout > 0 && opts.timeout <= 10000)
    calls++
    throw Error('simulated startup timeout')
  })
  await assert.rejects(offscreen({}), /simulated startup timeout/)
  assert.equal(calls, 2)
})
