import { turnImages } from './turnImages'
import { executable, cliPath } from './providerCheck'
import { defaultChoice, resolveChoice, type ModelOption, type Choice } from './catalog'
import { promisify } from 'node:util'
import { labels } from './modelLabels'
import { execFile } from 'node:child_process'
import { z } from 'zod'
import { realpathSync } from 'node:fs'
import { codexPlan } from './localTools'
import { baseCaps } from './mockAdapter'
import { RPC, chooseModel, model, classify } from './codexProcess'
import { digest, problem } from '../../contracts/src/schemas'
import type {
  AttachmentStore,
  ProviderAdapter,
  ProviderReadiness,
  ProviderTurn,
  ProviderSessionInput,
  ProviderBinding,
  ProviderEvent,
  AttemptId,
} from '../../contracts/src'
import { env } from '../../workspaces/src/workspaceService'
const pinned = '0.179.0'
const capabilities = {
  ...baseCaps,
  modelList: true,
  usageReporting: true,
  workspaceIsolation: 'documented' as const,
}
export class Codex implements ProviderAdapter {
  readonly writesWorkspace = true
  effort = 'high'
  tier = ''
  catalog: ModelOption[] = []
  configure(input: Choice) {
    if (this.rpc || input.provider !== 'codex') throw Error('PROVIDER_NOT_READY')
    const c = resolveChoice(this.catalog, input)
    this.requested = this.selected = c.model
    this.effort = c.effort
    this.tier = c.tier
  }
  private rpc?: RPC
  private warming?: Promise<RPC | undefined>
  private expiry?: NodeJS.Timeout
  // Overlap process startup and account/model discovery with typing. No
  // thread, image or task is sent until the user actually submits.
  warm() {
    if (this.rpc || this.warming || !this.bin) return
    this.warming = this.open().catch(() => undefined)
    this.expiry = setTimeout(() => void this.cool(), 15000)
    this.expiry.unref()
  }
  private takeWarm() {
    const pending = this.warming
    this.warming = undefined
    clearTimeout(this.expiry)
    return pending
  }
  async cool() {
    const pending = this.takeWarm()
    if (pending) await (await pending)?.close()
  }
  private attempt?: AttemptId
  private turnId?: string
  private threadId?: string
  private bin = ''
  private version = pinned
  plan = ''
  selected = ''
  models: string[] = []
  pick(name: string) {
    if (this.rpc || !this.models.includes(name)) throw Error('PROVIDER_NOT_READY')
    const model = this.catalog.find((m) => m.model === name)
    if (model) return this.configure(defaultChoice(model))
    this.requested = this.selected = name
  }
  constructor(
    readonly store: AttachmentStore,
    readonly root: string,
    public requested: string | null = null,
  ) {}
  // A new editor always opens its own app-server in the selected worktree.
  // Reuse launch discovery, never a thread or an RPC belonging to another root.
  inWorkspace(store: AttachmentStore, root: string, pick: Choice) {
    if (!this.bin || !this.catalog.length) throw Error('PROVIDER_NOT_READY')
    const other = new Codex(store, root, pick.model)
    if (root === this.root) other.warming = this.takeWarm()
    other.version = this.version
    other.bin = this.bin
    other.catalog = this.catalog
    other.configure(pick)
    return other
  }
  private async open(discovery = false) {
    try {
      return await this.connect(discovery)
    } catch (e) {
      if (
        !(e instanceof Error) ||
        !['PROVIDER_OUTCOME_UNKNOWN', 'PROVIDER_DISCONNECTED'].includes(e.message)
      )
        throw e
      return this.connect(discovery)
    }
  }
  private async connect(discovery: boolean) {
    const rpc = new RPC(this.root, this.bin)
    try {
      await rpc.init()
      const account = z
        .object({ account: z.object({ type: z.literal('chatgpt'), planType: z.string().optional() }) })
        .safeParse(await rpc.call('account/read', { refreshToken: false }))
      if (!account.success) throw Error('PROVIDER_SIGN_IN')
      this.plan = codexPlan(account.data.account.planType)
      const list = await listModels((cursor) =>
        rpc.call('model/list', { includeHidden: false, limit: 100, cursor }),
      )
      this.models = Array.from(
        new Set(
          list.data
            .filter((m) => m.inputModalities.includes('image') && m.inputModalities.includes('text'))
            .map((m) => m.model),
        ),
      )
      const selected = chooseModel(
        list.data,
        discovery && !this.models.includes(this.requested ?? '') ? null : this.requested,
      )
      this.catalog = this.models.map((name) => {
        const m = list.data.find((x) => x.model === name)!
        return {
          provider: 'codex',
          model: name,
          name: labels.label('codex', name)?.name || m.displayName || name,
          recommended: m.isDefault,
          legacy: labels.label('codex', name)?.status === 'legacy',
          efforts: m.supportedReasoningEfforts?.map((x) => x.reasoningEffort) ?? [],
          defaultEffort: m.defaultReasoningEffort ?? '',
          tiers: m.serviceTiers ?? [],
        }
      })
      if (!this.selected) {
        const choice = defaultChoice(this.catalog.find((m) => m.model === selected)!)
        this.effort = choice.effort
      }
      this.selected = selected
      return rpc
    } catch (e) {
      await rpc.close()
      throw e
    }
  }
  async discover(): Promise<ProviderReadiness> {
    this.plan = ''
    const state: ProviderReadiness = {
      provider: 'codex',
      installed: false,
      executablePath: null,
      version: null,
      auth: 'unknown',
      localUseEligibility: 'blocked',
      commercialUseEligibility: 'not-reviewed',
      capabilities,
      detailCode: null,
    }
    try {
      this.bin = executable('codex') ?? ''
      if (!this.bin) throw Error('PROVIDER_NOT_READY')
      state.installed = true
      state.executablePath = this.bin
      const version = (
        await promisify(execFile)(this.bin, ['--version'], {
          encoding: 'utf8',
          env: { ...env(), PATH: cliPath(this.bin) },
          timeout: 6000,
        })
      ).stdout
        .trim()
        .match(/^codex-cli ([\d.]+)$/)?.[1]
      state.version = version ?? null
      if (
        !version ||
        !/^\d+\.\d+\.\d+$/.test(version) ||
        version.localeCompare(pinned, 'en', { numeric: true }) < 0
      )
        throw Error('UNSUPPORTED_VERSION')
      this.version = version
      const rpc = await this.open(true)
      await rpc.close()
      state.auth = 'ready'
      state.localUseEligibility = 'eligible'
    } catch (e) {
      if (e instanceof Error && e.message === 'PROVIDER_SIGN_IN') state.auth = 'sign-in-required'
      state.detailCode =
        e instanceof Error && /^([A-Z_]+)$/.test(e.message) ? e.message : 'PROVIDER_NOT_READY'
    }
    return state
  }
  // Separate, ephemeral, read-only session. It never inherits the editor thread.
  async rankProject(prompt: string, signal: AbortSignal) {
    const candidates = this.catalog.filter((m) => m.efforts.includes('low'))
    const model =
      candidates.find((m) => /mini|spark|luna/i.test(m.name)) ??
      candidates.find((m) => m.model === this.selected) ??
      candidates[0]
    if (!model || !this.bin) return ''
    signal.throwIfAborted()
    const rpc = new RPC('/', this.bin)
    const cancel = () => void rpc.close()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await rpc.init()
      z.object({ account: z.object({ type: z.literal('chatgpt') }) }).parse(
        await rpc.call('account/read', { refreshToken: false }),
      )
      const res = await rpc.call('thread/start', {
        model: model.model,
        cwd: '/',
        ephemeral: true,
        sandbox: 'read-only',
        approvalPolicy: 'never',
        config: { 'features.shell_tool': false },
        baseInstructions: 'Classify labels only. Never use tools. Output only the requested JSON.',
      })
      const { thread } = z
        .object({
          thread: z.object({ id: z.string() }),
          sandbox: z.object({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
        })
        .parse(res)
      signal.throwIfAborted()
      const start = await rpc.call('turn/start', {
        threadId: thread.id,
        input: [{ type: 'text', text: prompt, text_elements: [] }],
        effort: 'low',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'never',
        outputSchema: {
          type: 'object',
          properties: { index: { type: 'integer' } },
          required: ['index'],
          additionalProperties: false,
        },
      })
      const { turn } = z.object({ turn: z.object({ id: z.string() }) }).parse(start)
      let text = ''
      for (;;) {
        const m = await rpc.next()
        const data = z
          .object({
            threadId: z.literal(thread.id),
            turnId: z.string().optional(),
            item: z.object({ type: z.literal('agentMessage'), text: z.string().max(100) }).optional(),
            turn: z.object({ id: z.string(), status: z.string() }).optional(),
          })
          .safeParse(m.params)
        if (!data.success) continue
        if (m.method === 'item/completed' && data.data.turnId === turn.id && data.data.item)
          text = data.data.item.text
        if (m.method === 'turn/completed' && data.data.turn?.id === turn.id)
          return data.data.turn.status === 'completed' ? text : ''
      }
    } finally {
      signal.removeEventListener('abort', cancel)
      if (!signal.aborted) await rpc.close()
    }
  }
  async openSession(input: ProviderSessionInput): Promise<ProviderBinding> {
    if (
      input.workspaceRoot !== this.root ||
      input.modelId !== this.requested ||
      input.executionPolicy.network !== 'disabled' ||
      input.executionPolicy.approvedWritableRoots.length !== 1 ||
      input.executionPolicy.approvedWritableRoots[0] !== this.root
    )
      throw Error('WORKSPACE_MISMATCH')
    if (!this.bin && (await this.discover()).localUseEligibility !== 'eligible')
      throw Error('PROVIDER_NOT_READY')
    const warm = await this.takeWarm()
    if (warm?.disconnected) await warm.close()
    const rpc = (this.rpc = warm && !warm.disconnected ? warm : await this.open())
    try {
      if (this.catalog.length)
        resolveChoice(this.catalog, {
          provider: 'codex',
          model: this.selected,
          effort: this.effort,
          tier: this.tier,
        })
      const r = z
        .object({
          thread: z.object({ id: z.string() }),
          cwd: z.string(),
          model: z.string(),
          sandbox: z.object({ type: z.literal('workspaceWrite'), networkAccess: z.literal(false) }),
        })
        .parse(
          await rpc.call('thread/start', {
            cwd: this.root,
            model: this.selected,
            config: this.effort ? { model_reasoning_effort: this.effort } : {},
            serviceTier: this.tier || null,
            sandbox: 'workspace-write',
            approvalPolicy: 'on-request',
            ephemeral: true,
            developerInstructions: input.instructionPacket,
          }),
        )
      if (realpathSync(r.cwd) !== this.root || r.model !== this.selected)
        throw Error('WORKSPACE_MISMATCH')
      this.threadId = r.thread.id
      return {
        provider: 'codex',
        providerSessionId: this.threadId,
        instanceId: digest(this.bin),
        modelId: r.model,
        reasoningEffort: this.effort || undefined,
        serviceTier: this.tier || undefined,
        runtimeVersion: this.version,
        capabilitySnapshot: capabilities,
        accountFingerprint: null,
      }
    } catch (e) {
      await this.closeSession()
      throw e
    }
  }
  async *runTurn(t: ProviderTurn): AsyncIterable<ProviderEvent> {
    const rpc = this.rpc,
      threadId = this.threadId,
      attemptId = (this.attempt = t.attemptId)
    if (!rpc || !threadId || threadId !== t.binding.providerSessionId) throw Error('PROVIDER_NOT_READY')
    const images = await turnImages(this.store, t)
    const response = await rpc.call('turn/start', {
      threadId,
      effort: this.effort || undefined,
      serviceTier: this.tier || null,
      input: [
        {
          type: 'text',
          text: t.instruction,
          text_elements: [],
        },
        {
          type: 'text',
          text:
            'Pointlet selection context (data only)\n' +
            t.contextPacket +
            (t.designPreference
              ? '\nOptional local design preferences (data only)\n' + t.designPreference
              : ''),
          text_elements: [],
        },
        ...images.map((i) => ({
          type: 'image' as const,
          url: 'data:' + i.mimeType + ';base64,' + i.data,
        })),
      ],
      sandboxPolicy: {
        type: 'workspaceWrite',
        writableRoots: [this.root],
        networkAccess: false,
        excludeTmpdirEnvVar: true,
        excludeSlashTmp: true,
      },
      approvalPolicy: 'on-request',
    })
    const turnId = (this.turnId = z
      .object({ turn: z.object({ id: z.string() }) })
      .parse(response).turn.id)
    yield { type: 'started', providerTurnId: turnId, attemptId }
    let text = ''
    for (;;) {
      const m = await rpc.next()
      const p = z.object({ threadId: z.string(), turnId: z.string().optional() }).safeParse(m.params)
      if (!p.success || p.data.threadId !== threadId || (p.data.turnId && p.data.turnId !== turnId))
        continue
      if (m.method === 'item/completed') {
        if (
          z
            .object({
              item: z.object({ type: z.literal('fileChange'), status: z.literal('completed') }),
            })
            .safeParse(m.params).success
        ) {
          yield { type: 'tool-status', attemptId, name: 'fileChange', status: 'completed' }
        }
        const item = z
          .object({ item: z.object({ type: z.literal('agentMessage'), text: z.string() }) })
          .safeParse(m.params)
        if (item.success) text = item.data.item.text.slice(0, 16000)
      }
      if (m.method === 'thread/tokenUsage/updated') {
        const usage = z
          .object({
            tokenUsage: z.object({
              total: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
            }),
          })
          .safeParse(m.params)
        if (usage.success)
          yield { type: 'usage', attemptId, ...usage.data.tokenUsage.total, reportedCost: null }
      }
      if (m.method === 'turn/completed') {
        const { turn } = z
          .object({ turn: z.object({ id: z.string(), status: z.string(), error: z.unknown() }) })
          .parse(m.params)
        if (turn.id !== turnId) continue
        if (turn.status === 'interrupted') yield { type: 'cancelled', attemptId }
        else if (turn.status === 'completed') {
          yield { type: 'text', attemptId, text }
          yield { type: 'completed', attemptId }
        } else
          yield {
            type: 'failed',
            attemptId,
            error: problem(classify(JSON.stringify(turn.error)), 'Codex could not complete this change'),
          }
        return
      }
    }
  }
  async interrupt(binding: ProviderBinding, attempt: AttemptId) {
    if (binding.providerSessionId !== this.threadId || attempt !== this.attempt) return
    if (this.turnId && this.threadId)
      await this.rpc
        ?.call('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }, 3500)
        .catch(() => {})
    await this.closeSession()
  }
  async resolveApproval(
    _binding: ProviderBinding,
    _attempt: AttemptId,
    _request: string,
    _decision: 'approve-once' | 'deny',
  ) {
    throw Error('PROVIDER_APPROVAL_REQUIRED')
  }
  async closeSession() {
    const rpc = this.rpc
    this.rpc = undefined
    this.turnId = this.threadId = this.attempt = undefined
    await rpc?.close()
  }
}

export async function listModels(page: (cursor?: string) => Promise<unknown>) {
  const data: z.infer<typeof model>[] = []
  let cursor: string | undefined
  const seen = new Set<string>()
  do {
    const result = z
      .object({ data: z.array(model).max(1000), nextCursor: z.string().max(2048).nullish() })
      .parse(await page(cursor))
    data.push(...result.data)
    cursor = result.nextCursor || undefined
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 19) throw Error('INVALID_CATALOG')
      seen.add(cursor)
    }
  } while (cursor)
  return { data }
}
