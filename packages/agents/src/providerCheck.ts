import { statSync, accessSync, constants, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, isAbsolute } from 'node:path'
import type { Choice } from './catalog'
export type Editor = Choice['provider']
export type Availability =
  'Checking' | 'Not installed' | 'Sign in' | 'Loading models' | 'Unavailable' | 'Ready'
export function readiness(status: {
  installed: boolean
  auth: string
  localUseEligibility: string
}): Availability {
  if (!status.installed) return 'Not installed'
  if (status.auth === 'sign-in-required') return 'Sign in'
  return status.localUseEligibility === 'eligible' ? 'Ready' : 'Unavailable'
}
export function executable(
  name: Editor | 'agy' | 'kiro-cli',
  home = homedir(),
  path = process.env.PATH ?? '',
) {
  const nvm = join(home, '.nvm/versions/node')
  let versions: string[] = []
  try {
    versions = readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  } catch {}
  for (const dir of new Set([
    ...path.split(':'),
    join(home, '.local/bin'),
    join(home, '.opencode/bin'),
    join(home, '.antigravity/antigravity/bin'),
    join(home, '.bun/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...versions.map((v) => join(nvm, v, 'bin')),
  ])) {
    if (!isAbsolute(dir)) continue
    const bin = join(dir, name)
    try {
      accessSync(bin, constants.X_OK)
      if (statSync(bin).isFile()) return bin
    } catch {}
  }
}
export function cliPath(bin: string) {
  return [dirname(bin), process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
    .filter(Boolean)
    .join(':')
}
// Check providers independently. A failure in one CLI must never hide another.
export async function probe<T>(
  load: (announce: (v: Availability) => void) => Promise<T | undefined>,
  announce: (v: Availability) => void,
) {
  let status: Availability = 'Checking'
  const state = (v: Availability) => {
    status = v
    announce(v)
  }
  state('Checking')
  for (let i = 0; i < 2; i++) {
    try {
      const value = await load(state)
      if (value) {
        state('Ready')
        return value
      }
    } catch {}
    if (['Not installed', 'Sign in'].includes(status)) return
    if (!i) await new Promise((r) => setTimeout(r, 400))
  }
  state('Unavailable')
}
