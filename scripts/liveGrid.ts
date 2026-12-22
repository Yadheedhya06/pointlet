// One opt-in real edit on a disposable project. No personal URLs, screenshots or files.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Claude, claudeInfo } from '../packages/agents/src/claudeAdapter'
import { defaultChoice } from '../packages/agents/src/catalog'
import { copySite, original } from '../tests/support/copySite'
import { git } from '../packages/workspaces/src/workspaceService'

if (process.argv.length !== 2) throw Error('Synthetic grid only')
const info = await claudeInfo()
assert(info)
const model = info.catalog.find((m) => /opus/i.test(m.name))
assert(model)
const choice = defaultChoice(model)
const stamp = new Date().toISOString().replaceAll(':', '-')
const dir = join('.private', 'experiments', stamp)
mkdirSync(dir, { recursive: true, mode: 0o700 })
const log: Record<string, unknown> = {
  stamp,
  case: 'TC-LIVE-GRID-001',
  commit: git(process.cwd(), 'rev-parse', 'HEAD'),
  budget: 1,
  choice,
}
const save = (status: string) =>
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ ...log, status }, null, 2), { mode: 0o600 })
save('started')
console.log('Synthetic evidence', dir)
const { co, stage, b, file, untouched, source, close } = await copySite(true)
try {
  co.adapter = new Claude(co.cap.store, b.w.appRoot, info, choice)
  co.profile.agent.model = choice.model
  const names = [
    'Bird watching',
    'Tide schedule',
    'Forest walk',
    'Pond sketch',
    'Field notes',
    'Tree survey',
  ]
  const grid =
    'export function page(){ return `<main style="padding:130px 0;display:grid;grid-template-columns:1fr 1fr;gap:20px">\n' +
    names
      .map(
        (n, i) =>
          '<article id="entry-' +
          i +
          '" style="border-top:1px solid #ccc"><h3>' +
          n +
          '</h3><p>Field guide, chapter ' +
          (i + 1) +
          '</p></article>',
      )
      .join('\n') +
    '\n</main>`}'
  writeFileSync(file, grid)
  await b.refresh()
  const read = async (name: string) => {
    await b.page.screenshot({ path: join(dir, name + '.png') })
    return b.page.locator('article h3').allTextContents()
  }
  assert.deepEqual(await read('before'), names)
  await stage('#entry-2')
  const req = await co.request('remove this')
  const start = performance.now()
  await co.submit(req)
  await co.done
  const run = co.latest!
  Object.assign(log, {
    ms: Math.round(performance.now() - start),
    state: run.state,
    model: run.binding?.modelId,
    effort: run.binding?.reasoningEffort,
    usage: run.usage,
    paths: run.agentPaths,
    issue: run.issue,
  })
  assert.equal(run.state, 'ready-to-review', run.issue)
  assert(run.diff)
  writeFileSync(join(dir, 'agent.diff'), run.diff, { mode: 0o600 })
  assert(run.sentPrompt?.includes('"role":"full page"'))
  assert(!source().includes(names[2]))
  const expected = names.filter((_, i) => i !== 2)
  assert.deepEqual(await read('after'), expected)
  await b.refresh()
  assert.deepEqual(await read('reloaded'), expected)
  await co.undo(req.changeRequestId)
  assert.equal(source(), grid)
  assert.equal(untouched(), original)
  assert.deepEqual(await read('undo'), names)
  save('passed')
  console.log('PASS', JSON.stringify(log))
} catch (e) {
  save('failed')
  throw e
} finally {
  await close()
}
