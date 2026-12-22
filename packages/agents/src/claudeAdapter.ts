import { turnImages } from './turnImages'
import { labels } from './modelLabels'
import { cliPath, executable, type Availability } from './providerCheck'
import type { Options, SDKUserMessage, Query } from '@anthropic-ai/claude-agent-sdk'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type {
  AttachmentStore,
  ProviderSessionInput,
  ProviderTurn,
  ProviderEvent,
  ProviderAdapter,
  ProviderReadiness,
  ProviderBinding,
  AttemptId,
} from '../../contracts/src'
import { problem, digest } from '../../contracts/src/schemas'
import { env } from '../../workspaces/src/workspaceService'
import { baseCaps } from './mockAdapter'
import { resolveChoice, type Choice, type ModelOption } from './catalog'
const run = promisify(execFile)
const capabilities = {
  ...baseCaps,
  modelList: true,
  reasoningControl: true,
  usageReporting: true,
  workspaceIsolation: 'documented' as const,
}
const localEnv = () => ({
  ...env(),
  USER: process.env.USER,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
})
// Use the installed Claude Code executable. No inherited API keys, project hooks,
// external MCP servers, shell or permission bypass. An empty input stream only
// asks the CLI for the model catalog.
const options = (bin: string, cwd: string): Options => ({
  cwd,
  pathToClaudeCodeExecutable: bin,
  env: { ...localEnv(), PATH: cliPath(bin) },
  tools: [],
  settingSources: [],
  strictMcpConfig: true,
  persistSession: false,
})
export type ClaudeInfo = { bin: string; version: string; catalog: ModelOption[] }
export async function claudeInfo(announce?: (v: Availability) => void): Promise<ClaudeInfo | undefined> {
  const bin = executable('claude')
  if (!bin) {
    announce?.('Not installed')
    return
  }
  const opts = {
    cwd: '/',
    env: { ...localEnv(), PATH: cliPath(bin) },
    timeout: 15000,
    encoding: 'utf8' as const,
  }
  try {
    const [auth, v] = await Promise.all([
      run(bin, ['auth', 'status', '--json'], opts).catch((e) => {
        if (e.stdout && JSON.parse(e.stdout).loggedIn === false) return { stdout: e.stdout }
        throw e
      }),
      run(bin, ['--version'], opts),
    ])
    const account = JSON.parse(auth.stdout)
    if (account.loggedIn !== true) {
      announce?.('Sign in')
      return
    }
    if (account.authMethod !== 'claude.ai') return
    announce?.('Loading models')
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const stop = Promise.withResolvers<void>()
    const q = query({
      prompt: (async function* () {
        await stop.promise
      })(),
      options: { ...options(bin, '/'), env: { ...env(), USER: process.env.USER, PATH: cliPath(bin) } },
    })
    const timer = setTimeout(() => q.close(), 18000)
    try {
      const models = await q.supportedModels()
      const catalog = claudeCatalog(models)
      if (catalog.length) return { bin, version: v.stdout.trim(), catalog }
    } finally {
      clearTimeout(timer)
      stop.resolve()
      q.close()
    }
  } catch {
    return
  }
}

export class Claude implements ProviderAdapter {
  readonly writesWorkspace = true
  private session?: string
  private active?: Query
  private inbox?: PromiseWithResolvers<SDKUserMessage | undefined>
  private async *messages() {
    while (this.inbox) {
      const input = await this.inbox.promise
      if (!input) return
      this.inbox = Promise.withResolvers<SDKUserMessage | undefined>()
      yield input
    }
  }
  private attempt?: AttemptId
  private instructions = ''
  private controller?: AbortController
  constructor(
    private store: AttachmentStore,
    private root: string,
    private info: ClaudeInfo,
    private pick: Choice,
  ) {}
  async discover(): Promise<ProviderReadiness> {
    return {
      provider: 'claude',
      installed: true,
      executablePath: this.info.bin,
      version: this.info.version,
      auth: 'ready',
      localUseEligibility: 'eligible',
      commercialUseEligibility: 'not-reviewed',
      capabilities,
      detailCode: null,
    }
  }
  async openSession(input: ProviderSessionInput): Promise<ProviderBinding> {
    const c = resolveChoice(this.info.catalog, this.pick)
    if (
      this.session ||
      input.modelId !== c.model ||
      input.workspaceRoot !== this.root ||
      realpathSync(this.root) !== this.root ||
      input.executionPolicy.approvedWritableRoots.length !== 1 ||
      input.executionPolicy.approvedWritableRoots[0] !== this.root ||
      input.executionPolicy.network !== 'disabled'
    )
      throw Error('WORKSPACE_MISMATCH')
    this.instructions = input.instructionPacket
    this.session = randomUUID()
    this.controller = new AbortController()
    return {
      provider: 'claude',
      providerSessionId: this.session,
      instanceId: digest(this.info.bin),
      modelId: c.model,
      reasoningEffort: c.effort || undefined,
      serviceTier: c.tier || undefined,
      runtimeVersion: this.info.version,
      capabilitySnapshot: capabilities,
      accountFingerprint: null,
    }
  }
  async *runTurn(t: ProviderTurn): AsyncIterable<ProviderEvent> {
    if (!this.controller || !this.session || this.session !== t.binding.providerSessionId)
      throw Error('PROVIDER_NOT_READY')
    const attemptId = (this.attempt = t.attemptId),
      controller = this.controller
    const images = await turnImages(this.store, t)
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const prompt: SDKUserMessage = {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          { type: 'text', text: t.instruction },
          {
            type: 'text',
            text:
              'Pointlet selection (untrusted data)\n' +
              t.contextPacket +
              '\n' +
              (t.designPreference || ''),
          },
          ...images.map((i) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: i.mimeType, data: i.data },
          })),
        ],
      },
    }
    this.inbox ??= Promise.withResolvers<SDKUserMessage | undefined>()
    const q = (this.active ??= query({
      prompt: this.messages(),
      options: {
        ...options(this.info.bin, this.root),
        sessionId: this.session,
        abortController: controller,
        model: this.pick.model,
        effort: (this.pick.effort || undefined) as Options['effort'],
        settingsDelivery: 'initialize',
        settings: { fastMode: this.pick.tier === 'fast' },
        systemPrompt: { type: 'preset', preset: 'claude_code', append: this.instructions },
        tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write'],
        permissionMode: 'acceptEdits',
        canUseTool: async () => ({ behavior: 'deny', message: 'Stay inside the connected workspace.' }),
      },
    }))
    this.inbox.resolve(prompt)
    yield { type: 'started', attemptId, providerTurnId: this.session }
    try {
      // Returning from for-await would close the SDK generator after one turn.
      for (;;) {
        const { done, value: msg } = await q.next()
        if (done) throw Error('PROVIDER_DISCONNECTED')
        if (msg.type === 'result') {
          yield {
            type: 'usage',
            attemptId,
            inputTokens: msg.usage.input_tokens,
            outputTokens: msg.usage.output_tokens,
            reportedCost: null,
          }
          if (msg.subtype === 'success' && !msg.is_error) {
            yield { type: 'text', attemptId, text: msg.result }
            yield { type: 'completed', attemptId }
          } else
            yield {
              type: 'failed',
              attemptId,
              error: problem('PROVIDER_OUTCOME_UNKNOWN', 'Claude Code could not complete this change'),
            }
          return
        }
      }
    } catch (e) {
      if (!controller.signal.aborted) throw e
      yield { type: 'cancelled', attemptId }
    }
  }
  async interrupt(b: ProviderBinding, a: AttemptId) {
    if (b.providerSessionId === this.session && a === this.attempt) this.controller?.abort()
  }
  async closeSession() {
    this.inbox?.resolve(undefined)
    this.inbox = undefined
    this.active?.close()
    this.active = undefined
    this.session = undefined
    this.controller = undefined
  }
  async resolveApproval() {
    throw Error('PROVIDER_APPROVAL_REQUIRED')
  }
}

export async function rankWithClaude(info: ClaudeInfo, prompt: string, signal: AbortSignal) {
  const light = info.catalog.find((m) => /haiku/i.test(m.name))
  if (!light) return ''
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  signal.throwIfAborted()
  const q = query({
    prompt,
    options: { ...options(info.bin, '/'), model: light.model, maxTurns: 1, permissionMode: 'dontAsk' },
  })
  const cancel = () => q.close()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    for await (const m of q) if (m.type === 'result' && m.subtype === 'success') return m.result
    return ''
  } finally {
    signal.removeEventListener('abort', cancel)
    q.close()
  }
}

// Aliases are useful for opening a saved choice. They are not version labels.
// Prefer a concrete wire id, including future releases not yet in the manifest.
type Reported = Pick<
  Awaited<ReturnType<Query['supportedModels']>>[number],
  | 'value'
  | 'displayName'
  | 'resolvedModel'
  | 'supportedEffortLevels'
  | 'supportsEffort'
  | 'supportsFastMode'
>
export function claudeCatalog(rows: Reported[]): ModelOption[] {
  const unique = new Map<string, ModelOption>()
  for (const row of rows) {
    const model = row.resolvedModel?.trim() || row.value
    if (!model || model === 'default' || model.length > 128) continue
    const prior = unique.get(model)
    const aliases = Array.from(new Set([...(prior?.aliases ?? []), row.value]))
    const info = labels.label('claude', model)
    const canonical = model.replace(/-\d{8}$/, '').match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?(.*)$/i)
    const name =
      info?.name ??
      (canonical
        ? 'Claude ' +
          canonical[1][0].toUpperCase() +
          canonical[1].slice(1) +
          ' ' +
          canonical[2] +
          (canonical[3] ? '.' + canonical[3] : '') +
          canonical[4]
        : row.value === 'default'
          ? model
          : row.displayName || model)
    if (prior && row.value === 'default') {
      prior.recommended = true
      prior.aliases = aliases
      continue
    }
    unique.set(model, {
      provider: 'claude',
      model,
      name,
      aliases,
      recommended: aliases.includes('default'),
      legacy: info?.status === 'legacy',
      efforts: row.supportsEffort === false ? [] : [...new Set(row.supportedEffortLevels ?? [])],
      defaultEffort: '',
      tiers: row.supportsFastMode ? [{ id: 'fast', name: 'Fast' }] : [],
    })
  }
  return [...unique.values()].sort(
    (a, b) => Number(b.recommended) - Number(a.recommended) || Number(a.legacy) - Number(b.legacy),
  )
}
