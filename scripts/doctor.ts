import { Codex } from '../packages/agents/src/codexAdapter'
import { Attachments } from '../packages/storage/src/attachments'
import { execFileSync } from 'node:child_process'
const a = new Codex(new Attachments(), process.cwd())
const readiness = await a.discover()
console.log({
  node: process.version,
  sqlite: process.versions.sqlite,
  mac: execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
  arch: process.arch,
  chrome: execFileSync(
    'defaults',
    ['read', '/Applications/Google Chrome.app/Contents/Info', 'CFBundleShortVersionString'],
    { encoding: 'utf8' },
  ).trim(),
  ...readiness,
  model: a.selected,
  turns: 0,
})
if (readiness.localUseEligibility !== 'eligible') process.exitCode = 1
