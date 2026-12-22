import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import { readFile, stat, readdir, realpath } from 'node:fs/promises'
import { parseDocument } from 'yaml'
import { designRelated, fields } from './designRelevance'

export type Extension = { name: string; provider: string; source: string; active: boolean }
const entries = async (p: string) =>
  (await readdir(p, { withFileTypes: true }).catch(() => []))
    .filter((x) => x.isDirectory() || x.isSymbolicLink())
    .map((x) => x.name)
const file = async (p: string) => {
  try {
    const s = await stat(p)
    if (s.isFile() && s.size <= 2_000_000) return await readFile(p, 'utf8')
  } catch {}
  return ''
}
// Only structured metadata can affect visibility. Never evaluate plugin code,
// parse instruction bodies as metadata or send the descriptions to the renderer.
function yaml(text: string) {
  if (!text || text.length > 32_768) return {}
  try {
    const doc = parseDocument(text, { logLevel: 'silent' })
    if (!doc.errors.length) return fields(doc.toJS({ maxAliasCount: 0 }))
  } catch {}
  return {}
}
async function manifest(path: string) {
  try {
    return fields(JSON.parse(await file(path)))
  } catch {
    return {}
  }
}
function label(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 100) : fallback
}

export async function inventory(home = homedir(), root?: string) {
  const skills: Extension[] = [],
    plugins: Extension[] = []
  const visited = new Map<string, boolean>()
  const codex = join(home, '.codex'),
    claude = join(home, '.claude'),
    gemini = join(home, '.gemini')
  const scan = async (
    path: string,
    provider: string,
    source: string,
    active = true,
    depth = 0,
  ): Promise<boolean> => {
    if (depth > 5) return false
    const dir = await realpath(path).catch(() => '')
    if (!dir) return false
    const key = provider + ':' + dir
    if (visited.has(key)) return visited.get(key)!
    visited.set(key, false)
    const skill = await file(join(path, 'SKILL.md'))
    let matches = false
    if (skill) {
      const header = skill
        .slice(0, 32_768)
        .match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
      const meta = yaml(header?.[1] ?? '')
      const name = label(meta.name, basename(path))
      matches =
        designRelated({ name }, meta) ||
        designRelated(yaml(await file(join(path, 'agents', 'openai.yaml'))))
      if (matches) skills.push({ name, provider, source, active })
    } else {
      for (const child of await entries(path)) {
        if (['.git', 'node_modules', 'dist', 'assets', 'scripts', 'references'].includes(child)) continue
        if (await scan(join(path, child), provider, source, active, depth + 1)) matches = true
      }
    }
    visited.set(key, matches)
    return matches
  }
  for (const [title, folder] of [
    ['Codex', '.codex'],
    ['Claude Code', '.claude'],
    ['Gemini', '.gemini'],
    ['Grok Build', '.grok'],
    ['Antigravity', '.gemini/antigravity'],
    ['Kiro', '.kiro'],
    ['OpenCode', '.config/opencode'],
    ['Pi', '.pi/agent'],
    ['Muse Code', '.muse'],
    ['fx', '.fx'],
    ['GitHub Copilot', '.copilot'],
  ]) {
    await scan(join(home, folder, 'skills'), title, 'Personal')
    if (root) await scan(join(root, folder, 'skills'), title, 'Project')
  }
  await scan(join(home, '.agents', 'skills'), 'Shared', 'Personal')
  if (root) await scan(join(root, '.agents', 'skills'), 'Shared', 'Project')
  const config = await file(join(codex, 'config.toml'))
  const flags = new Map(
    Array.from(config.matchAll(/^\[plugins\.["']([^"'\n]+)["']\]([^\[]*)/gm), (m) => [
      m[1],
      !/enabled\s*=\s*false/.test(m[2]),
    ]),
  )
  let installed: Record<string, { installPath: string }[]> = {}
  try {
    installed = JSON.parse(await file(join(claude, 'plugins', 'installed_plugins.json'))).plugins ?? {}
  } catch {}
  const cache = join(codex, 'plugins', 'cache')
  for (const marketplace of await entries(cache)) {
    for (const name of await entries(join(cache, marketplace))) {
      const dir = join(cache, marketplace, name),
        key = name + '@' + marketplace
      const version = (await entries(dir)).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true }),
      )[0]
      if (!version) continue
      const active = flags.get(key) ?? false
      const path = join(dir, version)
      const meta = await manifest(join(path, '.codex-plugin', 'plugin.json'))
      const display = label(fields(meta.interface).displayName, label(meta.name, name))
      flags.delete(key)
      const child = await scan(join(path, 'skills'), 'Codex', display, active)
      if (child || designRelated({ name }, meta))
        plugins.push({ name: display, provider: 'Codex', source: marketplace, active })
    }
  }
  for (const [key, active] of flags) {
    const [name, source] = key.split('@')
    if (designRelated({ name }))
      plugins.push({ name, provider: 'Codex', source: source || 'Configured', active })
  }
  for (const [key, versions] of Object.entries(installed)) {
    const [name, source] = key.split('@')
    let matches = designRelated({ name })
    if (Array.isArray(versions)) {
      for (const x of versions) {
        if (typeof x?.installPath !== 'string') continue
        const meta = await manifest(join(x.installPath, '.claude-plugin', 'plugin.json'))
        const child = await scan(join(x.installPath, 'skills'), 'Claude Code', name)
        if (child || designRelated(meta)) matches = true
      }
    }
    if (matches)
      plugins.push({ name, provider: 'Claude Code', source: source || 'Installed', active: true })
  }
  for (const name of await entries(join(gemini, 'extensions'))) {
    const path = join(gemini, 'extensions', name)
    const meta = await manifest(join(path, 'gemini-extension.json'))
    const child = await scan(join(path, 'skills'), 'Gemini', name)
    if (child || designRelated({ name }, meta))
      plugins.push({ name, provider: 'Gemini', source: 'Installed', active: true })
  }
  const sort = (a: Extension, b: Extension) =>
    a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name)
  return { skills: skills.sort(sort), plugins: plugins.sort(sort) }
}
