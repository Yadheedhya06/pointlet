import type { Preview } from './previewSupervisor'
import type { WorkspaceId, PreparedWorkspace } from '../../contracts/src'
import { digest, id } from '../../contracts/src/schemas'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import example from '../../../examples/pointlet.project.example.json'
import { parseProjectConfig } from '../../contracts/src/schemas'
import { Workspaces, seed, projectId, env, git } from './workspaceService'
export async function prepare(home: string, path?: string) {
  const profile = parseProjectConfig(
    path
      ? JSON.parse(readFileSync(path, 'utf8'))
      : {
          ...example,
          repository: { ...example.repository, localPath: seed(home) },
          frontend: {
            ...example.frontend,
            install: {
              ...example.frontend.install,
              args: [...example.frontend.install.args, '--ignore-workspace'],
            },
          },
          agent: { provider: 'codex', model: null },
        },
  )
  const { frontend: f, repository: r } = profile
  if (f.framework === 'custom') {
    if (
      f.install ||
      f.start.executable !== 'node' ||
      f.start.args.length !== 1 ||
      f.start.args[0] !== 'build.mjs'
    )
      throw Error('Static builds require node build.mjs and no install')
  } else if (f.framework !== 'react-vite') throw Error('Unsupported framework')
  const excluded = git(r.localPath, 'status', '--porcelain').length > 0
  const service = new Workspaces(join(home, 'workspaces'), f.appRoot)
  const w = await service.prepare({
    sourceRoot: r.localPath,
    projectId: projectId(r.localPath),
    mode: r.workspaceMode,
    includeDirtySnapshot: false,
    baseRef: r.baseRef,
  })
  if (f.install && !existsSync(join(w.appRoot, 'node_modules/vite/package.json'))) {
    if (f.install.executable !== f.packageManager) throw Error('Check project install recipe')
    await promisify(execFile)(f.install.executable, [...f.install.args, '--ignore-scripts'], {
      cwd: w.appRoot,
      env: env(),
      timeout: 120000,
    })
  }
  return { w, profile, excluded }
}

// An idle host needs a safe working directory for CLI discovery. It cannot
// receive a selection or a write until a real project has been resolved.
export function background(home: string) {
  const root = join(home, 'discovery')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const profile = parseProjectConfig({
    ...example,
    name: 'Pointlet',
    repository: { ...example.repository, localPath: root },
    agent: { provider: 'codex', model: null },
  })
  const workspaceId = '00000000-0000-4000-8000-000000000000' as WorkspaceId
  const w: PreparedWorkspace = {
    workspaceId,
    root,
    appRoot: root,
    mode: 'isolated-worktree',
    projectId: projectId(root),
    headOid: null,
    workspaceRevision: digest(''),
  }
  const preview: Preview = {
    url: '',
    reference: true,
    staticSite: false,
    pid: undefined,
    current: {
      origin: '',
      workspaceId,
      generation: 0,
      previewId: id(),
      revision: { workspaceId, headOid: null, workspaceRevision: w.workspaceRevision, sourceFiles: [] },
    },
    close: async () => {},
    refresh: async () => {
      throw Error('PREVIEW_NOT_CONNECTED')
    },
  }
  return { profile, w, preview, excluded: false }
}
