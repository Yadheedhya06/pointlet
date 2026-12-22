// A local synthetic gesture. It never captures a screen or calls an agent.
export function createTryIt({ pin, stage, space, wake, canUse }) {
  const overlay = document.createElement('div')
  overlay.className = 'try-overlay'
  overlay.setAttribute('aria-hidden', 'true')
  const frame = stage.querySelector('.selection-frame').outerHTML
  overlay.innerHTML = `<div class="live-selection">${frame}${stage.querySelector('.prompt-bar').outerHTML}${stage.querySelector('.review-toolbar').outerHTML}</div><div class="try-progress">${stage.querySelector('.progress-ui').innerHTML}</div>`
  space.append(overlay)
  const box = overlay.querySelector('.live-selection'),
    prompt = box.querySelector('.request-text'),
    progress = overlay.querySelector('.try-progress')
  const specs = [
    ['.target-card', 'Make this card as compact as the two next to it.'],
    ['.latency-card', 'Show the trend as a sparkline here too.'],
    ['.error-card', 'Turn the number amber when it is above 0.4%.'],
    ['.chart-card', 'Label the busiest day.'],
  ]
  stage
    .querySelector('.latency-card')
    .insertAdjacentHTML(
      'beforeend',
      '<svg class="trend-result" viewBox="0 0 100 30"><path d="M0 24 12 16 24 21 36 11 48 17 60 8 72 14 84 4 100 8"/></svg>',
    )
  const bars = [...stage.querySelectorAll('.bars i')]
  const busiest = bars.reduce((a, b) => (+a.dataset.value > +b.dataset.value ? a : b))
  stage
    .querySelector('.bars')
    .insertAdjacentHTML(
      'beforeend',
      `<span class="bar-label">${busiest.dataset.date}: ${Number(busiest.dataset.value).toLocaleString('en-US')} requests</span>`,
    )
  let held = false,
    drag = null,
    pointer = null,
    target = null,
    job = 0,
    busy = false,
    showing = false,
    restingPointer = null
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  function scale() {
    return Number(pin.style.getPropertyValue('--stage-scale')) || 1
  }
  function coordinates(e) {
    const r = space.getBoundingClientRect(),
      s = scale()
    return {
      x: Math.max(0, Math.min(820, (e.clientX - r.left) / s)),
      y: Math.max(0, Math.min(570, (e.clientY - r.top) / s)),
    }
  }
  function paint(r) {
    Object.assign(box.style, {
      left: r.x + 'px',
      top: r.y + 'px',
      width: r.w + 'px',
      height: r.h + 'px',
      display: 'block',
      opacity: '1',
    })
  }
  function targetBounds(base, s) {
    if (!target) return
    const r = target.getBoundingClientRect()
    return {
      x: (r.left - base.left) / s - 8,
      y: (r.top - base.top) / s - 8,
      w: r.width / s + 16,
      h: r.height / s + 16,
    }
  }
  function align() {
    if (target && !drag && showing) {
      const base = space.getBoundingClientRect(),
        s = scale(),
        r = targetBounds(base, s)
      const bar = box.querySelector('.prompt-bar')
      const tool = box.querySelector('.review-toolbar')
      const limit = Math.min(820, (innerWidth - base.left - 24) / s)
      const offset = Math.min(0, limit - r.x - 500)
      restingPointer = {
        x: Math.min(innerWidth - 80, base.left + (r.x + r.w) * s + 24),
        y: base.top + (r.y + r.h) * s + 64,
      }
      paint(r)
      bar.style.left = offset + 'px'
      tool.style.left = Math.min(0, limit - r.x - 340) + 'px'
      box.classList.toggle('above', r.y + r.h + 72 > 570)
    }
  }
  function clear() {
    job++
    busy = false
    drag = null
    target = null
    showing = false
    restingPointer = null
    box.style.display = 'none'
    box.className = 'live-selection'
    progress.classList.remove('visible')
    stage.querySelectorAll('.selected-target').forEach((n) => n.classList.remove('selected-target'))
    wake()
  }
  function release() {
    held = false
    pin.classList.remove('holding-s')
    if (drag) {
      clear()
    }
    if (!busy && !showing) pin.classList.remove('trying')
    wake()
  }
  function cancel() {
    clear()
    release()
    pin.classList.remove('trying')
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && canUse()) {
      cancel()
      return
    }
    if (
      e.key.toLowerCase() !== 's' ||
      e.repeat ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey ||
      !canUse() ||
      e.target.closest('input,textarea,[contenteditable="true"]')
    )
      return
    held = true
    pin.classList.add('holding-s', 'trying')
    if (!busy) clear()
    wake()
  })
  addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() === 's') release()
  })
  addEventListener('blur', release)
  space.addEventListener('dragstart', (e) => {
    if (held) e.preventDefault()
  })
  space.addEventListener('pointerdown', (e) => {
    if (!held || !canUse() || e.button !== 0) return
    e.preventDefault()
    clear()
    drag = { start: coordinates(e), end: coordinates(e), id: e.pointerId }
    space.setPointerCapture(e.pointerId)
    paint({ x: drag.start.x, y: drag.start.y, w: 0, h: 0 })
    wake()
  })
  space.addEventListener('pointermove', (e) => {
    if (!held && !drag) return
    pointer = { x: e.clientX, y: e.clientY }
    if (drag) {
      e.preventDefault()
      drag.end = coordinates(e)
      const a = drag.start,
        b = drag.end
      paint({
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x),
        h: Math.abs(a.y - b.y),
      })
      const base = space.getBoundingClientRect(),
        s = scale()
      pointer = { x: base.left + b.x * s, y: base.top + b.y * s }
    }
    wake()
  })
  space.addEventListener('pointerup', async (e) => {
    if (!drag) return
    e.preventDefault()
    const a = drag.start,
      b = coordinates(e),
      sel = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x),
        h: Math.abs(a.y - b.y),
      }
    drag = null
    space.releasePointerCapture(e.pointerId)
    const base = space.getBoundingClientRect(),
      s = scale()
    let best = null,
      area = 0
    for (const [selector, text] of specs) {
      const el = stage.querySelector(selector),
        r = el.getBoundingClientRect()
      const t = {
        x: (r.left - base.left) / s,
        y: (r.top - base.top) / s,
        w: r.width / s,
        h: r.height / s,
      }
      const hit =
        Math.max(0, Math.min(sel.x + sel.w, t.x + t.w) - Math.max(sel.x, t.x)) *
        Math.max(0, Math.min(sel.y + sel.h, t.y + t.h) - Math.max(sel.y, t.y))
      if (hit >= t.w * t.h * 0.15 && hit > area) {
        best = { el, text }
        area = hit
      }
    }
    if (!best) {
      box.style.opacity = '0'
      wake()
      return
    }
    target = best.el
    target.classList.add('selected-target')
    showing = true
    busy = true
    const token = ++job
    box.className = 'live-selection snapped'
    align()
    wake()
    await wait(220)
    if (token !== job) return
    box.classList.add('prompt')
    prompt.textContent = ''
    for (let i = 1; i <= best.text.length; i++) {
      if (token !== job) return
      prompt.textContent = best.text.slice(0, i)
      await wait(22)
    }
    box.classList.add('enter-pressed')
    await wait(180)
    if (token !== job) return
    box.classList.remove('prompt', 'enter-pressed')
    progress.classList.add('visible')
    await wait(1200)
    if (token !== job) return
    target.classList.add('has-result')
    box.classList.add('result')
    progress.classList.remove('visible')
    busy = false
    align()
    wake()
  })
  space.addEventListener('pointercancel', release)
  return {
    get held() {
      return held
    },
    get dragging() {
      return !!drag
    },
    get pointer() {
      if (held) return pointer
      return showing ? restingPointer : null
    },
    get active() {
      return busy || showing || held
    },
    align,
    setWebGL(value) {
      pin.classList.toggle('no-webgl', !value)
    },
    cancel,
  }
}
