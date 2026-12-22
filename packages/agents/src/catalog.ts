import { editors } from '../../contracts/src/providers'
import { z } from 'zod'
export const choice = z.strictObject({
  provider: z.enum(editors),
  model: z.string().min(1).max(256),
  effort: z.string().max(32),
  tier: z.string().max(60),
})
export type Choice = z.infer<typeof choice>
export type ModelOption = {
  provider: Choice['provider']
  model: string
  needsOptions?: boolean
  effortLabels?: Record<string, string>
  aliases?: string[]
  recommended?: boolean
  legacy?: boolean
  name: string
  efforts: string[]
  defaultEffort: string
  tiers: { id: string; name: string }[]
}
export function defaultChoice(m: ModelOption): Choice {
  return {
    provider: m.provider,
    model: m.model,
    effort: m.efforts.includes('high')
      ? 'high'
      : m.efforts.includes(m.defaultEffort)
        ? m.defaultEffort
        : (m.efforts[0] ?? ''),
    tier: '',
  }
}
export function resolveChoice(catalog: ModelOption[], input: unknown) {
  const c = choice.parse(input)
  const m = catalog.find(
    (m) => m.provider === c.provider && (m.model === c.model || m.aliases?.includes(c.model)),
  )
  if (
    !m ||
    !(m.efforts.length ? m.efforts.includes(c.effort) : !c.effort) ||
    (c.tier && !m.tiers.some((t) => t.id === c.tier))
  )
    throw Error('PROVIDER_NOT_READY')
  return { ...c, model: m.model }
}
