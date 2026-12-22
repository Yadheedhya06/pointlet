import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
  fsyncSync,
  fstatSync,
  unlinkSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { safePath } from './pathPolicy'
import type { Digest } from '../../contracts/src'

// Use the same bounded buffer for hashing, snapshot creation and restore.
// A failed copy never replaces a checkpoint or a user's file.
export function hashFile(source: string, chunk: Buffer, destination?: string) {
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW)
  let output: number | undefined
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw Error('PATH_OUTSIDE_WORKSPACE')
    if (destination) output = openSync(destination, 'wx', 0o600)
    const h = createHash('sha256')
    let bytes = 0,
      n
    while ((n = readSync(fd, chunk)) !== 0) {
      bytes += n
      if (bytes > stat.size) throw Error('STALE_SOURCE')
      const slice = chunk.subarray(0, n)
      h.update(slice)
      if (output !== undefined) writeFileSync(output, slice)
    }
    if (bytes !== stat.size) throw Error('STALE_SOURCE')
    if (output !== undefined) fsyncSync(output)
    return h.digest('hex') as Digest
  } catch (err) {
    if (output !== undefined && destination) unlinkSync(destination)
    throw err
  } finally {
    closeSync(fd)
    if (output !== undefined) closeSync(output)
  }
}

// One entry per current regular file, never keep file contents. ctime and inode
// catch same-length writes with a restored mtime and atomic replacements.
export class ContentIndex {
  private hashes = new Map<string, { stamp: string; hash: Digest }>()
  scan(root: string, paths: string[]) {
    const next = new Map<string, { stamp: string; hash: Digest }>()
    const modes: number[] = []
    const files = []
    let chunk: Buffer | undefined
    for (const path of paths) {
      const st = lstatSync(root + '/' + path, { bigint: true })
      if (st.isSymbolicLink()) continue
      if (!st.isFile()) throw Error('PATH_OUTSIDE_WORKSPACE')
      const stamp = [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs, st.mode].join(':')
      let entry = this.hashes.get(path)
      if (!entry || entry.stamp !== stamp) {
        chunk ??= Buffer.allocUnsafe(128 * 1024)
        entry = { stamp, hash: hashFile(safePath(root, path), chunk) }
      }
      next.set(path, entry)
      files.push({ path, digest: entry.hash })
      modes.push(Number(st.mode) & 0o777)
    }
    this.hashes = next
    return { files, modes }
  }
}
