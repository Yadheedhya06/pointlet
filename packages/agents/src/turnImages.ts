import type { AttachmentStore, ProviderTurn } from '../../contracts/src'
import { digest } from '../../contracts/src/schemas'

// The first image is always the submitted crop. Send the entire ordered
// reference set in the same turn, or fail before sending any part of it.
export async function turnImages(store: AttachmentStore, t: ProviderTurn) {
  const { images } = t
  if (
    !images.length ||
    images.length > 3 ||
    new Set(images.map((i) => i.attachmentId)).size !== images.length
  )
    throw Error('ATTACHMENT_EXPIRED')
  const result = []
  for (const image of images) {
    if (image.status !== 'available' || image.captureId !== images[0].captureId)
      throw Error('ATTACHMENT_EXPIRED')
    const bytes = await store.readAuthorized(image.attachmentId, t.changeRequestId)
    if (bytes.length !== image.byteLength || digest(bytes) !== image.contentDigest)
      throw Error('ATTACHMENT_EXPIRED')
    result.push({
      type: 'image' as const,
      mimeType: image.mimeType,
      data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
    })
  }
  return result
}
