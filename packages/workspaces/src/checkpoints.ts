import { join, relative as fromRoot } from 'node:path'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { ContentIndex, hashFile } from './contentIndex'
import { createTwoFilesPatch } from 'diff'
import type { FileState, RelativePath } from '../../contracts/src'
import { digest, relative, id } from '../../contracts/src/schemas'
import { safePath } from './pathPolicy'
import { files, secret, git } from './workspaceService'
export function changes(before: FileState[], after: FileState[]) {
  const a = new Map(before.map((x) => [x.path, x])),
    b = new Map(after.map((x) => [x.path, x]))
  return [...new Set([...a.keys(), ...b.keys()])].filter(
    (p) => JSON.stringify(a.get(p)) !== JSON.stringify(b.get(p)),
  )
}
export class Snapshots {
  private readonly index = new ContentIndex()
  constructor(
    readonly root: string,
    readonly dir: string,
    readonly app = root,
    readonly workspaceWriter = false,
    private readonly onlyPaths?: readonly string[],
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  take(): FileState[] {
    const dir = fromRoot(this.root, this.app)
    // A live agent owns the selected app directory only. Unrelated changes
    // elsewhere in a monorepo must neither block the turn nor enter Undo.
    if (
      !this.workspaceWriter &&
      dir &&
      git(this.root, 'status', '--porcelain', '--', '.', ':(exclude,top,literal)' + relative(dir))
    )
      throw Error('SCOPE_EXPANSION_REQUIRED')
    // Applying an approved patch must never ingest unrelated user files.
    const candidates = this.onlyPaths
      ? this.onlyPaths.filter((path) => {
          if (!lstatSync(join(this.root, relative(path)), { throwIfNoEntry: false })) return false
          safePath(this.root, path)
          return true
        })
      : files(this.root, dir)
    const paths = candidates.filter((path) => !this.workspaceWriter || !secret(path))
    if (paths.some(secret)) throw Error('Sensitive file outside snapshot policy')
    const hashes = new Map(this.index.scan(this.root, paths).files.map((f) => [f.path, f.digest]))
    let chunk: Buffer | undefined
    return paths.map((path) => {
      const p = relative(path)
      const st = lstatSync(join(this.root, p)),
        link = st.isSymbolicLink()
      if ((!link && !st.isFile()) || (!this.workspaceWriter && st.size > 16000000))
        throw Error('Unsupported checkpoint file')
      const target = link ? Buffer.from(readlinkSync(join(this.root, p))) : null
      const hash = target ? digest(target) : hashes.get(path)
      if (!hash) throw Error('STALE_SOURCE')
      const dest = join(this.dir, hash)
      if (!existsSync(dest)) {
        const tmp = join(this.dir, id())
        if (target) writeFileSync(tmp, target, { flag: 'wx', mode: 0o600, flush: true })
        else if (
          hashFile(safePath(this.root, p), (chunk ??= Buffer.allocUnsafe(128 * 1024)), tmp) !== hash
        ) {
          unlinkSync(tmp)
          throw Error('STALE_SOURCE')
        }
        renameSync(tmp, dest)
      }
      return {
        path: p,
        exists: true,
        kind: link ? 'symlink' : 'regular',
        digest: hash,
        mode: st.mode & 0o777,
        byteLength: target?.length ?? st.size,
        snapshotRef: hash,
      }
    })
  }
  derive(from: FileState, bytes: Buffer): FileState {
    const hash = digest(bytes)
    const dest = join(this.dir, hash)
    if (!existsSync(dest)) writeFileSync(dest, bytes, { flag: 'wx', mode: 0o600, flush: true })
    const entry = { ...from, digest: hash, snapshotRef: hash, byteLength: bytes.length }
    this.bytes(entry)
    return entry
  }
  private blob(st: FileState) {
    if (!st.digest || !/^[a-f0-9]{64}$/.test(st.digest)) throw Error('Invalid blob')
    return join(this.dir, st.digest)
  }
  private bytes(st: FileState | undefined) {
    if (!st) return Buffer.alloc(0)
    const b = readFileSync(this.blob(st))
    if (digest(b) !== st.digest) throw Error('Corrupt checkpoint')
    return b
  }
  readAsset(files: FileState[], path: string) {
    const entry = files.find((f) => f.path === path)
    if (!entry || entry.kind !== 'regular' || (entry.byteLength ?? Infinity) > 24 * 1024 * 1024)
      throw Error('PREVIEW_UNAVAILABLE')
    return this.bytes(entry)
  }
  diff(a: FileState[], b: FileState[]) {
    const before = new Map(a.map((f) => [f.path, f])),
      after = new Map(b.map((f) => [f.path, f]))
    let result = ''
    for (const p of changes(a, b)) {
      const from = before.get(p),
        to = after.get(p)
      const large = (from?.byteLength ?? 0) + (to?.byteLength ?? 0) > 500000
      const x = large ? Buffer.alloc(0) : this.bytes(from),
        y = large ? Buffer.alloc(0) : this.bytes(to)
      if (result) result += '\n'
      result += [
        p + ' ' + (from?.mode?.toString(8) ?? 'absent') + ' → ' + (to?.mode?.toString(8) ?? 'absent'),
        large || x.includes(0) || y.includes(0)
          ? 'Binary or large file'
          : createTwoFilesPatch(p, p, x.toString(), y.toString()),
      ].join('\n')
      if (result.length >= 32000) break
    }
    return result.slice(0, 32000)
  }
  write(
    path: RelativePath,
    data: Uint8Array,
    mode: number,
    expected: string | null,
    expectedMode = mode,
  ) {
    this.replace(path, mode, expected, expectedMode, Buffer.allocUnsafe(128 * 1024), (tmp) =>
      writeFileSync(tmp, data, { mode: 0o600, flush: true, flag: 'wx' }),
    )
  }
  private replace(
    path: RelativePath,
    mode: number,
    expected: string | null,
    expectedMode: number,
    chunk: Buffer,
    stage: (tmp: string) => void,
  ) {
    const dest = safePath(this.root, path, true),
      tmp = dest + '.pointlet-' + id()
    stage(tmp)
    try {
      chmodSync(tmp, mode)
      const actual = existsSync(dest) ? hashFile(safePath(this.root, path), chunk) : null
      if (
        actual !== expected ||
        safePath(this.root, path, true) !== dest ||
        (expected !== null && (lstatSync(dest).mode & 0o777) !== expectedMode)
      )
        throw Error('UNDO_CONFLICT')
      renameSync(tmp, dest)
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp)
    }
  }
  restore(before: FileState[], after: FileState[]) {
    const paths = changes(before, after)
    const touched = (s: FileState[]) => s.filter((x) => paths.includes(x.path))
    if (
      changes(touched(after), touched(this.take())).length ||
      [...touched(before), ...touched(after)].some((x) => x.kind !== 'regular')
    )
      throw Error('UNDO_CONFLICT')
    const chunk = Buffer.allocUnsafe(128 * 1024)
    for (const x of touched(before))
      if (hashFile(this.blob(x), chunk) !== x.digest) throw Error('Corrupt checkpoint')
    // Recreate missing directories one verified segment at a time. A replaced
    // parent symlink must fail before a single file is overwritten.
    for (const path of paths) {
      const parents = path.split('/').slice(0, -1)
      for (let i = 0; i < parents.length; i++) {
        const dir = safePath(this.root, parents.slice(0, i + 1).join('/'), true)
        if (!existsSync(dir)) mkdirSync(dir, { mode: 0o755 })
        if (!lstatSync(dir).isDirectory()) throw Error('UNDO_CONFLICT')
      }
    }
    for (const p of paths) {
      const prev = before.find((x) => x.path === p),
        expected = after.find((x) => x.path === p)?.digest ?? null
      if (prev)
        this.replace(
          p,
          prev.mode!,
          expected,
          after.find((x) => x.path === p)?.mode ?? prev.mode!,
          chunk,
          (tmp) => {
            if (hashFile(this.blob(prev), chunk, tmp) !== prev.digest) {
              unlinkSync(tmp)
              throw Error('Corrupt checkpoint')
            }
          },
        )
      else {
        if (hashFile(safePath(this.root, p), chunk) !== expected) throw Error('UNDO_CONFLICT')
        unlinkSync(safePath(this.root, p))
      }
    }
    if (changes(touched(before), touched(this.take())).length) throw Error('UNDO_CONFLICT')
  }
}
