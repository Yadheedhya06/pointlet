import type { PageImage } from '../../../../packages/browser/src/pageContext'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { z } from 'zod'
import { id, digest, now } from '../../../../packages/contracts/src/schemas'
import type { ReferenceCapture } from '../../../../packages/contracts/src'
import { website } from '../../../../packages/workspaces/src/website'
import type { Chrome } from '../../../../packages/browser/src/controlledChrome'
const record = z.object({
  type: z.literal('selection'),
  token: z.string().uuid().optional(),
  viewportID: z.string().uuid().optional(),
  frame: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      x: z.number().int(),
      y: z.number().int(),
    })
    .optional(),
  app: z.string().max(200),
  bundle: z.string().min(1).max(255),
  browser: z.boolean(),
  url: z.string().max(4096),
  display: z.string().regex(/^\d+$/),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  widthPx: z.number().int().positive().max(1900),
  heightPx: z.number().int().positive().max(1900),
  png: z.string().max(6700000),
})
export type NativeDraft = {
  capture: ReferenceCapture
  bytes: Buffer
  token?: string
  viewportID?: string
  frame?: import('../../../../packages/browser/src/renderReview').BrowserCrop
}
export function decodeScreen(raw: unknown): NativeDraft {
  const r = record.parse(raw)
  const bytes = Buffer.from(r.png, 'base64')
  if (
    bytes.length < 32 ||
    bytes.length > 5000000 ||
    !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    bytes.readUInt32BE(16) !== r.widthPx ||
    bytes.readUInt32BE(20) !== r.heightPx
  )
    throw Error('SCREEN_CHANGED')
  const captureId = id<ReferenceCapture['captureId']>(),
    capturedAt = now()
  return {
    bytes,
    frame: r.frame,
    token: r.token,
    viewportID: r.viewportID,
    capture: {
      schemaVersion: 1,
      lane: 'reference-native',
      captureId,
      capturedAt,
      sourceIdentity: 'unconnected',
      suggestedProjectId: null,
      target: {
        app: r.app,
        bundle: r.bundle,
        browser: r.browser,
        url: r.browser && r.url ? website(r.url).url : '',
      },
      image: {
        attachmentId: id(),
        captureId,
        mimeType: 'image/png',
        widthPx: r.widthPx,
        heightPx: r.heightPx,
        contentDigest: digest(bytes),
        byteLength: bytes.length,
        createdAt: capturedAt,
        storage: 'memory',
        expiresAt: null,
        status: 'available',
      },
      screenRegion: {
        space: 'screen-dip',
        displayId: r.display,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      },
    },
  }
}
export class ScreenBridge {
  expired?: (token?: string) => void
  unframe?: (token: string) => void
  fly(from: Electron.Point, area: Electron.Rectangle) {
    this.command(['fly', from.x, from.y, area.x + area.width / 2, area.y + area.height - 48].join(' '))
  }
  duplicate(token: string) {
    const next = id<string>()
    this.command('duplicate ' + token + ' ' + next)
    return next
  }
  keep(token: string) {
    this.command('keep ' + token)
  }
  release(token: string) {
    this.command('release ' + token)
  }
  private process?: ChildProcessWithoutNullStreams
  permissions = { screen: false, accessibility: false }
  private paused = false
  private pid = 0
  constructor(
    private selected: (draft: NativeDraft) => void,
    private error: (code: string) => void,
    private dismiss: () => void,
    private received: () => void,
  ) {}
  async ignoreChrome(chrome: Chrome) {
    const session = await chrome.context.browser()?.newBrowserCDPSession()
    if (!session) return
    try {
      const data = await session.send('SystemInfo.getProcessInfo')
      this.pid = data.processInfo.find((x) => x.type === 'browser')?.id ?? 0
      this.command('skip ' + this.pid)
    } finally {
      await session.detach().catch(() => {})
    }
  }
  start() {
    this.close()
    const p = (this.process = spawn(join(__dirname, 'PointletCapture'), [], {
      stdio: ['pipe', 'pipe', 'pipe'],
    }))
    p.stderr.resume()
    p.stdin.on('error', () => {})
    p.on('error', () => this.error('ACCESSIBILITY_PERMISSION'))
    p.once('exit', () => {
      if (this.process === p) {
        this.process = undefined
        this.frameEnded(this.protectedToken)
        this.expired?.()
      }
    })
    this.command('skip ' + this.pid)
    if (this.paused) this.command('pause')
    if (this.protectedToken) this.command('protect ' + this.protectedToken)
    createInterface({ input: p.stdout }).on('line', (line) => {
      if (this.process !== p) return
      try {
        const raw = JSON.parse(line)
        if (raw.type === 'status') {
          this.permissions = { screen: raw.screen === true, accessibility: raw.accessibility === true }
          this.received()
        }
        if (raw.type === 'expired' && raw.token) this.expired?.(raw.token)
        if (raw.type === 'unframe' && raw.token) this.unframe?.(raw.token)
        if (raw.type === 'outsideCapture') this.frameEnded(raw.token)
        if (raw.type === 'viewport') {
          const resolve = this.frames.get(raw.id)
          if (!resolve) return
          if (
            typeof raw.jpeg !== 'string' ||
            raw.jpeg.length > 4700000 ||
            !Number.isSafeInteger(raw.width) ||
            !Number.isSafeInteger(raw.height) ||
            raw.width <= 0 ||
            raw.height <= 0 ||
            raw.width * raw.height > 9000000
          )
            return resolve(undefined)
          const bytes = Buffer.from(raw.jpeg, 'base64')
          if (bytes.length < 4 || bytes.readUInt16BE() !== 0xffd8) return resolve(undefined)
          resolve({
            role: 'visible page',
            source: 'selected browser',
            bytes,
            width: raw.width,
            height: raw.height,
            mimeType: 'image/jpeg',
          })
        }
        if (raw.type === 'bound') this.responses.get(raw.id)?.(raw.shown === true)
        if (raw.type === 'shot') this.responses.get(raw.id)?.(raw.saved === true)
        if (raw.type === 'review') {
          this.responses.get(raw.id)?.(raw.shown === true)
        }
        if (raw.type === 'error') this.error(raw.code)
        if (raw.type === 'dismiss') {
          if (raw.token) this.frameEnded(raw.token)
          else this.dismiss()
        }
        if (raw.type === 'selection' && !this.paused) this.selected(decodeScreen(raw))
      } catch {
        this.error('SCREEN_CHANGED')
      }
    })
  }
  private command(s: string) {
    this.process?.stdin.write(s + '\n')
  }
  private frames = new Map<string, (frame: PageImage | undefined) => void>()
  async visible(token: string) {
    if (!this.process) return
    const key = id<string>()
    const pending = Promise.withResolvers<PageImage | undefined>()
    this.frames.set(key, pending.resolve)
    const timeout = setTimeout(() => pending.resolve(undefined), 1100)
    this.command('viewport ' + key + ' ' + token)
    try {
      return await pending.promise
    } finally {
      clearTimeout(timeout)
      this.frames.delete(key)
    }
  }
  private responses = new Map<string, (shown: boolean) => void>()
  arm() {
    this.command('arm')
  }
  hide() {
    this.command('hide')
  }
  private protectedToken = ''
  frameEnded(token: string) {
    if (!token || token !== this.protectedToken) return
    this.protectedToken = ''
    this.dismiss()
  }
  protect(token = '') {
    if (this.protectedToken === token) return
    this.protectedToken = token
    this.command('protect ' + token)
  }
  async bindPreview(
    screen: Electron.Screen,
    b: Chrome,
    ctx: import('../../../../packages/contracts/src').ContextEnvelope,
    bytes: Buffer,
  ) {
    if (!this.pid || !this.process) throw Error('SCREEN_PERMISSION')
    await b.check(ctx.selection, false)
    const f = await b.page.evaluate(() => ({
      x: screenX,
      y: screenY + outerHeight - innerHeight,
      width: innerWidth,
      height: innerHeight,
      ratio: devicePixelRatio,
    }))
    const display = screen.getDisplayNearestPoint({ x: f.x, y: f.y })
    if (
      f.ratio !== display.scaleFactor ||
      f.width !== ctx.selection.viewport.widthCss ||
      f.height !== ctx.selection.viewport.heightCss
    )
      throw Error('SCREEN_CHANGED')
    const box = ctx.selection.bounds,
      x = Math.round(box.x),
      y = Math.round(box.y)
    const url = website(b.page.url()).url
    const token = id<string>(),
      key = id<string>()
    const draft = decodeScreen({
      type: 'selection',
      browser: true,
      app: 'Chrome',
      bundle: 'com.google.Chrome',
      url,
      token,
      display: String(display.id),
      frame: { width: f.width, height: f.height, x, y },
      x: f.x + x,
      y: f.y + y,
      width: Math.round(box.width),
      height: Math.round(box.height),
      widthPx: ctx.capture.image.widthPx,
      heightPx: ctx.capture.image.heightPx,
      png: bytes.toString('base64'),
    })
    const rect = draft.capture.screenRegion
    const pending = Promise.withResolvers<boolean>()
    this.responses.set(key, pending.resolve)
    const timer = setTimeout(() => pending.resolve(false), 2500)
    try {
      this.command(
        [
          'bind',
          key,
          token,
          this.pid,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          Buffer.from(url).toString('base64'),
          bytes.toString('base64'),
        ].join(' '),
      )
      if (!(await pending.promise)) throw Error('SCREEN_CHANGED')
      await b.check(ctx.selection, false)
      return draft
    } finally {
      clearTimeout(timer)
      this.responses.delete(key)
    }
  }
  async screenshot(token: string, file: string, managed?: { rect: Electron.Rectangle; url: string }) {
    if (!this.process) return false
    const key = id<string>()
    const pending = Promise.withResolvers<boolean>()
    this.responses.set(key, pending.resolve)
    const timer = setTimeout(() => pending.resolve(false), 10000)
    const extra = managed
      ? [
          this.pid,
          managed.rect.x,
          managed.rect.y,
          managed.rect.width,
          managed.rect.height,
          Buffer.from(website(managed.url).url).toString('base64'),
        ]
      : []
    this.command(['shot', key, token, Buffer.from(file).toString('base64'), ...extra].join(' '))
    try {
      return await pending.promise
    } finally {
      clearTimeout(timer)
      this.responses.delete(key)
    }
  }
  async review(
    token: string,
    crop: Buffer,
    overlay?: import('../../../../packages/browser/src/renderReview').Reflow,
    focus = true,
  ) {
    const image = overlay?.bytes ?? crop
    const offset = overlay
      ? ' ' + [overlay.left, overlay.top, overlay.width, overlay.height].join(' ')
      : ''
    if (!this.process || image.length > 5_000_000) return false
    const key = id<string>()
    const pending = Promise.withResolvers<boolean>()
    this.responses.set(key, pending.resolve)
    const timer = setTimeout(() => {
      this.keep(token)
      pending.resolve(false)
    }, 3000)
    this.command(
      (focus ? 'review ' : 'paint ') + key + ' ' + token + ' ' + image.toString('base64') + offset,
    )
    try {
      return await pending.promise
    } finally {
      clearTimeout(timer)
      this.responses.delete(key)
    }
  }
  clear() {
    this.command('clear')
  }
  pause(pause: boolean) {
    if (this.paused === pause) return
    this.paused = pause
    this.command(pause ? 'pause' : 'resume')
  }
  close() {
    const child = this.process
    this.process = undefined
    child?.stdin.end()
  }
}

export function recognize(bytes: Buffer, signal: AbortSignal): Promise<string[]> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve([])
    const child = spawn(join(__dirname, 'PointletCapture'), ['--recognize'], {
      signal,
      timeout: 2200,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let output = ''
    child.once('error', () => resolve([]))
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk
    })
    child.once('close', () => {
      try {
        resolve(z.array(z.string().max(32)).max(50).parse(JSON.parse(output).tokens))
      } catch {
        resolve([])
      }
    })
    child.stdin.end(bytes)
  })
}
