import { z } from 'zod'
import bundled from './model-labels.json'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelOption } from './catalog'
const metadata = z.object({
  models: z
    .array(
      z.object({
        slug: z.string().min(1).max(128),
        name: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/),
        status: z.enum(['legacy', 'current']),
      }),
    )
    .min(1)
    .max(400),
})
const schema = z.object({
  version: z.literal(1),
  updatedAt: z.iso.datetime(),
  providers: z.object({ codex: metadata, claudeAgent: metadata, antigravity: metadata }),
})
const source =
  'https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/provider/model-manifest.json'
export class Labels {
  private value = schema.parse(bundled)
  private checking?: Promise<void>
  private last = 0
  load(home: string) {
    try {
      this.accept(JSON.parse(readFileSync(join(home, 'model-labels.json'), 'utf8')))
    } catch {}
  }
  accept(input: unknown) {
    const data = schema.safeParse(input)
    if (!data.success) return false
    const ts = Date.parse(data.data.updatedAt)
    if (ts <= Date.parse(this.value.updatedAt) || ts > Date.now() + 60000) return false
    this.value = data.data
    return true
  }
  refresh(home: string, fetcher = fetch) {
    if (this.checking) return this.checking
    if (Date.now() - this.last < 300000) return Promise.resolve()
    this.last = Date.now()
    this.checking = (async () => {
      const r = await fetcher(source, {
        signal: AbortSignal.timeout(5000),
        credentials: 'omit',
        redirect: 'error',
      })
      if (!r.ok || !r.body) return
      const reader = r.body.getReader()
      let length = 0
      const parts: Uint8Array[] = []
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        length += chunk.value.length
        if (length > 512000) {
          await reader.cancel()
          return
        }
        parts.push(chunk.value)
      }
      if (!this.accept(JSON.parse(Buffer.concat(parts).toString()))) return
      const dest = join(home, 'model-labels.json')
      writeFileSync(dest + '.tmp', JSON.stringify(this.value), { mode: 0o600 })
      renameSync(dest + '.tmp', dest)
    })()
      .catch(() => {})
      .finally(() => {
        this.checking = undefined
      })
    return this.checking
  }
  label(provider: ModelOption['provider'], id: string) {
    const p = provider === 'claude' ? 'claudeAgent' : provider
    if (p !== 'claudeAgent' && p !== 'codex' && p !== 'antigravity') return
    return this.value.providers[p].models.find((x) => x.slug === id.replace(/-\d{8}$/, ''))
  }
}
export const labels = new Labels()
