import { z } from 'zod'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((x) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(x.replaceAll('\n', '')))
const rule = text(500).optional()
export const preferences = z.strictObject({
  name: text(40).refine((n) => !n.includes('\n')),
  custom: z.strictObject({ responsive: rule, layout: rule, typography: rule, visual: rule }),
})
export type Preferences = z.infer<typeof preferences>
export function loadPreferences(home: string): Preferences {
  try {
    return preferences.parse(JSON.parse(readFileSync(join(home, 'preferences.json'), 'utf8')))
  } catch {
    return { name: '', custom: {} }
  }
}
export function savePreferences(home: string, input: unknown) {
  const data = preferences.parse(input)
  const temp = join(home, randomUUID() + '.tmp')
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  renameSync(temp, join(home, 'preferences.json'))
  return data
}
