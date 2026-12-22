import { cliPath } from './providerCheck'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import type { ClientRequest } from './generated/ClientRequest'
import type { CommandExecutionRequestApprovalResponse } from './generated/v2/CommandExecutionRequestApprovalResponse'
import type { PermissionsRequestApprovalResponse } from './generated/v2/PermissionsRequestApprovalResponse'
import { env } from '../../workspaces/src/workspaceService'
const message = z
  .object({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string().optional(),
    params: z.unknown().optional(),
    result: z.unknown().optional(),
    error: z.unknown().optional(),
  })
  .refine((m) => m.method || m.id !== undefined)
type Msg = z.infer<typeof message>
export class Lines {
  private tail = ''
  push(data: string): Msg[] {
    const lines = (this.tail + data).split('\n')
    this.tail = lines.pop()!
    if (this.tail.length > 8000000) throw Error('UNSUPPORTED_VERSION')
    return lines.filter((x) => x.trim()).map((x) => message.parse(JSON.parse(x)))
  }
}
export const model = z.object({
  model: z.string(),
  isDefault: z.boolean(),
  inputModalities: z.array(z.string()),
  displayName: z.string().optional(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).optional(),
  defaultReasoningEffort: z.string().optional(),
  serviceTiers: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
})
export function chooseModel(models: z.infer<typeof model>[], selected: string | null) {
  const pool = models.filter(
    (m) => m.inputModalities.includes('image') && m.inputModalities.includes('text'),
  )
  const choice = selected
    ? pool.find((m) => m.model === selected)
    : (pool.find((m) => m.isDefault) ?? pool[0])
  if (!choice) throw Error('PROVIDER_NOT_READY')
  return choice.model
}
export function denial(
  method: string,
): CommandExecutionRequestApprovalResponse | PermissionsRequestApprovalResponse {
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
  if (!['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method))
    throw Error('PROVIDER_APPROVAL_REQUIRED')
  return { decision: 'decline' }
}
export function classify(s: string) {
  if (/usage.?limit|rate.?limit|quota|429|credits/i.test(s)) return 'PROVIDER_RATE_LIMIT'
  if (/auth|login|sign.?in|401|model.*unavailable/i.test(s)) return 'PROVIDER_NOT_READY'
  return 'PROVIDER_OUTCOME_UNKNOWN'
}
export class RPC {
  private child
  private seq = 0
  private lines = new Lines()
  private pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
  private inbox: Msg[] = []
  private wake = Promise.withResolvers<void>()
  private reason = ''
  constructor(root: string, bin: string) {
    const child = (this.child = spawn(
      bin,
      [
        'app-server',
        '--listen',
        'stdio://',
        '--disable',
        'apps',
        '--disable',
        'hooks',
        '--disable',
        'multi_agent',
        '--disable',
        'multi_agent_v2',
        '-c',
        'web_search="disabled"',
        '-c',
        'mcp_servers={}',
      ],
      {
        cwd: root,
        env: { ...env(), PATH: cliPath(bin) },
        stdio: ['pipe', 'pipe', 'ignore'],
        detached: true,
      },
    ))
    child.on('error', () => this.fail('PROVIDER_NOT_READY'))
    child.on('exit', () => this.fail('PROVIDER_DISCONNECTED'))
    child.stdin.on('error', () => this.fail('PROVIDER_DISCONNECTED'))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      try {
        for (const m of this.lines.push(chunk)) {
          if (m.method && m.id !== undefined) {
            try {
              // A refusal is a valid response. Codex may continue with the
              // existing workspace permissions and report its actual outcome.
              this.send({ id: m.id, result: denial(m.method) })
            } catch {
              this.send({ id: m.id, error: { code: -32601, message: 'Unsupported request' } })
              this.fail('PROVIDER_APPROVAL_REQUIRED')
            }
            continue
          }
          if (typeof m.id === 'number') {
            const p = this.pending.get(m.id)
            if (m.error) p?.fail(Error(classify(JSON.stringify(m.error))))
            else p?.ok(m.result)
          } else if (
            ['turn/completed', 'item/completed', 'thread/tokenUsage/updated', 'error'].includes(
              m.method ?? '',
            )
          ) {
            if (m.method === 'item/completed') {
              // Avoid retaining command output, patch bodies or tool payloads
              // while the host is rendering a preview.
              const item = z.object({ item: z.object({ type: z.string() }) }).safeParse(m.params)
              if (!item.success || !['agentMessage', 'fileChange'].includes(item.data.item.type))
                continue
              if (item.data.item.type === 'fileChange') {
                const data = z
                  .object({
                    threadId: z.string(),
                    turnId: z.string(),
                    item: z.object({ type: z.string(), status: z.string() }),
                  })
                  .safeParse(m.params)
                if (!data.success) continue
                m.params = data.data
              }
            }
            this.inbox.push(m)
            this.wake.resolve()
          }
        }
      } catch {
        this.fail('UNSUPPORTED_VERSION')
      }
    })
  }
  get disconnected() {
    return !!this.reason || this.child.exitCode !== null || this.child.signalCode !== null
  }
  private send(data: unknown) {
    this.child.stdin.write(JSON.stringify(data) + '\n')
  }
  private fail(reason: string) {
    this.reason ||= reason
    this.wake.resolve()
    for (const p of this.pending.values()) p.fail(Error(this.reason))
  }
  async init() {
    await this.call('initialize', {
      clientInfo: { name: 'pointlet_local', title: 'Pointlet', version: '0.1.0' },
      capabilities: null,
    })
    this.send({ method: 'initialized' })
  }
  async call<M extends ClientRequest['method']>(
    method: M,
    params: Extract<ClientRequest, { method: M }>['params'],
    timeout = 20000,
  ) {
    if (this.reason) throw Error(this.reason)
    const id = ++this.seq
    const p = Promise.withResolvers<unknown>()
    this.pending.set(id, { ok: p.resolve, fail: p.reject })
    const timer = setTimeout(() => p.reject(Error('PROVIDER_OUTCOME_UNKNOWN')), timeout)
    try {
      this.send({ id, method, params })
      return await p.promise
    } finally {
      clearTimeout(timer)
      this.pending.delete(id)
    }
  }
  async next() {
    while (!this.inbox.length) {
      if (this.reason) throw Error(this.reason)
      await this.wake.promise
      this.wake = Promise.withResolvers()
    }
    return this.inbox.shift()!
  }
  async close() {
    const p = this.child
    this.fail('PROVIDER_DISCONNECTED')
    if (!p.pid || p.exitCode !== null || p.signalCode !== null) return
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          process.kill(-p.pid!, 'SIGKILL')
        } catch {}
      }, 2500)
      p.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      p.stdin.end()
    })
  }
}
