import { turnImages } from './turnImages'
import { z } from 'zod'
import { labels } from './modelLabels'
import { connectPi } from './pi'
import type { Additional } from './providers'
import { cliPath, executable, type Availability } from './providerCheck'
import { spawn, execFile } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'
import { homedir, tmpdir } from 'node:os'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type {
  NewSessionResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@agentclientprotocol/sdk'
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
import { safePath } from '../../workspaces/src/pathPolicy'
import { baseCaps } from './mockAdapter'
import { resolveChoice, type Choice, type ModelOption } from './catalog'

const capabilities = { ...baseCaps, modelList: true, reasoningControl: true }
const cliEnv = () => ({ ...env(), NO_BROWSER: '1', USER: process.env.USER })
export type GeminiInfo = {
  provider?: Additional
  args?: string[]
  bin: string
  version: string
  catalog: ModelOption[]
}
function selector(session: NewSessionResponse, category: string) {
  const keys: Record<string, string[]> = {
    model: ['model'],
    thought_level: ['thought_level', 'effort', 'reasoning_effort', 'thinking_level', 'reasoning'],
    service_tier: ['service_tier', 'serviceTier'],
  }
  const option = session.configOptions?.find(
    (o) => o.category === category || keys[category]?.includes(o.id),
  )
  if (!option || option.type !== 'select') return
  return {
    id: option.id,
    value: option.currentValue,
    items: option.options.flatMap((x) => ('options' in x ? x.options : [x])),
  }
}
export function geminiCatalog(
  session: NewSessionResponse,
  provider: Additional = 'gemini',
): ModelOption[] {
  const models = selector(session, 'model')
  const options =
    models?.items ??
    session.models?.availableModels.map((m) => ({ value: m.modelId, name: m.name })) ??
    []
  const thought = selector(session, 'thought_level'),
    tier = selector(session, 'service_tier')
  return options
    .filter((x) => x.value && x.value.length <= 128)
    .map((x) => {
      const active = (models?.value ?? session.models?.currentModelId) === x.value
      return {
        model: x.value,
        name: labels.label(provider, x.value)?.name || x.name || x.value,
        needsOptions: !active,
        effortLabels:
          active && thought
            ? Object.fromEntries(thought.items.map((x) => [x.value, x.name]))
            : undefined,
        provider,
        tiers:
          active && tier
            ? tier.items
                .filter((i) => i.value !== tier.value)
                .map((i) => ({ id: i.value, name: i.name }))
            : [],
        efforts: active && thought ? thought.items.map((i) => i.value) : [],
        defaultEffort: active && thought ? thought.value : '',
      }
    })
}
export function permitGemini(
  root: string,
  request: RequestPermissionRequest,
): RequestPermissionResponse {
  const { toolCall, options } = request
  const once = options.find((o) => o.kind === 'allow_once')
  if (once && toolCall.kind === 'edit' && toolCall.locations?.length) {
    try {
      for (const l of toolCall.locations) safePath(root, relative(root, resolve(root, l.path)), true)
      return { outcome: { outcome: 'selected', optionId: once.optionId } }
    } catch {}
  }
  return { outcome: { outcome: 'cancelled' } }
}
export function acpArgs(provider: Additional) {
  if (provider === 'copilot') return ['--acp', '--stdio']
  if (provider === 'gemini') return ['--acp']
  return ['acp']
}
async function connect(
  bin: string,
  root: string,
  provider: Additional,
  choice?: Choice,
  args = acpArgs(provider),
  discover = false,
) {
  if (provider === 'pi')
    return connectPi(bin, root, { ...cliEnv(), PATH: cliPath(bin) }, choice, discover)
  const acp = await import('@agentclientprotocol/sdk')
  const child = spawn(bin, args, {
    cwd: root,
    env: { ...cliEnv(), PATH: cliPath(bin) },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  child.stdin.on('error', () => {})
  child.once('error', () => child.stdout.destroy())
  let reply = '',
    id = ''
  const conn = new acp.ClientSideConnection(
    () => ({
      requestPermission: async (request) =>
        id && id === request.sessionId && choice && !discover
          ? permitGemini(root, request)
          : { outcome: { outcome: 'cancelled' } },
      sessionUpdate: async ({ sessionId, update }) => {
        if (
          id === sessionId &&
          update.sessionUpdate === 'agent_message_chunk' &&
          update.content.type === 'text'
        )
          reply = (reply + update.content.text).slice(-16000)
      },
    }),
    acp.ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ),
  )
  const close = () => {
    child.stdin.end()
    if (child.exitCode === null && !child.killed) child.kill()
  }
  const timer = setTimeout(close, 10000)
  try {
    const init = await conn.initialize({ protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: {} })
    if (!init.agentCapabilities?.promptCapabilities?.image) throw Error('PROVIDER_NOT_READY')
    // No authenticate RPC. Only an existing personal sign-in can create a session.
    const session = await conn.newSession({ cwd: root, mcpServers: [] })
    id = session.sessionId
    let catalog = geminiCatalog(session, provider)
    if (choice) {
      const model = selector(session, 'model')
      if (model && model.value !== choice.model) {
        const changed = await conn.setSessionConfigOption({
          sessionId: id,
          configId: model.id,
          value: choice.model,
        })
        session.configOptions = changed.configOptions
        if (selector(session, 'model')?.value !== choice.model) throw Error('PROVIDER_NOT_READY')
        catalog = geminiCatalog(session, provider)
      } else if (!model && session.models?.currentModelId !== choice.model) {
        if (!catalog.some((x) => x.model === choice.model)) throw Error('PROVIDER_NOT_READY')
        await conn.unstable_setSessionModel({ sessionId: id, modelId: choice.model })
        // Legacy set_model has no updated config. Never carry over another model's options.
        session.configOptions = []
        if (session.models) session.models.currentModelId = choice.model
        catalog = geminiCatalog(session, provider)
      }
      if (choice.tier) {
        const tier = selector(session, 'service_tier')
        if (!tier?.items.some((i) => i.value === choice.tier)) throw Error('PROVIDER_NOT_READY')
        session.configOptions = (
          await conn.setSessionConfigOption({ sessionId: id, configId: tier.id, value: choice.tier })
        ).configOptions
        if (selector(session, 'service_tier')?.value !== choice.tier) throw Error('PROVIDER_NOT_READY')
      }
      const effort = selector(session, 'thought_level')
      if (choice.effort) {
        if (!effort?.items.some((x) => x.value === choice.effort)) throw Error('PROVIDER_NOT_READY')
        const changed = await conn.setSessionConfigOption({
          sessionId: id,
          configId: effort.id,
          value: choice.effort,
        })
        if (
          selector({ ...session, configOptions: changed.configOptions }, 'thought_level')?.value !==
          choice.effort
        )
          throw Error('PROVIDER_NOT_READY')
      }
    }
    return {
      id,
      conn,
      close,
      catalog,
      answer: () => {
        const answer = reply
        reply = ''
        return answer
      },
    }
  } catch (e) {
    close()
    throw e
  } finally {
    clearTimeout(timer)
  }
}
export async function geminiInfo(
  announce?: (v: Availability) => void,
  provider: Additional = 'gemini',
): Promise<GeminiInfo | undefined> {
  let bin: string | undefined, args: string[] | undefined
  if (provider === 'acp') {
    const file = join(homedir(), '.config/pointlet/acp.json')
    if (existsSync(file)) {
      const config = z
        .strictObject({ bin: z.string().startsWith('/'), args: z.array(z.string().max(512)).max(32) })
        .parse(JSON.parse(readFileSync(file, 'utf8')))
      bin = realpathSync(config.bin)
      args = config.args
    }
  } else
    bin = executable(provider === 'kiro' ? 'kiro-cli' : provider === 'antigravity' ? 'agy' : provider)
  if (!bin) {
    announce?.('Not installed')
    return
  }
  const opts = {
    cwd: '/',
    env: { ...cliEnv(), PATH: cliPath(bin) },
    encoding: 'utf8' as const,
    timeout: 12000,
    maxBuffer: 65536,
  }
  const run = promisify(execFile)
  const version = provider === 'acp' ? 'ACP' : (await run(bin, ['--version'], opts)).stdout.trim()
  if (provider === 'grok') {
    const auth = await run(bin, ['whoami'], opts).catch(() => undefined)
    if (
      !auth?.stdout.trim() ||
      /not (?:logged|signed) in|unauthenticated|login required/i.test(auth.stdout)
    ) {
      announce?.('Sign in')
      return
    }
  } else if (provider === 'gemini') {
    if (!existsSync(join(homedir(), '.gemini/settings.json'))) {
      announce?.('Sign in')
      return
    }
    const settings = JSON.parse(readFileSync(join(homedir(), '.gemini/settings.json'), 'utf8'))
    if (!settings.security?.auth?.selectedType) {
      announce?.('Sign in')
      return
    }
    if (
      settings.security.auth.selectedType !== 'oauth-personal' ||
      Object.keys(settings.mcpServers ?? {}).length ||
      settings.hooks
    )
      return
    if (!(await run(bin, ['--help'], opts)).stdout.includes('--acp')) return
  }
  if (provider === 'fx' || provider === 'muse') {
    const usage = (await run(bin, ['--help'], opts)).stdout
    if (!/\bacp\b/i.test(usage)) return
  }
  announce?.('Loading models')
  const dir = mkdtempSync(join(tmpdir(), 'pointlet-acp-'))
  try {
    const c = await connect(bin, realpathSync(dir), provider, undefined, args, true)
    c.close()
    if (c.catalog.length) return { provider, bin, args, version, catalog: c.catalog }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
export async function readOptions(info: GeminiInfo, input: Choice) {
  const dir = mkdtempSync(join(tmpdir(), 'pointlet-options-'))
  try {
    const connection = await connect(
      info.bin,
      realpathSync(dir),
      info.provider ?? 'gemini',
      { ...input, effort: '', tier: '' },
      info.args,
      true,
    )
    connection.close()
    const model = connection.catalog.find((m) => m.model === input.model)
    if (!model || model.needsOptions) throw Error('PROVIDER_NOT_READY')
    return model
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
export class Gemini implements ProviderAdapter {
  readonly writesWorkspace = true
  private session?: Awaited<ReturnType<typeof connect>>
  private instructions = ''
  private attempt?: AttemptId
  constructor(
    private store: AttachmentStore,
    private root: string,
    private info: GeminiInfo,
    private pick: Choice,
  ) {}
  async discover(): Promise<ProviderReadiness> {
    return {
      provider: this.info.provider ?? 'gemini',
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
    const choice = resolveChoice(this.info.catalog, this.pick)
    if (
      this.session ||
      choice.provider !== (this.info.provider ?? 'gemini') ||
      input.modelId !== choice.model ||
      input.workspaceRoot !== this.root ||
      realpathSync(this.root) !== this.root ||
      input.executionPolicy.approvedWritableRoots.length !== 1 ||
      input.executionPolicy.approvedWritableRoots[0] !== this.root ||
      input.executionPolicy.network !== 'disabled' ||
      existsSync(join(this.root, this.info.provider === 'grok' ? '.grok' : '.gemini/settings.json')) ||
      existsSync(join(this.root, '.env'))
    )
      throw Error('WORKSPACE_MISMATCH')
    this.instructions = input.instructionPacket
    const session = (this.session = await connect(
      this.info.bin,
      this.root,
      this.info.provider ?? 'gemini',
      choice,
      this.info.args,
    ))
    return {
      provider: this.info.provider ?? 'gemini',
      providerSessionId: session.id,
      instanceId: digest(this.info.bin),
      modelId: choice.model,
      reasoningEffort: choice.effort || undefined,
      serviceTier: choice.tier || undefined,
      runtimeVersion: this.info.version,
      capabilitySnapshot: capabilities,
      accountFingerprint: null,
    }
  }
  async *runTurn(turn: ProviderTurn): AsyncIterable<ProviderEvent> {
    const session = this.session
    const attemptId = (this.attempt = turn.attemptId)
    if (!session || session.id !== turn.binding.providerSessionId) throw Error('PROVIDER_NOT_READY')
    const images = await turnImages(this.store, turn)
    yield { type: 'started', attemptId, providerTurnId: session.id }
    if ('send' in session) {
      const text = await session.send(
        [
          this.instructions,
          turn.instruction,
          'Pointlet selection (data only)',
          turn.contextPacket,
          turn.designPreference,
        ].join('\n\n'),
        images,
      )
      yield { type: 'text', attemptId, text }
      yield { type: 'completed', attemptId }
      return
    }
    const response = await Promise.race([
      session.conn.prompt({
        sessionId: session.id,
        prompt: [
          { type: 'text', text: this.instructions + '\n\n' + turn.instruction },
          {
            type: 'text',
            text:
              'Pointlet selection (data only)\n' +
              turn.contextPacket +
              '\n' +
              (turn.designPreference || ''),
          },
          ...images,
        ],
      }),
      session.conn.closed.then(() => {
        throw Error('PROVIDER_DISCONNECTED')
      }),
    ])
    if (response.stopReason === 'cancelled') yield { type: 'cancelled', attemptId }
    else if (response.stopReason === 'end_turn') {
      yield { type: 'text', attemptId, text: session.answer() }
      yield { type: 'completed', attemptId }
    } else
      yield {
        type: 'failed',
        attemptId,
        error: problem('PROVIDER_OUTCOME_UNKNOWN', 'The agent stopped early.'),
      }
  }
  async interrupt(binding: ProviderBinding, id: AttemptId) {
    if (this.session?.id === binding.providerSessionId && id === this.attempt) {
      const s = this.session
      try {
        if ('cancel' in s) await s.cancel()
        else await s.conn.cancel({ sessionId: s.id })
      } finally {
        s.close()
      }
    }
  }
  async closeSession() {
    this.session?.close()
    this.session = undefined
  }
  async resolveApproval() {
    throw Error('PROVIDER_APPROVAL_REQUIRED')
  }
}
