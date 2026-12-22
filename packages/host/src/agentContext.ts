import { relative, sep } from 'node:path'
import type { ContextEnvelope, PreparedWorkspace, CssRect, SourceSpan } from '../../contracts/src'
import type { describeSelection } from '../../bridge/src/selectedLayout'

// The inspector keeps full evidence. Send compact, app-relative pointers to
// the same source in the writer's current directory. No extra model turn.
export function compactContext(
  ctx: ContextEnvelope,
  w: PreparedWorkspace,
  layout: ReturnType<typeof describeSelection>,
) {
  const dir = relative(w.root, w.appRoot).split(sep).join('/')
  const local = (span: SourceSpan | null) => {
    if (!span || (dir && !span.path.startsWith(dir + '/'))) return
    const path = dir ? span.path.slice(dir.length + 1) : span.path
    return { path, line: span.startLineOneBased, symbol: span.symbol || undefined }
  }
  const rect = ({ x, y, width, height }: CssRect) => [x, y, width, height].map(Math.round)
  const nodes = ctx.dom.slice(0, 16)
  const index = new Map(nodes.map((n, i) => [n.handle, i]))
  const selected = new Set(ctx.selection.nodeHandles)
  const styles = nodes.map(() => ({}) as Record<string, string>)
  const rules = new Map<string, Record<string, string>>()
  for (const s of ctx.styles) {
    const i = index.get(s.nodeHandle)
    if (i === undefined || i > 4) continue
    if (i < 2 && !s.authoredValue) styles[i][s.property] = s.computedValue
    if (s.authoredValue && s.selector && i < 3) {
      const key = [s.mediaCondition, s.selector].filter(Boolean).join(' ')
      if (!rules.has(key) && rules.size >= 8) continue
      const rule = rules.get(key) ?? {}
      rule[s.property] = s.authoredValue
      rules.set(key, rule)
    }
  }
  // Repeated siblings often have identical styles. Keep their count and one
  // selector per group. Preserve generated content separately from elements.
  const groups = new Map<string, { selector: string; count: number; styles: Record<string, string> }>()
  for (const x of layout) {
    const key = JSON.stringify([x.tag, x.classes, x.selector.split('::')[1], x.styles])
    const prior = groups.get(key)
    if (prior) {
      prior.count++
      continue
    }
    if (groups.size >= 14 && !x.selector.includes('::')) continue
    groups.set(key, { selector: x.selector, count: 1, styles: x.styles })
  }
  const vp = ctx.selection.viewport
  return {
    possibleSources: ctx.sourceEvidence.slice(0, 10).flatMap((e) => {
      const source = local(e.span)
      return source ? [{ role: e.ownerRole, ...source }] : []
    }),
    selection: {
      kind: ctx.selection.kind,
      xywh: rect(ctx.selection.bounds),
      viewport: [vp.widthCss, vp.heightCss],
      scroll: [vp.scrollXCss, vp.scrollYCss],
    },
    nodes: nodes.map((n, i) => ({
      tag: n.tag,
      classes: n.classes.length ? n.classes : undefined,
      role: n.role || undefined,
      text: n.textSummary || undefined,
      name: n.accessibleName && n.accessibleName !== n.textSummary ? n.accessibleName : undefined,
      selected: selected.has(n.handle) || undefined,
      parent: index.get(n.parentHandle ?? ''),
      xywh: rect(n.bounds),
      computed: i < 2 ? styles[i] : undefined,
    })),
    rules: Object.fromEntries(rules),
    layout: [...groups.values()],
    components: ctx.owners.map((o) => ({ name: o.displayName, ...local(o.span) })),
  }
}
