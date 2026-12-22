import { PNG } from 'pngjs'
import { app, dialog, screen, nativeTheme, globalShortcut, type BrowserWindow } from 'electron'
import { boot, type Desktop } from '../../apps/desktop/src/main/desktop'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../../packages/contracts/src/schemas'
import { git } from '../../packages/workspaces/src/workspaceService'
const live = process.argv.includes('--live')
const stamp = new Date().toISOString().replaceAll(':', '-')
const dir = join(process.cwd(), '.private/experiments', stamp)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const initial = {
  stamp,
  live,
  case: 'TC-LIVE-001',
  budget: live ? 1 : 0,
  commit: git(process.cwd(), 'rev-parse', 'HEAD'),
  lock: digest(readFileSync('pnpm-lock.yaml')),
}
const save = (name: string, data: unknown) =>
  writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2), { mode: 0o600 })
save('result', { ...initial, status: 'started' })
async function waitFor(name: string, test: () => unknown, limit = 15000) {
  const end = Date.now() + limit
  while (Date.now() < end) {
    if (await test()) return
    await new Promise((r) => setTimeout(r, 75))
  }
  throw Error('Timed out at ' + name)
}
const evaluate = (w: BrowserWindow, code: string) => w.webContents.executeJavaScript(code, true)
const button = (w: BrowserWindow, name: string) =>
  evaluate(w, 'document.querySelector("[data-action=' + name + ']").click()')
const key = (w: BrowserWindow, keyCode: string) => {
  for (const type of ['keyDown', 'keyUp'] as const)
    w.webContents.sendInputEvent({ type, keyCode, modifiers: keyCode === 'Enter' ? ['meta'] : [] })
}
async function preferences(d: Desktop) {
  const { main, prompt, co, shortcut } = d
  const js = (code: string) => evaluate(main, code)
  const click = (selector: string) =>
    js('document.querySelector(' + JSON.stringify(selector) + ').click()')
  const page = async (name: string) => {
    await click('[data-page=' + name + ']')
    await waitFor(name, () => js('document.querySelector("h1")?.textContent===' + JSON.stringify(name)))
    assert.ok(
      await js(
        'document.querySelector("article").scrollWidth===document.querySelector("article").clientWidth',
      ),
    )
  }
  assert.equal(await evaluate(prompt, 'typeof window.pointlet.settings'), 'undefined')
  await assert.rejects(js('window.pointlet.settings("read")'), /Unsupported caller/)
  d.showMain()
  await waitFor(
    'home',
    () => main.isVisible() && js('document.querySelector("h1")?.textContent==="Home"'),
  )
  assert.ok(
    await js(
      'document.body.innerText.includes("Basic") && document.body.innerText.includes("Left click") && document.body.innerText.includes("Local simulation")',
    ),
  )
  assert.equal(await js('document.querySelectorAll("[data-page]").length'), 6)
  assert.equal(await js('document.querySelectorAll(".tool").length'), 1)
  assert.deepEqual(await js('window.pointlet.settings("tools")'), [])
  const choose = dialog.showOpenDialog
  const chosen = realpathSync(dir)
  try {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] })
    await button(main, 'screenshot-folder')
    await waitFor('screenshot folder', () => d.view().screenshotFolder === chosen)
    await waitFor('new folder visible', () =>
      js('document.querySelector("[data-action=screenshot-folder]")?.title===' + JSON.stringify(chosen)),
    )
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    assert.equal(await js('window.pointlet.settings("screenshot-folder")'), chosen)
  } finally {
    dialog.showOpenDialog = choose
  }
  const theme = nativeTheme.themeSource
  for (const source of ['light', 'dark'] as const) {
    nativeTheme.themeSource = source
    await waitFor('appearance', () => js('matchMedia("(prefers-color-scheme: ' + source + ')").matches'))
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
    writeFileSync(join(dir, 'home-' + source + '.png'), (await main.webContents.capturePage()).toPNG())
  }
  nativeTheme.themeSource = theme
  main.setSize(710, 510)
  await click('.avatar')
  await waitFor('profile', () => js('!!document.querySelector("input[name=name]")'))
  await js('document.querySelector("input").focus()')
  await main.webContents.insertText('Pilot')
  await click('button[type=submit]')
  await waitFor('profile saved', () => js('document.querySelector(".avatar").title==="Pilot"'))
  await page('Skills')
  await js('document.querySelector("textarea").focus()')
  await main.webContents.insertText('Prefer multiples of 8px.')
  await click('button[type=submit]')
  await waitFor('customized', () => co.guidance.custom.layout === 'Prefer multiples of 8px.')
  await page('Plugins')
  await page('Upgrade')
  assert.equal(await js('document.querySelectorAll("form,a").length'), 0)
  await page('Projects')
  await js('document.querySelector(".website input").focus()')
  await main.webContents.insertText(d.view().primaryUrl)
  await click('form.website button')
  await waitFor('connection by URL', () => js('!!document.querySelector("div.website button")'))
  const result = await js('document.querySelector("div.website").innerText')
  assert.ok(result.includes('Connected preview') && result.includes(d.browser.w.appRoot))
  await assert.rejects(js('window.pointlet.settings("connect","/tmp/unknown")'))
  await page('Settings')
  await button(main, 'toggle')
  await waitFor('paused', () => shortcut.paused && !globalShortcut.isRegistered(shortcut.key))
  await waitFor('shortcut control disabled', () => js('document.querySelector("select").disabled'))
  await button(main, 'toggle')
  await waitFor('resumed', () => !shortcut.paused && globalShortcut.isRegistered(shortcut.key))
  await waitFor('shortcut control enabled', () => js('!document.querySelector("select").disabled'))
  main.setSize(980, 720)
  main.close()
  await waitFor('hidden', () => !main.isVisible())
  d.showMain()
  await waitFor('reopened', () =>
    js(
      'document.querySelector("h1")?.textContent==="Home" && document.querySelector(".avatar").title==="Pilot"',
    ),
  )
  await page('Skills')
  assert.equal(await js('document.querySelector("textarea").value'), 'Prefer multiples of 8px.')
  await js('document.querySelector("textarea").select()')
  key(main, 'Backspace')
  await waitFor('empty preference', () => js('document.querySelector("textarea").value===""'))
  await click('button[type=submit]')
  await waitFor('removed', () => !co.guidance.custom.layout)
  main.close()
  assert.equal(co.db.history(co.session.sessionId).length, 0)
  assert(!prompt.isVisible())
}

async function smoke(d: Desktop) {
  const { browser: b, co, main, prompt, shortcut, cap } = d,
    p = b.page
  assert.ok(!main.isVisible() && !prompt.isVisible())
  assert.equal(shortcut.key, 'Control+Shift+Space')
  const pasteboardChange = () =>
    execFileSync(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); $.NSPasteboard.generalPasteboard.changeCount'],
      { encoding: 'utf8' },
    )
  const clipboardHash = pasteboardChange()
  const desktopFiles = () =>
    readdirSync(app.getPath('desktop'))
      .filter((n) => n.endsWith('.png'))
      .sort()
  const files = desktopFiles()
  const source = join(b.w.root, 'src/pages/Dashboard.tsx'),
    base = readFileSync(source)
  assert.equal(git(b.w.root, 'status', '--porcelain'), '')
  const original = join(co.profile.repository.localPath, 'src/pages/Dashboard.tsx')
  const initialSource = digest(readFileSync(original))
  await p.locator('article').first().waitFor()
  if (!live) await preferences(d)
  const arm = async () => {
    await p.bringToFront()
    await waitFor('Chrome foreground', () => p.evaluate(() => document.hasFocus()))
    execFileSync('/usr/bin/python3', ['tests/desktop/hotkey.py'])
    await waitFor('OS shortcut', () => d.armed, 4000)
  }
  let zoomCheck: unknown = null
  if (!live) {
    const spare = 'Control+Shift+E'
    if (globalShortcut.register(spare, () => {})) {
      assert.equal(shortcut.set(spare), false)
      assert.equal(shortcut.key, 'Control+Shift+Space')
      globalShortcut.unregister(spare)
    }
    shortcut.pause()
    assert.equal(globalShortcut.isRegistered('Control+Shift+Space'), false)
    assert.ok(shortcut.set('Control+Shift+Space'))
    nativeTheme.themeSource = 'light'
    await p.bringToFront()
    await waitFor('active Chrome', () => p.evaluate(() => document.hasFocus()))
    const ratio = await p.evaluate(() => devicePixelRatio)
    execFileSync('/usr/bin/python3', ['tests/desktop/hotkey.py', 'zoom'])
    await waitFor('Chrome zoom', () => p.evaluate(() => devicePixelRatio).then((v) => v > ratio), 4000)
    await arm()
    const card = (await p.locator('article').first().boundingBox())!
    await p.mouse.click(card.x + 20, card.y + 18)
    await waitFor('zoomed prompt', () => prompt.isVisible() && co.ctx?.selection.kind === 'element')
    const zoomed = co.ctx!.capture
    const zoomPng = cap.store.local(zoomed.image.attachmentId)
    writeFileSync(join(dir, 'zoom.png'), zoomPng)
    const bitmap = PNG.sync.read(zoomPng),
      w = bitmap.width,
      h = bitmap.height
    const rgb = (x: number, y: number) => [...bitmap.data.subarray(4 * (y * w + x), 4 * (y * w + x) + 3)]
    assert.ok(Math.abs(w - (card.width + 48) * zoomed.viewport.devicePixelRatio) <= 3)
    for (const [x, y] of [
      [8, 8],
      [w - 8, 8],
      [8, h - 8],
      [w - 8, h - 8],
    ])
      assert.deepEqual(rgb(x, y), [246, 247, 244])
    assert.deepEqual(rgb(Math.round(w / 2), Math.round(h / 2)), [255, 255, 255])
    zoomCheck = {
      ratio,
      zoomed: zoomed.viewport.devicePixelRatio,
      crop: zoomed.cropBounds,
      bounds: zoomed.selectedBounds,
    }
    save('zoom', zoomCheck)
    key(prompt, 'Escape')
    await waitFor('zoom dismiss', () => !prompt.isVisible())
    await p.bringToFront()
    await waitFor('Chrome focused after dismiss', () => p.evaluate(() => document.hasFocus()))
    execFileSync('/usr/bin/python3', ['tests/desktop/hotkey.py', 'reset'])
    await waitFor(
      'Chrome zoom reset',
      () => p.evaluate(() => devicePixelRatio).then((v) => v === ratio),
      4000,
    )
    nativeTheme.themeSource = 'dark'
  }
  await arm()
  await p.keyboard.press('Escape')
  await waitFor('escape', () => !d.armed)
  await arm()
  const grid = (await p.locator('.grid').boundingBox())!
  await p.mouse.move(grid.x + 10, grid.y + 10)
  await p.mouse.down()
  await p.mouse.move(grid.x + grid.width - 10, grid.y + 120, { steps: 6 })
  await p.mouse.up()
  await waitFor('region prompt', () => prompt.isVisible() && co.ctx?.selection.kind === 'region')
  assert.ok(co.ctx!.selection.nodeHandles.length >= 2)
  assert.equal(co.resolution?.confidence, 'ambiguous')
  assert.ok(!co.latest)
  save('region', co.ctx)
  if (!live) {
    await waitFor('ambiguous region input', () =>
      evaluate(prompt, '!!document.querySelector(".composer textarea:focus")'),
    )
    await prompt.webContents.insertText('Draft')
    for (const type of ['keyDown', 'keyUp'] as const)
      prompt.webContents.sendInputEvent({ type, keyCode: 'Enter' })
    await waitFor('blocked Enter feedback', () =>
      evaluate(prompt, 'document.querySelector(".barMessage")?.textContent.includes("Not sent")'),
    )
    assert.ok(!co.latest)
  }
  key(prompt, 'Escape')
  await waitFor('dismiss region', () => !prompt.isVisible())
  if (!live) {
    await p.bringToFront()
    const card = (await p.locator('article').first().boundingBox())!
    await p.keyboard.down('s')
    await p.mouse.move(card.x + 4, card.y + 5)
    await p.mouse.down()
    await p.mouse.move(card.x + card.width - 5, card.y + card.height - 5, { steps: 8 })
    await p.mouse.up()
    await p.keyboard.up('s')
    await waitFor(
      'S drag bar',
      () =>
        prompt.isVisible() && evaluate(prompt, '!!document.querySelector(".composer textarea:focus")'),
    )
    assert.equal(prompt.getBounds().height, 56)
    assert.equal(co.resolution?.confidence, 'verified')
    assert.ok(!co.latest)
    assert.equal(await evaluate(prompt, 'document.querySelector("textarea").value'), 'Draft')
    assert.ok(!main.isVisible())
    const contextId = co.ctx?.contextId
    d.showMain()
    await waitFor(
      'open above draft',
      () => main.isVisible() && evaluate(main, 'document.querySelector("h1").textContent==="Home"'),
    )
    await waitFor('dismiss when focus leaves the bar', () => !prompt.isVisible() && !d.view().draft)
    main.close()
    await p.bringToFront()
    await p.keyboard.down('s')
    await p.mouse.click(card.x + 10, card.y + 12)
    await p.keyboard.up('s')
    await waitFor(
      'reselect after click outside',
      () =>
        prompt.isVisible() && evaluate(prompt, '!!document.querySelector(".composer textarea:focus")'),
    )
    assert.notEqual(co.ctx?.contextId, contextId)
    assert.equal(await evaluate(prompt, 'document.querySelector("textarea").value'), 'Draft')
    prompt.focus()
    await evaluate(prompt, 'document.querySelector("textarea").select()')
    key(prompt, 'Backspace')
    await waitFor('clear input', () => evaluate(prompt, 'document.querySelector("textarea").value===""'))
    assert.ok(
      await evaluate(
        prompt,
        '!!document.querySelector(".model") && !document.querySelector(".selectionChip")',
      ),
    )
    await prompt.webContents
      .capturePage()
      .then((img) => writeFileSync(join(dir, 'bar.png'), img.toPNG()))
    key(prompt, 'Escape')
    await waitFor('dismiss bar', () => !prompt.isVisible())
    await p.bringToFront()
    await p.keyboard.down('s')
    await p.mouse.click(card.x + 10, card.y + 12)
    await p.keyboard.up('s')
    await waitFor(
      'S click bar',
      () =>
        prompt.isVisible() &&
        co.ctx?.selection.kind === 'element' &&
        evaluate(prompt, '!!document.querySelector(".composer textarea:focus")'),
    )
    assert.equal(co.resolution?.confidence, 'verified')
    key(prompt, 'Escape')
    await waitFor('dismiss click bar', () => !prompt.isVisible())
  }
  await arm()
  const box = (await p.locator('article').first().boundingBox())!
  const start = Date.now()
  await p.mouse.click(box.x + 13, box.y + 14)
  await waitFor(
    'prompt input',
    () => prompt.isVisible() && evaluate(prompt, 'document.activeElement?.tagName==="TEXTAREA"'),
  )
  const elapsed = Date.now() - start
  if (live) {
    assert.ok(
      await evaluate(
        prompt,
        '!!document.querySelector(".bar .model .codex") && !document.querySelector(".selectionChip")',
      ),
    )
    assert.ok(JSON.stringify(co.resolution).includes('Dashboard.tsx'))
  } else {
    assert.equal(await evaluate(prompt, 'document.querySelector("h2")?.textContent'), 'Monthly requests')
    assert.ok(await evaluate(prompt, 'document.body.textContent.includes("Dashboard.tsx · line 9")'))
  }
  assert.equal(co.resolution?.confidence, 'verified')
  assert.ok(prompt.isFocused() && !main.isVisible())
  const area = screen.getDisplayMatching(prompt.getBounds()).workArea,
    pos = prompt.getBounds()
  assert.ok(
    pos.x >= area.x &&
      pos.y >= area.y &&
      pos.x + pos.width <= area.x + area.width &&
      pos.y + pos.height <= area.y + area.height,
  )
  assert.equal(pasteboardChange(), clipboardHash)
  assert.deepEqual(desktopFiles(), files)
  assert.equal(co.db.history(co.session.sessionId).length, 0)
  const ctx = co.ctx!
  save('context', ctx)
  writeFileSync(join(dir, 'before.png'), cap.store.local(ctx.capture.image.attachmentId))
  await evaluate(prompt, 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  await prompt.webContents
    .capturePage()
    .then((img) => writeFileSync(join(dir, 'prompt.png'), img.toPNG()))
  console.log(
    'Native shortcut, region, Escape, click and prompt passed',
    elapsed,
    'ms. Submitting',
    live ? 'one Codex turn' : 'mock.',
  )
  prompt.webContents.insertText(
    'Reduce the padding in this card to match the compact card below. Keep the other cards unchanged.',
  )
  await waitFor('enabled', () =>
    evaluate(
      prompt,
      live
        ? '!!document.querySelector(".projectPicker[data-linked=true]") && !!document.querySelector("textarea").value && !document.querySelector(".submit")'
        : 'document.querySelector("[data-action=apply]")?.disabled===false',
    ),
  )
  key(prompt, 'Enter')
  await waitFor('dispatch', () => co.latest || d.issue, 12000)
  await waitFor('result', () => !co.busy, 210000)
  const r = co.db.history(co.session.sessionId)[0]
  if (!r) throw Error('No submission ' + d.issue)
  save('change', r)
  assert.equal(r.state, 'ready-to-review', JSON.stringify([r.state, r.issue, r.validation, d.issue]))
  assert.equal(main.isVisible(), false)
  if (live) {
    const padding = await p
      .locator('article')
      .evaluateAll((nodes) => nodes.map((el) => getComputedStyle(el).paddingTop))
    assert.deepEqual(padding, ['16px', '28px', '16px'])
    await p
      .locator('article')
      .first()
      .screenshot({ path: join(dir, 'after.png') })
    assert.ok(r.agentPaths?.length)
  } else {
    assert.ok(r.diff?.includes('variant="compact"'))
    assert.ok(r.afterView?.value.startsWith('16px|') && r.afterView.others[0].startsWith('28px|'))
    writeFileSync(join(dir, 'after.png'), cap.store.local(r.afterCapture!.image.attachmentId))
  }
  await waitFor('keep', () => evaluate(prompt, '!!document.querySelector("[data-action=keep]")'))
  await evaluate(prompt, 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  await prompt.webContents
    .capturePage()
    .then((img) => writeFileSync(join(dir, 'review.png'), img.toPNG()))
  if (!live)
    assert.ok(await evaluate(prompt, 'document.body.textContent.includes("28px → 16px top padding")'))
  await button(prompt, 'keep')
  await waitFor('saved', () => co.latest?.state === 'accepted')
  await button(prompt, 'conversation')
  await waitFor(
    'matching history',
    () =>
      main.isVisible() &&
      evaluate(
        main,
        'document.body.textContent.includes("Saved to your draft") && document.body.textContent.includes("Dashboard.tsx")',
      ),
  )
  assert.equal(
    await evaluate(main, 'document.getElementById("session").dataset.id'),
    co.session.sessionId,
  )
  main.close()
  await waitFor('hidden again', () => !main.isVisible())
  await button(prompt, 'undo')
  await waitFor('restored', () => co.latest?.state === 'undone' && !co.busy, 60000)
  const restored = co.db.history(co.session.sessionId)[0]
  if (!live) assert.equal(restored.undoValidation?.decision, 'ready-to-review')
  assert.deepEqual(readFileSync(source), base)
  assert.equal(git(b.w.root, 'status', '--porcelain'), '')
  assert.equal(digest(readFileSync(original)), initialSource)
  if (live)
    assert.equal(
      await p
        .locator('article')
        .first()
        .evaluate((e) => getComputedStyle(e).paddingTop),
      '28px',
    )
  else assert.equal(restored.restoredView?.image, ctx.capture.image.contentDigest)
  const events = await Array.fromAsync(co.db.events(co.session.sessionId, 0))
  save('events', events)
  save('restored', restored)
  const result = {
    ...initial,
    status: 'passed',
    version: process.versions.electron,
    chrome: b.context.browser()?.version(),
    base: b.w.headOid,
    workspace: b.w.workspaceId,
    session: r.req.sessionId,
    attempt: r.attempt,
    checkpoint: r.checkpoint?.checkpointId,
    model: r.binding?.modelId,
    turn: r.turn,
    usage: r.usage,
    elapsed,
    provider: r.binding?.provider,
    visual: [r.beforeView?.value, r.afterView?.value, restored.restoredView?.value],
    display: area,
    hidden: true,
    zoomCheck,
  }
  save('result', result)
  console.log('PASS', JSON.stringify(result))
}
console.log('Private synthetic evidence', dir)
const home = join(app.getPath('appData'), 'Pointlet Proof', stamp)
boot({ home, mock: !live, smoke: true })
  .then(async (d) => {
    try {
      await smoke(d)
      await d.shutdown()
      // A synthetic smoke run has its own generated Vite install. Keep the
      // checkpoints and evidence without retaining another copy of pnpm's store.
      if (!live) {
        const { root, workspaceId } = d.browser.w
        assert.equal(realpathSync(root), join(realpathSync(home), 'workspaces', workspaceId))
        assert.equal(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name, 'orbit-fixture')
        rmSync(join(root, 'node_modules'), { recursive: true, force: true })
      }
      app.exit(0)
    } catch (e) {
      const issue = e instanceof Error ? e.message.slice(0, 750) : 'unknown'
      console.error('Smoke failed', issue, d.issue, d.co.latest?.state, d.co.latest?.issue)
      save('result', { ...initial, status: 'failed', issue })
      await d.shutdown()
      app.exit(1)
    }
  })
  .catch((e) => {
    console.error('Startup failed', e.message)
    app.exit(1)
  })
