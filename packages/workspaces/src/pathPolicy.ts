import { lstatSync, realpathSync, openSync, readFileSync, closeSync, constants } from 'node:fs'
import { join } from 'node:path'
import { relative } from '../../contracts/src/relative'
export function safePath(root: string, path: string, allowMissing = false) {
  let full = realpathSync(root)
  const parts = relative(path).split('/')
  for (const [i, p] of parts.entries()) {
    full = join(full, p)
    const s = lstatSync(full, { throwIfNoEntry: false })
    if (!s && allowMissing && i === parts.length - 1) break
    if (!s || s.isSymbolicLink() || realpathSync(full) !== full) throw Error('PATH_OUTSIDE_WORKSPACE')
  }
  return full
}
export function read(root: string, path: string) {
  const fd = openSync(safePath(root, path), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}
