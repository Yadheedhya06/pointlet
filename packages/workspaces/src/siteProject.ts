import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import { realpathSync } from 'node:fs'
import { id } from '../../contracts/src/schemas'
import type { PreparedWorkspace, ProjectConfig, PreviewId } from '../../contracts/src'
import type { Preview } from './previewSupervisor'
import { Workspaces, projectId, git, fingerprint } from './workspaceService'
import { website, cloneMatch, findSites, type Match, type Site } from './website'

export type Project = {
  requestedUrl?: string
  w: PreparedWorkspace
  profile: ProjectConfig
  excluded: boolean
  preview: Preview
}
export function referencePreview(w: PreparedWorkspace, site: Site, local?: Preview): Preview {
  const current = {
    workspaceId: w.workspaceId,
    previewId: id<PreviewId>(),
    origin: new URL(site.url).origin,
    generation: 1,
    revision: fingerprint(w),
  }
  return {
    current,
    reference: true,
    local,
    url: site.url,
    staticSite: false,
    pid: undefined,
    close: async () => {},
    refresh: async () => {
      current.generation++
      current.revision = fingerprint(w)
    },
  }
}

// Renderer receives only an opaque choice. It cannot supply paths or commands.
export class SiteProjects {
  private choices = new Map<string, { site: Site; match: Match }>()
  private serial = 0
  constructor(
    readonly home: string,
    readonly primary: Project,
  ) {}
  async lookup(value: string) {
    const { w, profile, preview } = this.primary
    const serial = ++this.serial
    this.choices.clear()
    const site = website(value)
    const connected = new URL(site.url).origin === preview.current.origin
    const result = connected
      ? {
          matches: [
            {
              localPath: w.root,
              appRoot: profile.frontend.appRoot,
              repo: null,
              reason: 'Connected preview',
              score: 100,
            },
          ],
          github: 'unused',
        }
      : await findSites(value, {
          roots: [
            profile.repository.localPath,
            join(homedir(), 'Developer/Projects'),
            join(homedir(), 'Projects'),
            join(this.home, 'repositories'),
          ],
        })
    if (serial !== this.serial) throw Error('STALE_SOURCE')
    const matches = result.matches.map((match) => {
      const key = id<string>()
      this.choices.set(key, { site, match })
      const folder = match.localPath ? join(match.localPath, match.appRoot) : null
      return {
        key,
        folder,
        repo: match.repo,
        reason: match.reason,
        linked: this.linked(match),
        download: !folder,
      }
    })
    return { matches, site: site.url, github: result.github }
  }
  linked(match: Match) {
    const { w, profile } = this.primary
    return (
      (match.localPath === w.root || match.localPath === realpathSync(profile.repository.localPath)) &&
      match.appRoot === profile.frontend.appRoot
    )
  }
  async open(key: string): Promise<Project> {
    const choice = this.choices.get(key)
    this.choices.clear()
    if (!choice) throw Error('STALE_SOURCE')
    return this.openMatch(choice.match, choice.site)
  }
  async openMatch(match: Match, site: Site, signal?: AbortSignal): Promise<Project> {
    signal?.throwIfAborted()
    if (new URL(site.url).origin === this.primary.preview.current.origin)
      return { ...this.primary, requestedUrl: site.url }
    if (site.local) {
      const current = await findSites(site.url)
      if (!current.matches.some((x) => x.localPath === match.localPath && x.appRoot === match.appRoot))
        throw Error('DOCUMENT_CHANGED')
    }
    if (this.linked(match)) {
      return { ...this.primary, preview: referencePreview(this.primary.w, site, this.primary.preview) }
    }
    const sourceRoot = match.localPath ?? (await cloneMatch(this.home, match, signal))
    signal?.throwIfAborted()
    const w = await new Workspaces(join(this.home, 'workspaces'), match.appRoot).prepare({
      projectId: projectId(sourceRoot),
      sourceRoot,
      baseRef: 'HEAD',
      mode: 'isolated-worktree',
      includeDirtySnapshot: false,
    })
    // This profile supplies project identity and the user's provider choice only.
    // No install, dev server or command from a discovered repository is run.
    const profile: ProjectConfig = {
      ...this.primary.profile,
      name: basename(sourceRoot),
      repository: {
        localPath: sourceRoot,
        baseRef: w.headOid ?? 'HEAD',
        workspaceMode: 'isolated-worktree',
      },
      frontend: {
        ...this.primary.profile.frontend,
        appRoot: match.appRoot,
        framework: 'custom',
        install: null,
      },
      design: { componentPaths: [], tokenPaths: [], guidance: [] },
      validation: [],
      agent: { provider: 'codex', model: this.primary.profile.agent.model },
    }
    return {
      w,
      profile,
      excluded: !!git(sourceRoot, 'status', '--porcelain'),
      preview: referencePreview(w, site),
    }
  }
}
