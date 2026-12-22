import ts from 'typescript'
import { MagicString } from 'magic-string'
import { digest, relative } from '../../contracts/src/schemas'
import type { SourceSpan } from '../../contracts/src'
export type Entry = {
  literalEnd?: number
  copy?: {
    text: string
    id?: string
    contentStart: number
    contentEnd: number
    reference?: { start: number; before: string; after: string; original: string; remaining: string }
  }
  cssProperty?: 'gap'
  scopedSelector?: string
  grid?: { listBlock: 1 | 2; tag: 'ul' | 'ol'; items: number }
  key: string
  tag: string
  span: SourceSpan
  opening: string
  start: number
  end: number
  literals: Record<string, string>
  repeated: boolean
  host: boolean
  spread: boolean
}
export function instrument(path: string, code: string) {
  const file = relative(path),
    hash = digest(code),
    entries: Entry[] = []
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const output = new MagicString(code)
  function visit(n: ts.Node) {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(source),
        start = n.getStart(source),
        end = n.end
      const host = /^[a-z][a-zA-Z0-9]*$/.test(tag)
      let symbol: string | null = null,
        repeated = false,
        spread = false
      for (let p = n.parent; p; p = p.parent) {
        if (ts.isFunctionDeclaration(p) && p.name) {
          symbol = p.name.text
          break
        }
        if (ts.isArrowFunction(p) && ts.isVariableDeclaration(p.parent)) {
          symbol = p.parent.name.getText()
          break
        }
        if (ts.isCallExpression(p) || ts.isFunctionLike(p) || ts.isIterationStatement(p, false))
          repeated = true
      }
      const a = source.getLineAndCharacterOfPosition(start),
        b = source.getLineAndCharacterOfPosition(end)
      const span: SourceSpan = {
        path: file,
        fileDigest: hash,
        startLineOneBased: a.line + 1,
        startColumnZeroBased: a.character,
        endLineOneBased: b.line + 1,
        endColumnZeroBased: b.character,
        symbol,
      }
      const key = digest(JSON.stringify(['jsx-1', file, hash, start])).slice(0, 20)
      const literals: Record<string, string> = {}
      for (const attr of n.attributes.properties) {
        if (ts.isJsxSpreadAttribute(attr)) {
          spread = true
          continue
        }
        const name = attr.name.getText()
        if (name === 'data-pl-node') throw Error('Reserved Pointlet attribute')
        if (attr.initializer && ts.isStringLiteral(attr.initializer))
          literals[name] = attr.initializer.text
      }
      entries.push({
        key,
        host,
        tag,
        start,
        end,
        span,
        literals,
        opening: n.getText(),
        repeated,
        spread,
      })
      if (host) output.appendLeft(n.tagName.end, ' data-pl-node="' + key + '"')
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return {
    entries,
    code: output.toString(),
    map: output.generateMap({ source: path, includeContent: true, hires: true }),
  }
}
