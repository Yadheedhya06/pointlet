// Deliberately separate from every default test gate. One synthetic request, no retries.
import { Claude, claudeInfo } from '../packages/agents/src/claudeAdapter'
import { defaultChoice } from '../packages/agents/src/catalog'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { copySite, original } from '../tests/support/copySite'
import { git } from '../packages/workspaces/src/workspaceService'

const claude = process.argv.length === 3 && process.argv[2] === '--claude'
if (process.argv.length !== 2 && !claude)
  throw Error('This command only supports the built-in synthetic copy fixture')
const stamp = new Date().toISOString().replaceAll(':', '-')
const dir = join('.private', 'experiments', stamp)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const info = {
  stamp,
  case: 'TC-LIVE-DIRECT-001',
  provider: claude ? 'claude' : 'codex',
  commit: git(process.cwd(), 'rev-parse', 'HEAD'),
  budget: 1,
}
const save = (data: object) =>
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...info, ...data }, null, 2), { mode: 0o600 })
save({ status: 'started' })
console.log('Synthetic evidence', dir)
const { stage, co, untouched, b, close, db } = await copySite(true)
const measure = async (name: string) => {
  await b.page.screenshot({ path: join(dir, name + '.png') })
  return b.page.locator('#heading').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const lines = ['::before', '::after'].map((s) => {
      const x = getComputedStyle(el, s)
      return (
        !['none', 'normal'].includes(x.content) &&
        x.display !== 'none' &&
        x.visibility !== 'hidden' &&
        x.opacity !== '0'
      )
    })
    return {
      left: Math.round(range.getBoundingClientRect().left - el.getBoundingClientRect().left),
      color: getComputedStyle(el).color,
      lines,
      text: el.textContent,
    }
  })
}
let log: Record<string, unknown> = {}
try {
  if (claude) {
    const info = await claudeInfo()
    assert(info)
    const model = info.catalog.find((m) => /sonnet/i.test(m.name))
    assert(model)
    const choice = defaultChoice(model)
    co.adapter = new Claude(co.cap.store, b.w.appRoot, info, choice)
    co.profile.agent.model = choice.model
  }
  const before = await measure('before')
  assert(before.left > 150 && before.lines.every(Boolean))
  await stage('#heading', 1, true)
  const req = await co.request(
    'Remove the lines on both sides, align the words to the left and make them grey',
  )
  assert.equal(db.history(co.session.sessionId).length, 0)
  await co.submit(req)
  await co.done
  const run = co.latest!
  log = {
    model: run.binding?.modelId,
    effort: run.binding?.reasoningEffort,
    version: run.binding?.runtimeVersion,
    turns: run.turn ? 1 : 0,
    usage: run.usage,
    state: run.state,
    issue: run.issue,
    reply: run.agentMessage,
    paths: run.agentPaths,
    before,
  }
  save({ status: 'checking', ...log })
  console.log(JSON.stringify(log))
  assert.equal(run.state, 'ready-to-review')
  assert(run.diff)
  writeFileSync(join(dir, 'agent.diff'), run.diff, { mode: 0o600 })
  const after = await measure('after')
  await co.undo(req.changeRequestId)
  const undo = await measure('undo')
  log = { ...log, after, undo }
  assert.equal(after.text, before.text)
  assert.equal(after.left, 0)
  assert(!after.lines.some(Boolean))
  const rgb = after.color.match(/\d+/g)!.map(Number)
  assert(Math.max(...rgb) - Math.min(...rgb) < 25 && rgb[0] > 30 && rgb[0] < 245)
  assert.equal(untouched(), original)
  assert.deepEqual(before, undo)
  assert.equal(db.history(co.session.sessionId).length, 1)
  save({ status: 'passed', ...log })
  console.log('PASS direct agent and Undo', after)
} catch (e) {
  save({ status: 'failed', ...log })
  throw e
} finally {
  await close()
}
