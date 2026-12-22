import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { staticManifest } from '../../packages/instrumentation/src/staticManifest'
import { propose } from '../../packages/source/src/scopePolicy'

const leaf = '<small id="unique">Check the label</small>'
const container = (text: string) => '<div id="layout"><h3>Options</h3>' + text + '</div>'
function fixture(built: string, source = built, secondPage = '') {
  const root = mkdtempSync(join(tmpdir(), 'pl-source-text-'))
  try {
    mkdirSync(join(root, 'dist'))
    const css = 'small { color: black; }'
    for (const path of ['style.css', 'dist/style.css']) writeFileSync(join(root, path), css)
    const program = '// é́ 🎯 🚀\r\nexport const view=\u0060' + container(source) + '\u0060'
    writeFileSync(join(root, 'view.mjs'), program)
    writeFileSync(
      join(root, 'dist/index.html'),
      '<link rel="stylesheet" href="/style.css">' + container(built),
    )
    if (secondPage) writeFileSync(join(root, 'dist/other.html'), secondPage)
    const all = [...staticManifest(root, root).candidates.values()].filter((c) => c.tag === 'small')
    assert.ok(all.length > 0)
    return { all, program }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const approval = '{"property":"removeText","value":"selected"}'
const unsafe: Record<string, [string, string?, string?]> = {
  'HTML built from a substitution': [leaf, leaf.replace('Check the label', '${label}')],
  'partial literal from helper': [leaf, leaf.replace('the label', '${tail}')],
  'source disagrees with built text': [leaf, leaf.replace('Check', 'Update')],
  'same literal on two generated routes': [leaf, leaf, leaf],
  'two runtime uses of one template': [leaf + leaf, leaf],
  'two indistinguishable definitions': [leaf, leaf + leaf],
  'duplicate ID on another element': [leaf + '<p id="unique">Second</p>'],
  'nested rich text': [leaf.replace('label', '<strong>label</strong>')],
  'implicit button name': ['<button>' + leaf + '</button>'],
  'ancestor marked private': ['<div data-private>' + leaf + '</div>'],
  'inline event handler': [leaf.replace(' id', ' onclick="action()" id')],
  'used as accessible name': ['<ul aria-labelledby="unique"></ul>' + leaf],
  'fragment navigation': ['<a href="#unique">Skip</a>' + leaf],
  'description on another branch': ['<div><ul aria-describedby="unique"></ul></div>' + leaf],
  'description shared by two lists': [
    '<ul aria-describedby="unique"></ul><ol aria-describedby="unique"></ol>' + leaf,
  ],
  'description outside literal scope': ['<ul aria-describedby="unique"></ul>' + leaf, '${list}' + leaf],
  'truncated long text': [leaf.replace('Check the label', 'A'.repeat(141))],
}
for (const [name, args] of Object.entries(unsafe))
  test('refuses copy edits for ' + name, () => {
    const { all } = fixture(...args)
    assert.ok(all.every((c) => !c.copy))
  })
test('exact UTF-16 offsets survive CRLF, combining marks and a description reference following the target', () => {
  const ref = '<ul aria-describedby="unique"></ul>'
  const { all, program } = fixture(leaf + ref)
  const entry = all[0].copy!
  assert.equal(
    propose(entry, approval, program, 'Delete the selected line.'),
    program.replace(leaf, '').replace(ref, '<ul></ul>'),
  )
  assert.throws(() => propose(entry, approval, program + ' ', 'remove this line'), /STALE_SOURCE/)
  assert.throws(
    () => propose(entry, approval, program, 'Set text color to #ffffff'),
    /SCOPE_EXPANSION_REQUIRED/,
  )
})
