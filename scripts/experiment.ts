import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { z } from 'zod'
const { values: args } = parseArgs({
  args: process.argv.slice(2).filter((x) => x !== '--'),
  options: { config: { type: 'string' }, case: { type: 'string' }, live: { type: 'boolean' } },
})
const input = z
  .strictObject({
    target: z.literal('react-vite'),
    case: z.literal('TC-LIVE-001'),
    maximumTurns: z.literal(1),
    automaticRepairs: z.literal(0),
  })
  .parse(JSON.parse(readFileSync(args.config ?? 'fixtures/proof.json', 'utf8')))
if (args.case !== input.case)
  throw Error(
    'Specify --case TC-LIVE-001. Only the synthetic fixture is eligible for automated submission.',
  )
execFileSync('pnpm', ['build'], { stdio: 'inherit' })
execFileSync('pnpm', ['exec', 'electron', 'dist/smoke.cjs', ...(args.live ? ['--live'] : [])], {
  stdio: 'inherit',
})
