import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Snapshots } from '../../packages/workspaces/src/checkpoints'
import { planEdits } from '../../packages/workspaces/src/previewStack'

test('split independent edits in one template, preserve the other change and reject overlap', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pointlet-stack-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new Snapshots(join(root, 'app'), join(root, 'blobs'))
  mkdirSync(files.root)
  const path = join(files.root, 'index.html')
  const render = (s: string) => {
    writeFileSync(path, s)
    return files.take()
  }
  const a = render('<a>Read transcript</a><img src="man.jpg">')
  const b = render('<img src="man.jpg">')
  const c = render('<img src="crop.png">')
  const edits = [
    { before: a, after: b },
    { before: b, after: c },
  ]
  const plan = planEdits(files, edits, new Set([edits[1]]), true)
  assert.equal(
    files.readAsset(plan.selected, 'index.html').toString(),
    '<a>Read transcript</a><img src="crop.png">',
  )
  assert.deepEqual(plan.remaining.get(edits[0])?.before, plan.selected)
  assert.equal(readFileSync(path, 'utf8'), '<img src="crop.png">')
  const discard = planEdits(files, edits, new Set([edits[0]]), false)
  assert.deepEqual(discard.result, plan.selected)
  const d = render('<img src="next.jpg">')
  assert.throws(
    () => planEdits(files, [...edits, { before: c, after: d }], new Set([edits[1]]), false),
    /EDIT_OVERLAP/,
  )
  assert.throws(() => planEdits(files, edits, new Set([edits[1]]), true), /UNDO_CONFLICT/)
})
