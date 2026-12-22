import type { AttachmentId, AttachmentStore, ChangeRequestId } from '../../contracts/src'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
export class Attachments implements AttachmentStore {
  private items = new Map<AttachmentId, { bytes: Buffer; owner?: ChangeRequestId }>()
  put(key: AttachmentId, bytes: Buffer) {
    if (this.items.has(key)) throw Error('ATTACHMENT_CONFLICT')
    this.items.set(key, { bytes: Buffer.from(bytes) })
  }
  local(key: AttachmentId) {
    const e = this.items.get(key)
    if (!e) throw Error('ATTACHMENT_EXPIRED')
    return Buffer.from(e.bytes)
  }
  grant(key: AttachmentId, owner: ChangeRequestId) {
    const e = this.items.get(key)
    if (!e || (e.owner && e.owner !== owner)) throw Error('ATTACHMENT_EXPIRED')
    e.owner = owner
  }
  revoke(key: AttachmentId, owner: ChangeRequestId) {
    const e = this.items.get(key)
    if (e?.owner === owner) delete e.owner
  }
  async readAuthorized(key: AttachmentId, owner: ChangeRequestId) {
    if (!owner || this.items.get(key)?.owner !== owner) throw Error('ATTACHMENT_EXPIRED')
    return this.local(key)
  }
  async materializeAuthorized(key: AttachmentId, owner: ChangeRequestId) {
    const data = await this.readAuthorized(key, owner)
    const dir = mkdtempSync(join(tmpdir(), 'pointlet-image-')),
      privatePath = join(dir, 'selection.png')
    const release = async () => rmSync(dir, { recursive: true, force: true })
    try {
      writeFileSync(privatePath, data, { flag: 'wx', mode: 0o600 })
    } catch (e) {
      await release()
      throw e
    }
    return { privatePath, release }
  }
  async expire(key: AttachmentId) {
    this.items.delete(key)
  }
  clear() {
    this.items.clear()
  }
}
