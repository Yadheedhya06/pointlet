/**
 * Pointlet proposed application contracts, schema version 1.
 * Design artifact: implementations and runtime validators must be created locally.
 * These are NOT Codex, Claude, Gemini, Playwright, or CDP wire schemas.
 * Runtime input validation is mandatory; TypeScript brands are not access control.
 */
export type Brand<T, N extends string> = T & { readonly __brand: N }
export type ProjectId = Brand<string, 'ProjectId'>
export type WorkspaceId = Brand<string, 'WorkspaceId'>
export type PreviewId = Brand<string, 'PreviewId'>
export type DocumentId = Brand<string, 'DocumentId'>
export type SelectionRequestId = Brand<string, 'SelectionRequestId'>
export type CaptureId = Brand<string, 'CaptureId'>
export type ContextId = Brand<string, 'ContextId'>
export type SessionId = Brand<string, 'SessionId'>
export type ChangeRequestId = Brand<string, 'ChangeRequestId'>
export type AttemptId = Brand<string, 'AttemptId'>
export type CheckpointId = Brand<string, 'CheckpointId'>
export type AttachmentId = Brand<string, 'AttachmentId'>
export type CommandId = Brand<string, 'CommandId'>
export type ISODateTime = Brand<string, 'ISODateTime'>
export type RelativePath = Brand<string, 'RelativePath'>
export type Digest = Brand<string, 'Digest'>
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type CaptureLane = 'controlled-chrome' | 'connected-browser-native' | 'reference-native'
export type ConnectedCaptureLane = Exclude<CaptureLane, 'reference-native'>
export type SourceConfidence = 'verified' | 'corroborated' | 'ambiguous' | 'unresolved'
export type ProviderKind = 'mock' | import('./providers').EditorId
export type ChangeState =
  | 'draft'
  | 'resolving'
  | 'needs-scope'
  | 'queued'
  | 'preparing'
  | 'running'
  | 'cancelling'
  | 'reconciling'
  | 'validating'
  | 'ready-to-review'
  | 'accepted'
  | 'undoing'
  | 'undone'
  | 'cancelled'
  | 'failed'
  | 'recovery-required'

/** Top-left-origin CSS viewport coordinates, not page or OS coordinates. */
export interface CssRect {
  space: 'css-viewport'
  x: number
  y: number
  width: number
  height: number
}
export interface ImageRect {
  space: 'image-pixel'
  x: number
  y: number
  width: number
  height: number
}
export interface ScreenPoint {
  space: 'electron-screen-dip'
  x: number
  y: number
  displayId: string
}
export interface ViewportState {
  widthCss: number
  heightCss: number
  scrollXCss: number
  scrollYCss: number
  devicePixelRatio: number
  visualViewport: {
    offsetLeft: number
    offsetTop: number
    width: number
    height: number
    scale: number
  } | null
}

/** Every field describes the worktree that actually serves the preview. */
export interface WorkspaceRevision {
  workspaceId: WorkspaceId
  headOid: string | null
  workspaceRevision: Digest
  sourceFiles: Array<{ path: RelativePath; digest: Digest }>
}
export interface RevisionFence extends WorkspaceRevision {
  buildGeneration: number
  documentId: DocumentId
  navigationEpoch: number
}
export interface PreviewConnection {
  projectId: ProjectId
  workspaceId: WorkspaceId
  previewId: PreviewId
  documentId: DocumentId
  lane: ConnectedCaptureLane
  origin: string
  route: string
  buildGeneration: number
  navigationEpoch: number
  bridgeVersion: string
  connectedAt: ISODateTime
  capabilities: {
    dom: boolean
    computedCss: boolean
    authoredCss: boolean
    componentOwners: boolean
    sourceMap: boolean
    capture: boolean
  }
}
export interface SelectionRecord {
  schemaVersion: 1
  selectionRequestId: SelectionRequestId
  projectId: ProjectId
  workspaceId: WorkspaceId
  previewId: PreviewId
  documentId: DocumentId
  kind: 'element' | 'region'
  selectedAt: ISODateTime
  fence: RevisionFence
  bounds: CssRect
  nodeHandles: string[] // opaque document-scoped handles, never global durable DOM IDs
  viewport: ViewportState
  triggerAnchor: ScreenPoint | null // panel placement only; not proof of image transform
  label: string
}
export interface CapturePolicy {
  maxImageBytes: number
  maxImageLongEdgePx: number
  retainHistoryImage: boolean
  maskSensitiveFields: boolean
  maximumConsistencyRetries: number
}
export interface ImageAttachment {
  attachmentId: AttachmentId
  captureId: CaptureId
  mimeType: 'image/png' | 'image/jpeg'
  widthPx: number
  heightPx: number
  byteLength: number
  contentDigest: Digest
  createdAt: ISODateTime
  storage: 'memory' | 'private-temporary' | 'private-history'
  expiresAt: ISODateTime | null
  status: 'available' | 'expired' | 'deleted'
}
export interface CaptureRecord {
  schemaVersion: 1
  captureId: CaptureId
  selectionRequestId: SelectionRequestId
  lane: ConnectedCaptureLane
  image: ImageAttachment
  capturedAt: ISODateTime
  fence: RevisionFence
  viewport: ViewportState
  selectedBounds: CssRect
  cropBounds: ImageRect
  consistency: 'bracketed-checks-passed' // not a universal atomic DOM/pixel snapshot
  redactions: Array<{ kind: string; bounds: ImageRect | null }>
  omissions: string[]
}
/** Unconnected captures have no fabricated project, preview, document, or source fence. */
export interface ReferenceCapture {
  schemaVersion: 1
  captureId: CaptureId
  lane: 'reference-native'
  image: ImageAttachment
  capturedAt: ISODateTime
  screenRegion: {
    space: 'screen-dip'
    displayId: string
    x: number
    y: number
    width: number
    height: number
  }
  suggestedProjectId: ProjectId | null
  sourceIdentity: 'unconnected'
  target: { app: string; bundle: string; browser: boolean; url: string }
}
export interface DomNodeSummary {
  handle: string
  tag: string
  role: string | null
  accessibleName: string | null
  textSummary: string | null
  classes: string[]
  attributes: Record<string, string> // allowlisted and redacted only
  bounds: CssRect
  parentHandle: string | null
}
export interface StyleEvidence {
  nodeHandle: string
  property: string
  computedValue: string
  authoredValue: string | null
  selector: string | null
  sourcePath: RelativePath | null
  lineOneBased: number | null
  variableChain: string[]
  mediaCondition: string | null
  provenance: 'computed' | 'cssom' | 'cdp' | 'source-map' | 'repository'
}
export interface SourceSpan {
  path: RelativePath
  startLineOneBased: number
  startColumnZeroBased: number
  endLineOneBased: number | null
  endColumnZeroBased: number | null
  fileDigest: Digest
  symbol: string | null
}
export interface SourceEvidence {
  kind:
    | 'instrumentation'
    | 'component-owner'
    | 'source-map'
    | 'ast'
    | 'css-origin'
    | 'text-search'
    | 'project-profile'
  ownerRole: 'definition' | 'call-site' | 'layout-parent' | 'style' | 'token' | 'content' | 'asset'
  span: SourceSpan | null
  nodeHandle: string | null
  explanation: string
  version: string | null
}
export interface ComponentOwner {
  displayName: string
  boundary: 'client' | 'server-evidence' | 'unknown'
  span: SourceSpan | null
  instanceKeyHint: string | null
}
export interface ContextEnvelope {
  schemaVersion: 1
  contextId: ContextId
  selection: SelectionRecord
  capture: CaptureRecord
  dom: DomNodeSummary[]
  styles: StyleEvidence[]
  owners: ComponentOwner[]
  sourceEvidence: SourceEvidence[]
  design: { tokenFiles: RelativePath[]; componentCatalogFiles: RelativePath[]; conventions: string[] }
  budget: { serializedBytes: number; nodeCount: number; truncated: boolean; omittedCategories: string[] }
  trust: 'untrusted-product-data'
}
export interface SourceCandidate {
  id: string
  label: string
  targets: SourceSpan[]
  ownerRole: SourceEvidence['ownerRole']
  evidence: SourceEvidence[]
  sharedUseEstimate: number | null
  affectedRoutes: string[]
  unknownImpact: boolean
}
export interface ResolutionResult {
  contextId: ContextId
  confidence: SourceConfidence
  candidates: SourceCandidate[]
  selectedCandidateId: string | null
  reasons: string[]
  requiredAction: 'continue' | 'confirm-scope' | 'choose-target' | 'recapture' | 'connect-project'
}
export interface EditScope {
  mode: 'workspace' | 'instance' | 'component' | 'layout' | 'token' | 'explicit-multi-file'
  targetCandidateIds: string[]
  allowedPaths: RelativePath[]
  prohibitedPaths: string[]
  allowNewFiles: boolean
  maximumChangedFiles: number | null
  allowedAssetPaths: RelativePath[]
  confirmedSharedImpact: boolean
}
export interface SkillSelection {
  packId: string
  version: string
  contentDigest: Digest
  task: string
  mode: 'instructions' | 'session-files' | 'approved-hook'
  sourceUrl: string
  reason: string
}
export interface ChangeRequest {
  schemaVersion: 1
  changeRequestId: ChangeRequestId
  commandId: CommandId
  sessionId: SessionId
  projectId: ProjectId
  workspaceId: WorkspaceId
  contextId: ContextId
  instruction: string
  submittedAt: ISODateTime
  resolution: ResolutionResult
  scope: EditScope
  expectedFence: RevisionFence | WorkspaceRevision
  skills: SkillSelection[]
}
export interface ProviderCapabilities {
  text: boolean
  imageInput: 'bytes' | 'file' | 'both' | 'none'
  resume: boolean
  fork: boolean
  historyImport: boolean
  liveAttach: boolean
  cancellation: boolean
  structuredEvents: boolean
  modelList: boolean
  approvalDecisions: Array<'approve-once' | 'deny'>
  reasoningControl: boolean
  usageReporting: boolean
  workspaceIsolation: 'documented' | 'unverified' | 'unavailable'
}
export interface ProviderReadiness {
  provider: ProviderKind
  installed: boolean
  executablePath: string | null
  version: string | null
  auth: 'ready' | 'sign-in-required' | 'unknown' | 'not-applicable'
  localUseEligibility: 'eligible' | 'blocked' | 'unknown'
  commercialUseEligibility: 'approved' | 'blocked' | 'not-reviewed'
  capabilities: ProviderCapabilities
  detailCode: string | null
}
export interface ProviderBinding {
  provider: ProviderKind
  instanceId: string
  providerSessionId: string | null
  accountFingerprint: string | null // opaque nonsecret identity, never token material
  modelId: string | null
  reasoningEffort?: string
  serviceTier?: string
  runtimeVersion: string
  capabilitySnapshot: ProviderCapabilities
}
export interface AppSession {
  sessionId: SessionId
  projectId: ProjectId
  workspaceId: WorkspaceId
  title: string
  createdAt: ISODateTime
  updatedAt: ISODateTime
  binding: ProviderBinding | null
  parentSessionId: SessionId | null
  origin: 'pointlet' | 'import' | 'fork'
  activeChangeRequestId: ChangeRequestId | null
}
export interface ProviderSessionInput {
  sessionId: SessionId
  workspaceRoot: string
  modelId: string | null
  binding: ProviderBinding | null
  instructionPacket: string
  executionPolicy: {
    approvedWritableRoots: string[]
    network: 'disabled' | 'explicit-approved'
    approvalMode: 'provider-default' | 'documented-policy'
  }
}
export interface ProviderTurn {
  designPreference?: string
  attemptId: AttemptId
  changeRequestId: ChangeRequestId
  binding: ProviderBinding
  instruction: string
  images: ImageAttachment[]
  contextPacket: string
}
export type ProviderEvent =
  | { type: 'started'; attemptId: AttemptId; providerTurnId: string | null }
  | { type: 'text'; attemptId: AttemptId; text: string }
  | { type: 'tool-status'; attemptId: AttemptId; name: string; status: string }
  | {
      type: 'approval-required'
      attemptId: AttemptId
      requestId: string
      summary: string
      allowedDecisions: Array<'approve-once' | 'deny'>
    }
  | {
      type: 'usage'
      attemptId: AttemptId
      inputTokens: number | null
      outputTokens: number | null
      reportedCost: number | null
    }
  | { type: 'completed'; attemptId: AttemptId }
  | { type: 'cancelled'; attemptId: AttemptId }
  | { type: 'failed'; attemptId: AttemptId; error: PointletError }

export interface FileState {
  path: RelativePath
  exists: boolean
  kind: 'regular' | 'symlink' | 'directory'
  digest: Digest | null
  mode: number | null
  byteLength: number | null
  snapshotRef: string | null // host-owned private object reference
}
export interface Checkpoint {
  checkpointId: CheckpointId
  changeRequestId: ChangeRequestId
  workspaceId: WorkspaceId
  beforeFence: RevisionFence | WorkspaceRevision
  afterFence: RevisionFence | null
  before: FileState[]
  after: FileState[]
  status: 'preparing' | 'captured' | 'complete' | 'recovery-required'
}
export interface ValidationCheck {
  name: string
  kind: 'typecheck' | 'build' | 'runtime' | 'scope' | 'visual' | 'accessibility' | 'behavior'
  status: 'passed' | 'failed' | 'skipped' | 'blocked'
  baseline: 'clean' | 'pre-existing-failure' | 'unknown'
  evidenceRef: string | null
  summary: string
}
export interface ValidationReport {
  changeRequestId: ChangeRequestId
  checks: ValidationCheck[]
  decision: 'ready-to-review' | 'failed' | 'needs-review'
  repairAttemptsUsed: number
}
export interface CommandReceipt {
  commandId: CommandId
  changeRequestId: ChangeRequestId
  accepted: boolean
  duplicateOf: CommandId | null
  eventSequence: number
}
export interface AppEvent {
  schemaVersion: 1
  eventId: string
  sequence: number
  sessionId: SessionId
  changeRequestId: ChangeRequestId | null
  attemptId: AttemptId | null
  occurredAt: ISODateTime
  type: string
  data: Json
}
export type ErrorCode =
  | 'SHORTCUT_CONFLICT'
  | 'PREVIEW_NOT_CONNECTED'
  | 'DOCUMENT_CHANGED'
  | 'WORKSPACE_MISMATCH'
  | 'STALE_SOURCE'
  | 'CAPTURE_UNSTABLE'
  | 'CAPTURE_DENIED'
  | 'UNSUPPORTED_SURFACE'
  | 'CONTEXT_TOO_LARGE'
  | 'SOURCE_AMBIGUOUS'
  | 'SOURCE_UNRESOLVED'
  | 'WORKSPACE_BUSY'
  | 'PATH_OUTSIDE_WORKSPACE'
  | 'SCOPE_EXPANSION_REQUIRED'
  | 'PROVIDER_NOT_READY'
  | 'PROVIDER_APPROVAL_REQUIRED'
  | 'PROVIDER_RATE_LIMIT'
  | 'PROVIDER_DISCONNECTED'
  | 'PROVIDER_OUTCOME_UNKNOWN'
  | 'NO_SOURCE_CHANGE'
  | 'VALIDATION_FAILED'
  | 'UNDO_CONFLICT'
  | 'ATTACHMENT_EXPIRED'
  | 'CANCELLED_WITH_PARTIAL_CHANGE'
  | 'STORAGE_FAILURE'
  | 'UNSUPPORTED_VERSION'
export interface PointletError {
  code: ErrorCode
  message: string
  recoverable: boolean
  nextAction: string
  diagnosticId: string // no secrets or raw provider errors in UI
}

export interface WorkspaceInput {
  projectId: ProjectId
  sourceRoot: string
  mode: 'isolated-worktree' | 'explicit-in-place'
  baseRef: string | null
  includeDirtySnapshot: boolean
}
export interface PreparedWorkspace {
  projectId: ProjectId
  workspaceId: WorkspaceId
  root: string
  appRoot: string
  mode: WorkspaceInput['mode']
  headOid: string | null
  workspaceRevision: Digest
}
export interface WorkspaceService {
  prepare(input: WorkspaceInput): Promise<PreparedWorkspace>
  fingerprint(workspaceId: WorkspaceId): Promise<WorkspaceRevision>
  verifyRevision(expected: WorkspaceRevision): Promise<{ valid: boolean; reasons: string[] }>
}
export interface BrowserAdapter {
  launch(workspace: PreparedWorkspace, url: string): Promise<PreviewConnection>
  arm(previewId: PreviewId, requestId: SelectionRequestId): Promise<void>
  cancelSelection(requestId: SelectionRequestId): Promise<void>
  close(previewId: PreviewId): Promise<void>
}
export interface CaptureService {
  capture(selection: SelectionRecord, policy: CapturePolicy): Promise<CaptureRecord>
}
export interface ContextService {
  extract(selection: SelectionRecord, capture: CaptureRecord): Promise<ContextEnvelope>
}
export interface SourceResolver {
  resolve(context: ContextEnvelope): Promise<ResolutionResult>
}
export interface ProviderAdapter {
  readonly writesWorkspace: boolean
  discover(): Promise<ProviderReadiness>
  openSession(input: ProviderSessionInput): Promise<ProviderBinding>
  runTurn(turn: ProviderTurn): AsyncIterable<ProviderEvent>
  interrupt(binding: ProviderBinding, attemptId: AttemptId): Promise<void>
  resolveApproval(
    binding: ProviderBinding,
    attemptId: AttemptId,
    requestId: string,
    decision: 'approve-once' | 'deny',
  ): Promise<void>
  closeSession(binding: ProviderBinding): Promise<void>
}
/** Host-only dependency. A renderer/page never receives these raw-byte or path operations. */
export interface AttachmentStore {
  readAuthorized(attachmentId: AttachmentId, changeRequestId: ChangeRequestId): Promise<Uint8Array>
  materializeAuthorized(
    attachmentId: AttachmentId,
    changeRequestId: ChangeRequestId,
  ): Promise<{ privatePath: string; release(): Promise<void> }>
  expire(attachmentId: AttachmentId): Promise<void>
}
export interface SessionService {
  create(projectId: ProjectId, workspaceId: WorkspaceId): Promise<AppSession>
  get(sessionId: SessionId): Promise<AppSession>
  events(sessionId: SessionId, afterSequence: number): AsyncIterable<AppEvent>
}
export interface SkillRouter {
  select(instruction: string, context: ContextEnvelope, scope: EditScope): Promise<SkillSelection[]>
}
export interface EditCoordinator {
  submit(request: ChangeRequest): Promise<CommandReceipt>
  cancel(changeRequestId: ChangeRequestId): Promise<void>
  keep(changeRequestId: ChangeRequestId): Promise<void>
  undo(changeRequestId: ChangeRequestId): Promise<ValidationReport>
}

/** Proposed user-project configuration, not provider auth or secret storage. */
export interface ProjectConfig {
  schemaVersion: 1
  name: string
  repository: { localPath: string; baseRef: string; workspaceMode: 'isolated-worktree' }
  frontend: {
    appRoot: string
    framework: 'react-vite' | 'next' | 'custom'
    packageManager: 'pnpm' | 'npm' | 'yarn' | 'bun'
    install: { executable: string; args: string[] } | null
    start: { executable: string; args: string[] }
    route: string
    preferredPort: number
    readinessPath: string
    environmentVariableNames: string[]
  }
  browser: { lane: 'controlled-chrome'; channel: 'chrome'; profile: 'app-owned' }
  agent: { provider: 'codex' | 'mock'; model: string | null }
  design: { tokenPaths: string[]; componentPaths: string[]; guidance: string[] }
  validation: Array<{ name: string; executable: string; args: string[]; required: boolean }>
  policy: {
    maximumChangedFiles: number
    maximumRepairAttempts: number
    prohibitedPaths: string[]
    screenshotHistory: 'off' | 'session' | 'retained'
  }
}
