import { chromium, type Page, type BrowserContext, type JSHandle } from 'playwright'
import { buildSync } from 'esbuild'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BrowserAdapter,
  PreparedWorkspace,
  PreviewConnection,
  SelectionRecord,
  SelectionRequestId,
  PreviewId,
  DocumentId,
} from '../../contracts/src'
import { now, id } from '../../contracts/src/schemas'
import { Registry } from '../../host/src/previewRegistry'
import { type Preview, verifyPage } from '../../workspaces/src/previewSupervisor'
import { fingerprint } from '../../workspaces/src/workspaceService'
import { selection } from '../../bridge/src/transport'
import type { install } from '../../bridge/src/selection'
import type { Entry } from '../../instrumentation/src/sourceManifest'
let compiled: string | undefined
const script = () =>
  (compiled ??= process.versions.electron
    ? readFileSync(join(__dirname, 'bridge.js'), 'utf8')
    : buildSync({
        entryPoints: ['packages/bridge/src/selection.ts'],
        bundle: true,
        write: false,
        globalName: 'bridge',
        format: 'iife',
      }).outputFiles[0].text)
export class Chrome implements BrowserAdapter {
  context!: BrowserContext
  page!: Page
  handle!: JSHandle<ReturnType<typeof install>>
  conn!: PreviewConnection
  epoch = 0
  errors = 0
  registry = new Registry()
  private gesture?: (selection: Promise<SelectionRecord>) => void | Promise<void>
  private paused = false
  private refreshing = false
  onLeave?: () => void
  private watchEpoch = 0
  private pending?: Promise<SelectionRecord | null>
  private active?: SelectionRequestId
  constructor(
    readonly w: PreparedWorkspace,
    public preview: Preview,
    readonly dir: string,
    readonly headless = false,
  ) {}
  async launch(w: PreparedWorkspace, url: string) {
    if (
      w.root !== this.w.root ||
      url !== this.preview.url ||
      w.workspaceId !== this.preview.current.workspaceId
    )
      throw Error('WORKSPACE_MISMATCH')
    // On Mac the last window can close while the dedicated profile still owns its lock.
    if (this.context && !this.context.isClosed()) {
      if (!this.page.isClosed()) throw Error('WORKSPACE_BUSY')
      this.page = await this.context.newPage()
    } else {
      this.context = await chromium.launchPersistentContext(this.dir, {
        channel: 'chrome',
        headless: this.headless,
        viewport: this.headless ? { width: 1200, height: 850 } : null,
        chromiumSandbox: true,
        serviceWorkers: 'block',
      })
      if (this.preview.staticSite) {
        await this.context.route('**/*', (route) => {
          const r = route.request()
          return new URL(r.url()).origin === this.preview.current.origin &&
            ['GET', 'HEAD'].includes(r.method())
            ? route.continue()
            : route.abort()
        })
      }
      this.page = this.context.pages()[0] ?? (await this.context.newPage())
    }
    this.page.on('pageerror', () => this.errors++)
    this.page.on('framenavigated', (f) => {
      if (f === this.page.mainFrame()) {
        if (!this.refreshing) this.onLeave?.()
        this.epoch++
        this.registry.clear()
      }
    })
    await this.page.goto(url)
    const conn = await this.connect()
    this.page.on('load', () => {
      if (!this.gesture || this.refreshing || this.conn?.navigationEpoch === this.epoch) return
      void this.connect().catch(() => {})
    })
    return conn
  }
  async connect() {
    const p = this.page,
      c = { ...this.preview.current },
      epoch = this.epoch
    if (new URL(p.url()).origin !== c.origin) throw Error('PREVIEW_NOT_CONNECTED')
    await p.waitForSelector('body > *:not(script)', { state: 'attached', timeout: 5000 })
    await p.evaluate(() => document.fonts.ready.then(() => true))
    if (!this.preview.reference) {
      const data = await p.evaluate(() =>
        JSON.parse(document.querySelector('meta[name=pointlet]')?.getAttribute('content') ?? 'null'),
      )
      verifyPage(c, p.url(), data)
    }
    this.watchEpoch++
    await this.handle?.evaluate((x) => x.dispose()).catch(() => {})
    await this.handle?.dispose()
    this.handle = (await p.evaluateHandle(
      '(()=>{' + script() + ';return bridge.install()})()',
    )) as JSHandle<ReturnType<typeof install>>
    const bound = await this.handle.evaluate(
      (b, reference) => ({
        id: b.documentId,
        meta: reference
          ? null
          : JSON.parse(document.querySelector('meta[name=pointlet]')?.getAttribute('content') ?? 'null'),
      }),
      !!this.preview.reference,
    )
    if (!this.preview.reference) verifyPage(c, p.url(), bound.meta)
    if (new URL(p.url()).origin !== c.origin) throw Error('DOCUMENT_CHANGED')
    if (
      this.epoch !== epoch ||
      c.generation !== this.preview.current.generation ||
      c.origin !== this.preview.current.origin
    )
      throw Error('STALE_SOURCE')
    const documentId = bound.id as DocumentId
    this.conn = {
      documentId,
      projectId: this.w.projectId,
      workspaceId: this.w.workspaceId,
      previewId: c.previewId,
      origin: c.origin,
      route: new URL(p.url()).pathname,
      buildGeneration: c.generation,
      navigationEpoch: this.epoch,
      bridgeVersion: '1',
      connectedAt: now(),
      lane: 'controlled-chrome',
      capabilities: {
        dom: true,
        computedCss: true,
        authoredCss: true,
        componentOwners: !this.preview.reference && !this.preview.staticSite,
        sourceMap: false,
        capture: true,
      },
    }
    await this.pauseGestures(this.paused)
    this.listen()
    return this.conn
  }
  onGesture(handler: (selection: Promise<SelectionRecord>) => void | Promise<void>) {
    this.gesture = handler
    this.listen()
  }
  async outline(bounds: SelectionRecord['bounds'] | null, review = false) {
    await this.handle
      ?.evaluate((b, r) => b.frame(r.bounds, r.review), { bounds, review })
      .catch(() => {})
  }
  async pauseGestures(paused: boolean) {
    this.paused = paused
    await this.handle?.evaluate((x, v) => x.pause(v), paused).catch(() => {})
  }
  private listen() {
    if (!this.gesture || !this.handle) return
    const stamp = ++this.watchEpoch,
      bridge = this.handle,
      link = this.conn
    const loop = async () => {
      while (this.watchEpoch === stamp) {
        const request = id<SelectionRequestId>()
        const raw = await bridge.evaluate((b, id) => b.watch(id), request)
        if (this.watchEpoch !== stamp) return
        if (!raw || this.paused || this.active) continue
        this.registry.arm(request, Date.now() + 30000)
        await this.gesture?.(this.readSelection(raw, request, link))
      }
    }
    void loop().catch(() => {
      /* A navigation destroys the document and its listener. */
    })
  }
  private async settlePointer() {
    if (!this.preview.staticSite) return
    // Leave link hover in the controlled document without moving the physical cursor.
    // Keep the selection witness intact. Movement of the target still rejects the capture.
    await this.page.mouse.move(-1, -1)
    await this.page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const transitions = document.getAnimations().filter((a) => a instanceof CSSTransition)
      if (transitions.length)
        await Promise.race([
          Promise.allSettled(transitions.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, 400)),
        ])
    })
  }
  async refresh() {
    this.refreshing = true
    try {
      await this.reloadPreview()
    } finally {
      this.refreshing = false
    }
  }
  private async reloadPreview() {
    const page = this.page
    if (page.isClosed() || new URL(page.url()).origin !== this.preview.current.origin)
      throw Error('PREVIEW_NOT_CONNECTED')
    // The draft has no server of its own. Rebind the reference without
    // issuing another request to the original server or replaying a form.
    if (this.preview.reference && !this.preview.local) {
      await this.preview.refresh()
      await this.connect()
      return
    }
    const local = this.preview.local
    const route = new URL(page.url()).pathname
    if (local) {
      await local.refresh()
      const target = local.current.origin + route
      const response = await page.goto(target, { timeout: 10000 })
      if (!response?.ok()) await page.goto(local.url, { timeout: 10000 })
      this.preview = local
    } else await this.preview.refresh()
    for (let i = 0; i < 3; i++) {
      if (!local || i) await page.reload({ timeout: 10000 })
      try {
        await this.connect()
        await this.settlePointer()
        await this.check()
        return
      } catch (e) {
        if (
          i === 2 ||
          !(e instanceof Error) ||
          !['WORKSPACE_MISMATCH', 'STALE_SOURCE'].includes(e.message)
        )
          throw e
      }
    }
  }
  async begin(keyboard = false) {
    await this.arm(this.preview.current.previewId, id(), keyboard)
  }
  async arm(
    pid: PreviewId,
    request: SelectionRequestId,
    keyboard = false,
    previous?: SelectionRecord['bounds'],
  ) {
    const c = this.preview.current
    if (c.previewId !== pid || !c.origin || this.page.isClosed()) throw Error('PREVIEW_NOT_CONNECTED')
    if (this.active) await this.cancelSelection(this.active)
    if (
      !this.conn ||
      this.epoch !== this.conn.navigationEpoch ||
      this.conn.buildGeneration !== c.generation
    ) {
      if (this.conn?.buildGeneration !== c.generation) await this.page.reload()
      await this.connect()
    }
    const link = this.conn
    await this.check()
    this.registry.arm(request, Date.now() + 30000)
    this.active = request
    this.pending = this.handle
      .evaluate((b, args) => b.select(args.request, args.keyboard, undefined, args.previous), {
        request,
        keyboard,
        previous,
      })
      .then((raw) => (raw ? this.readSelection(raw, request, link) : null))
      .finally(() => {
        if (this.active === request) this.active = undefined
      })
    this.pending.catch(() => {})
    await this.page.evaluate(() => true)
  }
  private async readSelection(
    raw: unknown,
    request: SelectionRequestId,
    link: PreviewConnection,
  ): Promise<SelectionRecord> {
    if (!raw) throw Error('Selection cancelled')
    const c = this.preview.current
    if (link !== this.conn) throw Error('DOCUMENT_CHANGED')
    const parsed = selection.safeParse(raw)
    if (!parsed.success) throw Error('SELECTION_INVALID')
    const s = parsed.data
    if (
      s.id !== request ||
      s.documentId !== link.documentId ||
      !this.registry.claim(request, link.documentId)
    )
      throw Error('DOCUMENT_CHANGED')
    const result: SelectionRecord = {
      schemaVersion: 1,
      selectionRequestId: request,
      projectId: link.projectId,
      workspaceId: link.workspaceId,
      previewId: link.previewId,
      documentId: link.documentId,
      selectedAt: now(),
      kind: s.kind,
      label: s.label,
      bounds: s.bounds,
      nodeHandles: s.nodeHandles,
      triggerAnchor: null,
      viewport: s.viewport,
      fence: {
        ...c.revision,
        documentId: link.documentId,
        buildGeneration: link.buildGeneration,
        navigationEpoch: link.navigationEpoch,
      },
    }
    await this.settlePointer()
    await this.check(result)
    return result
  }
  async reselect(previous: SelectionRecord) {
    if (
      previous.workspaceId !== this.w.workspaceId ||
      this.page.isClosed() ||
      new URL(this.page.url()).origin !== this.preview.current.origin
    )
      throw Error('DOCUMENT_CHANGED')
    const { scrollXCss: left, scrollYCss: top, widthCss, heightCss } = previous.viewport
    const ok = await this.page.evaluate(
      (v) => {
        if (innerWidth !== v.widthCss || innerHeight !== v.heightCss) return false
        scrollTo({ left: v.left, top: v.top, behavior: 'instant' })
        return true
      },
      { left, top, widthCss, heightCss },
    )
    if (!ok) throw Error('DOCUMENT_CHANGED')
    await this.arm(this.preview.current.previewId, id(), false, previous.bounds)
    return this.result()
  }
  async result() {
    const s = await this.pending
    if (!s) throw Error('Selection cancelled')
    return s
  }
  async matchesTarget(selector: string, grid?: Entry['grid']) {
    return this.handle.evaluate(
      (bridge, input) => {
        const matches = document.querySelectorAll(input.selector)
        const el = matches[0]
        if (matches.length !== 1 || el !== bridge.targets()[0]) return false
        const plan = input.grid
        if (!plan) return true
        const lists = el.querySelectorAll('ul,ol')
        return (
          el.matches('section') &&
          el.children.length === 2 &&
          Array.from(el.children).every((n) => n.matches('div') && n.checkVisibility()) &&
          lists.length === 1 &&
          lists[0].localName === plan.tag &&
          lists[0].parentElement === el.children[plan.listBlock - 1] &&
          lists[0].children.length === plan.items &&
          Array.from(lists[0].children).every(
            (n) => n.matches('li') && n.checkVisibility({ visibilityProperty: true }),
          )
        )
      },
      { selector, grid },
    )
  }
  async check(s?: SelectionRecord, compareLayout = true) {
    const c = this.preview.current,
      l = this.conn
    if (
      !c.origin ||
      this.page.isClosed() ||
      this.epoch !== l.navigationEpoch ||
      new URL(this.page.url()).origin !== c.origin ||
      new URL(this.page.url()).pathname !== l.route ||
      (s &&
        (s.documentId !== l.documentId ||
          s.fence.documentId !== l.documentId ||
          s.previewId !== c.previewId ||
          s.workspaceId !== this.w.workspaceId ||
          s.projectId !== this.w.projectId ||
          s.fence.navigationEpoch !== this.epoch))
    )
      throw Error('DOCUMENT_CHANGED')
    if (
      c.generation !== l.buildGeneration ||
      (s && s.fence.buildGeneration !== c.generation) ||
      fingerprint(this.w).workspaceRevision !== (s?.fence ?? c.revision).workspaceRevision
    )
      throw Error('STALE_SOURCE')
    if (s && compareLayout && !(await this.handle.evaluate((b) => b.stable())))
      throw Error('CAPTURE_UNSTABLE')
  }
  async cancelSelection(request?: SelectionRequestId) {
    if (request && this.active !== request) return
    this.registry.clear()
    await this.handle?.evaluate((b) => b.cancel()).catch(() => {})
  }
  async close() {
    this.watchEpoch++
    await this.cancelSelection()
    await this.context?.close()
  }
}
