import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { join, relative as fromRoot } from 'node:path'
import { readdirSync } from 'node:fs'
import ts from 'typescript'
import postcss from 'postcss'
import { MagicString } from 'magic-string'
import { digest, relative } from '../../contracts/src/schemas'
import { read, safePath } from '../../workspaces/src/pathPolicy'
import { files, secret } from '../../workspaces/src/workspaceService'
import type { Entry } from './sourceManifest'
import { literalCopy } from './staticCopy'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']
type Candidate = { markup: Entry; tag: string; styles: Entry[]; scoped?: Entry; copy?: Entry }
const children = (el: Element) => el.childNodes.filter((n): n is Element => 'tagName' in n)
// Derive both sides from the parsed build. Page and provider strings never become selectors.
function gridStructure(el: Element): Entry['grid'] {
  if (el.tagName !== 'section') return
  const blocks = children(el)
  if (blocks.length !== 2 || !blocks.every((b) => b.tagName === 'div')) return
  const lists: Element[] = []
  function scan(node: Element) {
    if (node.tagName === 'ul' || node.tagName === 'ol') lists.push(node)
    for (const child of children(node)) scan(child)
  }
  scan(el)
  if (lists.length !== 1) return
  const [list] = lists
  const tag = list.tagName
  const items = children(list)
  if (
    (tag !== 'ul' && tag !== 'ol') ||
    !blocks.some((n) => n === list.parentNode) ||
    items.length < 2 ||
    items.length > 24 ||
    items.some((n) => n.tagName !== 'li')
  )
    return
  return { listBlock: list.parentNode === blocks[0] ? 1 : 2, tag, items: items.length }
}
// Keep only the latest resolved locations for this exact worktree version.
// Page markup, syntax trees and CSS parsers are released after each build.
import type { PreparedWorkspace } from '../../contracts/src'
const cache = new WeakMap<PreparedWorkspace, { revision: string; candidates: Map<string, Candidate> }>()
export function rememberManifest(
  w: PreparedWorkspace,
  revision: string,
  candidates: Map<string, Candidate>,
) {
  cache.set(w, { revision, candidates })
}
export function staticCandidates(w: PreparedWorkspace, revision: string) {
  const cached = cache.get(w)
  return cached?.revision === revision ? cached.candidates : staticManifest(w.root, w.appRoot).candidates
}
export function staticManifest(root: string, app: string) {
  const dir = fromRoot(root, app)
  const dist = safePath(root, join(dir, 'dist'))
  const output = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((p) =>
    p.endsWith('.html'),
  )
  const pages = new Map<
    string,
    { source: string; tree: DefaultTreeAdapterMap['document']; css: string[] }
  >()
  const counts = new Map<string, number>()
  const tags = new Set<string>()
  const occurrences = new Map<string, number>()
  const references = new Map<string, { element: Element; name: string; value: string }[]>()
  const attr = (el: Element, k: string) => el.attrs.find((a) => a.name === k)?.value
  const visit = (n: Node, fn: (el: Element) => void) => {
    if ('tagName' in n) fn(n)
    if ('childNodes' in n) for (const c of n.childNodes) visit(c, fn)
  }
  for (const path of output) {
    const source = read(dist, path).toString()
    const tree = parse(source, { sourceCodeLocationInfo: true })
    const css: string[] = []
    visit(tree, (el) => {
      if (attr(el, 'data-pl-node') !== undefined) throw Error('Reserved Pointlet attribute')
      const cls = attr(el, 'class')?.split(/\s+/) ?? []
      for (const c of cls) counts.set(c, (counts.get(c) ?? 0) + 1)
      const loc = el.sourceCodeLocation?.startTag
      const id = attr(el, 'id')
      if (id) counts.set('#' + id, (counts.get('#' + id) ?? 0) + 1)
      if (loc) {
        const opening = source.slice(loc.startOffset, loc.endOffset)
        tags.add(opening)
        occurrences.set(opening, (occurrences.get(opening) ?? 0) + 1)
      }
      for (const { name, value } of el.attrs) {
        if (
          !/^(aria-(describedby|labelledby|controls|owns|details|errormessage|flowto|activedescendant)|for|headers|list|form|href|popovertarget)$/.test(
            name,
          )
        )
          continue
        const keys = name === 'href' ? value.split('#').slice(1) : value.trim().split(/\s+/)
        for (const key of keys) {
          const items = references.get(key) ?? []
          items.push({ element: el, name, value })
          references.set(key, items)
        }
      }
      if (el.tagName === 'link' && attr(el, 'rel') === 'stylesheet') {
        const href = attr(el, 'href')?.split('?')[0]
        if (href && /^\/[\w./-]+\.css$/.test(href)) css.push(read(dist, href.slice(1)).toString())
      }
    })
    pages.set(path, { source, tree, css })
  }

  // Match only complete, byte-identical start tags inside JS string or template literals.
  const templates = new Map<string, Entry[]>()
  const sources = new Map<string, string>()
  const inputs = files(root, dir).filter((p) => !secret(p))
  for (const p of inputs.filter((p) => p.endsWith('.mjs'))) {
    const source = read(root, p).toString(),
      file = ts.createSourceFile(p, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    const hash = digest(source)
    sources.set(p, source)
    function walk(n: ts.Node) {
      if (
        ts.isStringLiteralLike(n) ||
        ts.isTemplateHead(n) ||
        ts.isTemplateMiddle(n) ||
        ts.isTemplateTail(n)
      ) {
        for (const m of n.getText(file).matchAll(/<[a-z][a-z0-9-]*(?:\s[^<>]*)?>/gi)) {
          const opening = m[0]
          if (!tags.has(opening)) continue
          const start = n.getStart(file) + m.index,
            end = start + opening.length
          let symbol: string | null = null
          for (let a = n.parent; a; a = a.parent) {
            if (ts.isFunctionDeclaration(a) && a.name) {
              symbol = a.name.text
              break
            }
            if (ts.isVariableDeclaration(a)) {
              symbol = a.name.getText(file)
              break
            }
          }
          const a = file.getLineAndCharacterOfPosition(start),
            b = file.getLineAndCharacterOfPosition(end)
          const entry: Entry = {
            literalEnd: n.end,
            key: '',
            host: true,
            tag: opening.slice(1).split(/[>\s]/)[0],
            start,
            end,
            opening,
            literals: {},
            spread: false,
            repeated: false,
            span: {
              path: relative(p),
              fileDigest: hash,
              symbol,
              startLineOneBased: a.line + 1,
              startColumnZeroBased: a.character,
              endLineOneBased: b.line + 1,
              endColumnZeroBased: b.character,
            },
          }
          templates.set(opening, [...(templates.get(opening) ?? []), entry])
        }
      }
      ts.forEachChild(n, walk)
    }
    walk(file)
  }

  const sheets = inputs
    .filter((p) => p.endsWith('.css'))
    .map((p) => {
      const text = read(root, p).toString()
      return { path: relative(p), text, hash: digest(text), ast: postcss.parse(text, { from: p }) }
    })
  const candidates = new Map<string, Candidate>()
  const pagesOut = new Map<string, string>()
  for (const [path, { source, tree, css }] of pages) {
    const html = new MagicString(source)
    const linked = sheets.filter(
      (s) => s.text.trim() && css.reduce((n, x) => n + x.split(s.text).length - 1, 0) === 1,
    )
    visit(tree, (el) => {
      const loc = el.sourceCodeLocation?.startTag
      if (!loc) return
      if (
        !/^(?:section|article|header|footer|nav|main|aside|div|a|button|ul|ol|li|p|span|strong|small|h[1-6]|img|figure|label|blockquote|table)$/.test(
          el.tagName,
        )
      )
        return
      const literal = (node: Element) => {
        const at = node.sourceCodeLocation?.startTag
        const matches = at && templates.get(source.slice(at.startOffset, at.endOffset))
        return matches?.length === 1 ? matches[0] : undefined
      }
      // Only a unique, authored id/class can anchor an instance-specific selector. The rest
      // of the selector comes from the parsed build. Never accept a selector from the page or model.
      let node: Element | undefined = el,
        selector = '',
        anchor: Entry | undefined
      const steps: string[] = []
      while (node && node.tagName !== 'body' && node.tagName !== 'html' && steps.length <= 5) {
        const own = literal(node)
        if (own) {
          const id = attr(node, 'id')
          const cls = attr(node, 'class')
            ?.split(/\s+/)
            .find((c) => /^[A-Za-z_][\w-]*$/.test(c) && counts.get(c) === 1)
          const base =
            id && /^[A-Za-z_][\w-]*$/.test(id) && counts.get('#' + id) === 1
              ? '#' + id
              : cls
                ? '.' + cls
                : ''
          if (base) {
            selector = [base, ...steps].join(' > ')
            anchor = own
            break
          }
        }
        const parent: Element['parentNode'] = node.parentNode
        if (!parent || !('tagName' in parent)) break
        const tag: string = node.tagName
        const ordinal =
          parent.childNodes.filter((c) => 'tagName' in c && c.tagName === tag).indexOf(node) + 1
        if (!ordinal) break
        steps.unshift(tag + ':nth-of-type(' + ordinal + ')')
        node = parent
      }
      const markup = literal(el) ?? anchor
      if (!markup) return
      const styles: Entry[] = []
      const sheet =
        linked.length === 1
          ? linked[0]
          : linked.find((x) => x.path === markup.span.path.replace(/\.mjs$/, '.css'))
      const scoped: Entry | undefined =
        anchor && selector && sheet
          ? {
              key: '',
              tag: el.tagName,
              host: true,
              opening: '',
              start: sheet.text.length,
              end: sheet.text.length,
              spread: false,
              repeated: false,
              literals: {},
              scopedSelector: selector,
              grid: gridStructure(el),
              span: {
                path: sheet.path,
                fileDigest: sheet.hash,
                symbol: selector,
                startLineOneBased: sheet.text.split('\n').length,
                startColumnZeroBased: 0,
                endLineOneBased: null,
                endColumnZeroBased: null,
              },
            }
          : undefined
      const classes = attr(el, 'class')?.split(/\s+/) ?? []
      const key = digest(
        JSON.stringify(['static-1', path, loc.startOffset, markup.span, linked.map((s) => s.hash)]),
      ).slice(0, 20)
      html.appendLeft(loc.startOffset + 1 + el.tagName.length, ' data-pl-node="' + key + '"')
      for (const sheet of linked)
        sheet.ast.walkDecls('gap', (d) => {
          if (
            d.parent?.type !== 'rule' ||
            d.parent.parent?.type !== 'root' ||
            !/^\d{1,2}px$/.test(d.value) ||
            d.important
          )
            return
          const selector = d.parent.selector
          if (!/^\.[\w-]+(?:\s+\.[\w-]+)*$/.test(selector)) return
          const last = selector.split(/\s+/).at(-1)!.slice(1)
          if (!classes.includes(last) || counts.get(last) !== 1) return
          const pos = d.source?.start
          if (!pos || pos.offset === undefined) return
          const start = pos.offset + d.prop.length + d.raws.between!.length
          if (sheet.text.slice(start, start + d.value.length) !== d.value) return
          styles.push({
            key,
            host: true,
            tag: el.tagName,
            start,
            end: start + d.value.length,
            opening: d.value,
            literals: {},
            spread: false,
            repeated: false,
            cssProperty: 'gap',
            span: {
              path: sheet.path,
              fileDigest: sheet.hash,
              symbol: selector,
              startLineOneBased: pos.line,
              startColumnZeroBased: pos.column - 1,
              endLineOneBased: d.source?.end?.line ?? null,
              endColumnZeroBased: d.source?.end?.column ?? null,
            },
          })
        })
      candidates.set(key, {
        copy:
          scoped && literal(el) && occurrences.get(markup.opening) === 1
            ? literalCopy(
                el,
                markup,
                selector,
                key,
                source,
                sources.get(markup.span.path)!,
                literal,
                occurrences,
                counts,
                references,
              )
            : undefined,
        markup: { ...markup, key },
        tag: el.tagName,
        styles,
        scoped: scoped ? { ...scoped, key } : undefined,
      })
    })
    pagesOut.set(path, html.toString())
  }
  return { pages: pagesOut, candidates }
}
