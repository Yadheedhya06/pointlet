import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { background } from './projectProfile'
import { fingerprint, git, projectId } from './workspaceService'
import { id } from '../../contracts/src/schemas'
import type { WorkspaceId } from '../../contracts/src'

// A disposable repo supplies the same editor/session/Undo contract as a real
// app without giving the writer a path into a guessed project.
export function visualDraft(home: string) {
  const dir = realpathSync(mkdtempSync(join(home, 'visual-')))
  const dispose = () => rmSync(dir, { recursive: true, force: true })
  try {
    const project = background(dir)
    const { w, profile, preview } = project
    git(w.root, 'init', '--quiet')
    writeFileSync(join(w.root, 'index.html'), '<!doctype html>\n<!-- Selection preview -->\n')
    git(w.root, 'add', '--', 'index.html')
    git(
      w.root,
      '-c',
      'user.name=Pointlet',
      '-c',
      'user.email=preview@pointlet.invalid',
      'commit',
      '--no-gpg-sign',
      '-qm',
      'Empty frame',
    )
    w.workspaceId = id<WorkspaceId>()
    w.projectId = projectId(w.root)
    const revision = fingerprint(w)
    w.headOid = revision.headOid
    w.workspaceRevision = revision.workspaceRevision
    preview.current = { ...preview.current, workspaceId: w.workspaceId, revision }
    profile.name = 'Visual preview'
    profile.frontend.appRoot = '.'
    return { project, dir, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
