import { describeSelection } from './selectedLayout'
import { collect } from './domContext'
import { projectCopy, verifyCopy, type CopyPlan, type CopyWitness } from './copyWitness'
const semantic =
  'button,a,input,label,article,dialog,tr,[data-private],[data-pointlet-private],[role="button"],[role="listitem"]'
export function rect(x: number, y: number, width: number, height: number) {
  return { space: 'css-viewport' as const, x, y, width, height }
}
export function box(el: Element) {
  const { x, y, width, height } = el.getBoundingClientRect()
  return rect(x, y, width, height)
}
export function viewport() {
  const v = visualViewport
  return {
    widthCss: innerWidth,
    heightCss: innerHeight,
    scrollXCss: scrollX,
    scrollYCss: scrollY,
    devicePixelRatio,
    visualViewport: v && {
      offsetLeft: v.offsetLeft,
      offsetTop: v.offsetTop,
      width: v.width,
      height: v.height,
      scale: v.scale,
    },
  }
}
export function install() {
  let cancel = () => {}
  let chosen: Element[] = [],
    hit: Element | undefined,
    initial = '',
    revision = 0
  let observer: MutationObserver | undefined
  const handles = new WeakMap<Element, string>()
  function handle(el: Element) {
    if (!handles.has(el)) handles.set(el, crypto.randomUUID())
    return handles.get(el)!
  }
  const documentId = crypto.randomUUID()
  function witness() {
    return JSON.stringify([
      location.href,
      viewport(),
      revision,
      chosen.map((el) => [
        el.isConnected,
        box(el),
        el.textContent?.slice(0, 1000),
        el.getAttribute('class'),
        Array.from(getComputedStyle(el), (key) => getComputedStyle(el).getPropertyValue(key)),
      ]),
    ])
  }
  const stable = () => chosen.length > 0 && chosen.every((e) => e.isConnected) && witness() === initial
  let watching = false,
    paused = false,
    selecting = false
  let clearFrame = () => {}
  let frameClosed = Promise.resolve()
  function frame(bounds: ReturnType<typeof box> | null, review = false) {
    clearFrame()
    if (!bounds) return
    const ring = document.createElement('div')
    ring.setAttribute('data-pointlet-frame', '')
    ring.setAttribute('aria-hidden', 'true')
    Object.assign(ring.style, {
      position: 'fixed',
      left: bounds.x + 'px',
      top: bounds.y + 'px',
      width: bounds.width + 'px',
      height: bounds.height + 'px',
      zIndex: '2147483647',
      pointerEvents: 'none',
      outline: review ? '2px dashed #f52f86' : '1.5px dashed #2456c6',
      outlineOffset: '1px',
      borderRadius: '4px',
      boxShadow: '0 0 0 3px #ffffff90',
    })
    document.documentElement.append(ring)
    const ctl = new AbortController()
    let notify = () => {}
    frameClosed = new Promise<void>((resolve) => {
      notify = resolve
    })
    const removal = new MutationObserver(() => {
      if (
        !ring.isConnected ||
        ring.hidden ||
        !ring.getClientRects().length ||
        getComputedStyle(ring).outlineStyle !== 'dashed'
      )
        clearFrame()
    })
    clearFrame = () => {
      removal.disconnect()
      notify()
      ctl.abort()
      ring.remove()
    }
    if (review) {
      window.addEventListener('pointerdown', clearFrame, { capture: true, signal: ctl.signal })
      removal.observe(document.documentElement, { childList: true })
      removal.observe(ring, { attributes: true })
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.hidden) clearFrame()
        },
        { signal: ctl.signal },
      )
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape') clearFrame()
        },
        { capture: true, signal: ctl.signal },
      )
    }
    for (const type of ['resize', 'scroll', 'pagehide'])
      window.addEventListener(type, clearFrame, { capture: true, signal: ctl.signal })
  }
  let stopWatch = () => {}
  let held = false
  const release = () => {
    held = false
  }
  function watch(id: string) {
    stopWatch()
    release()
    return new Promise<unknown>((resolve) => {
      const ctl = new AbortController()
      watching = true
      stopWatch = () => {
        release()
        watching = false
        ctl.abort()
        resolve(null)
      }
      const listen = { capture: true, signal: ctl.signal }
      window.addEventListener(
        'keydown',
        (e) => {
          if (!e.isTrusted || paused || selecting) return
          if (e.code !== 'KeyS' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) {
            release()
            return
          }
          if (
            e
              .composedPath()
              .some(
                (n) =>
                  n instanceof HTMLElement &&
                  (n.isContentEditable ||
                    n.matches(
                      'input,textarea,select,[role="textbox"],[role="searchbox"],[role="combobox"],[role="spinbutton"]',
                    )),
              )
          ) {
            release()
            return
          }
          if (!e.repeat) held = true
          if (held) {
            e.preventDefault()
            e.stopImmediatePropagation()
          }
        },
        listen,
      )
      window.addEventListener(
        'keyup',
        (e) => {
          if (e.isTrusted && e.code === 'KeyS') release()
        },
        listen,
      )
      window.addEventListener('blur', release, { signal: ctl.signal })
      document.addEventListener('visibilitychange', release, { signal: ctl.signal })
      window.addEventListener(
        'pointerdown',
        (e) => {
          if (
            !watching ||
            paused ||
            selecting ||
            !e.isTrusted ||
            !e.isPrimary ||
            e.button !== 0 ||
            !held ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.shiftKey
          )
            return
          // Intercept synchronously. Even a fast drag must not reach a link or start text selection.
          e.preventDefault()
          e.stopImmediatePropagation()
          release()
          ctl.abort()
          watching = false
          resolve(select(id, false, e))
        },
        { capture: true, signal: ctl.signal },
      )
    })
  }
  function select(
    id: string,
    keyboard = false,
    first?: PointerEvent,
    previous?: ReturnType<typeof box>,
  ) {
    cancel()
    clearFrame()
    observer?.disconnect()
    chosen = []
    selecting = true
    return new Promise((resolve) => {
      const layer = document.createElement('div'),
        outline = document.createElement('div'),
        hint = document.createElement('div')
      layer.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;touch-action:none;user-select:none;'
      const shadow = layer.attachShadow({ mode: 'closed' })
      outline.style.cssText =
        'position:fixed;pointer-events:none;outline:2px solid #2456c6;box-shadow:0 0 0 3px white;border-radius:4px;background:#2456c60d'
      hint.style.cssText =
        'position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#17202a;color:white;font:500 13px system-ui;padding:8px 14px;border-radius:9px;white-space:nowrap'
      hint.setAttribute('role', 'status')
      hint.textContent = 'Select something to change  ·  Drag for a region  ·  Esc to cancel'
      shadow.append(outline, hint)
      document.documentElement.append(layer)
      const abort = new AbortController()
      const options = { capture: true, signal: abort.signal }
      const stop = (e: Event) => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      const cleanup = () => {
        selecting = false
        clearTimeout(timer)
        abort.abort()
        layer.remove()
      }
      cancel = () => {
        cleanup()
        resolve(null)
      }
      const timer = setTimeout(() => cancel(), 30000)
      let start: { x: number; y: number; el: Element } | undefined,
        finished = false,
        focus: Element | undefined
      function draw(b: ReturnType<typeof box>, label: string) {
        Object.assign(outline.style, {
          left: b.x + 'px',
          top: b.y + 'px',
          width: b.width + 'px',
          height: b.height + 'px',
        })
        hint.textContent = label + '  ·  Esc to cancel'
      }
      function at(x: number, y: number) {
        layer.style.pointerEvents = 'none'
        const el = document.elementFromPoint(x, y) ?? document.body
        layer.style.pointerEvents = 'auto'
        return el
      }
      function region(x: number, y: number) {
        const a = start!
        x = Math.min(innerWidth, Math.max(0, x))
        y = Math.min(innerHeight, Math.max(0, y))
        const width = Math.max(6, Math.abs(a.x - x)),
          height = Math.max(6, Math.abs(a.y - y))
        return rect(
          Math.max(0, Math.min(innerWidth - width, (a.x + x - width) / 2)),
          Math.max(0, Math.min(innerHeight - height, (a.y + y - height) / 2)),
          width,
          height,
        )
      }
      function finish(el: Element, b?: ReturnType<typeof box>) {
        finished = true
        hit = el
        if (b) {
          const overlap = (r: ReturnType<typeof box>) =>
            Math.max(0, Math.min(b.x + b.width, r.x + r.width) - Math.max(b.x, r.x)) *
            Math.max(0, Math.min(b.y + b.height, r.y + r.height) - Math.max(b.y, r.y))
          const area = b.width * b.height
          const roots = Array.from(
            document.querySelectorAll(semantic + ',h1,h2,h3,p,small,img,canvas,iframe,video'),
          ).filter((n) => {
            const r = box(n),
              a = r.width * r.height
            return (
              a > 0 &&
              overlap(r) >= Math.min(area, a) * 0.24 &&
              n.checkVisibility({ visibilityProperty: true })
            )
          })
          const hits = roots.filter(
            (n) => !roots.some((x) => x !== n && x.contains(n) && x.matches(semantic)),
          )
          // Section padding may extend outside the drag. Require the actual content blocks
          // to be in the frame, and never promote mixed or partial hits to a page ancestor.
          const section = hits[0]?.closest('section[data-pl-node]')
          const inside = (n: Element) => {
            const r = box(n)
            return r.width > 0 && r.height > 0 && overlap(r) >= r.width * r.height * 0.85
          }
          const wholeSection =
            section &&
            hits.length > 1 &&
            !section.querySelector(
              'input,textarea,select,[contenteditable],[data-private],[data-pointlet-private],iframe,canvas,video,object',
            ) &&
            hits.every((n) => n.closest('section') === section && inside(n)) &&
            section.children.length > 1 &&
            Array.from(section.children).every(inside)
          // Use the list itself when the sweep includes every visible card. Partial groups stay ambiguous.
          const list = hits.find((x) => x.closest('ul,ol,[role="list"]'))?.closest('ul,ol,[role="list"]')
          const children = list
            ? Array.from(list.children).filter((n) => n.getClientRects().length && box(n).width > 0)
            : []
          if (wholeSection) {
            chosen = [section]
          } else if (
            list &&
            children.length > 1 &&
            hits.every(
              (x) => list.contains(x) || (x.id && list.getAttribute('aria-labelledby') === x.id),
            ) &&
            children.every((n) => hits.some((x) => n.contains(x)))
          ) {
            chosen = [list]
          } else {
            chosen = hits.slice(0, 12)
            if (!chosen.length) {
              const center = at(b.x + b.width / 2, b.y + b.height / 2)
              chosen = [center.closest(semantic + ',h1,h2,h3,p,ul,ol,[data-pl-node]') ?? center]
            }
          }
          hit = chosen[0]
        } else chosen = [el.closest(semantic) ?? el]
        const primary = chosen[0]
        layer.style.display = 'none'
        const bounds = b ?? box(primary)
        observer = new MutationObserver(() => revision++)
        for (const e of chosen)
          observer.observe(e, { attributes: true, childList: true, characterData: true, subtree: true })
        initial = witness()
        resolve({
          id,
          documentId,
          bounds,
          kind: b ? 'region' : 'element',
          label: b
            ? chosen.length === 1 && primary.matches('section')
              ? 'Section'
              : 'Region'
            : primary.closest('[data-private],input,textarea,select')
              ? 'Private area'
              : (primary.getAttribute('aria-label') || primary.tagName.toLowerCase()).slice(0, 80),
          nodeHandles: chosen.map(handle),
          viewport: viewport(),
        })
        setTimeout(cleanup, 60)
      }
      if (previous) {
        finish(at(previous.x + previous.width / 2, previous.y + previous.height / 2), previous)
        return
      }
      window.addEventListener('blur', () => cancel(), options)
      for (const name of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'dragstart'])
        window.addEventListener(
          name,
          (e) => {
            stop(e)
            if (finished && name === 'click') cleanup()
          },
          options,
        )
      function begin(e: PointerEvent) {
        stop(e)
        if (!e.isTrusted || finished || start || e.button !== 0) return
        start = { x: e.clientX, y: e.clientY, el: at(e.clientX, e.clientY) }
        layer.setPointerCapture(e.pointerId)
      }
      window.addEventListener('pointerdown', begin, options)
      if (first) begin(first)
      window.addEventListener(
        'pointermove',
        (e) => {
          stop(e)
          if (finished) return
          if (start) draw(region(e.clientX, e.clientY), 'Region')
          else {
            const raw = at(e.clientX, e.clientY),
              el = raw.closest(semantic) ?? raw
            draw(box(el), el.getAttribute('aria-label')?.slice(0, 45) || el.tagName.toLowerCase())
          }
        },
        options,
      )
      window.addEventListener('pointercancel', () => cancel(), options)
      window.addEventListener(
        'pointerup',
        (e) => {
          stop(e)
          if (!e.isTrusted || !start || finished) return
          const b = region(e.clientX, e.clientY)
          finish(start.el, Math.hypot(start.x - e.clientX, start.y - e.clientY) >= 5 ? b : undefined)
        },
        options,
      )
      const step = (delta: number) => {
        const list = Array.from(document.querySelectorAll(semantic + ',h1,h2')).filter((el) => {
          const r = box(el)
          return r.width && r.y >= 0 && r.y < innerHeight
        })
        focus = list[(list.indexOf(focus!) + delta + list.length) % list.length]
        if (focus) draw(box(focus), focus.tagName + ' · Tab to move · Enter to select')
      }
      if (keyboard) step(1)
      window.addEventListener(
        'keydown',
        (e) => {
          if (!e.isTrusted) return
          stop(e)
          if (e.key === 'Escape') cancel()
          if (e.key === 'Tab') step(e.shiftKey ? -1 : 1)
          if (e.key === 'Enter' && focus && !finished) finish(focus)
        },
        options,
      )
    })
  }
  function pin(el: Element) {
    observer?.disconnect()
    chosen = [el]
    hit = el
    initial = witness()
    return { bounds: box(el), nodeHandles: [handle(el)], viewport: viewport() }
  }
  function view() {
    const target = chosen[0],
      tag = target.localName
    const all = Array.from(document.getElementsByTagName(tag))
    const visual = (el: Element) => {
      const css = getComputedStyle(el)
      return [
        'paddingTop',
        'paddingLeft',
        'paddingBottom',
        'paddingRight',
        'fontSize',
        'marginTop',
        'gap',
        'borderRadius',
        'backgroundColor',
        'color',
        'gridTemplateColumns',
      ]
        .map((k) => Reflect.get(css, k))
        .join('|')
    }
    return {
      index: all.indexOf(target),
      tag,
      value: visual(target),
      others: all
        .filter((x) => x !== target)
        .slice(0, 40)
        .map(visual),
    }
  }
  return {
    pin,
    frame,
    frameClosed: () => frameClosed,
    watch,
    pause: (v: boolean) => {
      paused = v
      release()
      if (v) cancel()
    },
    dispose: () => {
      stopWatch()
      clearFrame()
      cancel()
      observer?.disconnect()
    },
    view,
    describe: () => describeSelection(chosen[0]),
    projectCopy: (plan: CopyPlan) => projectCopy(chosen[0], plan),
    verifyCopy: (witness: CopyWitness, undo: boolean) => verifyCopy(chosen[0], witness, undo),
    collect: () => collect(chosen, hit, handle),
    select,
    cancel: () => cancel(),
    documentId,
    stable,
    targets: () => chosen,
    hit: () => hit,
    handle,
  }
}
