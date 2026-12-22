import { execFile, execFileSync } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { relative, join } from 'node:path'
import type { FileState, PreparedWorkspace } from '../../contracts/src'
import { digest } from '../../contracts/src/schemas'
import { changes, Snapshots } from './checkpoints'
import { env, git, secret } from './workspaceService'
import { repoName } from './website'
import { read, safePath } from './pathPolicy'

export type Deployment = {
  w: PreparedWorkspace
  before: FileState[]
  after: FileState[]
  snapshot: () => FileState[]
  // The live worktree may contain other pending edits to the same files.
  projection?: { current: FileState[]; snapshots: Snapshots }
}
type Github = (path: string, body?: object) => Promise<any>
const github: Github = (path, body) =>
  new Promise((ok, fail) => {
    const child = execFile(
      'gh',
      ['api', '--hostname', 'github.com', path, ...(body ? ['--input', '-'] : [])],
      { cwd: '/', env: { ...env(), GH_PROMPT_DISABLED: '1' }, timeout: 20000, maxBuffer: 8_000_000 },
      (err, out) => {
        if (err) return fail(Error(body ? 'DEPLOY_FAILED' : 'DEPLOY_UNAVAILABLE'))
        try {
          ok(JSON.parse(out))
        } catch {
          fail(Error('DEPLOY_FAILED'))
        }
      },
    )
    child.stdin?.on('error', () => {})
    if (body) child.stdin?.end(JSON.stringify(body))
  })
const conflict = (): never => {
  throw Error('DEPLOY_CONFLICT')
}
// A commit is built from the reviewed bytes. Never stage the worktree, execute
// repository hooks or include a change that predates this edit / Retry chain.
export function deploymentFiles(
  { w, before, after, snapshot, projection }: Deployment,
  remoteVerified = false,
) {
  if (!w.headOid || git(w.root, 'rev-parse', 'HEAD') !== w.headOid) conflict()
  const paths = changes(before, after).sort()
  const dirty = new Set(
    [
      ...git(w.root, 'diff', '--no-renames', '--name-only', '-z', 'HEAD', '--').split('\0'),
      ...git(w.root, 'ls-files', '--others', '--exclude-standard', '-z').split('\0'),
    ].filter(Boolean),
  )
  const reviewed = new Set(paths)
  if (
    !paths.length ||
    [...dirty].some((p) => secret(p)) ||
    changes(projection?.current ?? after, snapshot()).some((p) => reviewed.has(p))
  )
    conflict()
  const prefix = relative(w.root, w.appRoot)
  const additions: { path: string; contents: string }[] = [],
    deletions: { path: string }[] = []
  let size = 0
  for (const path of paths) {
    const was = before.find((f) => f.path === path),
      next = after.find((f) => f.path === path)
    if (
      (prefix && !path.startsWith(prefix + '/')) ||
      secret(path) ||
      path.split('/').some((p) => p.startsWith('.') || !p) ||
      /[\x00-\x1f\x7f\\]/.test(path)
    )
      conflict()
    if (!remoteVerified) {
      const entry = git(w.root, 'ls-tree', '-z', 'HEAD', '--', ':(literal)' + path)
      if (was) {
        if (
          was.kind !== 'regular' ||
          !entry.startsWith('100644 blob ') ||
          (was.byteLength ?? Infinity) > 4_000_000
        )
          conflict()
        const bytes = execFileSync('git', ['cat-file', 'blob', 'HEAD:' + path], {
          cwd: w.root,
          env: env(),
          maxBuffer: 4_000_000,
        })
        if (digest(bytes) !== was.digest) conflict()
      } else if (entry) conflict()
    }
    if (!next) {
      deletions.push({ path })
      continue
    }
    const stat = lstatSync(safePath(w.root, path))
    if (
      next.kind !== 'regular' ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.mode & 0o111 ||
      (next.mode ?? 0) & 0o111 ||
      (size += next.byteLength ?? Infinity) > 4_000_000
    )
      conflict()
    const bytes = projection ? projection.snapshots.readAsset(after, path) : read(w.root, path)
    if (digest(bytes) !== next.digest) conflict()
    additions.push({ path, contents: bytes.toString('base64') })
  }
  return { paths, files: { additions, deletions } }
}
// Prefer a verified live branch. A commit SHA is not a branch name.
// Some hosts only publish the SHA or omit their deployment metadata.
async function liveTarget(meta: any, repo: string, api: Github) {
  const root = 'repos/' + repo
  if (meta.has_pages) {
    const pages = await api(root + '/pages').catch(() => null)
    if (
      pages?.build_type === 'legacy' &&
      typeof pages.source?.branch === 'string' &&
      pages.source.branch
    )
      return pages.source.branch
  }
  const deployments = await api(root + '/deployments?per_page=30').catch(() => null)
  if (Array.isArray(deployments)) {
    for (const d of deployments
      .filter((d) => d.production_environment === true || /(^|[ /-])production$/i.test(d.environment))
      .slice(0, 4)) {
      if (!Number.isSafeInteger(d.id) || !/^[0-9a-f]{40}$/.test(d.sha)) continue
      const events = await api(root + '/deployments/' + d.id + '/statuses?per_page=1').catch(() => null)
      if (events?.[0]?.state !== 'success') continue
      if (typeof d.ref === 'string' && d.ref !== d.sha && !d.ref.startsWith('refs/tags/')) {
        const candidate = d.ref.replace(/^refs\/heads\//, '')
        if (candidate === meta.default_branch) return candidate
        const branch = await api(root + '/branches/' + encodeURIComponent(candidate)).catch(() => null)
        if (branch?.name === candidate) return candidate
      }
      const heads = await api(root + '/commits/' + d.sha + '/branches-where-head').catch(() => null)
      if (Array.isArray(heads) && heads.length === 1 && heads[0]?.name) return heads[0].name
      break
    }
  }
  return meta.default_branch
}
async function verifyRemote(draft: Deployment, repo: string, sha: string, api: Github) {
  if (!/^[0-9a-f]{40}$/.test(sha)) conflict()
  const root = 'repos/' + repo + '/git/'
  const tree = await api(root + 'trees/' + sha + '?recursive=1')
  if (tree.truncated || !Array.isArray(tree.tree)) conflict()
  for (const path of changes(draft.before, draft.after)) {
    const entry = tree.tree.find((e: any) => e.path === path)
    const was = draft.before.find((x) => x.path === path)
    if (!was) {
      if (entry) conflict()
      continue
    }
    if (
      was.kind !== 'regular' ||
      entry?.mode !== '100644' ||
      entry?.type !== 'blob' ||
      entry.size > 4_000_000 ||
      !/^[0-9a-f]{40}$/.test(entry.sha)
    )
      conflict()
    const blob = await api(root + 'blobs/' + entry.sha)
    if (
      blob.encoding !== 'base64' ||
      typeof blob.content !== 'string' ||
      digest(Buffer.from(blob.content, 'base64')) !== was.digest
    )
      throw Error('DEPLOY_FILE_CHANGED')
  }
}
export async function deploy(
  draft: Deployment,
  confirm: (repo: string, branch: string, paths: string[]) => Promise<boolean>,
  api: Github = github,
) {
  const repo = await repoName(draft.w.root)
  if (!repo) throw Error('DEPLOY_UNAVAILABLE')
  const meta = await api('repos/' + repo)
  const branch = await liveTarget(meta, repo, api)
  if (
    meta.full_name?.toLowerCase() !== repo.toLowerCase() ||
    !meta.permissions?.push ||
    meta.archived ||
    typeof branch !== 'string' ||
    !branch
  )
    throw Error('DEPLOY_UNAVAILABLE')
  const head = await api('repos/' + repo + '/commits/' + encodeURIComponent(branch))
  const moved = head.sha !== draft.w.headOid
  const plan = deploymentFiles(draft, moved)
  if (moved) await verifyRemote(draft, repo, head.sha, api)
  if (!(await confirm(repo, branch, plan.paths))) return false
  if (
    (await repoName(draft.w.root)) !== repo ||
    JSON.stringify(deploymentFiles(draft, moved)) !== JSON.stringify(plan)
  )
    conflict()
  const result = await api('graphql', {
    query:
      'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}',
    variables: {
      input: {
        branch: { repositoryNameWithOwner: repo, branchName: branch },
        expectedHeadOid: head.sha,
        message: { headline: 'Apply reviewed Pointlet UI changes' },
        fileChanges: plan.files,
      },
    },
  })
  if (result.errors?.length || !result.data?.createCommitOnBranch?.commit?.oid)
    throw Error('DEPLOY_FAILED')
  return true
}

// A local-only project receives the reviewed files in its original checkout.
// Never fall back here when a GitHub request fails.
export function applyLocal(draft: Deployment, source: string, blobs: string) {
  const { w, before, after } = draft
  const common = (path: string) => git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  if (
    source === w.root ||
    git(source, 'rev-parse', '--show-toplevel') !== source ||
    common(source) !== common(w.root) ||
    git(source, 'rev-parse', 'HEAD') !== w.headOid
  )
    conflict()
  // The source checkout may already contain a previous local application.
  // Compare the exact before-image there instead of assuming it is HEAD.
  const { paths } = deploymentFiles(draft, true)
  const selected = (items: FileState[]) => items.filter((x) => paths.includes(x.path))
  const destination = new Snapshots(
    source,
    blobs,
    join(source, relative(w.root, w.appRoot)),
    true,
    paths,
  )
  try {
    // Reverse the rollback operation. Check all before-images first, including
    // absent files. Use the immutable blobs captured at the end of the turn.
    destination.restore(selected(after), selected(before))
  } catch {
    conflict()
  }
  return true
}
