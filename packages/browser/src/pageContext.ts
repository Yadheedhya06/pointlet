import type { Page } from 'playwright'
import type { ImageAttachment } from '../../contracts/src'

export type PageImage = {
  role: 'full page' | 'visible page'
  source: 'selected browser' | 'isolated project'
  mimeType: ImageAttachment['mimeType']
  width: number
  height: number
  bytes: Buffer
}

export type PageEvidence = {
  visual?: { width: number; height: number; file?: string }
  layout?: ReturnType<typeof import('../../bridge/src/selectedLayout').describeSelection>
  intent?: 'retry' | 'new selection'
  entry?: string
  handler?: string
  overview?: PageImage
  visible?: PageImage
  position?: { x: number; y: number; width: number; height: number; scrollY: number; viewport: number[] }
  targets?: { tag: string; id?: string; text?: string; href?: string }[]
}

const privateFields =
  'input,textarea,select,[contenteditable],[data-private],[data-pointlet-private],iframe,object,embed'

// Only after submission. Render all scrollable content, without browser chrome,
// field values, cross-origin frames or any changes to the actual scroll position.
export async function pageImage(
  page: Page,
  source: PageImage['source'],
  viewportOnly = false,
): Promise<PageImage | undefined> {
  const initial = page.url()
  const dimensions = await page.evaluate(() => ({
    w: Math.max(innerWidth, document.documentElement.scrollWidth),
    h: Math.max(innerHeight, document.documentElement.scrollHeight),
    vw: innerWidth,
    vh: innerHeight,
    dpr: devicePixelRatio,
  }))
  const { w, h, vw, vh, dpr } = dimensions
  const fullPage =
    !viewportOnly && w * h * Math.max(1, dpr * dpr) <= 48_000_000 && Math.max(w, h) <= 16000
  if (!fullPage && vw * vh > 10_000_000) return
  const opts = {
    fullPage,
    scale: 'css' as const,
    mask: [page.locator(privateFields)],
    maskColor: '#1e2329',
    timeout: 4800,
  }
  let bytes = await page.screenshot({ ...opts, type: 'png' })
  let mimeType: PageImage['mimeType'] = 'image/png'
  if (bytes.length > 3_500_000) {
    bytes = await page.screenshot({ ...opts, type: 'jpeg', quality: 77 })
    mimeType = 'image/jpeg'
  }
  if (initial !== page.url() || bytes.length > 3_500_000) return
  return {
    role: fullPage ? 'full page' : 'visible page',
    source,
    mimeType,
    width: fullPage ? w : vw,
    height: fullPage ? h : vh,
    bytes,
  }
}

// Collect identifiers and labels from the projected region only. This DOM
// belongs to the matched local rendering, not to the user's normal browser.
export async function selectedContent(page: Page, pos: NonNullable<PageEvidence['position']>) {
  return page.evaluate(
    ({ pos, privateFields }) => {
      const targets = []
      const blocked = privateFields + ',script,style,[hidden],[aria-hidden="true"]'
      const nodes = document.querySelectorAll(
        'h1,h2,h3,h4,h5,h6,p,a,button,li,[role=heading],[role=button],label,summary,figcaption,[id]',
      )
      for (let i = 0; i < Math.min(12000, nodes.length) && targets.length < 20; i++) {
        const el = nodes[i] as HTMLElement
        const r = el.getBoundingClientRect()
        const x = r.left + scrollX,
          y = r.top + scrollY
        const area =
          Math.max(0, Math.min(x + r.width, pos.x + pos.width) - Math.max(x, pos.x)) *
          Math.max(0, Math.min(y + r.height, pos.y + pos.height) - Math.max(y, pos.y))
        if (
          !area ||
          area < Math.min(pos.width * pos.height, r.width * r.height) * 0.45 ||
          r.width * r.height > pos.width * pos.height * 4
        )
          continue
        if (
          el.closest(blocked) ||
          el.querySelector(blocked) ||
          getComputedStyle(el).visibility !== 'visible'
        )
          continue
        const text = el.innerText?.trim().replace(/\s+/g, ' ').slice(0, 140)
        if (!text || /(?:bearer\s+|sk-|token[=: ]|password[=: ])/i.test(text)) continue
        const a = el.closest('a')
        const href = a?.origin === location.origin ? a.pathname.slice(0, 190) : undefined
        targets.push({ tag: el.localName, id: el.id?.slice(0, 96) || undefined, text, href })
      }
      return targets
    },
    { pos, privateFields },
  )
}

// Freeze the visible layout and wider context at submission, before another
// turn can reload the dedicated browser or change its selection witness.
export async function submittedPage(
  page: Page,
  layout: Promise<PageEvidence['layout']>,
): Promise<PageEvidence> {
  const url = page.url()
  const [overview, visible, description] = await Promise.all([
    pageImage(page, 'selected browser').catch(() => undefined),
    pageImage(page, 'selected browser', true).catch(() => undefined),
    layout.catch(() => undefined),
  ])
  return page.url() === url ? { overview, visible, layout: description } : {}
}
