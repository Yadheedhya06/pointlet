import { Resolver } from '../../source/src/resolver'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { id, now } from '../../contracts/src/schemas'
import type {
  ProjectConfig,
  SelectionRecord,
  ValidationCheck,
  ValidationReport,
} from '../../contracts/src'
import type { Run, Visual } from '../../storage/src/eventStore'
import type { Capture } from '../../context/src/captureService'
import { env, fingerprint } from '../../workspaces/src/workspaceService'
import { changes } from '../../workspaces/src/checkpoints'
import type { Checks } from '../../host/src/coordinator'
import { gridRequest } from '../../source/src/sectionGrid'
import type { Chrome } from '../../browser/src/controlledChrome'
async function checkGrid(browser: Chrome, spec: NonNullable<ReturnType<typeof gridRequest>>) {
  return browser.handle.evaluate((bridge, { side, columns, rows }) => {
    const section = bridge.targets()[0]
    const list = section.querySelector('ul,ol')
    if (!list || section.children.length !== 2 || list.children.length !== columns * rows) return false
    const copy = Array.from(section.children)
      .find((n) => !n.contains(list))
      ?.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    if (
      !copy ||
      copy.width <= 0 ||
      copy.height <= 0 ||
      (side === 'right' ? copy.right > bounds.left : bounds.right > copy.left) ||
      copy.bottom <= bounds.top ||
      bounds.bottom <= copy.top ||
      section.scrollWidth > section.clientWidth + 1 ||
      list.scrollWidth > list.clientWidth + 1
    )
      return false
    const boxes = Array.from(list.children, (child) => child.getBoundingClientRect())
    return boxes.every((r, i) => {
      const col = i % columns
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.left >= bounds.left - 1 &&
        r.right <= bounds.right + 1 &&
        r.top >= bounds.top - 1 &&
        r.bottom <= bounds.bottom + 1 &&
        Math.abs(r.left - boxes[col].left) < 1 &&
        Math.abs(r.top - boxes[i - col].top) < 1 &&
        (!col || boxes[i - 1].right <= r.left + 1) &&
        (i < columns || boxes[i - columns].bottom <= r.top + 1)
      )
    })
  }, spec)
}
export const baselineState = (wasOk: boolean, ok: boolean) =>
  wasOk ? ('clean' as const) : !ok ? ('pre-existing-failure' as const) : ('unknown' as const)
export const repairAllowed = (used: number, max: number, code: string) =>
  used < Math.min(1, max) && code === 'VALIDATION_FAILED'
type View = Omit<Visual, 'tag' | 'index' | 'route'>
export function judge(a: View, b: View) {
  return (
    a.workspace === b.workspace &&
    b.generation > a.generation &&
    b.errors === a.errors &&
    a.image !== b.image &&
    a.value !== b.value &&
    JSON.stringify(a.others) === JSON.stringify(b.others)
  )
}
const check = (
  name: string,
  kind: ValidationCheck['kind'],
  ok: boolean,
  summary: string,
): ValidationCheck => ({
  name,
  kind,
  status: ok ? 'passed' : 'failed',
  summary,
  evidenceRef: null,
  baseline: 'clean',
})
export class Validator implements Checks {
  constructor(
    readonly cap: Capture,
    readonly profile: ProjectConfig,
  ) {}
  private async commands(run: Run) {
    const results: ValidationCheck[] = []
    for (const cmd of this.profile.validation) {
      let ok = true
      try {
        await promisify(execFile)(cmd.executable, cmd.args, {
          cwd: this.cap.b.w.appRoot,
          env: env(),
          timeout: 55000,
          maxBuffer: 1024 * 1024,
        })
      } catch {
        ok = false
      }
      const item = check(
        cmd.name,
        cmd.name === 'typecheck' ? 'typecheck' : 'build',
        ok,
        ok ? 'Passed' : 'Project check failed',
      )
      item.baseline = baselineState(
        run.baseline?.find((x) => x.name === cmd.name)?.status !== 'failed',
        ok,
      )
      if (!cmd.required && !ok) item.status = 'skipped'
      results.push(item)
    }
    return results
  }
  private async view(run: Run, image: string): Promise<Visual> {
    const b = this.cap.b
    const v = await b.handle.evaluate((bridge) => {
      return bridge.view()
    })
    return {
      ...v,
      image,
      errors: b.errors,
      workspace: b.w.workspaceId,
      generation: b.conn.buildGeneration,
      route: b.conn.route,
    }
  }
  async baseline(r: Run) {
    r.beforeView = await this.view(r, r.context!.capture.image.contentDigest)
    return this.commands(r)
  }
  async verify(run: Run, undo: boolean): Promise<ValidationReport> {
    const b = this.cap.b,
      cp = run.checkpoint!,
      a = run.beforeView!
    const checks = await this.commands(run)
    const paths = changes(cp.before, cp.after)
    if (!undo)
      checks.push(
        check(
          'Only the selected usage',
          'scope',
          paths.length === 1 && paths[0] === run.req.scope.allowedPaths[0],
          paths.join(', '),
        ),
      )
    await b.refresh()
    if (b.conn.route !== a.route || b.conn.workspaceId !== run.req.workspaceId)
      throw Error('WORKSPACE_MISMATCH')
    const copy = run.copyWitness
    const el = await (
      copy && !undo
        ? b.page.locator(copy.parentTag).nth(copy.parentIndex)
        : b.page.locator(a.tag).nth(a.index)
    ).elementHandle({ timeout: 5000 })
    if (!el) throw Error('DOCUMENT_CHANGED')
    const original = run.context!.selection
    await b.page.evaluate(
      ([x, y]) => scrollTo({ left: x, top: y, behavior: 'instant' }),
      [original.viewport.scrollXCss, original.viewport.scrollYCss],
    )
    const details = await b.handle.evaluate((bridge, node) => bridge.pin(node), el)
    const fence = {
      ...fingerprint(b.w),
      documentId: b.conn.documentId,
      buildGeneration: b.conn.buildGeneration,
      navigationEpoch: b.epoch,
    }
    const s: SelectionRecord = {
      ...original,
      ...details,
      // Keep the original region frame for a pixel-for-pixel before/after and Undo check.
      bounds: copy || original.kind === 'region' ? original.bounds : details.bounds,
      selectionRequestId: id(),
      documentId: b.conn.documentId,
      previewId: b.conn.previewId,
      selectedAt: now(),
      fence,
    }
    const c = await this.cap.capture(s)
    const ctx = await this.cap.extract(s, c)
    const v = await this.view(run, c.image.contentDigest)
    const resolver = new Resolver(b.w, this.profile.frontend.framework === 'custom')
    const mapped = await resolver.resolve(ctx)
    const selector = resolver.target?.scopedSelector
    const grid = copy ? undefined : gridRequest(run.req.instruction)
    const prev = run.req.resolution.candidates.find(
      (x) => x.id === run.req.resolution.selectedCandidateId,
    )?.targets[0]
    const target =
      mapped.candidates.find((x) => x.id === mapped.selectedCandidateId)?.targets[0] ??
      mapped.candidates.find((x) => x.ownerRole === 'definition')?.targets[0]
    const sameUsage =
      !!target &&
      !!prev &&
      target.path === prev.path &&
      target.symbol === prev.symbol &&
      (selector
        ? await b.matchesTarget(selector, grid && resolver.target?.grid)
        : target.startLineOneBased === prev.startLineOneBased &&
          target.startColumnZeroBased === prev.startColumnZeroBased)
    const copyMatches =
      copy &&
      (await b.handle.evaluate((bridge, input) => bridge.verifyCopy(input.copy, input.undo), {
        copy,
        undo,
      }))
    const same =
      (copy
        ? copyMatches === true &&
          (!undo ||
            (!!resolver.copy &&
              resolver.copy.span.path === prev?.path &&
              resolver.copy.span.fileDigest === prev.fileDigest &&
              resolver.copy.span.startLineOneBased === prev.startLineOneBased &&
              (await b.matchesTarget(resolver.copy.scopedSelector!))))
        : sameUsage && ctx.dom[0].accessibleName === run.context!.dom[0].accessibleName) &&
      s.viewport.widthCss === original.viewport.widthCss &&
      s.viewport.heightCss === original.viewport.heightCss
    const visual = undo
      ? v.value === a.value &&
        JSON.stringify(a.others) === JSON.stringify(v.others) &&
        v.image === a.image
      : copy
        ? v.image !== a.image && v.generation > a.generation && v.workspace === a.workspace
        : judge(a, v)
    const isFixture = this.profile.name === 'Pointlet fixture' && a.tag === 'article' && a.index === 0
    const correct =
      undo ||
      (copy
        ? copyMatches === true
        : grid
          ? !!resolver.target?.grid && (await checkGrid(b, grid))
          : matchesRequest(run.req.instruction, a.value, v.value) &&
            (!isFixture ||
              !/compact|reduce/i.test(run.req.instruction) ||
              (v.value
                .split('|')
                .slice(0, 4)
                .every((x) => x === '16px') &&
                v.others[0].startsWith('28px|'))))
    if (copy)
      checks.push(
        check(
          'Text and references',
          'accessibility',
          copyMatches === true,
          copyMatches
            ? 'Surrounding markup and description references match.'
            : 'Unexpected content or reference change.',
        ),
      )
    checks.push(
      check(
        'Matching preview',
        'runtime',
        same && v.errors === a.errors && b.conn.documentId !== original.documentId,
        'Full reload · generation ' + v.generation,
      ),
    )
    checks.push(
      check(
        copy ? 'Selected text and surrounding content' : 'Selected style and siblings',
        'visual',
        visual && correct,
        !undo && a.image === v.image
          ? 'The source changed, but this area looks the same. Undo and try a different change.'
          : copy
            ? !correct || !visual
              ? 'Text change could not be verified.'
              : undo
                ? 'Original text restored'
                : copy.removed
                  ? 'Selected text removed'
                  : 'Selected text replaced'
            : grid && !undo
              ? correct
                ? grid.columns + ' × ' + grid.rows + ' grid on the ' + grid.side
                : 'The grid did not match the requested layout.'
              : styleChange(a.value, v.value) +
                (v.others.length ? ' · ' + v.others.length + ' peers checked' : ''),
      ),
    )
    if (undo) run.restoredView = v
    else {
      run.afterView = v
      run.afterCapture = c
      cp.afterFence = fence
    }
    return {
      checks,
      decision: checks.every((c) => c.status === 'passed' || c.status === 'skipped')
        ? 'ready-to-review'
        : 'failed',
      repairAttemptsUsed: 0,
      changeRequestId: run.req.changeRequestId,
    }
  }
}
// Same order as the browser's visual witness. Unknown intent cannot pass a numeric check.
export function matchesRequest(instruction: string, before: string, after: string) {
  const a = before.split('|'),
    b = after.split('|')
  const hex = instruction.match(/#([a-f0-9]{6})\b/i)?.[1]
  const expected = hex
    ? 'rgb(' + [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')'
    : undefined
  const indices = /background|\bfill\b/i.test(instruction)
    ? [8]
    : /text colou?r|font colou?r/i.test(instruction)
      ? [9]
      : /gap|between/i.test(instruction)
        ? [6]
        : /font|type size/i.test(instruction)
          ? [4]
          : /radius|rounded/i.test(instruction)
            ? [7]
            : /margin/i.test(instruction)
              ? [5]
              : /color|colour|background|tone|secondary|primary|#[a-f0-9]{6}|\b(red|blue|green|white|black|purple|yellow|orange|pink)\b/i.test(
                    instruction,
                  )
                ? [8, 9]
                : /padding|compact|space|spacing|smaller|larger|tighter|density/i.test(instruction)
                  ? [0, 1, 2, 3]
                  : []
  const changed = indices.filter((k) => a[k] !== b[k])
  if (!changed.length) return false
  const wanted = instruction.match(/\b(\d+)px\b/i)?.[1]
  return changed.every((k) => {
    if (k >= 8) return expected ? b[k] === expected : !!b[k]
    const x = k === 6 && a[k] === 'normal' ? 0 : parseFloat(a[k]),
      y = parseFloat(b[k])
    if (wanted && y !== Number(wanted)) return false
    if (/increase|bigger|larger|more|wider/i.test(instruction)) return y > x
    if (/reduce|smaller|less|compact|tighter|decrease/i.test(instruction)) return y < x
    return true
  })
}

function styleChange(before: string, after: string) {
  const labels = [
    'top padding',
    'left padding',
    'bottom padding',
    'right padding',
    'font size',
    'top margin',
    'gap',
    'radius',
    'background',
    'color',
  ]
  const a = before.split('|'),
    b = after.split('|')
  const i = labels.findIndex((_, i) => a[i] !== b[i])
  return i < 0 ? 'Original style' : a[i] + ' → ' + b[i] + ' ' + labels[i]
}
