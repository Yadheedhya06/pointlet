import type { Entry } from '../../instrumentation/src/sourceManifest'
import type { SelectionRecord } from '../../contracts/src'

export type CopyPlan = {
  copy: NonNullable<Entry['copy']>
  replacement: string | null
  bounds: SelectionRecord['bounds']
}

// Only digests leave the browser. Never attach sibling markup to a provider turn or history.
async function signature(root: Element) {
  root.removeAttribute('data-pl-node')
  for (const node of root.querySelectorAll('[data-pl-node]')) node.removeAttribute('data-pl-node')
  const bytes = new TextEncoder().encode(root.outerHTML)
  if (bytes.length > 500000) throw Error('CONTEXT_TOO_LARGE')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
}

export async function projectCopy(target: Element, plan: CopyPlan) {
  const { copy, bounds: r, replacement } = plan
  const parent = target.parentElement
  if (
    !parent ||
    target.childNodes.length !== 1 ||
    target.firstChild?.nodeType !== Node.TEXT_NODE ||
    target.textContent?.replace(/\s+/g, ' ').trim() !== copy.text ||
    (target.getAttribute('id') ?? undefined) !== copy.id ||
    !target.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
    target.closest('button,a,[data-private],[data-pointlet-private],[contenteditable],[hidden],[inert]')
  )
    return
  const range = document.createRange()
  range.selectNodeContents(target)
  const rects = Array.from(range.getClientRects())
  if (
    !rects.length ||
    rects.some(
      (box) =>
        box.width <= 0 ||
        box.height <= 0 ||
        box.left < Math.max(0, r.x) - 3 ||
        box.right > Math.min(innerWidth, r.x + r.width) + 3 ||
        box.top < Math.max(0, r.y) - 3 ||
        box.bottom > Math.min(innerHeight, r.y + r.height) + 3 ||
        [0.1, 0.5, 0.9].some(
          (f) =>
            document.elementFromPoint(box.left + box.width * f, box.top + box.height / 2) !== target,
        ),
    )
  )
    return
  const clone = parent.cloneNode(true) as Element
  const item = clone.children[Array.from(parent.children).indexOf(target)]
  const original = signature(parent.cloneNode(true) as Element)
  if (copy.id) {
    const refs = document.querySelectorAll('[aria-describedby~="' + copy.id + '"]')
    if (refs.length !== (copy.reference ? 1 : 0)) return
    if (copy.reference) {
      if (
        refs[0].parentElement !== parent ||
        refs[0].getAttribute('aria-describedby') !== copy.reference.original
      )
        return
      if (replacement === null) {
        const ref = clone.children[Array.from(parent.children).indexOf(refs[0])]
        if (copy.reference.remaining) ref.setAttribute('aria-describedby', copy.reference.remaining)
        else ref.removeAttribute('aria-describedby')
      }
    }
  }
  if (replacement === null) item.remove()
  else item.textContent = replacement
  return {
    parentTag: parent.localName,
    parentIndex: Array.from(document.getElementsByTagName(parent.localName)).indexOf(parent),
    id: copy.id,
    removed: replacement === null,
    original: await original,
    expected: await signature(clone),
  }
}
export type CopyWitness = NonNullable<Awaited<ReturnType<typeof projectCopy>>>
export async function verifyCopy(node: Element, witness: CopyWitness, undo: boolean) {
  const parent = undo ? node.parentElement : node
  if (
    !parent ||
    parent.localName !== witness.parentTag ||
    document.getElementsByTagName(witness.parentTag)[witness.parentIndex] !== parent
  )
    return false
  if (
    witness.id &&
    witness.removed &&
    !undo &&
    (document.getElementById(witness.id) ||
      document.querySelector('[aria-describedby~="' + witness.id + '"]'))
  )
    return false
  return (
    (await signature(parent.cloneNode(true) as Element)) === (undo ? witness.original : witness.expected)
  )
}
