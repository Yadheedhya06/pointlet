import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { executable, cliPath } from './providerCheck'
import { env } from '../../workspaces/src/workspaceService'

const plans = new Map([
  ['free', 'Free'],
  ['go', 'Go'],
  ['plus', 'Plus'],
  ['pro', 'Pro'],
  ['prolite', 'Pro Lite'],
  ['promax', 'Pro Max'],
  ['team', 'Team'],
  ['business', 'Business'],
  ['enterprise', 'Enterprise'],
  ['edu', 'Edu'],
])
export function codexPlan(type?: string) {
  return type && plans.has(type) ? 'ChatGPT ' + plans.get(type) : ''
}
export function claudePlan(output: string) {
  try {
    const data = JSON.parse(output)
    if (data?.loggedIn !== true) return ''
    return (
      new Map([
        ['max', 'Claude Max'],
        ['pro', 'Claude Pro'],
        ['team', 'Claude Team'],
        ['enterprise', 'Claude Enterprise'],
        ['free', 'Claude Free'],
      ]).get(data.subscriptionType) ?? ''
    )
  } catch {
    return ''
  }
}
export function application(name: string) {
  return ['/Applications', join(homedir(), 'Applications')]
    .map((dir) => join(dir, name + '.app'))
    .find((p) => existsSync(p))
}
// Called only from the preferences window. Never use the connected repository as cwd.
export async function installedTools() {
  const run = promisify(execFile)
  const tools: { name: string; plan: string; app?: string }[] = []
  const options = {
    cwd: '/',
    env: { ...env(), USER: process.env.USER },
    timeout: 4000,
    maxBuffer: 16384,
    encoding: 'utf8' as const,
  }
  const app = application('Claude')
  const cli = executable('claude')
  if (cli) {
    const plan = await run(cli, ['auth', 'status', '--json'], {
      ...options,
      env: { ...options.env, PATH: cliPath(cli) },
      timeout: 15000,
    }).then(
      (r) => claudePlan(r.stdout),
      () => '',
    )
    tools.push({ name: 'Claude Code', plan, app })
  } else if (app) tools.push({ name: 'Claude', plan: '', app })
  for (const name of ['Cursor', 'Windsurf', 'OpenCode']) {
    const path = application(name)
    if (path) tools.push({ name, plan: '', app: path })
  }
  return tools
}
