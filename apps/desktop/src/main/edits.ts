import { composeProjection } from '../../../../packages/browser/src/renderReview'
import { randomUUID } from 'node:crypto'
import type { Choice } from '../../../../packages/agents/src/catalog'
import type {
  ContextEnvelope,
  ProviderAdapter,
  ResolutionResult,
} from '../../../../packages/contracts/src'
import type { PageImage, PageEvidence } from '../../../../packages/browser/src/pageContext'
import { Coordinator, safeError } from '../../../../packages/host/src/coordinator'
import { EditSelection, restoreDraft } from '../../../../packages/host/src/editSelection'
import { refreshDraft } from '../../../../packages/host/src/directAgent'
import type { Run } from '../../../../packages/storage/src/eventStore'
import { changes } from '../../../../packages/workspaces/src/checkpoints'
import { applyLocal, deploy } from '../../../../packages/workspaces/src/deploy'
import { planEdits } from '../../../../packages/workspaces/src/previewStack'
import { repoName, website, type Match } from '../../../../packages/workspaces/src/website'
import { wrongProject } from '../../../../packages/workspaces/src/webSource'
import type { NativeDraft, ScreenBridge } from './screen'
import type { DraftViews, Review } from './review'

export type Managed = {
  ctx: ContextEnvelope
  resolution: ResolutionResult
  bytes: Buffer
  url: string
  evidence: Promise<PageEvidence>
}
type Source = { draft: NativeDraft; managed?: never } | { managed: Managed; draft?: never }
export type Request = Source & { choice: Choice; text: string; manual?: Match; retry?: Review }
export type Destination = { owner: Coordinator; link?: Review['link']; dispose?: () => void }
export type ProjectPick = { manual?: Match; repo?: string; visual?: boolean }
export type Job = {
  id: string
  domain: string
  input: Request
  controller: AbortController
  status: string
  visible?: Promise<PageImage | undefined>
  owner?: Coordinator
  versions: Review[]
  error?: string
  running: boolean
  invalid?: boolean
  changing?: 'discard' | 'deploy' | 'previous'
  suggestion?: Match
  answer?: (value: ProjectPick) => void
}
type Lane = {
  owner: Coordinator
  turns: Run[]
  threads: Map<string, { selection: EditSelection; adapter: ProviderAdapter }>
  dispose?: () => void
  link?: Review['link']
}
type Hooks = {
  native: Pick<ScreenBridge, 'review' | 'visible' | 'release' | 'keep'>
  views: Pick<DraftViews, 'owner' | 'connect' | 'prepare' | 'present' | 'release'>
  resolve: (
    job: Job,
    suggest: (match: Match) => Promise<ProjectPick>,
    visual: boolean,
  ) => Promise<Destination>
  writer: (owner: Coordinator, choice: Choice) => ProviderAdapter
  saved: (review: Review) => Promise<void>
  mismatch: (owner: Coordinator, draft: NativeDraft) => void
  changed: () => void
  focus: (review: Review) => void
  blur: (review: Review) => void
  mayShow: () => boolean
  notify: (code: string) => void
}
function domain(input: Request) {
  const url = input.draft?.capture.target.url ?? input.managed?.url
  if (!url)
    return input.draft?.capture.target.browser
      ? 'unknown:' + input.draft.capture.captureId
      : 'app:' + input.draft?.capture.target.bundle
  const site = website(url)
  return site.local ? new URL(url).origin : site.host + (new URL(url).port ? ':' + site.port : '')
}
const latest = (j: Job) => j.versions.at(-1)
const token = (j: Job) => j.input.draft?.token
const route = (j: Job) => j.input.draft?.capture.target.url ?? j.input.managed?.url
const label = (j: Job) => route(j) || j.input.draft?.capture.target.app || ''
const deployable = (r?: Review) =>
  !!(r?.seen && !r.visual && r.url && r.run?.providerDone && r.run.agentPaths?.length && !r.run.issue)

// Order by site even while discovery is running, then lock the resolved
// worktree. Two aliases may share files, but never share an agent thread.
export class Edits {
  private jobs: Job[] = []
  private lanes = new Map<string, Lane>()
  private tails = new Map<string, Promise<void>>()
  private closing = false
  private serial = 0
  constructor(private h: Hooks) {}
  get any() {
    return this.jobs.some((j) => !j.invalid)
  }
  get busy() {
    return this.jobs.some((j) => j.running || j.changing)
  }
  get pending() {
    return this.jobs.find((j) => j.answer)
  }
  get current() {
    return this.jobs.findLast((j) => j.running && j.owner)?.owner ?? this.jobs.at(-1)?.owner
  }
  find(key?: string) {
    return (
      (key &&
        this.jobs.find(
          (j) => !j.invalid && (j.id === key || latest(j)?.run?.req.changeRequestId === key),
        )) ||
      undefined
    )
  }
  get activity() {
    const active = this.jobs.filter((j) => !j.invalid)
    return {
      serial: this.serial,
      running: active.filter((j) => j.running && !j.answer).length,
      kept: active.some((j) => !!latest(j)),
      items: active.map((j) => {
        const r = latest(j)
        return {
          id: j.id,
          site: label(j),
          text: (!j.running && r?.run?.req.instruction) || j.input.text,
          provider: j.input.choice.provider,
          status: j.running && j.owner?.busy ? this.turnStatus(j) : j.status,
          error: j.error,
          running: j.running,
          changing: !!j.changing,
          preview: !!r,
          previous: j.versions.length > 1,
          deployable: deployable(r),
          destination: r?.repo || r?.owner.profile.repository.localPath,
          url: !!r?.url,
          visual: !!r?.visual,
          reviewed: !!r?.rendered,
        }
      }),
    }
  }
  private turnStatus(j: Job) {
    const run = j.owner?.latest
    if (run?.state === 'preparing') return 'Connecting to the editor…'
    if (run?.state === 'cancelling') return 'Stopping…'
    if (run?.state === 'reconciling') return 'Refreshing preview…'
    if (run?.previewAt) return 'Preview updated · Still working…'
    return j.status
  }
  private serially(key: string, fn: () => Promise<void>) {
    const prior = this.tails.get(key) ?? Promise.resolve()
    const task = prior.then(fn)
    const tail = task
      .catch(() => {})
      .finally(() => {
        if (this.tails.get(key) === tail) this.tails.delete(key)
      })
    this.tails.set(key, tail)
    return task
  }
  private withOwner(owner: Coordinator, fn: () => Promise<void>) {
    return this.serially('workspace:' + owner.session.workspaceId, fn)
  }
  private status(j: Job, message: string) {
    j.status = message
    this.h.changed()
  }
  private async choose(j: Job, match: Match) {
    const wait = Promise.withResolvers<ProjectPick>()
    j.suggestion = match
    j.answer = wait.resolve
    const signal = j.controller.signal
    const abort = () => wait.reject(Error('CANCELLED'))
    signal.throwIfAborted()
    signal.addEventListener('abort', abort, { once: true })
    const expiry = setTimeout(() => wait.reject(Error('SELECTION_EXPIRED')), 120000)
    this.status(j, 'Choose a project')
    try {
      return await wait.promise
    } finally {
      signal.removeEventListener('abort', abort)
      clearTimeout(expiry)
      j.answer = undefined
      j.suggestion = undefined
      this.h.changed()
    }
  }
  enqueue(input: Request) {
    const retry = input.retry && this.jobs.find((j) => latest(j) === input.retry)
    if (this.closing || (input.retry && (!retry || retry.running || retry.changing || retry.invalid)))
      throw Error('STALE_SOURCE')
    const j: Job = retry ?? {
      id: randomUUID(),
      domain: domain(input),
      input,
      controller: new AbortController(),
      status: 'Queued',
      running: true,
      versions: [],
    }
    if (!retry) this.jobs.push(j)
    j.controller = new AbortController()
    j.input = input
    j.error = undefined
    j.running = true
    j.status = 'Queued'
    this.serial++
    if (input.draft?.token && input.draft.capture.target.browser)
      j.visible = this.h.native.visible(input.draft.token)
    this.h.changed()
    void this.serially('site:' + j.domain, async () => {
      try {
        const signal = j.controller.signal
        signal.throwIfAborted()
        this.status(j, 'Finding project…')
        const existing = this.jobs.findLast(
          (other) => other !== j && !other.invalid && other.domain === j.domain && latest(other),
        )
        const known =
          input.retry?.owner ??
          (input.draft && !input.manual
            ? (this.h.views.owner(input.draft.capture.target.url) ?? existing?.owner)
            : undefined)
        const dest = known ? { owner: known } : await this.h.resolve(j, (m) => this.choose(j, m), false)
        let mismatch = false
        const run = (d: Destination) =>
          this.withOwner(d.owner, async () => {
            if (signal.aborted) {
              d.dispose?.()
              return
            }
            const id = d.owner.session.workspaceId
            let lane = this.lanes.get(id)
            if (!lane) {
              lane = { owner: d.owner, link: d.link, dispose: d.dispose, turns: [], threads: new Map() }
              this.lanes.set(id, lane)
            }
            j.owner = lane.owner
            mismatch = await this.turn(lane, j)
          })
        await run(dest)
        if (mismatch && input.draft && !signal.aborted) {
          this.h.mismatch(dest.owner, input.draft)
          j.owner = undefined
          await this.release(dest.owner)
          await run(await this.h.resolve(j, (m) => this.choose(j, m), true))
        }
      } catch (e) {
        if (!j.controller.signal.aborted) j.error = safeError(e)
      } finally {
        j.running = false
        j.visible = undefined
        if (j.controller.signal.aborted && !latest(j)) this.remove(j)
        if (latest(j)) j.status = latest(j)?.visual ? 'Preview only' : 'Preview ready'
        if (j.owner) await this.release(j.owner)
        this.h.changed()
      }
    })
  }
  private async turn(lane: Lane, j: Job) {
    const { owner } = lane
    const { choice, draft, managed, retry, text } = j.input
    const signal = j.controller.signal
    if (this.jobs.some((other) => other.invalid && other.owner === owner && latest(other)))
      throw Error('EDIT_OVERLAP')
    const key = JSON.stringify([j.domain, choice.provider, choice.model, choice.effort, choice.tier])
    let thread = lane.threads.get(key)
    if (!thread) {
      thread = { selection: new EditSelection(), adapter: this.h.writer(owner, choice) }
      lane.threads.set(key, thread)
    }
    owner.selection = thread.selection
    owner.selection.nextEdit()
    owner.adapter = thread.adapter
    owner.profile.agent.model = choice.model
    this.status(j, lane.dispose ? 'Creating preview…' : 'Preparing edit…')
    if (managed) await this.h.views.connect(owner)
    const b = owner.cap.b
    const next: Review = retry
      ? {
          ...retry,
          seen: false,
          rect: undefined,
          overlay: undefined,
          projection: retry.projection && { ...retry.projection },
        }
      : managed
        ? { owner, url: b.preview.local?.url ?? (!b.preview.reference ? b.page.url() : undefined) }
        : lane.dispose
          ? {
              owner,
              draft,
              visual: draft.bytes,
              visualFile: lane.turns.length ? 'preview-' + j.id + '.html' : 'index.html',
            }
          : await this.h.views.prepare(owner, draft)
    if (!retry && !lane.dispose) next.repo = await repoName(b.w.root)
    next.link ??= lane.link
    signal.throwIfAborted()
    const store = owner.cap.store
    store.clear()
    if (managed) {
      const evidence = await managed.evidence
      managed.evidence = Promise.resolve({})
      signal.throwIfAborted()
      store.put(managed.ctx.capture.image.attachmentId, managed.bytes)
      await owner.submitCaptured(managed.ctx, managed.resolution, text, {
        ...evidence,
        intent: retry ? 'retry' : 'new selection',
      })
    } else {
      const { width, height } = draft.capture.screenRegion
      const visible = await j.visible
      signal.throwIfAborted()
      store.put(draft.capture.image.attachmentId, draft.bytes)
      const page: PageEvidence = {
        intent: retry ? 'retry' : 'new selection',
        visual: lane.dispose ? { width, height, file: next.visualFile } : undefined,
        overview: next.fallbackPage,
        ...next.projection?.page,
        entry: next.entry,
        handler: next.handler,
        visible,
      }
      // Compare the combined rendering against the unchanged browser, even
      // when the selected pixels already include another local change.
      if (next.projection)
        for (const other of this.jobs) {
          if (other === j || other.invalid || other.owner !== owner || route(other) !== route(j))
            continue
          const previous = latest(other)?.projection
          const same = !!draft.viewportID && draft.viewportID === other.input.draft?.viewportID
          if (previous && composeProjection(next.projection, previous, same)) break
        }
      next.fallbackPage = undefined
      if (next.projection) next.projection.page = undefined
      await owner.submitReference(draft.capture, text, page)
    }
    const r = owner.latest!
    next.run = r
    const stop = () => void owner.cancel(r.req.changeRequestId).catch(() => {})
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    this.status(j, 'Editing ' + owner.profile.name + '…')
    try {
      await owner.done
    } finally {
      signal.removeEventListener('abort', stop)
      store.clear()
    }
    if (signal.aborted || r.issue || r.state !== 'ready-to-review' || !r.diff) {
      if (r.agentPaths?.length) {
        restoreDraft(owner.snapshots, r)
        owner.db.discarded(r)
        if (managed) await refreshDraft(owner.cap, r.context).catch(() => {})
      }
      if (signal.aborted) return false
      if (!retry && draft && !lane.dispose && !r.diff && wrongProject(r.agentMessage)) return true
      throw Error(r.issue || 'NO_SOURCE_CHANGE')
    }
    lane.turns.push(r)
    j.versions.push(next)
    j.input.retry = undefined
    this.status(j, 'Rendering preview…')
    await this.present(j, next, true)
    if (!j.invalid && next.rendered && next.link && draft) {
      await this.h.saved(next).catch(() => {})
      next.link = lane.link = undefined
    }
    return false
  }
  private async present(j: Job, r: Review, show: boolean) {
    const valid = () => !this.closing && !j.invalid && latest(j) === r
    if (!valid()) return
    r.rendered = false
    try {
      await this.h.views.present(r, this.h.native, valid, () => show && this.h.mayShow())
      if (!valid()) return
      if (r.rect) {
        r.seen = true
        j.error = undefined
      }
      if (r.rect && show && this.h.mayShow()) this.h.focus(r)
      else if (!r.rendered) j.error = r.url ? 'PREVIEW_MOVED' : 'PREVIEW_UNAVAILABLE'
      else if (!r.rect && show && this.h.mayShow() && r.draft) j.error = 'PREVIEW_HIDDEN'
    } catch {
      if (valid()) j.error = 'PREVIEW_UNAVAILABLE'
    }
  }
  private remove(j: Job) {
    if (!this.jobs.includes(j)) return
    this.jobs = this.jobs.filter((other) => other !== j)
    if (token(j)) this.h.native.release(token(j)!)
    this.h.changed()
  }
  private async release(owner: Coordinator) {
    const id = owner.session.workspaceId
    const lane = this.lanes.get(id)
    if (
      !lane ||
      lane.owner !== owner ||
      lane.turns.length ||
      this.jobs.some((j) => j.owner === owner && j.running)
    )
      return
    this.lanes.delete(id)
    await Promise.all([...lane.threads.values()].map((t) => t.selection.close().catch(() => {})))
    await this.h.views.release(owner).catch(() => {})
    lane.dispose?.()
  }
  stop(j: Job) {
    j.controller.abort()
    if (j.running && !j.owner && !latest(j)) this.remove(j)
    else if (j.running) this.status(j, 'Stopping…')
    else if (!latest(j)) this.remove(j)
  }
  invalidate(id?: string, managed = false) {
    for (const j of this.jobs) {
      if (j.invalid || (managed ? !j.input.managed : id && token(j) !== id)) continue
      j.invalid = true
      this.stop(j)
      const r = latest(j)
      if (r) {
        this.h.blur(r)
        void this.change(j, 'discard')
      }
    }
    this.h.changed()
  }
  async inspect(j: Job) {
    const r = latest(j)
    if (!r || j.running || j.changing || j.invalid) return
    await this.withOwner(r.owner, async () => {
      j.error = undefined
      await this.present(j, r, true)
      this.h.changed()
    })
  }
  async change(j: Job, action: 'discard' | 'deploy' | 'previous') {
    if (j.changing || (j.running && !j.invalid)) return
    const prior = latest(j)
    if (!prior) {
      this.stop(j)
      return
    }
    const owner = prior.owner
    if (action === 'deploy' && !deployable(prior)) return
    j.changing = action
    this.h.changed()
    try {
      await this.withOwner(owner, async () => {
        const lane = this.lanes.get(owner.session.workspaceId)
        if (!lane || latest(j) !== prior || (action === 'previous' && j.versions.length < 2)) return
        const publishing = action === 'deploy'
        const expired = this.jobs.filter(
          (other) => other !== j && other.invalid && other.owner === owner && latest(other),
        )
        if (publishing && expired.length) throw Error('EDIT_OVERLAP')
        const selected = action === 'previous' ? [prior] : j.versions
        const chosen = new Set(
          [...selected, ...expired.flatMap((other) => other.versions)].map((v) => v.run!.checkpoint!),
        )
        const files = owner.snapshots
        const plan = planEdits(
          files,
          lane.turns.map((t) => t.checkpoint!),
          chosen,
          publishing,
        )
        const updates = new Map<Run, Partial<Run>>()
        for (const run of lane.turns) {
          const cp = run.checkpoint!
          const next = plan.remaining.get(cp)
          if (next)
            updates.set(run, {
              checkpoint: { ...cp, ...next },
              agentPaths: changes(next.before, next.after),
              diff: files.diff(next.before, next.after),
            })
          else updates.set(run, publishing ? { state: 'accepted', deployed: true } : { state: 'undone' })
        }
        if (publishing) {
          const draft = {
            w: owner.cap.b.w,
            before: plan.base,
            after: plan.selected,
            snapshot: () => files.take(),
            projection: { current: plan.live, snapshots: files },
          }
          const repo = await repoName(draft.w.root)
          const valid = () => !this.closing && !j.invalid && latest(j) === prior
          if (!valid() || repo !== prior.repo) throw Error('DEPLOY_CONFLICT')
          const sent = repo
            ? await deploy(draft, async (actual) => actual === repo && valid())
            : applyLocal(draft, owner.profile.repository.localPath, files.dir)
          if (!sent) return
        } else files.restore(plan.result, plan.live)
        owner.db.settleEdits(updates)
        lane.turns = lane.turns.filter((r) => !chosen.has(r.checkpoint!))
        for (const other of expired) {
          other.versions = []
          this.remove(other)
        }
        // A prior version shares the same native target. Remove the old
        // outline before repainting so its dismissal cannot close the new one.
        if (action === 'previous' && prior.draft?.token) this.h.native.keep(prior.draft.token)
        this.h.blur(prior)
        j.versions.splice(j.versions.length - selected.length)
        j.error = undefined
        if (!latest(j)) this.remove(j)
        if (!publishing && owner.cap.b.page)
          await refreshDraft(owner.cap, prior.run?.context).catch(() => {})
        if (!this.closing) {
          const remaining = this.jobs.filter(
            (other) => other.owner === owner && !other.invalid && latest(other),
          )
          for (const other of remaining) {
            const r = latest(other)!
            await this.present(other, r, other === j)
          }
          if (publishing) this.h.notify('DEPLOY_SENT')
        }
      })
    } catch (e) {
      j.error = safeError(e)
      if (j.invalid) this.h.notify(j.error)
      else if (prior.draft?.token) this.h.native.keep(prior.draft.token)
      this.h.blur(prior)
    } finally {
      j.changing = undefined
      if (j.invalid && latest(j) && action !== 'discard') void this.change(j, 'discard')
      await this.release(owner)
      this.h.changed()
    }
  }
  async close() {
    this.closing = true
    for (const j of this.jobs) j.controller.abort()
    while (this.tails.size) await Promise.all([...this.tails.values()])
    for (const lane of this.lanes.values()) {
      for (const r of lane.turns.toReversed()) {
        try {
          restoreDraft(lane.owner.snapshots, r)
          lane.owner.db.discarded(r)
        } catch {
          break
        }
      }
      lane.turns = []
      await this.release(lane.owner)
    }
  }
}
