import type {
  FileState,
  ProviderAdapter,
  ProviderBinding,
  ProviderSessionInput,
} from '../../contracts/src'
import { id } from '../../contracts/src/schemas'
import type { Run } from '../../storage/src/eventStore'
import { changes, type Snapshots } from '../../workspaces/src/checkpoints'

// A compatible sequence of edits shares a provider session. Each submitted
// turn gets its own image grant. This object never holds screenshot bytes.
export class EditSelection {
  id = id<string>()
  // A fresh recoverable checkpoint can share an existing provider thread.
  nextEdit() {
    this.id = id<string>()
    this.last = undefined
  }
  private session?: { adapter: ProviderAdapter; binding: ProviderBinding }
  last?: Run
  async open(adapter: ProviderAdapter, input: ProviderSessionInput) {
    if (this.session?.adapter === adapter) return this.session.binding
    await this.close()
    const binding = await adapter.openSession(input)
    this.session = { adapter, binding }
    return binding
  }
  async close() {
    const active = this.session
    this.session = undefined
    if (active) await active.adapter.closeSession(active.binding)
  }
  // Legacy single-selection callers reuse a baseline across retries. The
  // desktop queue calls nextEdit() and records each version separately.
  baseline(current: FileState[]) {
    const last = this.last,
      cp = last?.checkpoint
    if (!cp || !last?.agentPaths?.length) return current
    const paths = new Set(last.agentPaths)
    if (changes(cp.after, current).some((p) => paths.has(p))) throw Error('UNDO_CONFLICT')
    return [...current.filter((f) => !paths.has(f.path)), ...cp.before.filter((f) => paths.has(f.path))]
  }
}

export function restoreDraft(snapshots: Snapshots, r: Run) {
  const cp = r.checkpoint
  if (!cp || cp.status !== 'complete' || !r.agentPaths?.length || r.state === 'accepted' || r.deployed)
    throw Error('UNDO_CONFLICT')
  const paths = new Set(r.agentPaths)
  const owned = (files: FileState[]) => files.filter((f) => paths.has(f.path))
  const before = owned(cp.before),
    after = owned(cp.after)
  if (!changes(before, owned(snapshots.take())).length) return
  snapshots.restore(before, after)
}
