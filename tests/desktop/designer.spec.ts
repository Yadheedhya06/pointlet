import { ScreenBridge, decodeScreen } from '../../apps/desktop/src/main/screen'
import { randomUUID } from 'node:crypto'
// Mac opt-in. All gestures are guarded by the PID of our temporary Chrome.
// --live sends exactly one synthetic request. Default simulates just the turn.
import { app, dialog, BrowserWindow } from 'electron'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { boot } from '../../apps/desktop/src/main/desktop'
import { git } from '../../packages/workspaces/src/workspaceService'
import { Codex } from '../../packages/agents/src/codexAdapter'
import type { ProviderEvent, ProviderTurn } from '../../packages/contracts/src'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-design-')))
const native = process.argv.includes('--native')
let bridge: ScreenBridge
let accept: (raw: ReturnType<typeof decodeScreen>) => void
if (!native) {
  // Headless replay isolates the controller from foreground window changes.
  // The native export and gesture have separate ScreenCaptureKit tests.
  let image: Buffer
  ScreenBridge.prototype.start = function () {
    bridge = this
    accept = Reflect.get(this, 'selected')
  }
  ScreenBridge.prototype.review = async (_token, bytes) => {
    image = bytes
    return true
  }
  ScreenBridge.prototype.screenshot = async (_token, path) => {
    execFileSync(join(__dirname, 'PointletCapture'), ['--stamp', path, '2'], { input: image })
    return true
  }
}
const live = process.argv.includes('--live')
const evidence = join(
  process.cwd(),
  '.private/experiments',
  new Date().toISOString().replaceAll(':', '-'),
)
mkdirSync(evidence, { recursive: true, mode: 0o700 })
const source = join(home, 'sample app'),
  api = join(home, 'API'),
  url = 'http://127.0.0.1:61429/'
const html =
  '<!doctype html><html><style>body{margin:0}h1{margin:160px 120px;font:34px Arial;width:410px;color:#204e41}</style><h1>Personal workspace</h1></html>'
const input = 'Change the green heading to bright blue and keep the words and the white background.'
let turns = 0,
  firstSession: string | null
let editedFile = ''
const release = Promise.withResolvers<void>()
let linkedSession: string | null
const real = Codex.prototype.runTurn
Codex.prototype.runTurn = async function* (t: ProviderTurn): AsyncIterable<ProviderEvent> {
  const packet = JSON.parse(t.contextPacket)
  const { attemptId } = t
  assert.equal(packet.website, url)
  assert(t.images.length >= 1)
  assert(packet.folder.startsWith(home + '/'))
  turns++
  if (live) {
    assert.equal(turns, 1)
    assert(packet.folder.startsWith(home + '/visual-'))
    yield* real.call(this, t)
    return
  }
  if (turns === 1) firstSession = t.binding.providerSessionId
  if (turns === 2) assert.equal(t.binding.providerSessionId, firstSession)
  if (turns === 3) assert.notEqual(t.binding.providerSessionId, firstSession)
  if (turns === 4) {
    assert(packet.folder.startsWith(home + '/workspaces/'))
    yield { type: 'text', attemptId, text: 'POINTLET_PROJECT_MISMATCH Wrong interface.' }
    yield { type: 'completed', attemptId }
    return
  }
  const file = join(packet.folder, 'index.html')
  if (turns <= 2 || turns === 5 || turns === 6) {
    assert(packet.folder.startsWith(home + '/visual-'))
    writeFileSync(
      file,
      '<body style="background:' + (turns === 1 ? '#2255ee' : '#20a788') + '">New preview',
    )
  } else {
    assert(packet.folder.startsWith(home + '/workspaces/'))
    const before = readFileSync(file, 'utf8')
    if (turns === 7) {
      assert.equal(before, html.replace('#204e41', '#2255ee'))
      editedFile = file
      linkedSession = t.binding.providerSessionId
      await release.promise
      writeFileSync(file, before.replace('#2255ee', '#ff77aa'))
    } else if (turns > 7) {
      assert.equal(t.binding.providerSessionId, linkedSession)
      assert(t.images.length >= 2)
      assert(before.includes('#ff77aa'))
      writeFileSync(
        file,
        turns === 8
          ? before.replace('Personal workspace', 'My office')
          : before.replace('My office', 'Another office'),
      )
    } else {
      assert.equal(before, html)
      writeFileSync(file, html.replace('#204e41', '#2255ee'))
    }
  }
  yield { type: 'completed', attemptId }
}
async function proof() {
  console.log('evidence', evidence)
  for (const path of [source, api]) {
    mkdirSync(path)
    git(path, 'init', '-q')
    writeFileSync(
      join(path, path === source ? 'index.html' : 'nest-cli.json'),
      path === source ? html : '{}',
    )
    git(path, 'add', '.')
    git(
      path,
      '-c',
      'user.name=Example',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'base',
    )
  }
  const exe = join(home, 'gesture')
  if (native) execFileSync('swiftc', ['tests/desktop/NativeGesture.swift', '-o', exe])
  const d = await boot({ home })
  let browser
  try {
    // The replay never sends keystrokes to the active OS window. Another app
    // taking focus must not cancel this synthetic input mid-test.
    if (!native) d.prompt.removeAllListeners('blur')
    const js = (code: string) => d.prompt.webContents.executeJavaScript(code, true)
    const until = async (name: string, fn: () => unknown, ms = 14000) => {
      const end = Date.now() + ms
      while (!(await fn())) {
        if (Date.now() > end)
          throw Error(
            JSON.stringify([
              name,
              d.issue,
              d.view().activity,
              d.view().search,
              d.view().run?.state,
              d.view().run?.issue,
              await js('document.body.innerText'),
              turns,
            ]),
          )
        await wait(60)
      }
    }
    const click = async (name: string) =>
      js('document.querySelector("[data-action=' + name + ']").click()')
    const snap = async (name: string, win = d.prompt) => {
      await wait(155)
      writeFileSync(join(evidence, name + '.png'), (await win.webContents.capturePage()).toPNG())
    }
    browser = await chromium.launch({ channel: 'chrome', headless: !native, chromiumSandbox: true })
    const session = await browser.newBrowserCDPSession()
    const pid = (await session.send('SystemInfo.getProcessInfo')).processInfo.find(
      (x) => x.type === 'browser',
    )!.id
    const page = await browser.newPage({ viewport: native ? null : { width: 1080, height: 800 } })
    await page.route(url, (r) => r.fulfill({ contentType: 'text/html', body: html }))
    await page.goto(url)
    let replay: () => void
    const select = async () => {
      if (!native) {
        const rect = { x: 106, y: 140, width: 395, height: 82 }
        const png = await page.screenshot({ clip: rect })
        replay = () =>
          accept(
            decodeScreen({
              type: 'selection',
              browser: true,
              app: 'Google Chrome',
              bundle: 'com.google.Chrome',
              url,
              token: randomUUID(),
              ...rect,
              display: '1',
              frame: { width: 1080, height: 800, x: rect.x, y: rect.y },
              widthPx: rect.width,
              heightPx: rect.height,
              png: png.toString('base64'),
            }),
          )
        replay()
      } else {
        await page.bringToFront()
        execFileSync('osascript', [
          '-l',
          'JavaScript',
          '-e',
          'ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(' +
            pid +
            ').activateWithOptions(2)',
        ])
        await wait(630)
        const rect = await page.evaluate(() =>
          [
            screenX + 106,
            screenY + outerHeight - innerHeight + 140,
            screenX + 501,
            screenY + outerHeight - innerHeight + 222,
          ].map((n) => String(Math.round(n))),
        )
        execFileSync(exe, [String(pid), ...rect, '--temporary-chrome'])
      }
      await until(
        'native prompt',
        () =>
          d.view().screenSelection &&
          js(
            native
              ? '!!document.querySelector("textarea:focus")'
              : '!!document.querySelector("textarea")',
          ),
      )
    }
    const send = async (waitForReview = true, instruction = input) => {
      if (native) await d.prompt.webContents.insertText(instruction)
      else
        await js(
          '(()=>{const el=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,' +
            JSON.stringify(instruction) +
            ');el.dispatchEvent(new Event("input",{bubbles:true}))})()',
        )
      await until('input', () =>
        js('document.querySelector("textarea")?.value===' + JSON.stringify(instruction)),
      )
      if (!native)
        await js(
          'document.querySelector("textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))',
        )
      else
        for (const type of ['keyDown', 'keyUp'] as const)
          d.prompt.webContents.sendInputEvent({ type, keyCode: 'Enter' })
      await until('progress', () => d.view().bottom)
      if (!waitForReview) return
      await until('review', () => d.view().review, live ? 160000 : 35000)
      await until('toolbar', () => js('!!document.querySelector(".reviewBox")'))
      assert(!d.view().canLink)
    }
    await select()
    await snap('bar')
    assert.equal(d.view().folder, '')
    await send()
    assert(d.view().visual && !d.view().deployable)
    assert(!d.view().projects.length)
    await snap('preview')
    await click('deploy')
    assert(d.view().review)
    await click('screenshot')
    await until(
      'saved',
      () => !d.view().takingShot && readdirSync(d.view().screenshotFolder).length === 1,
    )
    await until('screenshot notification', () =>
      BrowserWindow.getAllWindows().some((w) => w !== d.prompt && w.isVisible()),
    )
    await wait(1250)
    const toast = BrowserWindow.getAllWindows().find((w) => w !== d.prompt && w.isVisible())
    assert(toast)
    if (!native) await snap('toast', toast)
    const folder = d.view().screenshotFolder
    if (!native)
      writeFileSync(join(evidence, 'export.png'), readFileSync(join(folder, readdirSync(folder)[0])))
    if (!live) {
      await click('retry')
      await until('retry', () =>
        js(
          native ? '!!document.querySelector("textarea:focus")' : '!!document.querySelector("textarea")',
        ),
      )
      await send()
    }
    if (!native && !live) {
      assert(Reflect.get(bridge, 'protectedToken'))
      bridge.frameEnded('an earlier frame')
      assert(d.view().review && d.prompt.isVisible())
      bridge.frameEnded(Reflect.get(bridge, 'protectedToken'))
      await until(
        'discard after screenshot shortcut',
        () =>
          !d.view().review &&
          !d.prompt.isVisible() &&
          !readdirSync(home).some((p) => p.startsWith('visual-')),
      )
      assert(!d.view().deployable)
      console.log('PASS external screenshot event discards retry and dismisses selection')
    } else
      await js('window.pointlet.send("discard",undefined,' + JSON.stringify(d.view().reviewId) + ')')
    assert(!readdirSync(home).some((p) => p.startsWith('visual-')))
    assert.equal(turns, live ? 1 : 2)
    console.log(
      'PASS selection, unlinked preview, disabled Deploy, screenshot, cleanup',
      live ? 'one live Codex turn' : 'simulated turns with Retry',
    )
    if (live) return
    await select()
    for (const path of [api, source]) {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      await click('pick-folder')
      await until('project selected', () => d.view().folder === path)
    }
    await snap('linked')
    await send()
    assert(d.view().deployable)
    assert.equal(readFileSync(join(source, 'index.html'), 'utf8'), html)
    await snap('deploy')
    await click('deploy')
    await until('applied', () => d.issue === 'DEPLOY_SENT')
    await snap('applied')
    assert.equal(readFileSync(join(source, 'index.html'), 'utf8'), html.replace('#204e41', '#2255ee'))
    assert.equal(turns, 3)
    console.log('PASS folder switch, new session, linked review and one-click local application')
    assert.equal(d.view().projects.length, 1)
    await select()
    await click('pick-folder')
    await until('selected', () => d.view().folder === source)
    await send()
    assert.equal(turns, 5)
    assert.equal(d.view().projects.length, 0)
    assert(d.view().visual && !d.view().deployable)
    await js('window.pointlet.send("discard",undefined,' + JSON.stringify(d.view().reviewId) + ')')
    await select()
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [api] })
    await click('pick-folder')
    await until('selected', () => d.view().folder === api)
    await send()
    assert.equal(turns, 6)
    assert.equal(d.view().projects.length, 0)
    assert(d.view().visual && !d.view().deployable)
    await js('window.pointlet.send("discard",undefined,' + JSON.stringify(d.view().reviewId) + ')')
    assert.equal(git(api, 'status', '--porcelain'), '')
    console.log('PASS agent-reported mismatch and manual backend selection both continue unlinked')
    await select()
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    await click('pick-folder')
    await until('selected', () => d.view().folder === source)
    await send(false, 'Make the heading pink')
    await until('first turn started', () => turns === 7)
    await select()
    await send(false, 'Rename the heading to My office')
    await until('two outstanding', () => d.view().activity.running === 2)
    await snap('two-requests', d.activity)
    const activity = (script: string) => d.activity.webContents.executeJavaScript(script, true)
    assert.equal(turns, 7)
    await activity(
      'document.querySelector(".orb").dispatchEvent(new PointerEvent("pointerover", {bubbles:true}))',
    )
    await until('progress expands', () => activity('!!document.querySelector(".activityBar")'))
    await snap('hover', d.activity)
    await activity(
      'document.querySelector(".activityBar").dispatchEvent(new PointerEvent("pointerout", {bubbles:true}))',
    )
    await until('progress collapses', () => activity('!!document.querySelector(".orb")'))
    release.resolve()
    await until('both finished', () => d.view().activity.running === 0 && d.view().review, 35000)
    assert.equal(turns, 8)
    assert.equal(d.view().activity.items.length, 2)
    assert(!(await js('document.querySelector("[data-action=undo]")')))
    await click('keep')
    await until('outline gone', () => !d.view().review && d.view().activity.kept)
    const file = () => readFileSync(editedFile, 'utf8')
    assert(file().includes('My office') && file().includes('#ff77aa'))
    await snap('one-dot', d.activity)
    await activity('document.querySelector(".orb").click()')
    await until('two previews', () =>
      activity('document.querySelectorAll(".editList article").length === 2'),
    )
    await snap('kept-list', d.activity)
    const [one, two] = d.view().activity.items
    const act = (name: string, key: string) =>
      js('window.pointlet.send(' + JSON.stringify(name) + ',undefined,' + JSON.stringify(key) + ')')
    assert.notEqual(one.text, two.text)
    await activity(
      'document.querySelectorAll(".editList article")[1].querySelector("[data-action=retry]").click()',
    )
    await until(
      'retry composer',
      () =>
        d.view().draft &&
        js(
          native ? '!!document.querySelector("textarea:focus")' : '!!document.querySelector("textarea")',
        ),
    )
    await send(true, 'Call it Another office instead')
    await snap('previous')
    assert(file().includes('Another office'))
    await click('previous')
    await until('previous version', () => file().includes('My office') && d.view().review)
    await act('deploy', two.id)
    await until('selective deploy', () => d.view().activity.items.length === 1)
    const expected = html.replace('#204e41', '#2255ee').replace('Personal workspace', 'My office')
    assert.equal(readFileSync(join(source, 'index.html'), 'utf8'), expected)
    assert(file().includes('#ff77aa'))
    await act('discard', one.id)
    await until('discard remainder', () => !d.view().activity.items.length)
    assert.equal(file(), expected)
    console.log(
      'PASS concurrent submission, shared thread, Keep, retry version and selective same-file deploy',
    )
  } finally {
    release.resolve()
    await d.shutdown()
    await browser?.close()
  }
}
proof().then(
  () => app.exit(0),
  (err) => {
    console.error(err)
    app.exit(1)
  },
)
app.on('quit', () => rmSync(home, { recursive: true, force: true }))
