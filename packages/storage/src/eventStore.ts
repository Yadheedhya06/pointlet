import { DatabaseSync } from 'node:sqlite'
import type {
  AppEvent,
  AppSession,
  AttemptId,
  ChangeRequest,
  ChangeState,
  Checkpoint,
  CommandReceipt,
  ContextEnvelope,
  ReferenceCapture,
  ProjectId,
  SessionId,
  SessionService,
  ValidationReport,
  WorkspaceId,
  ProviderBinding,
  ChangeRequestId,
} from '../../contracts/src'
import { digest, id, now } from '../../contracts/src/schemas'
export interface Visual {
  index: number
  tag: string
  value: string
  others: string[]
  errors: number
  generation: number
  workspace: string
  image: string
  route: string
}
export type Written = { path: import('../../contracts/src').RelativePath; hash: string; mode: number }
export interface Run {
  selectionId?: string
  deployed?: boolean
  reference?: ReferenceCapture
  previewAt?: string
  agentMessage?: string
  sentPrompt?: string
  agentPaths?: import('../../contracts/src').RelativePath[]
  copyWitness?: import('../../bridge/src/copyWitness').CopyWitness
  intent?: Written
  owned?: Written
  interrupted?: boolean

  baseline?: import('../../contracts/src').ValidationCheck[]
  beforeView?: Visual
  afterView?: Visual
  restoredView?: Visual
  afterCapture?: ContextEnvelope['capture']
  undoValidation?: ValidationReport

  req: ChangeRequest
  attempt: AttemptId
  epoch: number
  state: ChangeState
  context?: ContextEnvelope
  checkpoint?: Checkpoint
  diff?: string
  validation?: ValidationReport
  binding?: ProviderBinding
  turn?: string | null
  usage?: { inputTokens: number | null; outputTokens: number | null }
  issue?: string
  effect: 'pending' | 'claimed' | 'confirmed' | 'failed' | 'outcome-unknown'
  providerDone?: boolean
  receipt: CommandReceipt
}
export class Store implements SessionService {
  private db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    const ver = this.db.prepare('pragma user_version').get()!.user_version
    if (ver !== 0 && ver !== 1) throw Error('UNSUPPORTED_VERSION')
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA journal_mode=WAL;')
    if (ver === 0)
      this.db.exec(
        'BEGIN;CREATE TABLE sessions(id TEXT PRIMARY KEY, workspace TEXT UNIQUE, doc TEXT NOT NULL);CREATE TABLE runs(id TEXT PRIMARY KEY, session TEXT REFERENCES sessions(id), cmd TEXT UNIQUE NOT NULL, hash TEXT NOT NULL, doc TEXT NOT NULL);CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,session TEXT REFERENCES sessions(id),doc TEXT NOT NULL);CREATE TABLE leases(workspace TEXT PRIMARY KEY,owner TEXT,epoch INTEGER NOT NULL);PRAGMA user_version=1;COMMIT;',
      )
    // The Electron singleton is the sole writer. A previous lease never authorizes replay.
    for (const row of this.db.prepare('SELECT doc,epoch FROM runs JOIN leases ON id=owner').all()) {
      const run: Run = JSON.parse(String(row.doc))
      run.epoch = Number(row.epoch)
      // A previous writer may have edited the draft. Never replay its request on startup.
      this.record(
        run,
        'recovery-required',
        { interrupted: true, issue: 'Interrupted. Inspect your workspace.', effect: 'outcome-unknown' },
        true,
      )
    }
  }
  private transaction<T>(op: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = op()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private lookup(session: SessionId): AppSession {
    const row = this.db.prepare('SELECT doc FROM sessions WHERE id=?').get(session)
    if (!row) throw Error('Unknown session')
    return JSON.parse(String(row.doc))
  }
  async create(projectId: ProjectId, workspaceId: WorkspaceId) {
    const prior = this.db.prepare('SELECT id FROM sessions WHERE workspace=?').get(workspaceId)
    if (prior) {
      const s = this.lookup(prior.id as SessionId)
      if (s.projectId !== projectId) throw Error('WORKSPACE_MISMATCH')
      return s
    }
    const s: AppSession = {
      projectId,
      workspaceId,
      sessionId: id(),
      title: 'Local changes',
      binding: null,
      parentSessionId: null,
      origin: 'pointlet',
      createdAt: now(),
      updatedAt: now(),
      activeChangeRequestId: null,
    }
    this.db
      .prepare('INSERT INTO sessions VALUES(?,?,?)')
      .run(s.sessionId, workspaceId, JSON.stringify(s))
    return s
  }
  async get(s: SessionId) {
    return this.lookup(s)
  }
  async *events(session: SessionId, after: number): AsyncIterable<AppEvent> {
    for (const row of this.db
      .prepare('SELECT * FROM events WHERE session=? AND seq>? ORDER BY seq')
      .all(session, after))
      yield { ...JSON.parse(String(row.doc)), sequence: Number(row.seq) }
  }
  // Only the final cumulative checkpoint of each selection may be restored.
  pendingDrafts() {
    const rows = this.db
      .prepare(
        `
      SELECT doc FROM runs WHERE rowid IN (
        SELECT MAX(rowid) FROM runs
        WHERE json_extract(doc,'$.selectionId') IS NOT NULL AND json_extract(doc,'$.checkpoint.status')='complete'
        GROUP BY session,json_extract(doc,'$.selectionId')
      ) AND json_array_length(doc,'$.agentPaths')>0
      AND (json_extract(doc,'$.state')='ready-to-review' OR
        (json_extract(doc,'$.selectionId') IS NOT NULL AND json_extract(doc,'$.state') IN ('failed','cancelled','recovery-required')))
      ORDER BY rowid DESC`,
      )
      .all()
    return rows.map((row) => JSON.parse(String(row.doc)) as Run)
  }
  // Commit a stack change atomically. Recovery still walks the surviving
  // per-turn checkpoints in reverse order, even after selective deployment.
  settleEdits(updates: Map<Run, Partial<Run>>) {
    this.transaction(() => {
      for (const [run, patch] of updates) {
        if (this.owner(run.req.workspaceId)?.owner || run.deployed || run.state !== 'ready-to-review')
          throw Error('WORKSPACE_BUSY')
        const next = { ...run, ...patch }
        if (
          !this.db
            .prepare('UPDATE runs SET doc=? WHERE id=? AND doc=?')
            .run(JSON.stringify(next), run.req.changeRequestId, JSON.stringify(run)).changes
        )
          throw Error('STALE_SOURCE')
        this.append(next)
      }
    })
    for (const [run, patch] of updates) Object.assign(run, patch)
  }
  discarded(run: Run) {
    this.transaction(() => {
      if (this.owner(run.req.workspaceId)?.owner || run.deployed) throw Error('WORKSPACE_BUSY')
      const next = { ...run, state: 'undone' as const, issue: undefined }
      if (
        !this.db
          .prepare('UPDATE runs SET doc=? WHERE id=? AND doc=?')
          .run(JSON.stringify(next), run.req.changeRequestId, JSON.stringify(run)).changes
      )
        throw Error('STALE_SOURCE')
      this.append(next)
      Object.assign(run, next)
    })
  }
  recentDraft(): Run | undefined {
    const row = this.db.prepare('SELECT doc FROM runs ORDER BY rowid DESC LIMIT 1').get()
    if (!row) return
    const run = JSON.parse(String(row.doc)) as Run
    if (run.reference && run.state === 'ready-to-review' && run.diff) return run
  }
  latest(session: SessionId): Run | undefined {
    const row = this.db
      .prepare('SELECT doc FROM runs WHERE session=? ORDER BY rowid DESC LIMIT 1')
      .get(session)
    return row ? JSON.parse(String(row.doc)) : undefined
  }
  historyDetails(session: SessionId) {
    // No need to fetch every file snapshot and DOM tree to show conversation history.
    return this.db
      .prepare(
        `SELECT json_remove(doc,'$.context','$.checkpoint.before','$.checkpoint.after','$.checkpoint.beforeFence','$.checkpoint.afterFence','$.req.expectedFence','$.req.resolution') AS doc FROM runs WHERE session=? ORDER BY rowid DESC LIMIT 50`,
      )
      .all(session)
      .map(
        (row) =>
          JSON.parse(String(row.doc)) as Pick<
            Run,
            | 'binding'
            | 'agentMessage'
            | 'sentPrompt'
            | 'state'
            | 'diff'
            | 'validation'
            | 'undoValidation'
            | 'issue'
          > & {
            req: Pick<ChangeRequest, 'instruction' | 'changeRequestId'>
            checkpoint?: Pick<Checkpoint, 'checkpointId'>
          },
      )
  }
  history(session: SessionId): Run[] {
    return this.db
      .prepare('SELECT doc FROM runs WHERE session=? ORDER BY rowid DESC LIMIT 50')
      .all(session)
      .map((row) => JSON.parse(String(row.doc)))
  }
  private append(run: Run) {
    const s = this.lookup(run.req.sessionId)
    const event: AppEvent = {
      eventId: id(),
      sequence: 0,
      schemaVersion: 1,
      type: run.state,
      sessionId: s.sessionId,
      occurredAt: now(),
      changeRequestId: run.req.changeRequestId,
      attemptId: run.attempt,
      data: { effect: run.effect, issue: run.issue ?? null, epoch: run.epoch },
    }
    const seq = this.db
      .prepare('INSERT INTO events(session,doc) VALUES(?,?)')
      .run(s.sessionId, JSON.stringify(event)).lastInsertRowid
    s.activeChangeRequestId = this.owner(s.workspaceId)?.owner as ChangeRequestId | null
    s.binding = run.state === 'undone' ? null : (run.binding ?? s.binding)
    s.updatedAt = event.occurredAt
    this.db.prepare('UPDATE sessions SET doc=? WHERE id=?').run(JSON.stringify(s), s.sessionId)
    return Number(seq)
  }
  private owner(w: WorkspaceId) {
    return this.db.prepare('SELECT * FROM leases WHERE workspace=?').get(w)
  }
  private claim(req: ChangeRequest) {
    const s = this.lookup(req.sessionId)
    if (s.workspaceId !== req.workspaceId || s.projectId !== req.projectId)
      throw Error('WORKSPACE_MISMATCH')
    const prev = this.owner(req.workspaceId)
    if (prev?.owner) throw Error('WORKSPACE_BUSY')
    const epoch = Number(prev?.epoch ?? 0) + 1
    this.db
      .prepare('INSERT OR REPLACE INTO leases VALUES(?,?,?)')
      .run(req.workspaceId, req.changeRequestId, epoch)
    return epoch
  }
  duplicate(req: ChangeRequest) {
    const row = this.db.prepare('SELECT doc,hash FROM runs WHERE cmd=?').get(req.commandId)
    if (!row) return
    if (row.hash !== digest(JSON.stringify(req))) throw Error('Command conflict')
    const run: Run = JSON.parse(String(row.doc))
    return { run, receipt: { ...run.receipt, duplicateOf: req.commandId } }
  }
  accept(req: ChangeRequest, context?: ContextEnvelope, reference?: ReferenceCapture) {
    return this.transaction(() => {
      const prior = this.duplicate(req)
      if (prior) return prior
      const receipt: CommandReceipt = {
        commandId: req.commandId,
        changeRequestId: req.changeRequestId,
        accepted: true,
        duplicateOf: null,
        eventSequence: 0,
      }
      const run: Run = {
        req,
        context,
        reference,
        receipt,
        epoch: this.claim(req),
        attempt: id(),
        state: 'preparing',
        effect: 'pending',
      }
      receipt.eventSequence = this.append(run)
      this.db
        .prepare('INSERT INTO runs VALUES(?,?,?,?,?)')
        .run(
          req.changeRequestId,
          req.sessionId,
          req.commandId,
          digest(JSON.stringify(req)),
          JSON.stringify(run),
        )
      return { run, receipt }
    })
  }
  record(run: Run, state: ChangeState, patch: Partial<Run> = {}, release = false) {
    const next = this.transaction(() => {
      const { workspaceId: w, changeRequestId: key } = run.req
      const owner = this.owner(w)
      const next = { ...run, ...patch, state }
      if (state === 'undoing' && run.state !== 'undoing') {
        const latest = this.latest(run.req.sessionId)
        if (!latest || latest.req.changeRequestId !== key || latest.state !== run.state)
          throw Error('UNDO_CONFLICT')
        next.epoch = this.claim(run.req)
      } else if (owner?.owner !== key || owner.epoch !== run.epoch) throw Error('WORKSPACE_BUSY')
      if (release) this.db.prepare('UPDATE leases SET owner=NULL WHERE workspace=?').run(w)
      if (state === 'recovery-required' && !release)
        this.db.prepare('UPDATE leases SET epoch=epoch+1 WHERE workspace=?').run(w)
      this.db.prepare('UPDATE runs SET doc=? WHERE id=?').run(JSON.stringify(next), key)
      this.append(next)
      return next
    })
    Object.assign(run, next)
  }
  reconcile(run: Run) {
    this.transaction(() => {
      if (!run.interrupted || this.owner(run.req.workspaceId)?.owner) throw Error('WORKSPACE_BUSY')
      const stored = this.latest(run.req.sessionId)
      if (stored?.attempt !== run.attempt || !stored.interrupted) throw Error('WORKSPACE_BUSY')
      run.interrupted = false
      this.db
        .prepare('UPDATE runs SET doc=? WHERE id=?')
        .run(JSON.stringify(run), run.req.changeRequestId)
      this.append(run)
    })
  }
  keep(run: Run, deployed = false) {
    this.transaction(() => {
      if (
        run.state !== 'ready-to-review' ||
        this.latest(run.req.sessionId)?.state !== 'ready-to-review' ||
        this.owner(run.req.workspaceId)?.owner
      )
        throw Error('Not ready')
      const next = { ...run, state: 'accepted' as const, deployed: deployed || undefined }
      if (
        !this.db
          .prepare('UPDATE runs SET doc=? WHERE id=? AND doc=?')
          .run(JSON.stringify(next), run.req.changeRequestId, JSON.stringify(run)).changes
      )
        throw Error('STALE_SOURCE')
      this.append(next)
    })
    run.state = 'accepted'
    run.deployed = deployed || undefined
  }
  close() {
    this.db.close()
  }
}
