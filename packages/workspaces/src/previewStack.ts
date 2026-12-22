import { diffWordsWithSpace } from 'diff'
import type { FileState } from '../../contracts/src'
import { changes, type Snapshots } from './checkpoints'

type Edit = { before: FileState[]; after: FileState[] }
type Span = { start: number; end: number; value: string }
function overlap(): never {
  throw Error('EDIT_OVERLAP')
}

// Spans are offsets in one exact ancestor. Never search for matching text
// elsewhere in a template or apply a fuzzy patch to a repeated component.
function spans(base: string, next: string) {
  const parts = diffWordsWithSpace(base, next, { timeout: 150, maxEditLength: 4000 })
  if (!parts) return overlap()
  const result: Span[] = []
  let pos = 0,
    current: Span | undefined
  for (const part of parts) {
    if (!part.added && !part.removed) {
      pos += part.value.length
      current = undefined
      continue
    }
    if (!current) result.push((current = { start: pos, end: pos, value: '' }))
    if (part.added) current.value += part.value
    else current.end = pos += part.value.length
  }
  return result
}

function merge(files: Snapshots, base?: FileState, edit?: FileState, onto?: FileState) {
  if (JSON.stringify(base) === JSON.stringify(onto)) return edit
  if (!base || !edit || !onto || base.mode !== edit.mode || base.mode !== onto.mode) return overlap()
  const [a, b, c] = [base, edit, onto].map((f) => {
    if (f.kind !== 'regular' || (f.byteLength ?? Infinity) > 500000) return overlap()
    const bytes = files.readAsset([f], f.path)
    if (bytes.includes(0) || !Buffer.from(bytes.toString()).equals(bytes)) return overlap()
    return bytes.toString()
  })
  const patches = [...spans(a, b), ...spans(a, c)].sort((x, y) => x.start - y.start)
  let pos = 0,
    result = ''
  for (const [i, patch] of patches.entries()) {
    if (i && (patch.start < pos || patches[i - 1].start === patch.start)) return overlap()
    result += a.slice(pos, patch.start) + patch.value
    pos = patch.end
  }
  return files.derive(base, Buffer.from(result + a.slice(pos)))
}

// Reconstruct the deployed baseline by unwinding just Pointlet-owned paths.
// A competing write on any of them invalidates the entire plan before I/O.
export function planEdits<T extends Edit>(
  files: Snapshots,
  edits: T[],
  chosen: Set<T>,
  publishing: boolean,
) {
  const live = files.take()
  const tree = new Map(live.map((f) => [f.path, f]))
  const paths = new Map(edits.map((edit) => [edit, changes(edit.before, edit.after)]))
  for (const edit of edits.toReversed()) {
    for (const path of paths.get(edit)!) {
      if (JSON.stringify(tree.get(path)) !== JSON.stringify(edit.after.find((f) => f.path === path)))
        throw Error('UNDO_CONFLICT')
      const old = edit.before.find((f) => f.path === path)
      if (old) tree.set(path, old)
      else tree.delete(path)
    }
  }
  const base = [...tree.values()]
  function replay(edit: T) {
    for (const path of paths.get(edit)!) {
      const next = merge(
        files,
        edit.before.find((f) => f.path === path),
        edit.after.find((f) => f.path === path),
        tree.get(path),
      )
      if (next) tree.set(path, next)
      else tree.delete(path)
    }
  }
  if (publishing) for (const edit of edits) if (chosen.has(edit)) replay(edit)
  const selected = [...tree.values()]
  const remaining = new Map<T, Edit>()
  for (const edit of edits)
    if (!chosen.has(edit)) {
      const before = [...tree.values()]
      replay(edit)
      remaining.set(edit, { before, after: [...tree.values()] })
    }
  const result = [...tree.values()]
  if (publishing && changes(result, live).length) overlap()
  return { base, live, selected, remaining, result }
}
