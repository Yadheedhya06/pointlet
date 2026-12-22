import { globSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const [suite, ...names] = process.argv.slice(2).filter((x) => x !== '--')
const groups = {
  unit: ['contracts', 'context', 'source', 'agents', 'validation', 'skills'],
  integration: ['workspaces', 'host', 'storage'],
  browser: ['browser'],
}
const paths = groups[suite]
  .flatMap((x) => globSync('tests/' + x + '/*.{test,spec}.ts'))
  .filter((x) => !names.length || names.some((n) => x.includes(n)))
if (!paths.length) throw Error('No matching tests yet')
process.exit(
  spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...paths], {
    stdio: 'inherit',
  }).status ?? 1,
)
