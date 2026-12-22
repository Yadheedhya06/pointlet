import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { prepare } from '../../packages/workspaces/src/projectProfile'
import { startPreview } from '../../packages/workspaces/src/previewSupervisor'
import { Chrome } from '../../packages/browser/src/controlledChrome'
export async function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'pointlet-browser-'))
  const { w, profile } = await prepare(home)
  const preview = await startPreview(w, profile)
  const browser = new Chrome(w, preview, join(home, 'chrome'), true)
  t.after(async () => {
    await browser.close()
    await preview.close()
    rmSync(home, { recursive: true, force: true })
  })
  await browser.launch(w, preview.url)
  const page = browser.page
  async function select(sel: string) {
    const loc = page.locator(sel).first()
    await loc.scrollIntoViewIfNeeded()
    const r = (await loc.boundingBox())!
    await browser.begin()
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    return browser.result()
  }
  return { home, w, profile, browser, page, select }
}
