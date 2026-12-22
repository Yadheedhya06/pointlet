import postcss from 'postcss'
import { staticCandidates } from '../../instrumentation/src/staticManifest'
import { digest, relative } from '../../contracts/src/schemas'
import { instrument, type Entry } from '../../instrumentation/src/sourceManifest'
import type {
  ContextEnvelope,
  PreparedWorkspace,
  ResolutionResult,
  SourceCandidate,
  SourceEvidence,
  SourceResolver,
  SourceSpan,
} from '../../contracts/src'
import { fingerprint } from '../../workspaces/src/workspaceService'
import { read } from '../../workspaces/src/pathPolicy'
import { budget } from '../../context/src/captureService'
export class Resolver implements SourceResolver {
  target?: Entry
  copy?: Entry
  constructor(
    readonly w: PreparedWorkspace,
    readonly staticSite = false,
  ) {}
  async resolve(ctx: ContextEnvelope): Promise<ResolutionResult> {
    this.target = undefined
    this.copy = undefined
    const { selection: s, capture: c } = ctx,
      rev = fingerprint(this.w)
    if (
      s.workspaceId !== this.w.workspaceId ||
      s.projectId !== this.w.projectId ||
      s.selectionRequestId !== c.selectionRequestId ||
      JSON.stringify(c.fence) !== JSON.stringify(s.fence) ||
      s.documentId !== s.fence.documentId
    )
      throw Error('WORKSPACE_MISMATCH')
    if (rev.workspaceRevision !== s.fence.workspaceRevision) throw Error('STALE_SOURCE')
    const candidates: SourceCandidate[] = []
    const finish = (
      confidence: ResolutionResult['confidence'],
      reason: string,
      key?: string,
    ): ResolutionResult => {
      budget(ctx)
      return {
        contextId: ctx.contextId,
        confidence,
        candidates,
        selectedCandidateId: key ?? null,
        reasons: [reason],
        requiredAction: key ? 'continue' : confidence === 'ambiguous' ? 'choose-target' : 'recapture',
      }
    }
    const primary = ctx.dom[0]
    if (c.omissions.includes('Reference only') || !primary)
      return finish('unresolved', 'This surface is available for inspection only.')
    const add = (
      role: SourceEvidence['ownerRole'],
      span: SourceSpan,
      why: string,
      kind: SourceEvidence['kind'],
      count: number | null = null,
    ) => {
      const key = digest(JSON.stringify([role, span]))
      if (!candidates.some((x) => x.id === key)) {
        const ev: SourceEvidence = {
          ownerRole: role,
          span,
          explanation: why,
          kind,
          nodeHandle: primary.handle,
          version: this.staticSite ? 'static-1' : 'jsx-1',
        }
        ctx.sourceEvidence.push(ev)
        candidates.push({
          id: key,
          label: span.symbol ?? role,
          targets: [span],
          ownerRole: role,
          evidence: [ev],
          sharedUseEstimate: count,
          affectedRoutes: [this.w.appRoot === this.w.root ? 'current preview' : 'current app'],
          unknownImpact: true,
        })
      }
      return key
    }
    if (this.staticSite) {
      if (s.kind === 'region' && s.nodeHandles.length !== 1)
        return finish('ambiguous', 'Select one item, one complete list or the full section.')
      const match = staticCandidates(this.w, rev.workspaceRevision).get(primary.attributes.sourceId)
      if (!match || match.tag !== primary.tag)
        return finish('unresolved', 'No exact literal template match in the current static build.')
      add(
        'definition',
        (match.copy ?? match.markup).span,
        match.markup.tag === primary.tag
          ? 'Generated tag matches one authored template literal'
          : 'Generated element within a uniquely identified authored container',
        'instrumentation',
      )
      if (
        match.copy &&
        primary.textSummary === match.copy.copy?.text &&
        primary.attributes.instances === '1'
      )
        this.copy = match.copy
      if (
        (s.kind === 'region' || !match.styles.length) &&
        match.scoped &&
        primary.attributes.instances === '1'
      ) {
        const entry = match.scoped
        const key = add(
          'style',
          entry.span,
          'Unique template anchor and element position in the built document. A scoped style can be added to its linked stylesheet.',
          'css-origin',
          1,
        )
        this.target = entry
        return finish(
          'verified',
          'The selected element can receive a scoped style in the linked stylesheet.',
          key,
        )
      }
      const active = ctx.styles.filter(
        (x) =>
          x.nodeHandle === primary.handle &&
          x.property === 'gap' &&
          x.selector &&
          x.mediaCondition === null &&
          x.authoredValue === x.computedValue,
      )
      const matches = match.styles.filter((entry) =>
        active.some(
          (style) => style.selector === entry.span.symbol && style.authoredValue === entry.opening,
        ),
      )
      if (
        matches.length !== 1 ||
        primary.attributes.instances !== '1' ||
        !primary.attributes.uniqueClasses
          ?.split(' ')
          .includes(matches[0].span.symbol!.split('.').at(-1)!)
      )
        return finish(
          'ambiguous',
          'No unique numeric gap rule for this element across the built site. Inspect or reselect.',
        )
      const entry = matches[0]
      const style = active.find(
        (x) => x.selector === entry.span.symbol && x.authoredValue === entry.opening,
      )!
      style.sourcePath = entry.span.path
      style.lineOneBased = entry.span.startLineOneBased
      const key = add(
        'style',
        entry.span,
        'Unique class in the built pages and current document. Linked stylesheet bytes, CSSOM and computed gap agree.',
        'css-origin',
        1,
      )
      this.target = entry
      return finish('verified', 'This element supports one existing CSS gap value in pixels.', key)
    }
    const entries: Entry[] = []
    const css = rev.sourceFiles.filter((f) => f.path.endsWith('.css'))
    for (const f of rev.sourceFiles.filter((x) => /\.[jt]sx$/.test(x.path))) {
      const text = read(this.w.root, f.path).toString()
      if (digest(text) !== f.digest) throw Error('STALE_SOURCE')
      entries.push(...instrument(f.path, text).entries)
    }
    const host = entries.find(
      (e) => e.host && e.key === primary.attributes.sourceId && e.tag === primary.tag,
    )
    if (!host)
      return finish(
        'unresolved',
        'Missing a current authored JSX match. Select an instrumented element.',
      )
    add(
      'definition',
      host.span,
      'Development ID, AST and module bytes agree',
      'instrumentation',
      Number(primary.attributes.instances),
    )
    const owner = ctx.owners[0]
    if (owner && owner.displayName !== host.span.symbol)
      return finish('ambiguous', 'React owner and JSX scope disagree.')
    if (owner) owner.span = host.span
    const tokens = new Set(ctx.styles.flatMap((s) => s.variableChain))
    for (const file of css) {
      const text = read(this.w.root, file.path).toString()
      const sheet = postcss.parse(text, { from: file.path })
      sheet.walkDecls((d) => {
        if (!d.source?.start || d.parent?.type !== 'rule' || candidates.length >= 18) return
        const rule = d.parent.selector
        const span: SourceSpan = {
          path: file.path,
          fileDigest: file.digest,
          symbol: rule,
          startLineOneBased: d.source.start.line,
          startColumnZeroBased: d.source.start.column - 1,
          endLineOneBased: d.source.end?.line ?? null,
          endColumnZeroBased: d.source.end?.column ?? null,
        }
        if (tokens.has(d.prop)) {
          if (!ctx.design.tokenFiles.includes(file.path)) ctx.design.tokenFiles.push(file.path)
          add('token', span, d.prop + ' defines a shared variable', 'css-origin')
        }
        for (const style of ctx.styles) {
          if (!style.selector || style.property !== d.prop || style.authoredValue !== d.value) continue
          if (
            style.selector !== rule &&
            !(
              file.path.endsWith('.module.css') &&
              /^\.[\w-]+$/.test(rule) &&
              style.selector.includes('_' + rule.slice(1) + '_')
            )
          )
            continue
          style.sourcePath = file.path
          style.lineOneBased = span.startLineOneBased
          if (style.nodeHandle === primary.handle || d.prop === 'gap')
            add(
              d.prop === 'gap' ? 'layout-parent' : 'style',
              span,
              'Matched CSSOM declaration and repository rule',
              'css-origin',
            )
        }
      })
    }
    if (s.nodeHandles.length !== 1 || host.repeated)
      return finish(
        'ambiguous',
        'Select one unique usage. This region or template can affect several items.',
      )
    const usages = entries.filter((e) => !e.host && e.tag === host.span.symbol)
    const parent = ctx.owners[1]?.displayName
    const parentCalls = entries.filter((e) => !e.host && e.tag === parent)
    if (
      (usages.length && Number(primary.attributes.instances) !== usages.length) ||
      parentCalls.length > 1 ||
      parentCalls.some((e) => e.repeated)
    )
      return finish(
        'ambiguous',
        'Rendered instances do not match unique local calls. Choose a narrower target.',
      )
    const calls = usages.filter((e) => e.span.symbol === parent)
    const matches =
      calls.length === 1
        ? calls
        : calls.filter((e) =>
            Object.values(e.literals).some((value) => value === primary.accessibleName),
          )
    const call = matches.length === 1 ? matches[0] : undefined
    if (call) {
      const key = add(
        'call-site',
        call.span,
        'Unique JSX usage in the observed React parent, corroborated by the rendered instance',
        'component-owner',
        usages.length,
      )
      if (ctx.owners[1]) ctx.owners[1].span = call.span
      if (
        !call.repeated &&
        !call.spread &&
        ['variant', 'tone', 'size', 'density'].some((k) => call.literals[k])
      ) {
        this.target = call
        return finish('verified', 'Selected local usage supports a literal presentation prop.', key)
      }
    }
    if (
      !usages.length &&
      primary.attributes.instances === '1' &&
      !host.spread &&
      !['html', 'body', 'script', 'style'].includes(host.tag) &&
      !host.opening.includes('style=')
    ) {
      const key = add('call-site', host.span, 'Unique intrinsic JSX opening in this build', 'ast', 1)
      this.target = host
      return finish('verified', 'Single intrinsic element with a bounded style insertion.', key)
    }
    return finish(
      'ambiguous',
      'The definition is shared or no single supported local variant was found. Select a more specific element.',
    )
  }
}
