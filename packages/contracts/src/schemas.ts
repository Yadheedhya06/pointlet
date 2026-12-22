import Ajv from 'ajv/dist/2020'
import schema from './pointlet-project.schema.json'
import type { ProjectConfig, Digest, ISODateTime, ErrorCode, PointletError } from './index'
import { createHash, randomUUID } from 'node:crypto'
export function id<T extends string>(): T {
  return randomUUID() as unknown as T
}
export const now = () => new Date().toISOString() as ISODateTime
export const digest = (data: string | Uint8Array) =>
  createHash('sha256').update(data).digest('hex') as Digest
export { relative } from './relative'
import { relative } from './relative'
export function problem(code: ErrorCode, message: string, nextAction = 'Select again'): PointletError {
  return { code, message, nextAction, diagnosticId: id(), recoverable: true }
}
const check = new Ajv().compile<ProjectConfig>(schema)
export function parseProjectConfig(input: unknown): ProjectConfig {
  if (!check(input)) throw Error('Invalid project configuration at ' + check.errors?.[0]?.instancePath)
  const f = input.frontend
  if (f.appRoot !== '.') relative(f.appRoot)
  for (const route of [f.route, f.readinessPath])
    if (!/^\/(?!\/)[a-zA-Z0-9._/-]*$/.test(route)) throw Error('Invalid local route')
  for (const c of [f.install, f.start, ...input.validation])
    if (c && (!/^(npm|pnpm|yarn|bun|node)$/.test(c.executable) || c.args.some((a) => a.includes('\0'))))
      throw Error('Unsupported command')
  return structuredClone(input)
}
