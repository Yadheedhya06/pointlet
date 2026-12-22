import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  chmodSync,
  statSync,
  unlinkSync,
  existsSync,
  symlinkSync,
} from 'node:fs'
import { Snapshots, changes } from '../../packages/workspaces/src/checkpoints'
test('restore byte content, modes, deletion, creation, links and no-op without erasing intervening work', () => {
  const root = mkdtempSync(join(tmpdir(), 'pl-files-'))
  const snap = new Snapshots(root, root + '-blobs')
  const a = join(root, 'a'),
    b = join(root, 'b'),
    c = join(root, 'c')
  writeFileSync(a, 'before')
  chmodSync(a, 0o755)
  writeFileSync(b, Buffer.from([0, 255, 1]))
  symlinkSync('/outside', join(root, 'link'))
  const before = snap.take()
  assert.equal(changes(before, snap.take()).length, 0)
  writeFileSync(a, 'after')
  chmodSync(a, 0o644)
  unlinkSync(b)
  writeFileSync(c, 'new')
  const after = snap.take()
  assert.equal(changes(before, after).length, 3)
  writeFileSync(a, 'manual')
  assert.throws(() => snap.restore(before, after), /UNDO_CONFLICT/)
  assert.equal(readFileSync(a, 'utf8'), 'manual')
  assert.ok(existsSync(c) && !existsSync(b))
  writeFileSync(a, 'after')
  writeFileSync(join(root, 'later'), 'later')
  snap.restore(before, after)
  assert.equal(readFileSync(a, 'utf8'), 'before')
  assert.equal(statSync(a).mode & 0o777, 0o755)
  assert.deepEqual([...readFileSync(b)], [0, 255, 1])
  assert.ok(!existsSync(c))
  assert.equal(readFileSync(join(root, 'later'), 'utf8'), 'later')
})
test('a corrupt blob in a multi-file checkpoint prevents even the first file being restored', () => {
  const root = mkdtempSync(join(tmpdir(), 'pl-damaged-'))
  const snap = new Snapshots(root, root + '-blobs')
  for (const p of ['a', 'b']) writeFileSync(join(root, p), p)
  const before = snap.take()
  for (const p of ['a', 'b']) writeFileSync(join(root, p), 'updated ' + p)
  const after = snap.take()
  writeFileSync(join(root + '-blobs', before[1].digest!), 'damaged')
  assert.throws(() => snap.restore(before, after), /Corrupt checkpoint/)
  for (const p of ['a', 'b']) assert.equal(readFileSync(join(root, p), 'utf8'), 'updated ' + p)
})
test('an agent can delete a nested component tree and Undo restores it without following a replaced parent', async (t) => {
  const { mkdirSync, rmSync } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'pl-undo-tree-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = join(root, 'site'),
    folder = join(app, 'ui/parts'),
    outside = join(root, 'other')
  mkdirSync(folder, { recursive: true })
  mkdirSync(outside)
  const file = join(folder, 'item.tsx')
  writeFileSync(file, 'original')
  writeFileSync(join(app, '.env.example'), 'skip me')
  const snap = new Snapshots(root, join(root, 'snapshots'), app, true)
  const before = snap.take()
  assert.deepEqual(
    before.map((f) => f.path),
    ['site/ui/parts/item.tsx'],
  )
  rmSync(join(app, 'ui'), { recursive: true })
  const after = snap.take()
  symlinkSync(outside, join(app, 'ui'))
  assert.throws(() => snap.restore(before, after), /PATH_OUTSIDE_WORKSPACE|UNDO_CONFLICT/)
  assert(!existsSync(join(outside, 'parts')))
  unlinkSync(join(app, 'ui'))
  snap.restore(before, after)
  assert.equal(readFileSync(file, 'utf8'), 'original')
})
test('cached checkpoints see restored timestamps, atomic replacement, and changes at the end of a large asset', async (t) => {
  const { utimesSync, renameSync, rmSync, mkdirSync } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'pl-asset-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = join(root, 'site')
  mkdirSync(app)
  const asset = join(app, 'banner.png'),
    snap = new Snapshots(root, join(root, 'snapshots'), app, true)
  const bytes = Buffer.alloc(4 * 1024 * 1024 + 17, 0x7e)
  const stamp = new Date(1650000000000)
  const write = (path: string) => {
    writeFileSync(path, bytes)
    utimesSync(path, stamp, stamp)
  }
  write(asset)
  const before = snap.take()
  assert.deepEqual(before, snap.take())
  bytes[bytes.length - 1] = 0xff
  write(asset)
  const after = snap.take()
  assert.notEqual(before[0].digest, after[0].digest)
  assert.match(snap.diff(before, after), /Binary or large file/)
  bytes[0] = 1
  write(asset + '.tmp')
  renameSync(asset + '.tmp', asset)
  assert.throws(() => snap.restore(before, after), /UNDO_CONFLICT/)
  assert.equal(readFileSync(asset)[0], 1)
  bytes[0] = 0x7e
  write(asset)
  snap.restore(before, after)
  assert.deepEqual(snap.take(), before)
  assert.equal(readFileSync(asset).at(-1), 0x7e)
})
