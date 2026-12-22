export function setupSequences(reduced) {
  const runs = new Map()
  function sequence(key, fn) {
    runs.get(key)?.abort()
    const control = new AbortController()
    runs.set(key, control)
    const wait = (ms) =>
      new Promise((resolve) => setTimeout(() => resolve(!control.signal.aborted), reduced ? 0 : ms))
    fn(wait, control.signal)
    return control
  }
  function onEntry(el, play, { every = false, threshold = 0.3 } = {}) {
    if (reduced) return
    let entered = false,
      played = false
    new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && !entered && (every || !played)) {
            entered = true
            played = true
            play()
          } else if (!e.isIntersecting) {
            entered = false
          }
        }
      },
      { threshold },
    ).observe(el)
  }
  const pm = document.querySelector('.pricing-demo')
  function layoutPM() {
    const r = pm.querySelector('.plan-selection').getBoundingClientRect(),
      b = pm.getBoundingClientRect()
    pm.querySelector('.prompt-bar').style.top = `${r.bottom - b.top + 12}px`
  }
  async function playPM() {
    if (reduced) return
    sequence(pm, async (wait, signal) => {
      layoutPM()
      pm.dataset.phase = '0'
      pm.querySelector('.pm-label').textContent = 'Sign up'
      const text = pm.querySelector('.request-text')
      text.textContent = ''
      if (!(await wait(450))) return
      pm.dataset.phase = '1'
      const request = 'Say "Start free trial" instead of "Sign up".'
      for (let i = 1; i <= request.length; i++) {
        if (signal.aborted) return
        text.textContent = request.slice(0, i)
        if (!(await wait(22))) return
      }
      pm.dataset.phase = '2'
      pm.classList.add('enter-pressed')
      if (!(await wait(240))) return
      pm.classList.remove('enter-pressed')
      pm.dataset.phase = '3'
      if (!(await wait(800))) return
      pm.querySelector('.pm-label').textContent = 'Start free trial'
      pm.dataset.phase = '4'
      if (!(await wait(650))) return
      pm.dataset.phase = '5'
    })
  }
  document.querySelector('.replay').addEventListener('click', playPM)
  onEntry(pm, playPM, { threshold: 0.5 })
  const design = document.querySelector('.design-demo'),
    tabs = [...document.querySelectorAll('[role="tab"]')]
  const captions = [
    'Asked: give these rows room and line the counts up on the right.',
    'Retry asks for another version of the same edit, keeping the selection in place.',
    'Previous version returns to Version 1, keeping its spacing and left-aligned names.',
  ]
  function select(index, focus = false) {
    document.querySelector('.sheet-stack').dataset.version = index
    document.querySelector('.version-control').style.setProperty('--tab', index)
    document.querySelector('.version-caption').textContent = captions[index]
    tabs.forEach((t, i) => {
      t.setAttribute('aria-selected', String(i === index))
      t.tabIndex = i === index ? 0 : -1
      document.querySelector(`#version-${i}`).setAttribute('aria-hidden', String(i !== index))
    })
    if (focus) tabs[index].focus()
  }
  function manual(index, focus = false) {
    runs.get(design)?.abort()
    design.dataset.phase = '4'
    select(index, focus)
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => manual(i))
    tab.addEventListener('keydown', (e) => {
      let next = i
      if (e.key === 'ArrowRight') next = (i + 1) % 3
      else if (e.key === 'ArrowLeft') next = (i + 2) % 3
      else if (e.key === 'Home') next = 0
      else if (e.key === 'End') next = 2
      else return
      e.preventDefault()
      manual(next, true)
    })
  })
  function playDesign() {
    if (reduced) return
    sequence(design, async (wait, signal) => {
      select(0)
      design.dataset.phase = '0'
      if (!(await wait(450))) return
      design.dataset.phase = '1'
      const r = design
          .querySelector('.design-sheet[aria-hidden="false"] .design-selection')
          .getBoundingClientRect(),
        base = design.getBoundingClientRect()
      design.querySelector('.prompt-bar').style.top = r.bottom - base.top + 12 + 'px'
      const text = design.querySelector('.request-text'),
        request = 'Give these rows room and line the counts up on the right.'
      text.textContent = ''
      for (let i = 1; i <= request.length; i++) {
        if (signal.aborted) return
        text.textContent = request.slice(0, i)
        if (!(await wait(22))) return
      }
      if (!(await wait(300))) return
      select(1)
      design.dataset.phase = '2'
      if (!(await wait(750))) return
      design.dataset.phase = '3'
      if (!(await wait(350))) return
      select(2)
      design.dataset.phase = '4'
    })
  }
  document.querySelector('.design-replay').addEventListener('click', playDesign)
  onEntry(design, playDesign, { every: true, threshold: 0.35 })
  const dev = document.querySelector('.developers-section')
  function playDev() {
    if (reduced) return
    sequence(dev, async (wait) => {
      dev.dataset.phase = 'playing'
      const rows = [...dev.querySelectorAll('.request-list>div')],
        lines = [...dev.querySelectorAll('.diff-line')]
      ;[...rows, ...lines].forEach((el) => el.classList.remove('row-ready', 'line-ready'))
      for (const row of rows) {
        row.classList.add('row-ready')
        if (!(await wait(90))) return
      }
      for (const line of lines.filter((el) => !el.classList.contains('added'))) {
        line.classList.add('line-ready')
        if (!(await wait(55))) return
      }
      if (!(await wait(250))) return
      for (const line of lines.filter((el) => el.classList.contains('added'))) {
        line.classList.add('line-ready')
        if (!(await wait(90))) return
      }
      dev.dataset.phase = 'done'
    })
  }
  document.querySelector('.developer-replay').addEventListener('click', playDev)
  onEntry(dev, playDev, { threshold: 0.25 })
  const closing = document.querySelector('.closing')
  if (!reduced) {
    closing.classList.add('closing-draw')
    onEntry(closing, () => closing.classList.add('entered'), {
      threshold: 0.3,
    })
  }
  for (const q of document.querySelectorAll('.question')) {
    const b = q.querySelector('button')
    b.setAttribute('aria-expanded', 'false')
    q.classList.add('is-closed')
    b.addEventListener('click', () => {
      const expanded = b.getAttribute('aria-expanded') !== 'true'
      b.setAttribute('aria-expanded', String(expanded))
      q.classList.toggle('is-closed', !expanded)
    })
  }
  addEventListener('resize', layoutPM, { passive: true })
}
