import type { DefaultTreeAdapterMap } from 'parse5'
import type { Entry } from './sourceManifest'

type Element = DefaultTreeAdapterMap['element']
type Reference = { element: Element; name: string; value: string }

// The entire element must be one literal slice. Interpolated copy, nested controls,
// reused templates and non-local ID references are deliberately ineligible.
export function literalCopy(
  el: Element,
  entry: Entry,
  selector: string,
  key: string,
  html: string,
  source: string,
  literal: (node: Element) => Entry | undefined,
  occurrences: Map<string, number>,
  counts: Map<string, number>,
  references: Map<string, Reference[]>,
): Entry | undefined {
  const loc = el.sourceCodeLocation
  if (
    !loc?.startTag ||
    !loc.endTag ||
    !entry.literalEnd ||
    !/^(small|p|span|strong|h[1-6]|blockquote)$/.test(el.tagName) ||
    el.childNodes.length !== 1 ||
    !('value' in el.childNodes[0]) ||
    el.attrs.some((a) => !['id', 'class', 'lang', 'dir'].includes(a.name))
  )
    return
  for (let a = el.parentNode; a && 'tagName' in a; a = a.parentNode) {
    if (
      /^(button|a|label|summary|option|template|script|style|textarea)$/.test(a.tagName) ||
      a.attrs.some((v) =>
        /^(contenteditable|role|aria-live|data-private|data-pointlet-private|hidden|inert|on\w+)$/.test(
          v.name,
        ),
      )
    )
      return
  }
  const id = el.attrs.find((a) => a.name === 'id')?.value
  if (id && (!/^[a-zA-Z_][\w-]*$/.test(id) || counts.get('#' + id) !== 1)) return
  const opening = html.slice(loc.startOffset, loc.endOffset)
  const end = entry.start + opening.length
  const text = el.childNodes[0].value.replace(/\s+/g, ' ').trim()
  if (
    !text ||
    text.length > 140 ||
    end >= entry.literalEnd ||
    source.slice(entry.start, end) !== opening ||
    /[\r\n]/.test(opening)
  )
    return
  const copy: NonNullable<Entry['copy']> = {
    text,
    id,
    contentStart: entry.end,
    contentEnd: entry.start + loc.endTag.startOffset - loc.startOffset,
  }
  const refs = id ? (references.get(id) ?? []) : []
  if (refs.length > 1) return
  if (refs.length) {
    const { name, element, value } = refs[0]
    const anchor = literal(element)
    const at = element.sourceCodeLocation?.attrs?.[name]
    const tag = element.sourceCodeLocation?.startTag
    if (
      name !== 'aria-describedby' ||
      !anchor ||
      !at ||
      !tag ||
      element.parentNode !== el.parentNode ||
      !['ul', 'ol', 'div', 'section', 'p', 'table'].includes(element.tagName) ||
      anchor.span.path !== entry.span.path ||
      occurrences.get(anchor.opening) !== 1 ||
      !/^[\w-]+(?: [\w-]+)*$/.test(value)
    )
      return
    const start = anchor.start + at.startOffset - tag.startOffset - 1
    const before = ' ' + html.slice(at.startOffset, at.endOffset)
    if (
      before !== ' aria-describedby="' + value + '"' ||
      source.slice(start, start + before.length) !== before
    )
      return
    const remaining = value
      .split(' ')
      .filter((x) => x !== id)
      .join(' ')
    copy.reference = {
      start,
      before,
      after: remaining ? ' aria-describedby="' + remaining + '"' : '',
      original: value,
      remaining,
    }
  }
  return {
    ...entry,
    key,
    opening,
    end,
    copy,
    scopedSelector: selector,
    span: { ...entry.span, endColumnZeroBased: entry.span.startColumnZeroBased + opening.length },
  }
}
