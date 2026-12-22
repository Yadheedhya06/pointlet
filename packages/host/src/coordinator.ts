import type { PageEvidence } from '../../browser/src/pageContext'
import { EditSelection, restoreDraft } from './editSelection'
import { fingerprint } from '../../workspaces/src/workspaceService'
import type {
  ReferenceCapture,
  AppSession,
  ChangeRequest,
  ChangeRequestId,
  ContextEnvelope,
  EditCoordinator,
  ProviderAdapter,
  ProjectConfig,
  ValidationCheck,
  ValidationReport,
  ResolutionResult,
  Checkpoint,
} from '../../contracts/src'
import { digest, id, now } from '../../contracts/src/schemas'
import { join } from 'node:path'
import type { Capture } from '../../context/src/captureService'
import type { Run, Store } from '../../storage/src/eventStore'
import { Snapshots, changes } from '../../workspaces/src/checkpoints'
import { read } from '../../workspaces/src/pathPolicy'
import { Resolver } from '../../source/src/resolver'
import { directAgent, workspaceRequest, refreshDraft } from './directAgent'
import { Mock } from '../../agents/src/mockAdapter'
import { options, scope, propose, presentation } from '../../source/src/scopePolicy'
import { gridPlan } from '../../source/src/sectionGrid'
import { copyEdit } from '../../source/src/copyEdit'
import type { Entry } from '../../instrumentation/src/sourceManifest'
import type { CopyPlan, CopyWitness } from '../../bridge/src/copyWitness'
type Pending = { req: ChangeRequest; direct: true } | Prepared
type Prepared = { req: ChangeRequest; entry: Entry; copy?: { plan: CopyPlan; witness: CopyWitness } }
import { Guidance } from '../../skills/src/router'
export type Checks = {
  baseline: (r: Run) => Promise<ValidationCheck[]>
  verify: (r: Run, undo: boolean) => Promise<ValidationReport>
}
export class Coordinator implements EditCoordinator {
  readonly snapshots: Snapshots
  readonly guidance = new Guidance()
  readonly resolver: Resolver
  ctx?: ContextEnvelope
  resolution?: ResolutionResult
  latest?: Run
  done: Promise<void> = Promise.resolve()
  busy = false
  private stopped = false
  selection?: EditSelection
  startSelection() {
    if (this.busy || this.selection) throw Error('WORKSPACE_BUSY')
    this.selection = new EditSelection()
  }
  async endSelection(deployed = false) {
    if (this.busy) throw Error('WORKSPACE_BUSY')
    const selection = this.selection
    if (!selection) return
    await selection.close()
    const r = selection.last
    if (r && deployed) this.db.keep(r, true)
    else if (r && r.state !== 'undone' && r.agentPaths?.length) {
      restoreDraft(this.snapshots, r)
      this.db.discarded(r)
      await refreshDraft(this.cap, r.context).catch(() => {})
    }
    this.selection = undefined
    this.cap.store.clear()
    this.ctx = undefined
    this.expected = undefined
    this.resolution = undefined
  }
  private expected?: Pending
  private generation = 0
  constructor(
    readonly db: Store,
    readonly session: AppSession,
    readonly cap: Capture,
    readonly profile: ProjectConfig,
    public adapter: ProviderAdapter,
    home: string,
    readonly checks: Checks,
    readonly publish: () => void = () => {},
  ) {
    this.snapshots = new Snapshots(
      cap.b.w.root,
      join(home, 'checkpoints'),
      cap.b.w.appRoot,
      adapter.writesWorkspace,
    )
    this.resolver = new Resolver(cap.b.w, profile.frontend.framework === 'custom')
    this.latest = db.latest(session.sessionId)
    const r = this.latest
    if (r?.interrupted) {
      const cp = r.checkpoint,
        intent = r.intent ?? r.owned
      if (cp) {
        const after = this.snapshots.take()
        const current = after.find((x) => x.path === intent?.path)
        // An interrupted agent may have been writing when the host quit.
        // Only an already recorded post-turn snapshot proves which bytes we can undo.
        if (r.req.scope.mode === 'workspace' && r.agentPaths) {
          if (changes(cp.after, after).some((p) => r.agentPaths!.includes(p))) r.agentPaths = []
        }
        r.owned =
          intent && current?.digest === intent.hash && current.mode === intent.mode ? intent : undefined
        r.checkpoint = { ...cp, after, status: 'complete' }
        r.diff = this.snapshots.diff(cp.before, after)
      }
      db.reconcile(r)
    }
  }
  async stage(ctx: ContextEnvelope) {
    if (this.busy) throw Error('WORKSPACE_BUSY')
    const generation = ++this.generation
    this.expected = undefined
    this.ctx = undefined
    this.resolution = undefined
    let resolution: ResolutionResult
    try {
      if (this.cap.b.preview.reference) {
        resolution = {
          contextId: ctx.contextId,
          confidence: 'unresolved',
          selectedCandidateId: null,
          candidates: [],
          reasons: ['Website reference. The agent will locate the source in the connected folder.'],
          requiredAction: 'continue',
        }
      } else resolution = await this.resolver.resolve(ctx)
    } catch (e) {
      if (!this.adapter.writesWorkspace || ['WORKSPACE_MISMATCH', 'STALE_SOURCE'].includes(safeError(e)))
        throw e
      resolution = {
        contextId: ctx.contextId,
        confidence: 'unresolved',
        selectedCandidateId: null,
        candidates: [],
        reasons: ['The agent can locate the source from the selection.'],
        requiredAction: 'continue',
      }
    }
    if (generation !== this.generation) throw Error('STALE_SOURCE')
    const selector = this.resolver.target?.scopedSelector
    const mismatch =
      !this.adapter.writesWorkspace && selector && !(await this.cap.b.matchesTarget(selector))
    if (generation !== this.generation) throw Error('STALE_SOURCE')
    this.resolution = resolution
    if (mismatch) {
      this.resolver.target = undefined
      this.resolution = {
        ...this.resolution,
        confidence: 'ambiguous',
        selectedCandidateId: null,
        requiredAction: 'recapture',
        reasons: ['The live layout differs from the built page. Select again.'],
      }
    }
    this.ctx = ctx
    return this.resolution
  }
  async request(instruction: string) {
    if (this.busy) throw Error('WORKSPACE_BUSY')
    const generation = ++this.generation
    this.expected = undefined
    if (!instruction.trim() || (!this.adapter.writesWorkspace && instruction.length > 1800))
      throw Error('SCOPE_EXPANSION_REQUIRED')
    const ctx = this.ctx
    if (this.adapter.writesWorkspace) {
      if (!ctx || !this.resolution || ctx.selection.workspaceId !== this.session.workspaceId)
        throw Error('WORKSPACE_MISMATCH')
      const req = workspaceRequest(this.session, ctx, this.resolution, instruction, this.profile)
      this.expected = { req: structuredClone(req), direct: true }
      return req
    }
    let r = this.resolution,
      e = this.resolver.target
    if (!ctx || !r || !e || ctx.selection.workspaceId !== this.session.workspaceId)
      throw Error('SOURCE_AMBIGUOUS')
    const edit = copyEdit(instruction)
    let copy: Prepared['copy']
    if (edit) {
      const literal = this.resolver.copy
      const target = r.candidates.find((c) => c.ownerRole === 'definition')
      if (
        !literal?.copy ||
        !target ||
        target.targets[0]?.path !== literal.span.path ||
        !literal.scopedSelector ||
        !(await this.cap.b.matchesTarget(literal.scopedSelector))
      )
        throw Error('COPY_SELECTION_REQUIRED')
      const plan = { copy: literal.copy, replacement: edit.replacement, bounds: ctx.selection.bounds }
      const witness = await this.cap.b.handle.evaluate((bridge, p) => bridge.projectCopy(p), plan)
      if (!witness) throw Error('COPY_SELECTION_REQUIRED')
      copy = { plan, witness }
      e = literal
      r = {
        ...r,
        selectedCandidateId: target.id,
        reasons: ['Verified literal text in one authored template.'],
      }
    }
    const grid = !edit && gridPlan(e, instruction, ctx.selection.viewport.widthCss)
    if (grid && !(await this.cap.b.matchesTarget(e.scopedSelector!, e.grid)))
      throw Error('GRID_SELECTION_REQUIRED')
    const req: ChangeRequest = {
      schemaVersion: 1,
      sessionId: this.session.sessionId,
      changeRequestId: id(),
      projectId: this.session.projectId,
      workspaceId: this.session.workspaceId,
      commandId: id(),
      contextId: ctx.contextId,
      submittedAt: now(),
      instruction,
      resolution: r,
      scope: scope(this.profile, r, e, instruction),
      expectedFence: ctx.selection.fence,
      skills: await this.guidance.select(instruction),
    }
    if (generation !== this.generation || this.busy || this.ctx !== ctx) throw Error('STALE_SOURCE')
    this.expected = structuredClone({ req, entry: e, copy })
    return req
  }
  // The composer already verified this document and captured its images
  // before enqueue. An earlier turn may have refreshed our preview since then.
  async submitCaptured(
    ctx: ContextEnvelope,
    resolution: ResolutionResult,
    instruction: string,
    page: PageEvidence,
  ) {
    if (this.busy || !this.adapter.writesWorkspace || !instruction.trim()) throw Error('WORKSPACE_BUSY')
    if (
      ctx.selection.workspaceId !== this.session.workspaceId ||
      resolution.contextId !== ctx.contextId ||
      digest(this.cap.store.local(ctx.capture.image.attachmentId)) !== ctx.capture.image.contentDigest
    )
      throw Error('WORKSPACE_MISMATCH')
    const req = workspaceRequest(this.session, ctx, resolution, instruction, this.profile)
    req.expectedFence = fingerprint(this.cap.b.w)
    this.ctx = ctx
    this.resolution = resolution
    return this.dispatch({ req, direct: true }, undefined, page)
  }
  async submitReference(ref: ReferenceCapture, instruction: string, page?: PageEvidence) {
    if (this.busy || !this.adapter.writesWorkspace || !instruction.trim()) throw Error('WORKSPACE_BUSY')
    const w = this.cap.b.w
    if (
      w.workspaceId !== this.session.workspaceId ||
      digest(this.cap.store.local(ref.image.attachmentId)) !== ref.image.contentDigest
    )
      throw Error('WORKSPACE_MISMATCH')
    const contextId = id<ContextEnvelope['contextId']>()
    const resolution: ResolutionResult = {
      contextId,
      confidence: 'unresolved',
      candidates: [],
      selectedCandidateId: null,
      reasons: ['Screen selection. Source to be located by the agent.'],
      requiredAction: 'continue',
    }
    const req = workspaceRequest(
      this.session,
      { contextId, selection: { fence: fingerprint(w) } },
      resolution,
      instruction,
      this.profile,
    )
    this.ctx = undefined
    this.resolution = resolution
    this.expected = undefined
    return this.dispatch({ req, direct: true }, ref, page)
  }
  async submit(req: ChangeRequest) {
    const old = this.db.duplicate(req)
    if (old) return old.receipt
    if (this.busy) throw Error('WORKSPACE_BUSY')
    const prepared = this.expected
    if (!this.ctx || !prepared || JSON.stringify(req) !== JSON.stringify(prepared.req))
      throw Error('STALE_SOURCE')
    this.expected = undefined
    return this.dispatch(prepared)
  }
  private async dispatch(prepared: Pending, ref?: ReferenceCapture, page?: PageEvidence) {
    this.busy = true
    this.stopped = false
    try {
      if (!ref && !page) {
        if ('direct' in prepared) await this.cap.b.check(this.ctx!.selection, false)
        else await this.cap.extract(this.ctx!.selection, this.ctx!.capture)
      }
      const { run, receipt } = this.db.accept(prepared.req, this.ctx, ref)
      this.latest = run
      this.publish()
      const work =
        'direct' in prepared
          ? directAgent(run, {
              selection: this.selection,
              page,
              adapter: this.adapter,
              snapshots: this.snapshots,
              cap: this.cap,
              profile: this.profile,
              guidance: { ...this.guidance.custom },
              stopped: () => this.stopped,
              save: (state, patch, release) => this.save(run, state, patch, release),
            })
          : this.execute(run, prepared)
      this.done = work.finally(() => {
        this.busy = false
        this.publish()
      })
      return receipt
    } catch (e) {
      this.busy = false
      throw e
    }
  }
  private save(r: Run, state: Run['state'], patch: Partial<Run> = {}, release = false) {
    this.db.record(r, state, patch, release)
    this.publish()
  }
  private async execute(run: Run, prepared: Prepared) {
    const req = run.req,
      ctx = run.context!,
      entry = prepared.entry,
      p = entry.span.path
    const w = this.cap.b.w
    let checkpoint: Checkpoint | undefined, expectedHash: string | undefined, issue: string | undefined
    const timeout = setTimeout(() => void this.cancel(req.changeRequestId), 150000)
    try {
      const grid = prepared.copy
        ? undefined
        : gridPlan(entry, req.instruction, ctx.selection.viewport.widthCss)
      const checkCopy = async () => {
        if (!prepared.copy) return
        const witness = await this.cap.b.handle.evaluate(
          (bridge, p) => bridge.projectCopy(p),
          prepared.copy.plan,
        )
        if (JSON.stringify(witness) !== JSON.stringify(prepared.copy.witness))
          throw Error('CAPTURE_UNSTABLE')
      }
      if (
        entry.scopedSelector &&
        !(await this.cap.b.matchesTarget(entry.scopedSelector, grid && entry.grid))
      )
        throw Error('STALE_SOURCE')
      const before = this.snapshots.take()
      checkpoint = {
        checkpointId: id(),
        changeRequestId: req.changeRequestId,
        workspaceId: w.workspaceId,
        beforeFence: req.expectedFence,
        afterFence: null,
        before,
        after: [],
        status: 'captured',
      }
      this.save(run, 'preparing', { checkpoint, copyWitness: prepared.copy?.witness })
      const baseline = await this.checks.baseline(run)
      this.save(run, 'preparing', { baseline })
      if (baseline.some((x) => x.status === 'blocked') || this.stopped) throw Error('VALIDATION_FAILED')
      await this.cap.b.check(ctx.selection)
      const ready = await this.adapter.discover()
      if (this.stopped) throw Error('CANCELLED')
      if (ready.localUseEligibility !== 'eligible' || ready.capabilities.imageInput === 'none')
        throw Error(ready.detailCode ?? 'PROVIDER_NOT_READY')
      const binding = await this.adapter.openSession({
        workspaceRoot: w.root,
        sessionId: req.sessionId,
        binding: null,
        modelId: this.profile.agent.model,
        instructionPacket: this.guidance.compile(req.skills[0]),
        executionPolicy: {
          approvedWritableRoots: [],
          network: 'disabled',
          approvalMode: 'documented-policy',
        },
      })
      this.save(run, 'preparing', { binding })
      await this.cap.extract(ctx.selection, ctx.capture)
      await checkCopy()
      if (this.stopped) throw Error('CANCELLED')
      this.cap.store.grant(ctx.capture.image.attachmentId, req.changeRequestId)
      this.save(run, 'running', { binding, effect: 'claimed' })
      const nearby = ctx.dom
        .filter((x) => x.tag === ctx.dom[0].tag)
        .map((x) => ({
          name: x.accessibleName,
          classes: x.classes,
          padding: ctx.styles.find((y) => y.nodeHandle === x.handle && y.property === 'padding-top')
            ?.computedValue,
        }))
      const contextPacket = JSON.stringify({
        trust: ctx.trust,
        scope: prepared.copy
          ? 'Only the selected text element. Use the permitted text operation with value "selected". No CSS or raw code.'
          : grid
            ? 'Only this section. If the requested layout matches the permitted operation return property "sectionGrid" and its exact permitted value.'
            : entry.scopedSelector
              ? 'Only one CSS property on the selected element. Return the property name exactly as listed, and the requested value, including units.'
              : entry.cssProperty
                ? 'Only the selected existing CSS declaration'
                : 'Only the selected JSX use',
        target: entry.tag,
        span: entry.span,
        current: presentation(entry),
        permitted: options(entry, req.instruction),
        node: ctx.dom[0],
        layout: grid
          ? ctx.dom.slice(1, 4).map((node) => ({
              tag: node.tag,
              bounds: node.bounds,
              css: ctx.styles
                .filter(
                  (s) =>
                    s.nodeHandle === node.handle &&
                    s.provenance === 'computed' &&
                    ['gap', 'display', 'grid-template-columns'].includes(s.property),
                )
                .map((s) => [s.property, s.computedValue]),
            }))
          : undefined,
        nearby,
        styles: ctx.styles.slice(0, 26),
        owners: ctx.owners,
        evidence: ctx.sourceEvidence.slice(0, 6),
      })
      let proposal = '',
        complete = false
      for await (const event of this.adapter.runTurn({
        attemptId: run.attempt,
        changeRequestId: req.changeRequestId,
        instruction: req.instruction,
        designPreference: req.skills[1] ? this.guidance.preference(req.skills[1]) : undefined,
        images: [ctx.capture.image],
        binding,
        contextPacket,
      })) {
        if (event.attemptId !== run.attempt || complete) continue
        if (event.type === 'started') this.save(run, run.state, { turn: event.providerTurnId })
        if (event.type === 'usage')
          this.save(run, run.state, {
            usage: { inputTokens: event.inputTokens, outputTokens: event.outputTokens },
          })
        if (event.type === 'text') {
          if (proposal.length + event.text.length > 2048) throw Error('INVALID_PROPOSAL')
          proposal += event.text
        }
        if (event.type === 'completed') complete = true
        if (event.type === 'failed') throw Error(event.error.code)
        if (event.type === 'approval-required') throw Error('PROVIDER_APPROVAL_REQUIRED')
        if (event.type === 'cancelled') {
          this.stopped = true
          break
        }
      }
      if (!complete || this.stopped) throw Error('PROVIDER_OUTCOME_UNKNOWN')
      this.save(run, 'reconciling', { providerDone: true, effect: 'confirmed' })
      await this.cap.extract(ctx.selection, ctx.capture)
      if (this.stopped) throw Error('CANCELLED')
      if (
        entry.scopedSelector &&
        !(await this.cap.b.matchesTarget(entry.scopedSelector, grid && entry.grid))
      )
        throw Error('STALE_SOURCE')
      await checkCopy()
      if (this.stopped) throw Error('CANCELLED')
      const data = propose(entry, proposal, read(w.root, p).toString(), req.instruction)
      expectedHash = digest(data)
      const intent = { path: p, mode: before.find((x) => x.path === p)!.mode!, hash: expectedHash }
      this.save(run, 'reconciling', { checkpoint, intent })
      this.snapshots.write(p, Buffer.from(data), intent.mode, entry.span.fileDigest)
      this.save(run, 'reconciling', { owned: intent })
    } catch (e) {
      issue = safeError(e)
      if (run.effect === 'claimed' && issue === 'PROVIDER_DISCONNECTED')
        issue = 'PROVIDER_OUTCOME_UNKNOWN'
    } finally {
      clearTimeout(timeout)
      this.cap.store.revoke(ctx.capture.image.attachmentId, req.changeRequestId)
      if (run.binding) await this.adapter.closeSession(run.binding).catch(() => {})
    }
    try {
      if (!checkpoint) throw Error(issue ?? 'STORAGE_FAILURE')
      const after = this.snapshots.take()
      const paths = changes(checkpoint.before, after)
      checkpoint = { ...checkpoint, after, status: 'complete' }
      const diff = this.snapshots.diff(checkpoint.before, after)
      if (
        paths.length &&
        !(
          paths.length === 1 &&
          paths[0] === p &&
          expectedHash === after.find((x) => x.path === p)?.digest
        )
      )
        issue = 'SCOPE_EXPANSION_REQUIRED'
      if (!paths.length && !issue) issue = 'NO_SOURCE_CHANGE'
      const owned = (this.adapter instanceof Mock && this.adapter.simulatedWrite) || run.owned
      this.save(run, 'reconciling', {
        checkpoint,
        diff,
        owned,
        effect: run.providerDone
          ? 'confirmed'
          : issue === 'PROVIDER_OUTCOME_UNKNOWN'
            ? 'outcome-unknown'
            : 'failed',
      })
      if (issue || this.stopped) {
        this.save(
          run,
          this.stopped
            ? 'cancelled'
            : issue === 'PROVIDER_OUTCOME_UNKNOWN'
              ? 'recovery-required'
              : 'failed',
          {
            issue: this.stopped ? (paths.length ? 'CANCELLED_WITH_PARTIAL_CHANGE' : 'CANCELLED') : issue,
          },
          true,
        )
        return
      }
      this.save(run, 'validating')
      const validation = await this.checks.verify(run, false)
      if (changes(after, this.snapshots.take()).length) throw Error('STALE_SOURCE')
      const success = validation.decision === 'ready-to-review' && !this.stopped
      this.save(
        run,
        success ? 'ready-to-review' : this.stopped ? 'cancelled' : 'failed',
        { validation, issue: success ? undefined : 'VALIDATION_FAILED' },
        true,
      )
    } catch (e) {
      this.save(run, 'recovery-required', { issue: safeError(e) }, true)
    }
  }
  async cancel(key: ChangeRequestId) {
    const r = this.latest
    if (!this.busy || r?.req.changeRequestId !== key || r.state === 'undoing') return
    this.stopped = true
    this.save(r, 'cancelling')
    if (r.binding) await this.adapter.interrupt(r.binding, r.attempt)
  }
  async keep(key: ChangeRequestId) {
    const r = this.latest
    if (
      this.busy ||
      !r ||
      r.req.changeRequestId !== key ||
      !r.checkpoint ||
      (!r.agentPaths && changes(r.checkpoint.after, this.snapshots.take()).length)
    )
      throw Error('STALE_SOURCE')
    this.db.keep(r)
    this.publish()
  }
  async undo(key: ChangeRequestId) {
    const r = this.latest,
      cp = r?.checkpoint
    if (
      this.busy ||
      !r ||
      r.req.changeRequestId !== key ||
      !cp ||
      !r.diff ||
      (!r.owned && !r.agentPaths?.length) ||
      cp.status !== 'complete' ||
      r.deployed ||
      r.state === 'undone'
    )
      throw Error('UNDO_CONFLICT')
    this.busy = true
    try {
      this.save(r, 'undoing')
      if (r.agentPaths?.length) {
        const paths = new Set(r.agentPaths)
        this.snapshots.restore(
          cp.before.filter((x) => paths.has(x.path)),
          cp.after.filter((x) => paths.has(x.path)),
        )
        let issue: string | undefined
        try {
          await refreshDraft(this.cap, r.context!)
        } catch {
          issue = 'REFRESH_FAILED'
        }
        this.save(r, 'undone', { issue }, true)
        this.ctx = undefined
        return {
          checks: [],
          decision: issue ? ('needs-review' as const) : ('ready-to-review' as const),
          repairAttemptsUsed: 0,
          changeRequestId: key,
        }
      }
      const owned = r.owned!
      const post = cp.after.find((x) => x.path === owned.path)
      if (post?.digest !== owned.hash || post.mode !== owned.mode) throw Error('UNDO_CONFLICT')
      this.snapshots.restore(
        cp.before.filter((x) => x.path === owned.path),
        [post],
      )
      let validation: ValidationReport
      try {
        validation = await this.checks.verify(r, true)
      } catch {
        validation = {
          changeRequestId: key,
          decision: 'needs-review',
          checks: [],
          repairAttemptsUsed: 0,
        }
      }
      this.save(
        r,
        'undone',
        {
          undoValidation: validation,
          issue:
            validation.decision === 'ready-to-review'
              ? undefined
              : 'Source restored. Preview check incomplete.',
        },
        true,
      )
      this.ctx = undefined
      return validation
    } catch (e) {
      if (r.state === 'undoing') this.save(r, 'recovery-required', { issue: safeError(e) }, true)
      throw e
    } finally {
      this.busy = false
      this.publish()
    }
  }
}
export function safeError(e: unknown) {
  const s = e instanceof Error ? e.message : ''
  return /^[A-Z][A-Z_]{2,55}$/.test(s) ? s : 'CHECK_FAILED'
}
