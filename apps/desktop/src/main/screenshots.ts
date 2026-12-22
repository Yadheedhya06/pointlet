import { open } from 'node:fs/promises'
import { BrowserWindow, nativeImage, screen, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { Review } from './review'
import type { ScreenBridge } from './screen'

export class Screenshots {
  folder: string
  private file: string
  constructor(home: string, pictures: string) {
    this.file = join(home, 'screenshot-folder.json')
    this.folder = join(pictures, 'Pointlet')
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8'))
      if (typeof saved === 'string' && isAbsolute(saved)) {
        this.folder = saved
        return
      }
    } catch {}
    try {
      mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    } catch {
      /* Can choose another location in Home. */
    }
  }
  choose(folder: string) {
    const path = realpathSync(folder)
    if (!statSync(path).isDirectory()) throw Error('SCREENSHOT_FOLDER')
    accessSync(path, constants.W_OK)
    writeFileSync(this.file, JSON.stringify(path), { mode: 0o600, flush: true })
    this.folder = path
  }
  async save(review: Review, native: ScreenBridge, valid: () => boolean) {
    const file = join(
      this.folder,
      'Pointlet ' +
        new Date().toISOString().replace(/[:T]/g, ' ').slice(0, 19) +
        ' ' +
        randomUUID().slice(0, 6) +
        '.png',
    )
    accessSync(this.folder, constants.W_OK)
    if (review.draft?.token) {
      if (!(await native.screenshot(review.draft.token, file))) throw Error('SCREEN_CHANGED')
    } else {
      const b = review.owner.cap.b,
        page = b.page
      if (
        !page ||
        !review.url ||
        page.url() !== review.url ||
        !b.conn ||
        b.epoch !== b.conn.navigationEpoch
      )
        throw Error('SCREEN_CHANGED')
      const token = review.run?.req.changeRequestId
      if (
        !token ||
        !valid() ||
        !review.rect ||
        !(await native.screenshot(token, file, { rect: review.rect, url: page.url() }))
      )
        throw Error('SCREEN_CHANGED')
    }
    return file
  }
}

async function thumbnail(file: string) {
  const fd = await open(file, 'r')
  try {
    const header = Buffer.alloc(24)
    await fd.read(header, 0, 24, 0)
    const w = header.readUInt32BE(16),
      h = header.readUInt32BE(20)
    if (!w || !h || w * h > 40_000_000) throw Error('SCREEN_CHANGED')
    const ratio = Math.min(268 / w, 166 / h)
    const height = Math.max(1, Math.round(h * ratio))
    const small = await nativeImage.createThumbnailFromPath(file, {
      width: Math.max(1, Math.round(w * ratio * 2)),
      height: height * 2,
    })
    return { height, src: small.toDataURL() }
  } finally {
    await fd.close()
  }
}

// Short-lived, non-activating surface. No preload, network, scripts or raw
// path in the document. Finder receives only the path just saved by main.
export class Notice {
  private win?: BrowserWindow
  private timer?: NodeJS.Timeout
  private generation = 0
  close() {
    this.generation++
    clearTimeout(this.timer)
    this.win?.destroy()
    this.win = undefined
  }
  async show(at: Electron.Point, label: string, file?: string) {
    this.close()
    const own = this.generation
    const image = file ? await thumbnail(file).catch(() => null) : null
    if (own !== this.generation) return
    const area = screen.getDisplayNearestPoint(at).workArea
    const width = file ? 312 : 344,
      height = image ? image.height + 76 : 66
    const win = (this.win = new BrowserWindow({
      width,
      height,
      frame: false,
      transparent: true,
      show: false,
      resizable: false,
      focusable: false,
      hasShadow: false,
      alwaysOnTop: true,
      roundedCorners: false,
      x: Math.round(area.x + (file ? area.width - width - 12 : (area.width - width) / 2)),
      y: area.y + area.height - height - 14,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        javascript: false,
      },
    }))
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    if (!file) win.setIgnoreMouseEvents(true)
    win.webContents.on('will-navigate', (e) => {
      e.preventDefault()
      if (file && own === this.generation) {
        this.close()
        shell.showItemInFolder(file)
      }
    })
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <style>body{overflow:hidden;margin:10px;font:600 13px/20px -apple-system,system-ui;text-align:center}
    a{display:block;position:relative;overflow:hidden;border-radius:10px;color:#F7EDF2;background:#211921;padding:12px;
    box-shadow:0 14px 36px -10px rgb(0 0 0 / .55),0 2px 6px rgb(0 0 0 / .35);text-decoration:none}
    a[href]:before{content:'✓';color:#5ED393;margin-right:8px}
    a:after{position:absolute;content:"";bottom:0;left:0;right:0;height:3px;background:#5ED393;transform-origin:center}
    img{display:block;width:100%;height:${image?.height}px;object-fit:contain;border-radius:10px;margin-bottom:10px}
    a[href]{background:#211921;color:#F7EDF2;text-align:left;font-size:13px}
    span{float:right;color:#F7EDF2}a[href]:hover span{text-decoration:underline}
    @media(prefers-reduced-motion:no-preference){
    a{animation:appear .36s cubic-bezier(.16,1,.3,1) both}
    a:after{animation:split .78s cubic-bezier(.16,1,.3,1) both}
    img{animation:capture .52s cubic-bezier(.16,1,.3,1) both}
    @keyframes split{from{transform:scaleX(.03)}}
    @keyframes appear{from{transform:translateY(12px) scale(.93);opacity:.5}}
    @keyframes capture{from{clip-path:inset(34% 28% round 20px);filter:brightness(1.8)}to{clip-path:inset(0 round 8px)}}}
    </style><a ${file ? 'href="https://pointlet.invalid/reveal"' : 'role="status"'}>
    ${image ? '<img alt="Saved preview" src="' + image.src + '">' : ''}
    ${file ? '<span>Show in Finder ↗</span>' : ''}${label.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</a>`
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {})
    if (own !== this.generation) return
    win.showInactive()
    this.timer = setTimeout(() => this.close(), file ? 5400 : 1650)
  }
}
