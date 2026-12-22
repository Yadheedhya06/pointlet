import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { staticManifest, rememberManifest } from '../../instrumentation/src/staticManifest'
import { safePath } from './pathPolicy'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { z } from 'zod'
import type { PreparedWorkspace, PreviewId, ProjectConfig } from '../../contracts/src'
import { id } from '../../contracts/src/schemas'
import { env, fingerprint } from './workspaceService'
const schema = z.object({ workspaceId: z.string(), previewId: z.string(), generation: z.number().int() })
export function verifyPage(
  expected: z.infer<typeof schema> & { origin: string },
  url: string,
  data: unknown,
) {
  const seen = schema.safeParse(data)
  if (
    new URL(url).origin !== expected.origin ||
    !seen.success ||
    JSON.stringify(seen.data) !== JSON.stringify(schema.parse(expected))
  )
    throw Error('WORKSPACE_MISMATCH')
}
export async function startPreview(w: PreparedWorkspace, profile: ProjectConfig) {
  const previewId = id<PreviewId>()
  const current = {
    workspaceId: w.workspaceId,
    previewId,
    origin: '',
    generation: 1,
    revision: fingerprint(w),
  }
  const loader = createRequire(join(process.cwd(), 'package.json')).resolve('tsx')
  const isStatic = profile.frontend.framework === 'custom'
  let builtRevision = current.revision
  async function buildStatic() {
    safePath(w.appRoot, 'build.mjs')
    const before = fingerprint(w)
    await promisify(execFile)('node', ['build.mjs'], { cwd: w.appRoot, env: env(), timeout: 15000 })
    const { pages, candidates } = staticManifest(w.root, w.appRoot)
    const rev = fingerprint(w)
    if (before.workspaceRevision !== rev.workspaceRevision) throw Error('STALE_SOURCE')
    builtRevision = rev
    rememberManifest(w, rev.workspaceRevision, candidates)
    return [...pages]
  }
  const initial = isStatic ? await buildStatic() : null
  const entry =
    isStatic && process.versions.electron
      ? [join(__dirname, 'static-server.cjs')]
      : [
          '--import',
          loader,
          join(process.cwd(), 'packages/workspaces/src', isStatic ? 'staticServer.ts' : 'server.ts'),
        ]
  const child = spawn(
    'node',
    [...entry, w.root, w.appRoot, w.workspaceId, previewId, String(profile.frontend.preferredPort)],
    { cwd: w.appRoot, env: env(), detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] },
  )
  child.stderr?.resume()
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    if (child.exitCode === null && child.signalCode === null)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (child.pid)
            try {
              process.kill(-child.pid, 'SIGKILL')
            } catch {}
        }, 2500)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        child.kill('SIGTERM')
      })
  }
  try {
    if (initial) child.send(initial)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Preview timed out')), 20000)
      child.once('error', reject)
      child.once('exit', () => {
        current.origin = ''
        clearTimeout(timer)
        reject(Error('Preview exited'))
      })
      child.on('message', (raw) => {
        const m = z.object({ port: z.number().int().positive(), generation: z.number() }).safeParse(raw)
        if (!m.success) return
        current.origin = 'http://127.0.0.1:' + m.data.port
        current.generation = m.data.generation
        // Attach the source version that produced this HTML. A newer save
        // between build completion and the IPC reply belongs to the next build.
        try {
          current.revision = isStatic ? builtRevision : fingerprint(w)
        } catch (err) {
          clearTimeout(timer)
          reject(err)
          return
        }
        clearTimeout(timer)
        resolve()
      })
    })
    const url = current.origin + profile.frontend.route
    const res = await fetch(current.origin + profile.frontend.readinessPath, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok || !(await res.text()).includes(previewId)) throw Error('WORKSPACE_MISMATCH')
    const refresh = async () => {
      const message = isStatic ? await buildStatic() : 'refresh'
      if (!child.connected) throw Error('PREVIEW_NOT_CONNECTED')
      return new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          child.off('message', receive)
          reject(Error('PREVIEW_NOT_CONNECTED'))
        }, 18000)
        function receive(m: unknown) {
          if (m && typeof m === 'object' && ('refreshed' in m || 'refreshFailed' in m)) {
            clearTimeout(timeout)
            child.off('message', receive)
            if ('refreshFailed' in m) reject(Error('REFRESH_FAILED'))
            else resolve()
          }
        }
        child.on('message', receive)
        child.send(message)
      })
    }
    return {
      current,
      url,
      close,
      refresh,
      pid: child.pid,
      staticSite: profile.frontend.framework === 'custom',
    }
  } catch (e) {
    await close()
    throw e
  }
}
export type Preview = Awaited<ReturnType<typeof startPreview>> & {
  reference?: boolean
  local?: Awaited<ReturnType<typeof startPreview>>
}
