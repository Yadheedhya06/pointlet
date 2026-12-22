import { PNG } from 'pngjs'
import { z } from 'zod'
import { crop } from './geometry'
import type { Chrome } from '../../browser/src/controlledChrome'
import type {
  SelectionRecord,
  CaptureRecord,
  CaptureService,
  CapturePolicy,
  ContextEnvelope,
  ContextService,
  ImageRect,
} from '../../contracts/src'
import { digest, id, now } from '../../contracts/src/schemas'
import { rectSchema } from '../../bridge/src/transport'
import { Attachments } from '../../storage/src/attachments'
import type { collect } from '../../bridge/src/domContext'
const str = z.string().max(200)
const evidence = z.strictObject({
  dom: z
    .array(
      z.strictObject({
        tag: str,
        handle: z.uuid(),
        parentHandle: z.uuid().nullable(),
        textSummary: str.nullable(),
        accessibleName: str.nullable(),
        classes: z.array(str).max(8),
        role: str.nullable(),
        attributes: z.strictObject({
          sourceId: z
            .string()
            .regex(/^[a-f0-9]{20}$/)
            .optional(),
          uniqueClasses: z
            .string()
            .max(164)
            .regex(/^[\w -]+$/)
            .optional(),
          instances: z.string().regex(/^\d+$/).optional(),
        }),
        bounds: rectSchema,
      }),
    )
    .min(1)
    .max(32),
  styles: z
    .array(
      z.strictObject({
        nodeHandle: z.uuid(),
        property: str,
        computedValue: str,
        authoredValue: str.nullable(),
        selector: str.nullable(),
        sourcePath: z.null(),
        lineOneBased: z.null(),
        variableChain: z.array(str).max(5),
        mediaCondition: str.nullable(),
        provenance: z.enum(['cssom', 'computed']),
      }),
    )
    .max(125),
  owners: z.array(str).max(25),
  masks: z.array(rectSchema).max(256),
  truncated: z.boolean(),
  hidden: z.boolean(),
  unsupported: z.boolean(),
})
const defaults: CapturePolicy = {
  maxImageBytes: 3000000,
  maxImageLongEdgePx: 2560,
  retainHistoryImage: false,
  maskSensitiveFields: true,
  maximumConsistencyRetries: 0,
}
export class Capture implements CaptureService, ContextService {
  store = new Attachments()
  private transaction?: { s: SelectionRecord; c: CaptureRecord; data: ReturnType<typeof collect> }
  constructor(readonly b: Chrome) {}
  async sample(s: SelectionRecord) {
    await this.b.check(s)
    const raw = await this.b.handle.evaluate((b) => b.collect())
    if (!evidence.safeParse(raw).success || raw.dom[0].handle !== s.nodeHandles[0])
      throw Error('CAPTURE_UNSTABLE')
    return raw
  }
  async capture(s: SelectionRecord, policy = defaults) {
    const data = await this.sample(s)
    const { widthCss, heightCss, devicePixelRatio: scale, scrollXCss, scrollYCss } = s.viewport
    if (s.viewport.visualViewport?.scale !== 1) throw Error('CONTEXT_TOO_LARGE')
    const session = await this.b.context.newCDPSession(this.b.page)
    let timer: NodeJS.Timeout | undefined
    // Only use a page-space clip when CSS and device pixels have a known
    // integer mapping. At other zoom levels Chrome can silently truncate it.
    const screenshot = async () => {
      const options = { format: 'png' as const, fromSurface: true, captureBeyondViewport: false }
      if (Number.isInteger(scale) && Number.isInteger(scrollXCss) && Number.isInteger(scrollYCss)) {
        const m = await session.send('Page.getLayoutMetrics').catch(() => null)
        const v = m?.cssVisualViewport
        if (
          v &&
          v.zoom === 1 &&
          v.scale === 1 &&
          v.pageX === scrollXCss &&
          v.pageY === scrollYCss &&
          v.clientWidth === s.viewport.visualViewport?.width &&
          v.clientHeight === s.viewport.visualViewport?.height
        ) {
          const r = crop(s.bounds, s.viewport, widthCss * scale, heightCss * scale)
          if (Math.max(r.width, r.height) > policy.maxImageLongEdgePx) throw Error('CONTEXT_TOO_LARGE')
          const x = Math.floor(r.x / scale),
            y = Math.floor(r.y / scale)
          const width = Math.ceil((r.x + r.width) / scale) - x,
            height = Math.ceil((r.y + r.height) / scale) - y
          const clip = { x: x + scrollXCss, y: y + scrollYCss, width, height, scale: 1 }
          const shot = await session
            .send('Page.captureScreenshot', { ...options, clip })
            .catch(() => null)
          if (shot) {
            const bytes = Buffer.from(shot.data, 'base64')
            if (
              bytes.length >= 24 &&
              bytes.readUInt32BE(16) === width * scale &&
              bytes.readUInt32BE(20) === height * scale
            )
              return {
                bytes,
                x: x * scale,
                y: y * scale,
                width: widthCss * scale,
                height: heightCss * scale,
              }
          }
        }
      }
      const shot = await session.send('Page.captureScreenshot', options)
      const bytes = Buffer.from(shot.data, 'base64')
      return { bytes, x: 0, y: 0, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    }
    let surface: Awaited<ReturnType<typeof screenshot>>
    try {
      surface = await Promise.race([
        screenshot(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('CAPTURE_UNSTABLE')), 5000)
        }),
      ])
    } finally {
      clearTimeout(timer)
      await session.detach().catch(() => {})
    }
    const after = await this.sample(s)
    if (JSON.stringify(data) !== JSON.stringify(after)) throw Error('CAPTURE_UNSTABLE')
    const { width, height, bytes } = surface
    if (Math.abs(widthCss * scale - width) > 2 || Math.abs(heightCss * scale - height) > 2)
      throw Error('CAPTURE_UNSTABLE')
    const r = crop(s.bounds, s.viewport, width, height)
    if (Math.max(r.width, r.height) > policy.maxImageLongEdgePx) throw Error('CONTEXT_TOO_LARGE')
    const exact =
      r.x === surface.x &&
      r.y === surface.y &&
      r.width === bytes.readUInt32BE(16) &&
      r.height === bytes.readUInt32BE(20)
    let out: PNG | undefined
    if (!exact || data.masks.length) {
      const input = PNG.sync.read(bytes)
      out = new PNG({ width: r.width, height: r.height })
      PNG.bitblt(input, out, r.x - surface.x, r.y - surface.y, r.width, r.height, 0, 0)
    }
    const redactions: CaptureRecord['redactions'] = []
    for (const m of data.masks) {
      const sx = width / widthCss,
        sy = height / heightCss
      const x = Math.max(0, Math.floor(m.x * sx) - r.x - 3),
        y = Math.max(0, Math.floor(m.y * sy) - r.y - 3)
      const right = Math.min(r.width, Math.ceil((m.x + m.width) * sx) - r.x + 3),
        bottom = Math.min(r.height, Math.ceil((m.y + m.height) * sy) - r.y + 3)
      if (right <= x || bottom <= y) continue
      const bounds: ImageRect = { space: 'image-pixel', x, y, width: right - x, height: bottom - y }
      for (let row = y; row < bottom; row++)
        for (let col = x; col < right; col++)
          out!.data.writeUInt32BE(0x1e2329ff, (row * r.width + col) * 4)
      redactions.push({ kind: 'private field or embedded surface', bounds })
    }
    const png = out ? PNG.sync.write(out) : bytes
    if (png.length > policy.maxImageBytes) throw Error('CONTEXT_TOO_LARGE')
    const c: CaptureRecord = {
      schemaVersion: 1,
      captureId: id(),
      selectionRequestId: s.selectionRequestId,
      lane: 'controlled-chrome',
      image: {
        attachmentId: id(),
        captureId: id(),
        mimeType: 'image/png',
        widthPx: r.width,
        heightPx: r.height,
        byteLength: png.length,
        contentDigest: digest(png),
        createdAt: now(),
        storage: 'memory',
        expiresAt: null,
        status: 'available',
      },
      capturedAt: now(),
      fence: s.fence,
      viewport: s.viewport,
      selectedBounds: s.bounds,
      cropBounds: r,
      consistency: 'bracketed-checks-passed',
      redactions,
      omissions: [
        'No pseudo-state, shadow internals, animation or video guarantees',
        ...(data.hidden ? ['Inaccessible stylesheet'] : []),
        ...(data.unsupported ? ['Reference only'] : []),
      ],
    }
    c.image.captureId = c.captureId
    this.store.put(c.image.attachmentId, png)
    this.transaction = { s, c, data }
    return c
  }
  async extract(s: SelectionRecord, c: CaptureRecord): Promise<ContextEnvelope> {
    const tx = this.transaction
    if (
      !tx ||
      tx.s !== s ||
      tx.c !== c ||
      JSON.stringify(tx.data) !== JSON.stringify(await this.sample(s))
    )
      throw Error('CAPTURE_UNSTABLE')
    const { dom, styles, owners, truncated } = structuredClone(tx.data)
    const context: ContextEnvelope = {
      schemaVersion: 1,
      contextId: id(),
      selection: s,
      capture: c,
      dom,
      styles: [...styles],
      owners: owners.map((displayName) => ({
        displayName,
        boundary: 'client',
        span: null,
        instanceKeyHint: null,
      })),
      sourceEvidence: [],
      design: { tokenFiles: [], componentCatalogFiles: [], conventions: [] },
      trust: 'untrusted-product-data',
      budget: {
        serializedBytes: 0,
        nodeCount: dom.length,
        truncated,
        omittedCategories: [...c.omissions],
      },
    }
    return budget(context)
  }
}
export function budget(ctx: ContextEnvelope) {
  while (Buffer.byteLength(JSON.stringify(ctx)) > 65520) {
    if (!ctx.styles.length) throw Error('CONTEXT_TOO_LARGE')
    ctx.styles.pop()
    ctx.budget.truncated = true
  }
  ctx.budget.serializedBytes = Buffer.byteLength(JSON.stringify(ctx))
  ctx.budget.serializedBytes = Buffer.byteLength(JSON.stringify(ctx))
  return ctx
}
