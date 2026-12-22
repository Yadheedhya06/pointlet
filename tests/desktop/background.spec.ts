// Real menu-bar boot, CLI discovery only. Never send a turn. The test uses its
// own Electron profile, saved mapping and deliberately unavailable build recipe.
import { app, BrowserWindow } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { boot } from '../../apps/desktop/src/main/desktop'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-idle-')))
const key = 'https://saved.example'
writeFileSync(
  join(home, 'project-links.json'),
  JSON.stringify([
    {
      key,
      app: 'Chrome',
      localPath: join(home, 'offline'),
      appRoot: '.',
      manual: true,
      marker: 'offline',
      repo: null,
    },
  ]),
)
async function check() {
  const d = await boot({ home, recipe: join(home, 'absent.json') })
  try {
    assert.equal(BrowserWindow.getAllWindows().length, 0)
    assert.equal(d.view().preview, '')
    assert.equal(d.view().primaryUrl, '')
    assert.equal(d.view().run, undefined)
    assert.equal(d.view().hasProject, false)
    assert.equal(d.view().hasPreview, false)
    assert(!d.browser.page)
    assert(!existsSync(join(home, 'workspaces')))
    await assert.rejects(d.openLastDraft(), /PREVIEW_UNAVAILABLE/)
    d.showMain('Projects')
    const win = d.main
    await wait(100)
    const end = Date.now() + 8000
    while (
      Date.now() < end &&
      !(await win.webContents.executeJavaScript(
        'document.querySelector("h1")?.textContent==="Projects"',
      ))
    )
      await wait(60)
    const body = await win.webContents.executeJavaScript('document.body.innerText')
    assert(body.includes(key))
    assert.doesNotMatch(
      body,
      /Open preview|Recovery required|Select again|Preview closed|Return to local preview|Conversation and history|127\.0\.0\.1/,
    )
    assert.match(body, /Connected sources/)
    const openList = async (page: 'Skills' | 'Plugins') => {
      await win.webContents.executeJavaScript(
        'document.querySelector("[data-page=' + page + ']").click()',
      )
      const timeout = Date.now() + 5000
      while (Date.now() < timeout) {
        const text = await win.webContents.executeJavaScript(
          'document.querySelector(".extensionList")?.innerText',
        )
        if (text && !text.includes('Reading local')) return text as string
        await wait(50)
      }
      throw Error('Timed out loading ' + page)
    }
    const install = (plugin: string, name: string, description: string) => {
      const path = join(home, '.gemini/extensions', plugin, 'skills', name)
      mkdirSync(path, { recursive: true })
      writeFileSync(
        join(path, 'SKILL.md'),
        '---\nname: ' + name + '\ndescription: ' + description + '\n---',
      )
    }
    install('backoffice', 'billing', 'Generate invoices.')
    assert.match(await openList('Skills'), /No local UI or UX skills found/)
    install('studio', 'insights', 'Analyze user interviews.')
    install('studio', 'billing', 'Generate invoices.')
    const plugins = await openList('Plugins')
    assert.match(plugins, /studio/)
    assert.doesNotMatch(plugins, /backoffice/)
    const skills = await openList('Skills')
    assert.match(skills, /insights/)
    assert.doesNotMatch(skills, /billing/)
    assert.match(
      await win.webContents.executeJavaScript('document.body.innerText'),
      /UI & UX skills · 1/,
    )
    await win.webContents.executeJavaScript('document.querySelector(".extensionSearch").focus()')
    await win.webContents.insertText('billing')
    assert.equal(
      await win.webContents.executeJavaScript('document.querySelector(".extensionList").innerText'),
      'No matches',
    )
    win.close()
    assert(!win.isVisible())
    assert.equal(d.view().projects[0].key, key)
    assert(!d.browser.page)
    console.log(
      'PASS background launch, saved links, Projects, UI and UX discovery, search, close to tray',
    )
  } finally {
    await d.shutdown()
  }
}
check().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  },
)
app.on('quit', () => rmSync(home, { recursive: true, force: true }))
