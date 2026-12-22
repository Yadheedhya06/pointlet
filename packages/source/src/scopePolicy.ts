import { z } from 'zod'
import { matchesGlob } from 'node:path'
import type { Entry } from '../../instrumentation/src/sourceManifest'
import type { EditScope, ProjectConfig, ResolutionResult } from '../../contracts/src'
import { digest } from '../../contracts/src/schemas'
import { instrument } from '../../instrumentation/src/sourceManifest'
import { gridPlan, gridCss } from './sectionGrid'
import { copyEdit, editCopy } from './copyEdit'
const properties = [
  'padding',
  'paddingInline',
  'paddingBlock',
  'marginTop',
  'gap',
  'fontSize',
  'borderRadius',
] as const
export function presentation(entry: Entry) {
  return Object.fromEntries(
    Object.entries(entry.literals).filter(
      ([k, v]) =>
        ['variant', 'tone', 'size', 'density'].includes(k) && /^[a-z][a-z0-9_-]{0,30}$/i.test(v),
    ),
  )
}
export function options(entry: Entry, instruction = '') {
  const edit = copyEdit(instruction)
  if (edit) {
    if (!entry.copy) throw Error('COPY_SELECTION_REQUIRED')
    return {
      properties: [edit.property],
      values: [edit.value],
      description:
        'One verified literal text element. Return only the permitted property and the string "selected". The host applies the requested text and preserves other items.',
    }
  }
  if (entry.copy) throw Error('SCOPE_EXPANSION_REQUIRED')
  const grid = gridPlan(entry, instruction)
  if (grid)
    return {
      properties: ['sectionGrid'],
      values: [grid.value],
      description:
        'Place the list of ' +
        entry.grid!.items +
        ' items on the ' +
        grid.side +
        ' of the text in ' +
        grid.columns +
        ' columns and ' +
        grid.rows +
        ' rows on desktop. Preserve the mobile layout.',
    }
  if (entry.scopedSelector)
    return {
      properties: [...properties, 'color', 'backgroundColor'],
      values: 'Use #RRGGBB for colors. For sizes use integer CSS px from 0 to 96.',
    }
  if (entry.cssProperty)
    return { properties: [entry.cssProperty], values: 'integer CSS px between 0 and 96' }
  return entry.host
    ? { properties, values: 'integer CSS px between 0 and 96' }
    : {
        properties: Object.keys(presentation(entry)),
        values: 'supported literal presentation option, e.g. compact',
      }
}
export function scope(
  profile: ProjectConfig,
  r: ResolutionResult,
  e: Entry,
  instruction: string,
): EditScope {
  const path = e.span.path
  const edit = copyEdit(instruction)
  if (
    edit &&
    (!e.copy || !e.scopedSelector || profile.frontend.framework !== 'custom' || !path.endsWith('.mjs'))
  )
    throw Error('COPY_SELECTION_REQUIRED')
  if (edit?.replacement && edit.replacement.replace(/\s+/g, ' ') === e.copy?.text)
    throw Error('NO_SOURCE_CHANGE')
  const command = edit ? '' : instruction
  if (
    /\b(parent|across|everywhere)\b/i.test(command) ||
    (!e.scopedSelector && /\b(between|grid gap)\b/i.test(instruction)) ||
    (!e.host && /\bgap\b/i.test(instruction))
  )
    throw Error('SCOPE_EXPANSION_REQUIRED')
  if (
    !instruction.trim() ||
    instruction.length > 1800 ||
    r.confidence !== 'verified' ||
    !r.selectedCandidateId ||
    (!edit &&
      (e.scopedSelector
        ? profile.frontend.framework !== 'custom' || !path.endsWith('.css')
        : e.cssProperty
          ? profile.frontend.framework !== 'custom' ||
            !path.endsWith('.css') ||
            !/\bgap\b/i.test(instruction)
          : !/\.[tj]sx$/.test(path))) ||
    profile.policy.prohibitedPaths.some((g) => matchesGlob(path, g)) ||
    /\b(all|every|shared|global|token|deploy|backend|auth|database)\b/i.test(command)
  )
    throw Error('SCOPE_EXPANSION_REQUIRED')
  return {
    mode: 'instance',
    allowedPaths: [path],
    targetCandidateIds: [r.selectedCandidateId],
    maximumChangedFiles: 1,
    allowNewFiles: false,
    prohibitedPaths: profile.policy.prohibitedPaths,
    confirmedSharedImpact: false,
    allowedAssetPaths: [],
  }
}
export function propose(entry: Entry, text: string, source: string, instruction = '') {
  if (!text.trim()) throw Error('NO_SOURCE_CHANGE')
  // JSON.parse collapses duplicate keys. This wire format has exactly two flat
  // string fields, so reject extra key tokens before parsing the object.
  if (text.length > 2048 || (text.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0) !== 2)
    throw Error('INVALID_PROPOSAL')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw Error('INVALID_PROPOSAL')
  }
  const result = z.strictObject({ property: z.string(), value: z.string().max(32) }).safeParse(parsed)
  if (!result.success) throw Error('INVALID_PROPOSAL')
  const { property, value } = result.data
  if (!property && !value) throw Error('NO_SOURCE_CHANGE')
  if (!options(entry, instruction).properties.some((k) => k === property))
    throw Error('SCOPE_EXPANSION_REQUIRED')
  if (digest(source) !== entry.span.fileDigest || source.slice(entry.start, entry.end) !== entry.opening)
    throw Error('STALE_SOURCE')
  const edit = copyEdit(instruction)
  if (edit) {
    if (value !== edit.value || property !== edit.property) throw Error('SCOPE_EXPANSION_REQUIRED')
    return editCopy(entry, edit, source)
  }
  let opening = entry.opening
  if (entry.host) {
    if (entry.scopedSelector) {
      if (
        !/^[.#][A-Za-z_][\w-]*(?: > [a-z][a-z0-9-]*:nth-of-type\([1-9]\d*\))*$/.test(
          entry.scopedSelector,
        )
      )
        throw Error('SCOPE_EXPANSION_REQUIRED')
      const base = source + (source.endsWith('\n') ? '' : '\n')
      if (property === 'sectionGrid') {
        const grid = gridPlan(entry, instruction)
        if (!grid || grid.value !== value) throw Error('SCOPE_EXPANSION_REQUIRED')
        const css = gridCss(entry, grid)
        if (base.endsWith(css)) throw Error('NO_SOURCE_CHANGE')
        return base + css
      }
      const isColor = ['backgroundColor', 'color'].includes(property)
      if (
        isColor
          ? !/^#[a-f\d]{6}$/i.test(value)
          : !/^\d{1,2}px$/.test(value) ||
            parseInt(value) > 96 ||
            (property === 'fontSize' && parseInt(value) < 11)
      )
        throw Error('SCOPE_EXPANSION_REQUIRED')
      const name = property.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())
      return base + entry.scopedSelector + ' {\n  ' + name + ': ' + value + ';\n}\n'
    }
    if (
      !/^\d{1,2}px$/.test(value) ||
      parseInt(value) > 96 ||
      (property === 'fontSize' && parseInt(value) < 11)
    )
      throw Error('SCOPE_EXPANSION_REQUIRED')
    if (entry.cssProperty) {
      if (value === opening) throw Error('NO_SOURCE_CHANGE')
      return source.slice(0, entry.start) + value + source.slice(entry.end)
    }
    opening = opening.replace(/(\/?>)$/, ' style={{ ' + property + ': "' + value + '" }}$1')
  } else {
    if (!/^[a-z][\w-]{0,30}$/i.test(value)) throw Error('SCOPE_EXPANSION_REQUIRED')
    const literal = entry.literals[property]
    if (!/^[\w-]+$/.test(literal)) throw Error('SCOPE_EXPANSION_REQUIRED')
    const pattern = new RegExp('(\\s' + property + '\\s*=\\s*["\\x27])' + literal + '(["\\x27])')
    opening = opening.replace(pattern, '$1' + value + '$2')
  }
  if (opening === entry.opening) throw Error('NO_SOURCE_CHANGE')
  const updated = source.slice(0, entry.start) + opening + source.slice(entry.end)
  const check = instrument(entry.span.path, updated).entries.find((x) => x.start === entry.start)
  if (!check || check.tag !== entry.tag || (!entry.host && check.literals[property] !== value))
    throw Error('SCOPE_EXPANSION_REQUIRED')
  return updated
}
