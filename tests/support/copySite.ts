import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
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
import { Codex } from '../../packages/agents/src/codexAdapter'
import { Coordinator } from '../../packages/host/src/coordinator'
import { Validator } from '../../packages/validation/src/runner'

// Synthetic only. No paths, code, content or images from a real project.
export const note =
  '<small id="status">These are sample items for a fictional collection. Availability may change.</small>'
export const reference = ' aria-describedby="next status"'
export const original = `export function page(){
  return \`<main id="gallery"><h2 id="heading">Collections 🎨</h2>
  <ul aria-labelledby="heading"${reference}>\${Array.from('ABCDEF',s=>'<li>'+s+'</li>').join('')}</ul>
  ${note}
  <small id="next">These are sample items for a fictional collection. Availability may change.</small>
  </main>\`
}`
export const removed = original.replace(note, '').replace(reference, ' aria-describedby="next"')
export async function copySite(live = false, writer?: Mock) {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-copy-')),
    root = join(home, 'original'),
    site = join(root, 'site'),
    config = join(home, 'profile.json')
  mkdirSync(site, { recursive: true })
  writeFileSync(join(root, '.gitignore'), 'dist/\n')
  writeFileSync(join(site, 'page.mjs'), original)
  writeFileSync(
    join(site, 'page.css'),
    'body{margin:0}#heading{display:flex;align-items:center;gap:18px;text-align:center;font-size:16px}#heading::before,#heading::after{content:"";height:1px;flex:1;background:#ddd}main{width:1065px;margin:0 auto;padding-top:300px}ul{display:flex;list-style:none;padding:0;height:130px}li{flex:1;background:#edf0ff}small{display:block;text-align:center;font:14px/20px Arial;margin-top:20px}#next{margin-top:90px}',
  )
  writeFileSync(
    join(site, 'build.mjs'),
    `import {mkdirSync,writeFileSync,copyFileSync} from 'node:fs'
 import {page} from './page.mjs'
 mkdirSync('dist',{recursive:true})
 writeFileSync('dist/index.html','<!doctype html><html><head><link rel="stylesheet" href="/page.css"></head><body>'+page()+'</body></html>')
 copyFileSync('page.css','dist/page.css')`,
  )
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
    'synthetic',
  )
  writeFileSync(
    config,
    JSON.stringify({
      ...example,
      name: 'Synthetic collection',
      repository: { ...example.repository, localPath: root },
      frontend: {
        ...example.frontend,
        framework: 'custom',
        appRoot: 'site',
        install: null,
        start: { executable: 'node', args: ['build.mjs'] },
        route: '/',
        readinessPath: '/',
      },
      validation: [{ name: 'build', executable: 'node', args: ['build.mjs'], required: true }],
    }),
  )
  const { w, profile } = await prepare(home, config),
    preview = await startPreview(w, profile)
  const b = new Chrome(w, preview, join(home, 'browser'), true),
    db = new Store(join(home, 'db'))
  const close = async () => {
    db.close()
    await b.close()
    await preview.close()
    rmSync(home, { recursive: true, force: true })
  }
  try {
    await b.launch(w, preview.url)
    const cap = new Capture(b),
      mock = new Mock()
    const adapter = live ? new Codex(cap.store, w.appRoot, null) : (writer ?? mock)
    const co = new Coordinator(
      db,
      await db.create(w.projectId, w.workspaceId),
      cap,
      profile,
      adapter,
      home,
      new Validator(cap, profile),
    )
    const file = join(w.appRoot, 'page.mjs')
    const stage = async (selector = '#status', fraction = 1, reverse = false) => {
      const r = (await b.page.locator(selector).first().boundingBox())!
      const a = [r.x + (r.width * (1 - fraction)) / 2, r.y - 3] as const,
        z = [r.x + (r.width * (1 + fraction)) / 2, r.y + r.height + 8] as const
      await b.begin()
      await b.page.mouse.move(...(reverse ? z : a))
      await b.page.mouse.down()
      await b.page.mouse.move(...(reverse ? a : z), { steps: 8 })
      await b.page.mouse.up()
      const s = await b.result()
      return co.stage(await cap.extract(s, await cap.capture(s)))
    }
    return {
      mock,
      adapter,
      co,
      cap,
      w,
      db,
      home,
      b,
      close,
      stage,
      file,
      source: () => readFileSync(file, 'utf8'),
      untouched: () => readFileSync(join(site, 'page.mjs'), 'utf8'),
    }
  } catch (e) {
    await close()
    throw e
  }
}
