import { PNG } from 'pngjs'
import { readFileSync } from 'node:fs'
// Opt-in Mac integration. Only send input to the temporary Chrome we launched.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { decodeScreen } from '../../apps/desktop/src/main/screen'
import { draftServer } from '../../packages/workspaces/src/draftServer'
import { projectCrop, updatedCrop } from '../../packages/browser/src/renderReview'
import type { PreparedWorkspace } from '../../packages/contracts/src'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'pointlet-mac-review-')))
const bin = join(root, 'gesture')
const file = join(root, 'index.html')
const render = (color: string) =>
  writeFileSync(
    file,
    '<html><body style="height:1700px"><h1 style="position:absolute;top:140px;left:120px;font:42px Arial;color:' +
      color +
      '">Pointlet review</h1></body></html>',
  )
render('black')
const server = await draftServer({ appRoot: root } as PreparedWorkspace)
const helper = spawn(resolve('dist/PointletCapture'), [], { timeout: 95000 })
const output = createInterface({ input: helper.stdout })[Symbol.asyncIterator]()
async function receive(type: string) {
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(Error('No native response to ' + type)), 14000)
  const line = await Promise.race([output.next(), timeout.promise]).finally(() => clearTimeout(timer))
  assert(!line.done)
  const value = JSON.parse(line.value)
  assert.equal(value.type, type)
  return value
}
let chrome
try {
  const permissions = await receive('status')
  assert(permissions.screen && permissions.accessibility)
  execFileSync('swiftc', ['tests/desktop/NativeGesture.swift', '-o', bin])
  chrome = await chromium.launch({ channel: 'chrome', headless: false, chromiumSandbox: true })
  const session = await chrome.newBrowserCDPSession()
  const pid = (await session.send('SystemInfo.getProcessInfo')).processInfo.find(
    (i) => i.type === 'browser',
  )!.id
  const context = await chrome.newContext({ viewport: null })
  const page = await context.newPage()
  await page.goto(server.url)
  await page.bringToFront()
  execFileSync('osascript', [
    '-l',
    'JavaScript',
    '-e',
    'ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(' +
      pid +
      ').activateWithOptions(2)',
  ])
  await page.waitForFunction(() => document.hasFocus(), undefined, { timeout: 6000 })
  await page.waitForTimeout(550)
  const rect = await page.locator('h1').evaluate((el) => {
    const box = el.getBoundingClientRect(),
      x = screenX + box.left,
      y = screenY + outerHeight - innerHeight + box.top
    return [x - 15, y - 9, x + box.width + 15, y + box.height + 9].map((n) => String(Math.round(n)))
  })
  execFileSync(bin, [String(pid), ...rect, '--temporary-chrome'])
  const raw = await receive('selection')
  const draft = decodeScreen(raw)
  assert.equal(draft.capture.target.url, server.url)
  assert(draft.frame && draft.token)
  helper.stdin.write('hide\npause\n')
  const visible = async (token: string) => {
    helper.stdin.write('viewport check ' + token + '\n')
    const m = await receive('viewport')
    assert.equal(m.id, 'check')
    return m
  }
  assert(!(await visible('wrong')).jpeg)
  const body = await visible(draft.token)
  assert(body.jpeg && body.width === draft.frame.width && body.height === draft.frame.height)
  const projection = await projectCrop(server.url, draft.frame, draft.capture, draft.bytes)
  assert(projection)
  render('red')
  const bytes = await updatedCrop(server.url, projection)
  assert.equal(bytes.readUInt32BE(16), draft.capture.image.widthPx)
  assert.equal(bytes.readUInt32BE(20), draft.capture.image.heightPx)
  const bind = async (url: string) => {
    helper.stdin.write(
      [
        'bind',
        'bindID',
        draft.token,
        pid,
        raw.x,
        raw.y,
        raw.width,
        raw.height,
        Buffer.from(url).toString('base64'),
        raw.png,
      ].join(' ') + '\n',
    )
    return (await receive('bound')).shown
  }
  assert(!(await bind(server.url)), 'must be an owned Chrome process')
  helper.stdin.write('skip ' + pid + '\n')
  assert(!(await bind(server.url + 'wrong-route')))
  assert(await bind(server.url))
  const show = async (token: string, extension = '') => {
    helper.stdin.write('review test ' + token + ' ' + bytes.toString('base64') + extension + '\n')
    const message = await receive('review')
    assert.equal(message.id, 'test')
    return message.shown
  }
  assert.equal(await show('wrong'), false)
  assert.equal(await show(draft.token, ' -999 -999 2300 2300'), false)
  assert.equal(await show(draft.token, ' 40 50 10 10'), false)
  assert.equal(await show(draft.token), true)
  const screenshot = join(root, 'Export 1.png')
  const shot = async (token: string) => {
    helper.stdin.write('shot export ' + token + ' ' + Buffer.from(screenshot).toString('base64') + '\n')
    return (await receive('shot')).saved
  }
  assert(!(await shot('wrong')))
  assert(await shot(draft.token))
  assert(!(await shot(draft.token)), 'must never overwrite a previous export')
  const png = PNG.sync.read(readFileSync(screenshot))
  const scale = await page.evaluate(() => devicePixelRatio)
  const display = raw.screen,
    left = raw.x - display.x,
    top = raw.y - display.y
  assert.equal(png.width, display.width * scale)
  assert.equal(png.height, display.height * scale)
  const pink = new Set<number>()
  let red = 0,
    badge = 0
  for (let i = 0; i < png.data.length; i += 4) {
    const x = ((i / 4) % png.width) / scale,
      y = Math.floor(i / 4 / png.width) / scale
    if (
      png.data[i] > 200 &&
      png.data[i + 1] < 50 &&
      png.data[i + 2] < 50 &&
      x > left &&
      x < left + raw.width &&
      y > top + 3 &&
      y < top + raw.height - 3
    )
      red++
    if (
      x > left + 6 &&
      x < left + raw.width - 6 &&
      y >= top &&
      y < top + 3 &&
      png.data[i] > 180 &&
      png.data[i + 1] < 150 &&
      png.data[i + 2] > 70 &&
      png.data[i + 2] < 200
    )
      pink.add(Math.floor(x))
    if (x > display.width - 104 && x < display.width - 20 && y > 17 && y < 39 && png.data[i] < 100)
      badge++
  }
  assert(
    red > 60 && badge > 60 && pink.size > raw.width * 0.3 && pink.size < raw.width * 0.85,
    JSON.stringify({ red, badge, dashes: pink.size, width: raw.width }),
  )
  console.log(
    'PASS whole display, draft pixels, original pink dashes, badge and exclusive save',
    png.width,
    png.height,
  )
  helper.stdin.write('keep ' + draft.token + '\n')
  const kept = await visible(draft.token)
  assert(kept.jpeg && kept.jpeg !== body.jpeg, 'the next viewport must include the kept pixels')
  assert(!(await shot(draft.token)), 'keep clears the selection controls')
  helper.stdin.write('resume\nskip 0\n')
  await page.waitForTimeout(150)
  execFileSync(bin, [String(pid), ...rect, '--temporary-chrome'])
  const next = await receive('selection')
  const captured = PNG.sync.read(Buffer.from(next.png, 'base64'))
  let changed = 0
  for (let i = 0; i < captured.data.length; i += 4)
    if (captured.data[i] > 200 && captured.data[i + 1] < 50 && captured.data[i + 2] < 50) changed++
  assert(changed > 60, 'second drag sees the first edit')
  // Add an overlapping blue preview. A tab round trip must always
  // restore it above the older red preview, regardless of capture order.
  render('blue')
  const blue = await updatedCrop(server.url, projection)
  const secondLayer = async () => {
    helper.stdin.write('paint layer ' + next.token + ' ' + blue.toString('base64') + '\n')
    return (await receive('review')).shown
  }
  helper.stdin.write('hide\nskip ' + pid + '\n')
  assert(await secondLayer())
  const layered = (await visible(draft.token)).jpeg
  assert(layered && layered !== kept.jpeg)
  // Keep the page and layers alive beyond a short request. A document
  // replacement is checked separately below, including a same URL reload.
  await page.waitForTimeout(33000)
  assert((await visible(draft.token)).jpeg === layered, 'an idle tab retains both previews')
  console.log('PASS retained both previews across a long turn on the same document')

  const other = await page.context().newPage()
  await other.goto(server.url)
  await other.bringToFront()
  await other.waitForTimeout(650)
  assert(!(await secondLayer()), 'another tab at the same URL must never receive the overlay')
  await page.bringToFront()
  await page.waitForTimeout(950)
  assert((await visible(draft.token)).jpeg === layered, 'restore previews in edit order')
  helper.stdin.write('release ' + next.token + '\n')
  assert((await visible(draft.token)).jpeg === kept.jpeg, 'removing the top preview reveals the first')
  assert(await show(draft.token), 'switching tabs preserves the document')
  await other.close()
  console.log('PASS Keep without an outline, composite input and same-URL tab isolation')
  helper.stdin.write('resume\nhide\n')
  assert.equal(await show(draft.token), true)
  helper.stdin.write('hide\n')
  await page.evaluate(() => document.body.append(document.createElement('input')))
  await page.waitForTimeout(220)
  assert(!(await visible(draft.token)).jpeg)
  await page.evaluate(() => scrollBy(0, 145))
  await page.waitForTimeout(250)
  assert.equal(await show(draft.token), false)
  console.log('PASS native browser selection, exact size review, repeat, wrong token and stale pixels')
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(200)
  // The managed preview paints its own changed page and ring. Verify
  // the additional token, PID and location guard before saving the display.
  const managed = join(root, 'managed.png')
  helper.stdin.write('protect managed\n')
  const managedShot = async (token: string, url: string) => {
    helper.stdin.write(
      [
        'shot',
        'managed',
        token,
        Buffer.from(managed).toString('base64'),
        pid,
        raw.x,
        raw.y,
        raw.width,
        raw.height,
        Buffer.from(url).toString('base64'),
      ].join(' ') + '\n',
    )
    return (await receive('shot')).saved
  }
  assert(!(await managedShot('wrong', server.url)))
  assert(!(await managedShot('managed', server.url + 'elsewhere')))
  await page.locator('h1').evaluate((h) => (h.style.cssText += ';outline:2px dashed #f52f86;color:red'))
  await page.waitForTimeout(120)
  assert(await managedShot('managed', server.url))
  const saved = readFileSync(managed)
  assert.equal(saved.readUInt32BE(16), png.width)
  assert.equal(saved.readUInt32BE(20), png.height)
  await page.locator('h1').evaluate((h) => {
    h.style.removeProperty('outline')
    h.style.color = 'black'
  })
  await page.waitForTimeout(220)
  console.log('PASS managed Chrome export and rejection of stale request and URL')
  helper.stdin.write('protect frame-2\n')
  assert(await show(draft.token))
  await page.goto('about:blank')
  assert.equal((await receive('dismiss')).token, 'frame-2')
  assert.equal((await receive('expired')).token, draft.token)
  assert(!(await shot(draft.token)))
  assert(!(await show(draft.token)))
  console.log('PASS navigation drops the overlay and invalidates the old frame')
  helper.stdin.write('skip 0\n')
  const captureAgain = async () => {
    await page.goto(server.url)
    await page.bringToFront()
    await page.waitForTimeout(550)
    execFileSync(bin, [String(pid), ...rect, '--temporary-chrome'])
    const capture = await receive('selection')
    helper.stdin.write('hide\n')
    return capture.token
  }
  const reload = await captureAgain()
  await page.reload()
  assert.equal((await receive('expired')).token, reload)
  const moved = await captureAgain()
  await page.evaluate(() => history.pushState({}, '', '?version=other#tab'))
  assert.equal((await receive('expired')).token, moved)
  const closing = await captureAgain()
  const second = await context.newPage()
  await second.goto(server.url)
  await second.bringToFront()
  await second.waitForTimeout(550)
  await page.close()
  assert.equal((await receive('expired')).token, closing)
  console.log('PASS in-flight expiration on reload, URL state change and closing a background tab')
} finally {
  helper.stdin.end()
  await chrome?.close()
  server.close()
  rmSync(root, { recursive: true, force: true })
}
