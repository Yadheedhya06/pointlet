import { offscreen } from './offscreen'
import { lstatSync } from 'node:fs'
import { read, safePath } from '../../workspaces/src/pathPolicy'

// No file://, builds, scripts, user browser profile, or network. Serve just the
// generated document and, if used, the original selection from memory.
export async function renderVisual(
  root: string,
  box: { width: number; height: number },
  original: Buffer,
  filename = 'index.html',
) {
  const { width, height } = box
  if (!/^(?:index|preview-[a-f0-9-]{36})\.html$/.test(filename)) throw Error('PREVIEW_UNAVAILABLE')
  const file = lstatSync(safePath(root, filename))
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    file.size > 1_000_000 ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 8000 ||
    height > 8000 ||
    width * height > 16_000_000
  )
    throw Error('PREVIEW_UNAVAILABLE')
  const html = read(root, filename)
  const scale = Math.min(2, 1900 / Math.max(width, height))
  const origin = 'https://pointlet.invalid/'
  const { context, page } = await offscreen({
    viewport: { width, height },
    deviceScaleFactor: scale,
    javaScriptEnabled: false,
    offline: true,
  })
  try {
    let served = false
    await context.route('**/*', (route) => {
      const req = route.request()
      if (!served && req.url() === origin && req.isNavigationRequest()) {
        served = true
        return route.fulfill({
          contentType: 'text/html;charset=utf-8',
          body: html,
          headers: {
            'Content-Security-Policy':
              "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https://pointlet.invalid; base-uri 'none'; form-action 'none'",
          },
        })
      }
      if (req.url() === origin + 'selection.png' && req.resourceType() === 'image')
        return route.fulfill({ contentType: 'image/png', body: original })
      return route.abort()
    })
    await page.goto(origin, { timeout: 5000 })
    const pixels = await page.screenshot({ animations: 'disabled', timeout: 5000 })
    if (page.url() !== origin || pixels.length > 5_000_000) throw Error('PREVIEW_UNAVAILABLE')
    return pixels
  } finally {
    await context.close()
  }
}
