// The agent needs the actual box model and CSS-generated content. Never send
// generated strings, paths, URLs or text from forms and hidden descendants.
export function describeSelection(root: Element) {
  const nodes = []
  for (const el of [root, ...Array.from(root.querySelectorAll('*')).slice(0, 64)]) {
    if (nodes.length >= 42) break
    if (
      !el.getClientRects().length ||
      el.closest(
        'script,iframe,style,object,input,textarea,select,[hidden],[inert],[contenteditable],[data-private],[data-pointlet-private]',
      )
    )
      continue
    const parents = []
    for (let n = el; n !== root && n.parentElement; n = n.parentElement) {
      parents.unshift(
        n.localName + ':nth-child(' + (Array.from(n.parentElement.children).indexOf(n) + 1) + ')',
      )
    }
    if (parents.length > 8) continue
    const selector = [':scope', ...parents].join(' > ')
    for (const part of ['', '::before', '::after']) {
      const css = getComputedStyle(el, part || null)
      if (part && (['none', 'normal'].includes(css.content) || css.display === 'none')) continue
      const styles: Record<string, string> = {}
      for (const key of [
        'display',
        'width',
        'height',
        'color',
        'background-color',
        'flex',
        'text-align',
        'justify-content',
        'align-items',
        'gap',
        'font-size',
        'font-weight',
        'border-bottom',
        'padding',
        'margin',
        'grid-template-columns',
      ]) {
        const value = css.getPropertyValue(key)
        if (
          value &&
          !['normal', 'auto', '0px', '0 1 auto', 'rgba(0, 0, 0, 0)', 'none'].includes(value) &&
          !value.includes(' none ') &&
          value.length < 120 &&
          !/url|token=|password=/i.test(value)
        )
          styles[key] = value
      }
      nodes.push({
        selector: selector + part,
        tag: el.localName,
        classes: Array.from(el.classList)
          .filter((c) => /^[a-zA-Z_][\w-]{0,46}$/.test(c))
          .slice(0, 4),
        styles,
        decoration: part ? ['""', "''"].includes(css.content) : undefined,
      })
    }
  }
  return nodes
}
