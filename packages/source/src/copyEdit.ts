import type { Entry } from '../../instrumentation/src/sourceManifest'

export function copyEdit(instruction: string) {
  const input = instruction.trim()
  if (
    /^(?:please\s+)?(?:remove|delete|erase|take out)\s+(?:(?:this|the|selected|that)(?:\s+selected)?\s+)?(?:line(?: of text)?|sentence|text|copy|note|disclaimer|paragraph|caption|heading|label|description|title|subtitle|this|it)(?:\s+please)?[.!]?$/i.test(
      input,
    )
  )
    return { property: 'removeText', value: 'selected', replacement: null }
  const change = input.match(
    /^(?:please\s+)?(?:change|replace|set|rename)\s+(?:(?:this|the|selected)\s+)?(?:line|text|copy|note|disclaimer|paragraph|caption|heading|label|description|title|subtitle|this)\s+(?:with|to)\s+["“]([^"“”\r\n]{1,140})["”][.!]?$/i,
  )
  if (change && change[1].trim() && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(change[1]))
    return { property: 'replaceText', value: 'selected', replacement: change[1].trim() }
  if (
    /\b(?:remove|delete|erase|replace|rename|take out)\b/i.test(input) ||
    /\b(?:change|set) (?:this |the )?(?:text|copy|title|line) to "/i.test(input)
  )
    throw Error('COPY_INSTRUCTION_REQUIRED')
}

export type CopyEdit = NonNullable<ReturnType<typeof copyEdit>>

export function editCopy(entry: Entry, edit: CopyEdit, source: string) {
  const copy = entry.copy
  if (!copy || source.slice(entry.start, entry.end) !== entry.opening) throw Error('STALE_SOURCE')
  if (edit.replacement !== null) {
    if (edit.replacement.replace(/\s+/g, ' ') === copy.text) throw Error('NO_SOURCE_CHANGE')
    // Entity encoding keeps the user's exact text inert in HTML and in quoted JS/template literals.
    const safe = edit.replacement.replace(
      /[&<>"'\\`$\u2028\u2029]/g,
      (c) => '&#' + c.charCodeAt(0) + ';',
    )
    return source.slice(0, copy.contentStart) + safe + source.slice(copy.contentEnd)
  }
  const edits = [{ start: entry.start, before: entry.opening, after: '' }]
  if (copy.reference) edits.push(copy.reference)
  for (const { start, before, after } of edits.sort((a, b) => b.start - a.start)) {
    if (source.slice(start, start + before.length) !== before) throw Error('STALE_SOURCE')
    source = source.slice(0, start) + after + source.slice(start + before.length)
  }
  return source
}
