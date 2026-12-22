import { pageImage, selectedContent, type PageEvidence } from './pageContext'
import type { Page } from 'playwright'
import { offscreen } from './offscreen'
import { PNG } from 'pngjs'
import type { ReferenceCapture } from '../../contracts/src'
export type BrowserCrop = { width: number; height: number; x: number; y: number }
export type Projection = {
  baseline?: Buffer
  page?: PageEvidence
  gutter?: boolean
  frame: BrowserCrop
  left: number
  top: number
  width: number
  height: number
  scale: number
}

function luma(data: Buffer, i: number) {
  return (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10
}
// Compare both light and dark features. A blank patch or two equally good
// locations cannot establish a reliable screen-to-document projection.
export function locateCrop(image: PNG, strip: PNG, w: number, h: number) {
  if (w < 6 || h < 6 || strip.width < w || strip.height < h) return
  const sample: { x: number; y: number; v: number }[] = []
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 1600)))
  for (let y = 1; y < h; y += step)
    for (let x = 1; x < w; x += step) {
      // Match the CSS-scale strip to the average color of a Retina pixel cell.
      // Rounding a single sample to one edge of a glyph biases thin strokes.
      const left = Math.floor((x * image.width) / w),
        right = Math.ceil(((x + 1) * image.width) / w)
      const first = Math.floor((y * image.height) / h),
        last = Math.ceil(((y + 1) * image.height) / h)
      let color = 0,
        weight = 0
      for (let sy = first; sy < last; sy++)
        for (let sx = left; sx < right; sx++) {
          const i = 4 * (sy * image.width + sx)
          const a = image.data[i + 3] / 255
          weight += a
          color += luma(image.data, i) * a
        }
      if (weight) sample.push({ x, y, v: color / weight })
    }
  if (!sample.length) return
  const avg = sample.reduce((n, p) => n + p.v, 0) / sample.length
  const features = sample.filter((p) => Math.abs(p.v - avg) > 24)
  if (features.length < 8) return
  const points = [
    ...features.filter((_, i) => i % Math.max(1, Math.floor(features.length / 180)) === 0),
    ...sample.filter((_, i) => i % 17 === 0),
  ]
  const scores: number[] = []
  let best = -1,
    score = Infinity
  for (let top = 0; top <= strip.height - h; top++) {
    let difference = 0
    for (const p of points)
      difference += Math.abs(luma(strip.data, 4 * ((p.y + top) * strip.width + p.x)) - p.v)
    scores.push(difference / points.length)
    if (scores[top] < score) {
      score = scores[top]
      best = top
    }
  }
  if (score > 25) return
  if (scores.some((v, y) => Math.abs(y - best) > 8 && v <= score + 4)) {
    return
  }
  return best
}
// The published document can have newer copy, animated charts, or personalized
// data. Require at least two independently unique, vertically separated matches
// to agree on an offset. A blank or repeated patch casts no vote.
export function locateBands(image: PNG, strip: PNG, width: number, height: number) {
  if (height < 150 || width < 60) return
  const count = Math.min(8, Math.floor(height / 70))
  const votes: number[] = []
  for (let i = 0; i < count; i++) {
    const y = Math.round((height * i) / count)
    const h = Math.round((height * (i + 1)) / count) - y
    const sy = Math.round((image.height * i) / count)
    const band = new PNG({
      width: image.width,
      height: Math.round((image.height * (i + 1)) / count) - sy,
    })
    PNG.bitblt(image, band, 0, sy, image.width, band.height, 0, 0)
    const match = locateCrop(band, strip, width, h)
    if (match !== undefined && match >= y && match - y + height <= strip.height) votes.push(match - y)
  }
  const ranked = votes
    .map((top) => ({ top, n: votes.filter((y) => Math.abs(y - top) <= 2).length }))
    .sort((a, b) => b.n - a.n)
  const best = ranked[0]
  if (
    !best ||
    best.n < 2 ||
    best.n <= votes.length / 2 ||
    ranked.some((r) => Math.abs(best.top - r.top) > 6 && r.n >= best.n)
  )
    return
  return best.top
}
// Public typography only. Page scripts, APIs, arbitrary URLs and query data stay offline.
export function publicFont(url: URL, type: string) {
  if (url.username || url.password || url.hash) return false
  if (type === 'font')
    return (
      url.origin === 'https://fonts.gstatic.com' &&
      !url.search &&
      /^\/s\/[a-z0-9]+\/v\d+\/[a-zA-Z0-9_.-]+\.woff2?$/.test(url.pathname)
    )
  return (
    type === 'stylesheet' &&
    url.origin === 'https://fonts.googleapis.com' &&
    /^\/css2?$/.test(url.pathname) &&
    url.search.length < 600 &&
    url.searchParams.has('family') &&
    Array.from(url.searchParams).every(([key, v]) =>
      key === 'family'
        ? /^[A-Za-z0-9 ]{1,60}(:[a-zA-Z0-9.,;@_-]{1,160})?$/.test(v)
        : key === 'display' && ['auto', 'block', 'swap', 'fallback', 'optional'].includes(v),
    )
  )
}
async function render<T>(url: string, frame: BrowserCrop, scale: number, fn: (p: Page) => Promise<T>) {
  const origin = new URL(url).origin
  if (
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
    frame.width > 4500 ||
    frame.height > 3500 ||
    scale > 3
  )
    throw Error('PREVIEW_UNAVAILABLE')
  const { context: ctx, page: p } = await offscreen(
    {
      viewport: { width: frame.width, height: frame.height },
      deviceScaleFactor: scale,
    },
    true,
  )
  try {
    await ctx.route('**/*', (r) => {
      const req = r.request(),
        target = new URL(req.url())
      if (req.method() !== 'GET') return r.abort()
      if (target.origin === origin) return r.continue()
      if (!publicFont(target, req.resourceType())) return r.abort()
      return r.continue({
        headers: { 'user-agent': req.headers()['user-agent'], accept: req.headers().accept || '*/*' },
      })
    })
    p.setDefaultTimeout(4500)
    if (!(await p.goto(url, { waitUntil: 'load' }))?.ok() || new URL(p.url()).origin !== origin)
      throw Error('PREVIEW_UNAVAILABLE')
    await p.evaluate(async () => {
      // Headless Chrome otherwise changes layout after a full-document clip.
      document.documentElement.style.setProperty('scrollbar-width', 'none', 'important')
      await document.fonts.ready
    })
    return await fn(p)
  } finally {
    await ctx.close()
  }
}
async function reserveScrollbar(p: Page) {
  await p.evaluate(() => {
    const root = document.documentElement.style
    root.setProperty('scrollbar-width', 'auto', 'important')
    root.setProperty('scrollbar-gutter', 'stable', 'important')
    root.setProperty('overflow-y', 'scroll', 'important')
  })
}
export async function projectCrop(
  url: string,
  frame: BrowserCrop,
  ref: ReferenceCapture,
  bytes: Buffer,
  unmatched?: (image: PageEvidence['overview']) => void,
): Promise<Projection | undefined> {
  const { width, height } = ref.screenRegion
  const scale = ref.image.widthPx / width
  if (frame.x < 0 || frame.x + width > frame.width || width * height > 2500000 || scale < 1) return
  return render(url, frame, scale, async (p) => {
    // Traditional macOS scrollbars reserve 15 points in a window. Headless
    // Chrome uses overlay scrollbars. Compare both layouts against the pixels.
    const image = PNG.sync.read(bytes)
    for (const gutter of [false, true]) {
      if (gutter) await reserveScrollbar(p)
      const full = Math.min(
        await p.evaluate(async () => {
          await document.fonts.ready
          return document.documentElement.scrollHeight
        }),
        12000,
        Math.floor(9_000_000 / width),
      )
      if (full < height) continue
      const strip = PNG.sync.read(
        await p.screenshot({
          clip: { x: frame.x, y: 0, width, height: full },
          fullPage: true,
          scale: 'css',
          animations: 'disabled',
        }),
      )
      const top = locateCrop(image, strip, width, height) ?? locateBands(image, strip, width, height)
      if (top !== undefined) {
        const projection: Projection = { frame, gutter, left: frame.x, top, width, height, scale }
        const scroll = await align(p, projection)
        if (scroll !== undefined) {
          projection.baseline = await viewport(p, frame)
          projection.page = await evidence(p, projection, scroll)
        }
        return projection
      }
    }
    // An exact route is useful even if the two layouts differ. Don't
    // invent element coordinates or allow an unverified in-place review.
    if (unmatched) unmatched(await pageImage(p, 'isolated project').catch(() => undefined))
  })
}
export async function updatedCrop(url: string, projection: Projection) {
  const { frame, left, top, width, height, scale } = projection
  return render(url, frame, scale, async (p) => {
    if (projection.gutter) await reserveScrollbar(p)
    return p.screenshot({
      clip: { x: left, y: top, width, height },
      fullPage: true,
      animations: 'disabled',
    })
  })
}

// Reproduce the actual document offset, including bottom-of-page clamping
// when a deletion shortens the document. No change to the user's browser.
async function align(p: Page, projection: Projection) {
  const { frame, width, height, top } = projection
  if (frame.y < 0 || frame.y + height > frame.height || frame.x < 0 || frame.x + width > frame.width)
    return
  return p.evaluate(async (y) => {
    scrollTo({ top: Math.max(0, y), left: 0, behavior: 'instant' })
    await new Promise<void>((ok) => requestAnimationFrame(() => ok()))
    return scrollY
  }, top - frame.y)
}
async function viewport(p: Page, frame: BrowserCrop) {
  if (frame.width * frame.height > 9_000_000) return
  // Browser scrollbars can fade or move independently of page content.
  const clip = await p.evaluate(() => ({
    x: 0,
    y: 0,
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
  }))
  return p.screenshot({ clip, scale: 'css', animations: 'disabled' }).catch(() => undefined)
}
async function evidence(p: Page, proj: Projection, y: number): Promise<PageEvidence> {
  const { frame, width, height } = proj
  const position = {
    x: frame.x,
    y: y + frame.y,
    width,
    height,
    scrollY: y,
    viewport: [frame.width, frame.height],
  }
  const targets = await selectedContent(p, position).catch(() => undefined)
  const overview = await pageImage(p, 'isolated project').catch(() => undefined)
  return { targets, position, overview }
}
export type Reflow = { bytes: Buffer; left: number; top: number; width: number; height: number }
export function affectedArea(
  before: Buffer,
  after: Buffer,
  selection: { x: number; y: number; width: number; height: number },
) {
  if (before.equals(after)) return
  const a = PNG.sync.read(before),
    b = PNG.sync.read(after)
  // A full-page clip can change Chrome's reported clientWidth by the
  // scrollbar gutter even with a stable layout. Compare the common content
  // using each image's own row stride. Never paint the scrollbar itself.
  const width = Math.min(a.width, b.width),
    height = Math.min(a.height, b.height)
  if (selection.x + selection.width > width || selection.y + selection.height > height) return
  let x0 = selection.x,
    y0 = selection.y,
    x1 = x0 + selection.width,
    y1 = y0 + selection.height
  let outside = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * a.width + x),
        j = 4 * (y * b.width + x)
      if (
        Math.abs(a.data[i] - b.data[j]) +
          Math.abs(a.data[i + 1] - b.data[j + 1]) +
          Math.abs(a.data[i + 2] - b.data[j + 2]) <
        30
      )
        continue
      if (
        x >= selection.x &&
        y >= selection.y &&
        x < selection.x + selection.width &&
        y < selection.y + selection.height
      )
        continue
      outside++
      x0 = Math.min(x0, x - 4)
      y0 = Math.min(y0, y - 4)
      x1 = Math.max(x1, x + 5)
      y1 = Math.max(y1, y + 5)
    }
  }
  if (outside < 6) return
  const x = Math.max(0, x0),
    y = Math.max(0, y0)
  return { x, y, width: Math.min(x1, width) - x, height: Math.min(y1, height) - y }
}
export async function updatedReview(url: string, projection: Projection) {
  const { frame, scale, width, height, baseline } = projection
  return render(url, frame, scale, async (p) => {
    if (projection.gutter) await reserveScrollbar(p)
    const y = await align(p, projection)
    const clip = { x: frame.x, y: frame.y, width, height }
    if (y === undefined) {
      const bytes = await p.screenshot({
        fullPage: true,
        clip: { ...clip, x: projection.left, y: projection.top },
        animations: 'disabled',
      })
      return { bytes, page: undefined, overlay: undefined }
    }
    const bytes = await p.screenshot({ clip, animations: 'disabled' })
    const now = baseline && (await viewport(p, frame))
    const area = baseline && now && affectedArea(baseline, now, clip)
    let overlay: Reflow | undefined
    if (area) {
      // Keep the original high resolution crop for Retry. Only extend the
      // visual underneath the frame where the actual page layout changed.
      const large = area.width * area.height * scale * scale > 8_000_000
      let picture = await p.screenshot({
        clip: area,
        scale: large ? 'css' : 'device',
        animations: 'disabled',
      })
      if (picture.length > 5_000_000)
        picture = await p.screenshot({
          clip: area,
          scale: 'css',
          type: 'jpeg',
          quality: 88,
          animations: 'disabled',
        })
      if (picture.length > 5_000_000) throw Error('PREVIEW_UNAVAILABLE')
      overlay = {
        bytes: picture,
        left: area.x - frame.x,
        top: area.y - frame.y,
        width: area.width,
        height: area.height,
      }
    }
    return { bytes, page: await evidence(p, projection, y), overlay }
  })
}

// A queued crop can still match after a reflow, but at a different document
// offset. Render the combined changes from the first verified scroll position.
export function composeProjection(next: Projection, prior: Projection, unchangedViewport: boolean) {
  if (
    !prior.baseline ||
    next.frame.width !== prior.frame.width ||
    next.frame.height !== prior.frame.height ||
    next.gutter !== prior.gutter
  )
    return false
  const scroll = prior.top - prior.frame.y
  if (!unchangedViewport && next.top - next.frame.y !== scroll) return false
  next.top = scroll + next.frame.y
  next.baseline = prior.baseline
  return true
}
