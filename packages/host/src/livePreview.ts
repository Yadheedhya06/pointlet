import { watch, type FSWatcher } from 'node:fs'
import type { PreparedWorkspace } from '../../contracts/src'
import { fingerprint, secret } from '../../workspaces/src/workspaceService'

// Only active during a writer turn. The watcher is an optimization, never
// evidence that a file belongs to the agent or that the turn is complete.
export class LivePreview {
  private watcher?: FSWatcher
  private timer?: ReturnType<typeof setTimeout>
  private pending?: Promise<void>
  private closed = false
  private dirty = false
  private shown?: string
  private attempted = false
  constructor(
    private w: PreparedWorkspace,
    private initial: string,
    private render: () => Promise<void>,
    private report: () => void,
    private stopped: () => boolean,
  ) {}
  start() {
    try {
      this.watcher = watch(this.w.appRoot, { recursive: true, persistent: false }, (_, name) => {
        if (
          name &&
          (secret(name) ||
            /(^|\/)(\.git|node_modules|dist|\.next|coverage|\.vite|\.DS_Store)(\/|$)/.test(name))
        )
          return
        this.queue()
      })
      this.watcher.on('error', () => this.watcher?.close())
    } catch {
      /* Unsupported watcher or resource limit. Final refresh still runs. */
    }
  }
  queue() {
    if (this.closed || this.stopped()) return
    this.dirty = true
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.closed || this.pending || this.stopped()) return
      this.dirty = false
      this.pending = this.update()
        .catch(() => {})
        .finally(() => {
          this.pending = undefined
          if (this.dirty) this.queue()
        })
    }, 220)
  }
  private async update() {
    const version = fingerprint(this.w).workspaceRevision
    if (version === (this.attempted ? this.shown : this.initial)) return
    this.attempted = true
    this.shown = undefined
    await this.render()
    if (version !== fingerprint(this.w).workspaceRevision) return
    this.shown = version
    if (!this.stopped()) this.report()
  }
  async stop() {
    this.closed = true
    this.watcher?.close()
    clearTimeout(this.timer)
    await this.pending
  }
  needsFinalRefresh(changed: boolean) {
    if (!this.attempted) return changed
    return !this.shown || this.shown !== fingerprint(this.w).workspaceRevision
  }
}
