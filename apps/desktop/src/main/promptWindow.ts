import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
export function windowFor(prompt = false) {
  const win = new BrowserWindow({
    width: prompt ? 394 : 980,
    height: prompt ? 352 : 720,
    show: false,
    frame: !prompt,
    ...(!prompt && {
      titleBarStyle: 'hiddenInset' as const,
      trafficLightPosition: { x: 17, y: 16 },
      minWidth: 710,
      minHeight: 510,
    }),
    alwaysOnTop: prompt,
    resizable: !prompt,
    transparent: prompt,
    hasShadow: !prompt,
    roundedCorners: !prompt,
    backgroundColor: prompt ? '#00000000' : '#FBF5F8',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: join(__dirname, 'preload.cjs'),
    },
  })
  if (prompt) {
    // Reflow can extend the native floating panel under the review controls.
    win.setAlwaysOnTop(true, 'floating', 1)
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('close', (e) => {
    e.preventDefault()
    win.hide()
  })
  return win
}
export function showNear(w: BrowserWindow, at: Electron.Point, barHeight?: number) {
  const { x, y, width, height } = screen.getDisplayNearestPoint(at).workArea
  const size = {
    width: Math.min(barHeight ? 436 : 394, width - 24),
    height: Math.min(barHeight ?? 352, height - 24),
  }
  const px = barHeight
    ? at.x - 24
    : at.x + size.width + 28 <= x + width
      ? at.x + 16
      : at.x - 16 - size.width
  const py = barHeight
    ? at.y + size.height + 18 < y + height
      ? at.y + 6
      : at.y - 6 - size.height
    : at.y - 32
  w.setBounds({
    ...size,
    x: Math.max(x + 12, Math.min(px, x + width - size.width - 12)),
    y: Math.max(y + 12, Math.min(py, y + height - size.height - 12)),
  })
  w.show()
  w.focus()
}

// Keep the menu-bar host alive independently of either Chromium renderer.
// Repeated selections reuse the warm prompt, then return the memory to macOS.
export function showProgress(w: BrowserWindow, point: Electron.Point, expanded = false) {
  const area = screen.getDisplayNearestPoint(point).workArea
  const width = Math.min(504, area.width - 24),
    height = expanded ? 108 : 60
  w.setBounds({
    x: Math.round(area.x + (area.width - width) / 2),
    y: area.y + area.height - height - 18,
    width,
    height,
  })
  w.showInactive()
}
export function lazyWindow(
  prompt: boolean,
  keep: () => boolean,
  blur?: () => void,
  onClose?: () => void,
  hash = prompt ? 'prompt' : 'conversation',
) {
  let window: BrowserWindow | undefined
  let ready: Promise<void> = Promise.resolve()
  let release: NodeJS.Timeout | undefined
  const schedule = () => {
    clearTimeout(release)
    release = setTimeout(() => {
      if (window && !window.isVisible() && !keep()) {
        const old = window
        window = undefined
        old.destroy()
      }
    }, 30000)
    release.unref()
  }
  function get() {
    if (!window || window.isDestroyed()) {
      const w = (window = windowFor(prompt))
      if (blur) w.on('blur', blur)
      if (onClose) w.on('close', onClose)
      w.on('show', () => {
        clearTimeout(release)
        w.webContents.send('updated')
      })
      w.on('hide', schedule)
      ready = w.loadFile(join(__dirname, 'index.html'), { hash })
      void ready.catch(() => {
        if (window === w) {
          window = undefined
          w.destroy()
        }
      })
      schedule()
    }
    return window
  }
  return {
    get,
    get current() {
      return window
    },
    load() {
      get()
      return ready
    },
    close() {
      clearTimeout(release)
      const w = window
      window = undefined
      w?.destroy()
    },
  }
}

export function showReview(w: BrowserWindow, rect: Electron.Rectangle) {
  const area = screen.getDisplayMatching(rect).workArea
  const width = Math.min(area.width - 20, 398),
    height = 54
  const x = Math.max(
    area.x + 10,
    Math.min(rect.x + rect.width - width, area.x + area.width - width - 10),
  )
  const below = rect.y + rect.height + 6
  const y = Math.max(
    area.y + 6,
    below + height <= area.y + area.height - 6 ? below : rect.y - height - 6,
  )
  w.setBounds({ x, y, width, height })
  w.showInactive()
}

// Resize the actual input surface too. A collapsed indicator must not
// intercept clicks across the invisible width of a progress bar.
export function showActivity(
  w: BrowserWindow,
  point: Electron.Point,
  mode: 'compact' | 'wide' | 'list' | 'choice',
  count: number,
) {
  const area = screen.getDisplayNearestPoint(point).workArea
  const width = Math.min(
    area.width - 24,
    mode === 'compact' ? 62 : mode === 'wide' ? 368 : mode === 'choice' ? 504 : 448,
  )
  const height = Math.min(
    area.height - 36,
    mode === 'list' ? Math.min(426, 68 + count * 92) : mode === 'choice' ? 108 : 60,
  )
  const x = Math.round(area.x + (area.width - width) / 2),
    y = area.y + area.height - height - 18
  const prior = w.getBounds()
  if (prior.x !== x || prior.y !== y || prior.width !== width || prior.height !== height)
    w.setBounds({ x, y, width, height })
  if (!w.isVisible()) w.showInactive()
}
