import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { Attachments } from '../../packages/storage/src/attachments'
import { id } from '../../packages/contracts/src/schemas'
import type { AttachmentId, ChangeRequestId } from '../../packages/contracts/src'

test('a crop is immutable, available to one authorized request and inaccessible after revocation', async () => {
  const storage = new Attachments(),
    key = id<AttachmentId>(),
    owner = id<ChangeRequestId>(),
    other = id<ChangeRequestId>()
  const raw = Buffer.from('synthetic')
  storage.put(key, raw)
  raw.fill(0)
  assert.equal(storage.local(key).toString(), 'synthetic')
  assert.throws(() => storage.put(key, Buffer.from('replacement')))
  await assert.rejects(storage.readAuthorized(key, owner))
  storage.grant(key, owner)
  assert.throws(() => storage.grant(key, other))
  await assert.rejects(storage.readAuthorized(key, other))
  const data = await storage.readAuthorized(key, owner)
  data.fill(0)
  assert.equal(storage.local(key).toString(), 'synthetic')
  const { privatePath, release } = await storage.materializeAuthorized(key, owner)
  assert.equal(statSync(privatePath).mode & 0o777, 0o600)
  await release()
  await release()
  assert.ok(!existsSync(privatePath))
  storage.revoke(key, owner)
  await assert.rejects(storage.readAuthorized(key, owner))
  assert.equal(storage.local(key).toString(), 'synthetic')
  storage.clear()
  assert.throws(() => storage.local(key))
})
