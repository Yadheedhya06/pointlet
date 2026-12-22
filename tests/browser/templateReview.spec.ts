import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  existsSync,
  symlinkSync,
} from 'node:fs'
import { PNG } from 'pngjs'
import { draftServer } from '../../packages/workspaces/src/draftServer'
import type { PreparedWorkspace } from '../../packages/contracts/src'
import { projectCrop, updatedCrop } from '../../packages/browser/src/renderReview'
import { decodeScreen } from '../../apps/desktop/src/main/screen'

test('FastAPI route renders its own inherited template, styles and updated pixels without running the backend', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-jinja-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const w = { root, appRoot: root } as PreparedWorkspace
  for (const dir of ['panel/templates', 'panel/static']) mkdirSync(join(root, dir), { recursive: true })
  writeFileSync(
    join(root, 'panel/main.py'),
    `raise RuntimeError("Never import a project in the renderer")
TEMPLATES = Jinja2Templates(directory=str(Path(__file__).parent / "templates"))
@app.get("/",response_class=HTMLResponse)
def dashboard(request: Request):
    return TEMPLATES.TemplateResponse(request, "dashboard.html", {"title": "Overview"})

@app.get("/other")
def other():
    return "no template"
`,
  )
  writeFileSync(
    join(root, 'panel/templates/frame.html'),
    '<html><head><link href="/static/site.css" rel="stylesheet"></head><body>{% block body %}{% endblock %}</body></html>',
  )
  const page = join(root, 'panel/templates/dashboard.html')
  const html = (copy: string) =>
    '{% extends "frame.html" %}{% block body %}<h1>{{ title }} ' +
    copy +
    '</h1>{% for item in report.items %}<p>{{item}}</p>{% endfor %}{% endblock %}'
  writeFileSync(page, html('before'))
  writeFileSync(
    join(root, 'panel/static/site.css'),
    'body{margin:0;height:1200px}h1{margin:0;padding:16px;font:46px Arial;color:#101010}',
  )
  writeFileSync(join(root, 'panel/private.css'), 'sensitive')
  symlinkSync(join(root, 'panel/private.css'), join(root, 'panel/static/link.css'))
  await assert.rejects(draftServer(w, '/other'), /PREVIEW_UNAVAILABLE/)
  const s = await draftServer(w)
  t.after(() => s.close())
  assert.match(await (await fetch(s.url)).text(), /Overview before/)
  for (const path of [
    'private.css',
    'static/link.css',
    'templates/dashboard.html',
    'main.py',
    'static/%2e%2e%2fprivate.css',
  ])
    assert.equal((await fetch(s.url + path)).status, 404)
  const frame = { width: 920, height: 740, x: 1, y: 3 }
  const bytes = await updatedCrop(s.url, { frame, top: 3, left: 1, width: 540, height: 139, scale: 2 })
  const ref = decodeScreen({
    type: 'selection',
    browser: true,
    app: 'Chrome',
    bundle: 'browser',
    url: 'https://sample.example/',
    display: '1',
    x: 90,
    y: 146,
    width: 540,
    height: 139,
    widthPx: 1080,
    heightPx: 278,
    png: bytes.toString('base64'),
  })
  const projection = await projectCrop(s.url, frame, ref.capture, bytes)
  assert(projection)
  writeFileSync(page, html('after'))
  writeFileSync(
    join(root, 'panel/static/site.css'),
    'body{margin:0}h1{margin:0;padding:16px;font:46px Arial;color:red}',
  )
  assert.match(await (await fetch(s.url)).text(), /Overview after/)
  const edited = PNG.sync.read(await updatedCrop(s.url, projection))
  assert.deepEqual([edited.width, edited.height], [1080, 278])
  assert(edited.data.some((v, i, a) => i % 4 === 0 && v > 220 && a[i + 1] < 50))
  assert(!existsSync(join(root, 'panel/__pycache__')))
  writeFileSync(page, '{% extends "../private.css" %}')
  assert.equal((await fetch(s.url)).status, 404)
})
