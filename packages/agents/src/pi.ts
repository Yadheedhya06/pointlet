import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Choice, ModelOption } from './catalog'
const models = z.object({
  models: z
    .array(
      z.object({
        provider: z.string().min(1),
        id: z.string().min(1),
        name: z.string().optional(),
        input: z.array(z.string()),
      }),
    )
    .max(3000),
})
// Pi uses its own newline RPC. Disable project extensions, MCP, shell tools
// and session files. Discovery never submits a prompt or chooses an account.
export async function connectPi(
  bin: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  choice?: Choice,
  discover = false,
) {
  const child = spawn(
    bin,
    [
      '--mode',
      'rpc',
      '--no-session',
      '--no-extensions',
      '--no-mcp',
      ...(!choice || discover ? ['--no-tools'] : ['--tools', 'read,grep,find,ls,edit,write']),
    ],
    { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const id = randomUUID()
  let pending:
    { id: string; type: string; ok: (data: unknown) => void; fail: (error: Error) => void } | undefined
  let end: PromiseWithResolvers<string> | undefined
  const lines = createInterface({ input: child.stdout })
  const lost = () => {
    const error = Error('PROVIDER_DISCONNECTED')
    pending?.fail(error)
    end?.reject(error)
  }
  child.on('error', lost)
  child.once('exit', lost)
  child.stdin.on('error', lost)
  lines.on('line', (line) => {
    try {
      const msg = JSON.parse(line)
      if (msg.type === 'response' && pending && msg.id === pending.id && msg.command === pending.type) {
        if (msg.success === true) pending.ok(msg.data)
        else pending.fail(Error('PROVIDER_NOT_READY'))
      } else if (msg.type === 'agent_end' && end) {
        const last = Array.isArray(msg.messages)
          ? msg.messages.findLast((m: any) => m.role === 'assistant')
          : null
        if (!last || last.stopReason === 'error' || last.stopReason === 'aborted')
          end.reject(Error('PROVIDER_OUTCOME_UNKNOWN'))
        else
          end.resolve(
            last.content
              .filter((p: any) => p.type === 'text')
              .map((p: any) => p.text)
              .join('')
              .slice(-16000),
          )
      }
    } catch {
      lost()
    }
  })
  const close = () => {
    lines.close()
    child.stdin.end()
    if (child.exitCode === null && !child.killed) child.kill()
  }
  async function request(type: string, params = {}) {
    if (pending || child.exitCode !== null) throw Error('PROVIDER_DISCONNECTED')
    const waiter = Promise.withResolvers<unknown>()
    const key = randomUUID()
    pending = { type, id: key, ok: waiter.resolve, fail: waiter.reject }
    const timer = setTimeout(() => waiter.reject(Error('PROVIDER_NOT_READY')), 10000)
    try {
      child.stdin.write(JSON.stringify({ id: key, type, ...params }) + '\n')
      return await waiter.promise
    } finally {
      clearTimeout(timer)
      pending = undefined
    }
  }
  try {
    const list = models
      .parse(await request('get_available_models'))
      .models.filter((m) => m.input.includes('image') && m.input.includes('text'))
    const catalog: ModelOption[] = list.map((m) => ({
      provider: 'pi',
      model: m.provider + '/' + m.id,
      name: (m.name || m.id) + ' · ' + m.provider,
      efforts: [],
      tiers: [],
      defaultEffort: '',
      needsOptions: true,
    }))
    if (choice) {
      const idx = catalog.findIndex((m) => m.model === choice.model)
      if (idx < 0) throw Error('PROVIDER_NOT_READY')
      const target = list[idx]
      await request('set_model', { provider: target.provider, modelId: target.id })
      const state = z
        .object({
          model: z.object({ provider: z.literal(target.provider), id: z.literal(target.id) }),
          thinkingLevel: z.string().optional(),
        })
        .parse(await request('get_state'))
      const { levels } = z
        .object({ levels: z.array(z.string().max(32)) })
        .parse(await request('get_available_thinking_levels'))
      Object.assign(catalog[idx], {
        efforts: levels,
        defaultEffort: state.thinkingLevel ?? '',
        needsOptions: false,
      })
      if (choice.effort) {
        if (!levels.includes(choice.effort)) throw Error('PROVIDER_NOT_READY')
        await request('set_thinking_level', { level: choice.effort })
        z.object({ thinkingLevel: z.literal(choice.effort) }).parse(await request('get_state'))
      }
    }
    return {
      id,
      close,
      catalog,
      cancel: async () => {
        child.stdin.write('{"type":"abort"}\n')
      },
      async send(message: string, images: { type: 'image'; data: string; mimeType: string }[]) {
        end = Promise.withResolvers<string>()
        try {
          const [, reply] = await Promise.all([request('prompt', { message, images }), end.promise])
          return reply
        } finally {
          end = undefined
        }
      },
    }
  } catch (e) {
    close()
    throw e
  }
}
