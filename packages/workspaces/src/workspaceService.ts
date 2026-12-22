import { ContentIndex } from './contentIndex'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  cpSync,
  lstatSync,
  readdirSync,
} from 'node:fs'
import { join, basename, relative as fromRoot } from 'node:path'
import type {
  ProjectId,
  WorkspaceId,
  PreparedWorkspace,
  WorkspaceInput,
  WorkspaceService,
  WorkspaceRevision,
} from '../../contracts/src'
import { digest, relative, id } from '../../contracts/src/schemas'
import { read, safePath } from './pathPolicy'
export function env() {
  const { HOME, PATH, TMPDIR, LANG } = process.env
  // Corepack can otherwise rewrite a target's package.json before pnpm even starts.
  return { HOME, PATH, TMPDIR, LANG, CI: '1', GIT_OPTIONAL_LOCKS: '0', COREPACK_ENABLE_AUTO_PIN: '0' }
}
export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    env: env(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20000,
  }).trimEnd()
export function files(root: string, dir = ''): string[] {
  const paths: string[] = []
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (['.git', 'node_modules', '.vite', 'dist', '.next', 'coverage', '.DS_Store'].includes(e.name))
      continue
    const path = join(dir, e.name)
    if (e.isDirectory()) paths.push(...files(root, path))
    else paths.push(path)
  }
  return paths.sort()
}
export const secret = (p: string) =>
  /(^|\/)(\.env.*|\.npmrc|\.ssh|\.netrc|.*\.(pem|p12|key)|credentials.*|secrets?.*)$/i.test(p)
const indexes = new WeakMap<PreparedWorkspace, ContentIndex>()
export function fingerprint(w: PreparedWorkspace): WorkspaceRevision {
  let index = indexes.get(w)
  if (!index) indexes.set(w, (index = new ContentIndex()))
  const scan = index.scan(
    w.root,
    files(w.root, fromRoot(w.root, w.appRoot)).filter((p) => !secret(p)),
  )
  const sourceFiles = scan.files.map((f) => ({ path: relative(f.path), digest: f.digest }))
  const headOid = git(w.root, 'rev-parse', 'HEAD')
  return {
    workspaceId: w.workspaceId,
    headOid,
    workspaceRevision: digest(JSON.stringify([headOid, sourceFiles, scan.modes])),
    sourceFiles,
  }
}
export class Workspaces implements WorkspaceService {
  current?: PreparedWorkspace
  constructor(
    readonly home: string,
    readonly appRoot = '.',
  ) {}
  async prepare(input: WorkspaceInput) {
    if (input.mode !== 'isolated-worktree' || input.includeDirtySnapshot)
      throw Error('Only committed bases supported')
    const source = realpathSync(input.sourceRoot)
    if (realpathSync(git(source, 'rev-parse', '--show-toplevel')) !== source)
      throw Error('Select the Git root')
    const headOid = git(
      source,
      'rev-parse',
      '--verify',
      '--end-of-options',
      (input.baseRef || 'HEAD') + '^{commit}',
    )
    mkdirSync(this.home, { recursive: true, mode: 0o700 })
    const pointer = join(
      this.home,
      // Legacy drafts include explicit keeps with no deploy marker. Leave
      // those worktrees intact and start selection-scoped editing clean.
      digest(JSON.stringify(['selection-v1', source, input.projectId, this.appRoot])) + '.json',
    )
    const workspaceId: WorkspaceId = existsSync(pointer)
      ? JSON.parse(readFileSync(pointer, 'utf8')).id
      : id()
    if (!/^[a-f0-9-]{36}$/.test(workspaceId)) throw Error('Invalid workspace')
    const root = join(realpathSync(this.home), workspaceId)
    if (!existsSync(pointer)) {
      git(source, 'worktree', 'add', '--detach', root, headOid)
      writeFileSync(pointer, JSON.stringify({ id: workspaceId, headOid }), { mode: 0o600, flag: 'wx' })
    }
    if (
      realpathSync(root) !== root ||
      realpathSync(git(root, 'rev-parse', '--show-toplevel')) !== root ||
      git(root, 'rev-parse', 'HEAD') !== JSON.parse(readFileSync(pointer, 'utf8')).headOid ||
      git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir') !==
        git(source, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    )
      throw Error('WORKSPACE_MISMATCH')
    const w: PreparedWorkspace = {
      root,
      appRoot: this.appRoot === '.' ? root : safePath(root, this.appRoot),
      workspaceId,
      projectId: input.projectId,
      mode: input.mode,
      headOid: git(root, 'rev-parse', 'HEAD'),
      workspaceRevision: digest(''),
    }
    w.workspaceRevision = fingerprint(w).workspaceRevision
    this.current = w
    return w
  }
  async fingerprint(id: WorkspaceId) {
    if (!this.current || id !== this.current.workspaceId) throw Error('WORKSPACE_MISMATCH')
    return fingerprint(this.current)
  }
  async verifyRevision(expected: WorkspaceRevision) {
    const actual = await this.fingerprint(expected.workspaceId)
    const valid =
      actual.headOid === expected.headOid && actual.workspaceRevision === expected.workspaceRevision
    return { valid, reasons: valid ? [] : ['STALE_SOURCE'] }
  }
}
export function seed(home: string) {
  const fixture = join(process.cwd(), 'fixtures/react-vite')
  const filter = (p: string) => !['node_modules', 'dist', '.git', '.DS_Store'].includes(basename(p))
  const hash = digest(
    files(fixture)
      .map((p) => p + digest(read(fixture, p)))
      .join(''),
  )
  const root = join(home, 'fixture-' + hash.slice(0, 12))
  if (!existsSync(join(root, '.git'))) {
    cpSync(fixture, root, { recursive: true, filter })
    git(root, 'init', '-q')
    git(root, 'add', '.')
    git(
      root,
      '-c',
      'user.name=Pointlet',
      '-c',
      'user.email=fixture@localhost',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'Seed synthetic dashboard',
    )
  }
  return realpathSync(root)
}
export function projectId(path: string) {
  return digest(realpathSync(path)) as string as ProjectId
}
