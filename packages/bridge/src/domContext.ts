import type { DomNodeSummary, StyleEvidence } from '../../contracts/src'
import { box } from './selection'
const privateSelector =
  'input,textarea,select,[contenteditable],[data-private],[data-pointlet-private],iframe'
const clean = (s: string | null) =>
  s
    ?.replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
    .replace(/(?:bearer\s+|sk-|token[=: ]|password[=: ])\S+/gi, '[redacted]') || null
const props =
  'display position width height flex-direction align-items justify-content grid-template-columns gap padding-top padding-left margin-top margin-left background-color color font-size line-height font-weight border-radius overflow transform'.split(
    ' ',
  )
export function collect(targets: Element[], hit: Element | undefined, handle: (e: Element) => string) {
  const all = new Set(targets)
  if (hit) all.add(hit)
  let truncated = targets.length >= 12,
    hidden = false
  for (const target of targets) {
    // Spend the bounded CSS budget on the layout being edited before page ancestors.
    if (targets.length === 1 && target.matches('section[data-pl-node]')) {
      for (const child of Array.from(target.children).slice(0, 2)) all.add(child)
      const list = target.querySelector(':scope > div > :is(ul,ol)')
      if (list) all.add(list)
    }
    let p = target.parentElement
    for (let i = 0; p && i < 6; i++, p = p.parentElement) all.add(p)
    for (const e of Array.from(target.parentElement?.children ?? []).slice(0, 10)) all.add(e)
    for (const e of Array.from(target.children).slice(0, 8)) all.add(e)
  }
  const dom: DomNodeSummary[] = [],
    styles: StyleEvidence[] = [],
    owners: string[] = []
  const unsupported = targets.some(
    (n) =>
      n.matches('iframe,canvas,video,object,[data-private],input,textarea,select') ||
      n.localName.includes('-') ||
      n.shadowRoot ||
      n.closest(privateSelector),
  )
  const masks = Array.from(document.querySelectorAll(privateSelector))
    .map(box)
    .filter((b) => b.width > 0 && b.height > 0)
  const add = (
    e: Element,
    key: string,
    value: string | null = null,
    selector: string | null = null,
    media: string | null = null,
  ) => {
    if (styles.length >= 125) {
      truncated = true
      return
    }
    const computed = getComputedStyle(e)
    const chain: string[] = []
    for (let ref = value, i = 0; ref && i < 5; i++) {
      const token = ref.match(/var\(\s*(--[\w-]+)/)?.[1]
      if (!token || chain.includes(token)) break
      chain.push(token)
      ref = computed.getPropertyValue(token)
    }
    const safe = (x: string | null) =>
      x && !/url\s*\(|token=|password=/i.test(x) ? x.slice(0, 160) : null
    styles.push({
      nodeHandle: handle(e),
      property: key,
      computedValue: safe(computed.getPropertyValue(key)) ?? '',
      authoredValue: safe(value),
      selector: safe(selector),
      variableChain: chain,
      sourcePath: null,
      lineOneBased: null,
      mediaCondition: media,
      provenance: selector ? 'cssom' : 'computed',
    })
  }
  for (const el of all) {
    if (dom.length >= 32) {
      truncated = true
      break
    }
    if (el.matches('script,style,link,meta') || !el.getClientRects().length) continue
    const priv = !!el.closest(privateSelector)
    const attrs: Record<string, string> = {}
    if (!priv) {
      const key = el.getAttribute('data-pl-node')
      if (key && /^[a-f0-9]{20}$/.test(key)) {
        attrs.sourceId = key
        const singletons = Array.from(el.classList)
          .filter(
            (c) => /^[a-zA-Z_][\w-]{0,39}$/.test(c) && document.getElementsByClassName(c).length === 1,
          )
          .slice(0, 4)
        if (singletons.length) attrs.uniqueClasses = singletons.join(' ')
        attrs.instances = String(document.querySelectorAll('[data-pl-node="' + key + '"]').length)
      }
    }
    const text =
      priv ||
      el.querySelector(privateSelector) ||
      (!targets.includes(el) && !el.parentElement?.matches('article'))
        ? null
        : clean((el as HTMLElement).innerText)
    dom.push({
      handle: handle(el),
      parentHandle: el.parentElement ? handle(el.parentElement) : null,
      tag: el.localName,
      role: clean(el.getAttribute('role')),
      accessibleName: priv ? null : (clean(el.getAttribute('aria-label')) ?? text),
      classes: priv
        ? []
        : Array.from(el.classList)
            .slice(0, 8)
            .map((x) => x.slice(0, 70)),
      attributes: attrs,
      textSummary: text,
      bounds: box(el),
    })
    if (dom.length > 5) continue
    for (const k of dom.length <= 2
      ? props
      : ['display', 'gap', 'padding-top', 'font-size', 'grid-template-columns'])
      add(el, k)
    function rules(list: CSSRuleList, media: string | null = null) {
      for (const r of list) {
        if (r instanceof CSSMediaRule) {
          if (matchMedia(r.conditionText).matches) rules(r.cssRules, r.conditionText)
          continue
        }
        if (!(r instanceof CSSStyleRule) || !el.matches(r.selectorText) || r.selectorText === '*')
          continue
        for (const key of new Set([...Array.from(r.style), 'padding', 'margin', 'background', 'gap'])) {
          if (!r.style.getPropertyValue(key)) continue
          if (
            !/^(padding|margin|gap|background|color|grid|display|font|border-radius|align|justify|width|height)/.test(
              key,
            )
          )
            continue
          add(el, key, r.style.getPropertyValue(key), r.selectorText, media)
        }
      }
    }
    for (const sheet of Array.from(document.styleSheets).slice(0, 32)) {
      try {
        rules(sheet.cssRules)
      } catch {
        hidden = true
      }
    }
  }
  type Fiber = { type?: { name?: string }; return?: Fiber }
  const el = targets[0]
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
  let fiber: Fiber | undefined = key ? Reflect.get(el, key) : undefined
  for (let i = 0; fiber && i < 25; i++, fiber = fiber.return) {
    if (typeof fiber.type === 'function' && fiber.type.name) owners.push(fiber.type.name.slice(0, 60))
  }
  return { dom, styles, owners, masks, unsupported, truncated, hidden }
}
