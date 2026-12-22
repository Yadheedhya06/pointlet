import { renderVisual } from '../../../../packages/browser/src/visualDraft'
import { parseProjectConfig } from '../../../../packages/contracts/src/schemas'
import { readFileSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { startPreview, type Preview } from '../../../../packages/workspaces/src/previewSupervisor'
import { referencePreview } from '../../../../packages/workspaces/src/siteProject'
import { website } from '../../../../packages/workspaces/src/website'
import { shell, screen } from 'electron'
import type { Coordinator } from '../../../../packages/host/src/coordinator'
import {
  projectCrop,
  updatedReview,
  type Projection,
  type Reflow,
} from '../../../../packages/browser/src/renderReview'
import { draftServer } from '../../../../packages/workspaces/src/draftServer'
import type { Run } from '../../../../packages/storage/src/eventStore'
import { decodeScreen, type NativeDraft, type ScreenBridge } from './screen'
export type Rect = { x: number; y: number; width: number; height: number }
export type Review = {
  owner: Coordinator
  visual?: Buffer
  visualFile?: string
  seen?: boolean
  repo?: string | null
  link?: { match: import('../../../../packages/workspaces/src/website').Match; manual: boolean }
  url?: string
  draft?: NativeDraft
  projection?: Projection
  fallbackPage?: import('../../../../packages/browser/src/pageContext').PageImage
  overlay?: Reflow
  entry?: string
  handler?: string
  rect?: Rect
  rendered?: boolean
  run?: Run
}
type Server = Awaited<ReturnType<typeof draftServer>>
export class DraftViews {
  constructor(private recipe?: string) {}
  private running = new Map<Coordinator, Preview>()
  private servers = new Map<string, { server: Server; owner: Coordinator }>()
  owner(url: string) {
    if (!url) return
    const parsed = new URL(url)
    for (const [owner, preview] of this.running)
      if (parsed.origin === preview.current.origin) return owner
    for (const { server, owner } of this.servers.values())
      if (server.origin === parsed.origin) return owner
  }
  async local(owner: Coordinator, original: string) {
    const b = owner.cap.b
    const path = original ? new URL(original).pathname : '/'
    if (b.page && (!b.preview.reference || b.preview.local || this.owner(b.preview.url) === owner))
      return (b.preview.local ?? b.preview).current.origin + path
    const key = JSON.stringify([b.w.workspaceId, path])
    const existing = this.servers.get(key)
    if (existing) {
      this.servers.delete(key)
      this.servers.set(key, existing)
      existing.owner = owner
      return existing.server.url
    }
    // Only a locally registered recipe may start a build. Project discovery
    // and agent output can never supply the command.
    if (this.recipe && !b.page) {
      const trusted = parseProjectConfig(JSON.parse(readFileSync(this.recipe, 'utf8')))
      if (
        trusted.frontend.framework === 'custom' &&
        trusted.frontend.start.executable === 'node' &&
        JSON.stringify(trusted.frontend.start.args) === '["build.mjs"]' &&
        realpathSync(trusted.repository.localPath) ===
          realpathSync(owner.profile.repository.localPath) &&
        join(b.w.root, trusted.frontend.appRoot) === b.w.appRoot
      ) {
        const preview = this.running.get(owner) ?? (await startPreview(b.w, trusted))
        this.running.set(owner, preview)
        return preview.current.origin + path
      }
    }
    const server = await draftServer(b.w, path, 4330)
    this.servers.set(key, { server, owner })
    // Release idle worktrees and their in-memory attachments on a long-running host.
    for (const [id, old] of this.servers) {
      if (this.servers.size <= 4) break
      if (
        old.owner.selection ||
        old.owner.busy ||
        (old.owner.cap.b.page && !old.owner.cap.b.page.isClosed())
      )
        continue
      old.server.close()
      this.servers.delete(id)
    }
    return server.url
  }
  async connect(owner: Coordinator) {
    const b = owner.cap.b
    if (!b.preview.reference || b.preview.local) return
    const url = await this.local(owner, b.page.url()).catch(() => undefined)
    if (!url || this.owner(url) !== owner) return
    // This is an isolated static document without the build plugin's metadata.
    // Use it as a local reference and reload it on the next source refresh.
    b.preview.local = referencePreview(b.w, website(url))
  }
  async prepare(owner: Coordinator, draft: NativeDraft): Promise<Review> {
    const ref = draft.capture
    const result: Review = { owner, draft }
    if (!ref.target.browser) return result
    result.url = await this.local(owner, ref.target.url).catch(() => undefined)
    const served = [...this.servers.values()].find(
      ({ server, owner: o }) => o === owner && server.url === result.url,
    )
    if (served) {
      result.entry = relative(owner.cap.b.w.appRoot, served.server.entry)
      result.handler = served.server.handler
    }
    if (result.url && draft.frame && draft.token) {
      result.projection = await projectCrop(result.url, draft.frame, ref, draft.bytes, (image) => {
        result.fallbackPage = image
      }).catch(() => undefined)
      const before = owner.latest?.checkpoint?.before
      if (
        !result.projection &&
        before &&
        this.owner(result.url) === owner &&
        owner.latest?.reference?.target.url === ref.target.url
      ) {
        // The live site may still show the version before the previous edit.
        // Locate those pixels against that checkpoint, then render only the draft.
        const server = await draftServer(owner.cap.b.w, new URL(result.url).pathname, 0, (path) =>
          owner.snapshots.readAsset(before, path),
        ).catch(() => undefined)
        if (server)
          try {
            result.projection = await projectCrop(server.url, draft.frame, ref, draft.bytes).catch(
              () => undefined,
            )
          } finally {
            server.close()
          }
      }
    }
    return result
  }
  async open(review: Review) {
    const b = review.owner.cap.b
    if (
      b.page &&
      !b.page.isClosed() &&
      review.url &&
      new URL(review.url).origin === b.preview.current.origin
    ) {
      await b.page.bringToFront()
      return
    }
    if (!review.url || this.owner(review.url) !== review.owner) throw Error('PREVIEW_UNAVAILABLE')
    await shell.openExternal(review.url)
  }
  async present(
    review: Review,
    native: Pick<ScreenBridge, 'review'>,
    valid: () => boolean,
    focus: () => boolean = () => true,
  ) {
    const { owner, projection, draft, url } = review
    review.rect = undefined
    await this.running.get(owner)?.refresh()
    if (!valid()) return
    if (draft && review.visual && draft.token) {
      const { target, screenRegion: rect } = draft.capture
      const bytes = await renderVisual(owner.cap.b.w.appRoot, rect, review.visual, review.visualFile)
      if (!valid()) return
      const updated = decodeScreen({
        type: 'selection',
        ...target,
        ...rect,
        display: rect.displayId,
        widthPx: bytes.readUInt32BE(16),
        heightPx: bytes.readUInt32BE(20),
        png: bytes.toString('base64'),
      })
      review.draft = { ...updated, frame: draft.frame, token: draft.token, viewportID: draft.viewportID }
      review.rendered = true
      if (await native.review(draft.token, bytes, undefined, focus())) review.rect = rect
      return
    }
    if (draft && url && projection && draft.token) {
      const result = await updatedReview(url, projection).catch(() => undefined)
      const bytes = result?.bytes
      review.overlay = result?.overlay
      projection.page = result?.page
      if (!valid()) return
      if (
        bytes &&
        bytes.length < 5000000 &&
        bytes.readUInt32BE(16) <= 1900 &&
        bytes.readUInt32BE(20) <= 1900
      ) {
        const ref = draft.capture
        const rect = ref.screenRegion
        const updated = decodeScreen({
          type: 'selection',
          ...ref.target,
          ...rect,
          display: rect.displayId,
          widthPx: bytes.readUInt32BE(16),
          heightPx: bytes.readUInt32BE(20),
          png: bytes.toString('base64'),
        })
        if (
          Math.abs(updated.capture.image.widthPx / projection.scale - rect.width) < 1 &&
          Math.abs(updated.capture.image.heightPx / projection.scale - rect.height) < 1
        ) {
          review.rendered = true
          review.draft = {
            ...updated,
            frame: draft.frame,
            token: draft.token,
            viewportID: draft.viewportID,
          }
          if (await native.review(draft.token, bytes, review.overlay, focus())) {
            review.rect = rect
            return
          }
        }
      }
    }
    if (!valid()) return
    if (draft) return
    if (!url) throw Error('PREVIEW_UNAVAILABLE')
    const ctx = review.run?.context ?? owner.latest?.context
    const b = owner.cap.b
    if (!ctx || !b.page || b.page.isClosed()) return
    const bounds = ctx.selection.bounds
    const frame = await b.page.evaluate(() => ({
      x: screenX,
      y: screenY + outerHeight - innerHeight,
      ratio: devicePixelRatio,
      innerWidth,
      innerHeight,
      visible: document.visibilityState === 'visible',
    }))
    if (!valid() || !frame.visible) return
    if (
      new URL(b.page.url()).origin !== new URL(url).origin ||
      !b.conn ||
      b.epoch !== b.conn.navigationEpoch
    )
      throw Error('DOCUMENT_CHANGED')
    const scale = frame.ratio / screen.getDisplayNearestPoint({ x: frame.x, y: frame.y }).scaleFactor
    const rect = {
      x: Math.round(frame.x + bounds.x * scale),
      y: Math.round(frame.y + bounds.y * scale),
      width: Math.round(bounds.width * scale),
      height: Math.round(bounds.height * scale),
    }
    review.rendered = true
    if (!focus()) return
    await b.outline(bounds, true)
    review.rect = rect
  }
  async release(owner: Coordinator) {
    await this.running.get(owner)?.close()
    this.running.delete(owner)
    for (const [key, value] of this.servers)
      if (value.owner === owner && !owner.cap.b.page) {
        value.server.close()
        this.servers.delete(key)
      }
  }
  async close() {
    await Promise.all([...this.running.values()].map((p) => p.close()))
    this.running.clear()
    for (const { server } of this.servers.values()) server.close()
    this.servers.clear()
  }
}
