import { createTryIt } from './interaction.js'
import { setupSequences } from './sequences.js'
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)')
const reduced = reducedQuery.matches
const narrowQuery = matchMedia('(max-width: 999px)')
const fine = matchMedia('(hover: hover) and (pointer: fine)')
const root = document.documentElement
const hero = document.querySelector('.hero')
const nav = document.querySelector('.nav')
const pin = document.querySelector('.scene-pin')
const mainStage = pin.querySelector('.stage')
const stageSpace = pin.querySelector('.stage-space')
const layer = pin.querySelector('.object-layer')
const target = mainStage.querySelector('.target-card')
const steps = [...document.querySelectorAll('.story-step')]
const request = 'Make this card as compact as the two next to it.'
let objects,
  heroVisible = true,
  introDone = reduced,
  introTime = 0,
  frameId = 0,
  lastTime = 0
let pointerX = 0,
  pointerY = 0,
  tiltX = 0,
  tiltY = 0,
  vx = 0,
  vy = 0,
  keyHeld = false,
  face = 0
let state = 4,
  activeStep = 0,
  sceneProgress = 1,
  press = 0,
  lastDraw = 0
const originalStage = mainStage.cloneNode(true)

// One rendering function supplies every static story frame from the authored fallback.
function renderStage(step) {
  const frame = originalStage.cloneNode(true)
  frame.dataset.state = String(step)
  return frame
}
steps.forEach((step) => {
  step.querySelector('.mobile-stage').replaceChildren(renderStage(Number(step.dataset.step)))
})
function canTry() {
  return (
    !reduced &&
    fine.matches &&
    !narrowQuery.matches &&
    introDone &&
    heroVisible &&
    scrollY < innerHeight * 0.4
  )
}
const interaction = createTryIt({
  pin,
  stage: mainStage,
  space: stageSpace,
  wake: schedule,
  canUse: canTry,
})
function setState(next) {
  if (state === next) return
  state = next
  mainStage.dataset.state = String(next)
}
function schedule() {
  if (!frameId && !document.hidden) frameId = requestAnimationFrame(update)
}
function update(now) {
  frameId = 0
  const elapsed = lastTime ? now - lastTime : 16
  lastTime = now
  if (document.hidden) return
  // Read all geometry before any style mutations.
  const heroRect = hero.getBoundingClientRect()
  const howRect = document.querySelector('#how').getBoundingClientRect()
  const rects = steps.map((s) => s.getBoundingClientRect())
  const cardRect = target.getBoundingClientRect()
  const reviewRect = mainStage.querySelector('.review-toolbar').getBoundingClientRect()
  const stageRect = mainStage.querySelector('.browser-body').getBoundingClientRect()
  const layerRect = layer.getBoundingClientRect()
  const ctaRect = document.querySelector('.hero-cta').getBoundingClientRect()
  const closingRect = document.querySelector('.closing-cta').getBoundingClientRect()
  interaction.align()
  heroVisible =
    (heroRect.bottom > 0 && heroRect.top < innerHeight) ||
    (narrowQuery.matches && stageRect.bottom > 0 && stageRect.top < innerHeight)
  const ctaVisible = ctaRect.bottom > 0 && ctaRect.top < innerHeight
  const closingVisible = closingRect.bottom > 0 && closingRect.top < innerHeight
  nav.classList.toggle('scrolled', scrollY > 8)
  document.querySelector('.nav-cta').classList.toggle('is-primary', !ctaVisible && !closingVisible)
  let moving = false
  if (!reduced) {
    vx = (vx + (pointerX - tiltX) * 0.075) * 0.72
    vy = (vy + (pointerY - tiltY) * 0.075) * 0.72
    tiltX += vx
    tiltY += vy
    moving =
      Math.abs(vx) + Math.abs(vy) + Math.abs(pointerX - tiltX) + Math.abs(pointerY - tiltY) > 0.015
    const flat = narrowQuery.matches ? 0 : Math.min(1, Math.max(0, scrollY / (innerHeight * 0.8)))
    const content = Math.min(1280, innerWidth - 64)
    const baseScale =
      innerWidth < 600
        ? 0.47
        : innerWidth < 1000
          ? Math.min(0.85, (innerWidth - 64) / 820)
          : Math.min(1, Math.max(0.65, (innerHeight - 360) / 570))
    const storyScale = (content * 7) / 12 / 820
    const heroLeft = innerWidth / 2 + 12,
      storyLeft = (innerWidth - content) / 2 + (content * 5) / 12
    const aim = interaction.held ? 1 : 0,
      previousFace = face
    face += Math.sign(aim - face) * Math.min(Math.abs(aim - face), elapsed / 240)
    moving ||= Math.abs(aim - face) > 0.001 || previousFace !== face
    const easedFace = face * face * (3 - 2 * face)
    const tryScale = Math.min(baseScale, (innerWidth - heroLeft) / 840)
    const restLeft = heroLeft + (storyLeft - heroLeft) * flat
    const fitLeft = heroLeft - 24
    const restingScale = baseScale + (storyScale - baseScale) * flat
    const sceneScale = restingScale + (tryScale - restingScale) * easedFace
    pin.style.setProperty('--caption-top', `${570 * baseScale + 16}px`)
    pin.style.setProperty('--explode', 1 - flat)
    pin.style.translate = 'none'
    document
      .querySelector('.scene-track')
      .style.setProperty('--scene-left', `${restLeft + (fitLeft - restLeft) * easedFace}px`)
    pin.style.setProperty(
      '--tilt-x',
      `${((narrowQuery.matches ? 8 : 12) + tiltY) * (1 - flat) * (1 - easedFace)}deg`,
    )
    pin.style.setProperty(
      '--tilt-y',
      `${((narrowQuery.matches ? -12 : -22) + tiltX) * (1 - flat) * (1 - easedFace)}deg`,
    )
    pin.style.setProperty('--stage-scale', narrowQuery.matches ? baseScale : sceneScale)
    pin.classList.toggle('is-flat', flat > 0.96)
    layer.style.opacity = String(1 - flat)
    if (!introDone && heroVisible) {
      introTime += elapsed
      root.classList.toggle('loading-intro', introTime < 700)
      root.classList.toggle('stage-entering', introTime < 1100)
      if (introTime >= 1100) {
        pin.classList.add('fly-in')
        pin.style.setProperty('--fly', '0')
      }
      if (introTime > 2050) pin.classList.remove('fly-in')
      press = introTime > 1900 && introTime < 3000 ? 1 : 0
      sceneProgress =
        introTime < 1900
          ? -0.35
          : introTime < 2250
            ? -0.35 * (1 - (introTime - 1900) / 350)
            : Math.min(1, (introTime - 2250) / 700)
      if (introTime < 2250) setState(0)
      else if (introTime < 3100) setState(1)
      else if (introTime < 5600) {
        setState(2)
        mainStage.querySelector('.request-text').textContent = request.slice(
          0,
          Math.floor((introTime - 3100) / 48),
        )
      } else setState(4)
      pin.style.setProperty('--frame-progress', Math.max(0, sceneProgress))
      mainStage.classList.toggle('marching', introTime > 2250 && introTime < 5600)
      mainStage.classList.toggle('is-lifting', introTime >= 5600 && introTime < 5950)
      if (introTime >= 6500) {
        introDone = true
        mainStage.querySelector('.request-text').textContent = request
      }
    }
    if (!narrowQuery.matches && howRect.top < innerHeight * 0.68) {
      if (!introDone) finishIntro()
      let closest = 0,
        distance = Infinity
      rects.forEach((rect, i) => {
        const d = Math.abs(rect.top + rect.height * 0.5 - innerHeight * 0.5)
        if (d < distance) {
          distance = d
          closest = i
        }
      })
      if (interaction.active || pin.classList.contains('trying')) interaction.cancel()
      activeStep = closest + 1
      setState(activeStep)
    } else if (introDone && !narrowQuery.matches) {
      activeStep = 0
      setState(4)
    }
    mainStage.querySelector('.progress-circle svg').style.animationPlayState =
      howRect.bottom > 0 && howRect.top < innerHeight ? 'running' : 'paused'
  }
  steps.forEach((s, i) =>
    s.classList.toggle('is-active', reduced || narrowQuery.matches || i + 1 === activeStep),
  )
  keyHeld = interaction.held
  pin.classList.toggle('can-try', canTry())
  document
    .querySelector('.story-steps')
    .style.setProperty('--story-progress', Math.max(0, (activeStep - 1) / 4))
  pin.style.setProperty('--press', keyHeld ? 1 : press)
  const renderVisible = heroVisible && (!pin.classList.contains('is-flat') || reduced)
  if (objects && renderVisible && (!reduced || lastDraw === 0)) {
    objects.render({
      bounds: layerRect,
      card: cardRect,
      stage: stageRect,
      progress: sceneProgress,
      press: keyHeld ? 1 : press,
      visible: renderVisible,
      pointer:
        interaction.pointer ||
        (introDone && !interaction.active ? { x: reviewRect.right + 16, y: reviewRect.top + 8 } : null),
    })
    lastDraw = now
  } else if (!objects) {
    const fallback = layer.querySelector('.fallback-cursor')
    fallback.style.left = `${cardRect.left - layerRect.left + cardRect.width * sceneProgress}px`
    fallback.style.top = `${cardRect.top - layerRect.top + cardRect.height * sceneProgress}px`
    const scale = innerWidth < 600 ? 0.52 : innerWidth < 1000 ? 0.8 : 1
    const keyX = Math.max(64 * scale, stageRect.left - layerRect.left + 12 * scale)
    const keyY = Math.min(layerRect.height - 100 * scale, stageRect.bottom - layerRect.top - 8 * scale)
    const fallbackKey = layer.querySelector('.fallback-key')
    fallbackKey.style.left = `${keyX - 67.5 * scale}px`
    fallbackKey.style.top = `${keyY - 67.5 * scale}px`
    fallbackKey.style.width = `${135 * scale}px`
    fallbackKey.style.height = `${135 * scale}px`
  }
  if ((!introDone && heroVisible) || moving) schedule()
}
function finishIntro() {
  introDone = true
  introTime = 6500
  sceneProgress = 1
  press = 0
  root.classList.remove('loading-intro', 'stage-entering')
  pin.classList.remove('fly-in')
  pin.style.setProperty('--fly', '0')
  pin.style.setProperty('--frame-progress', '1')
  mainStage.classList.remove('marching', 'is-lifting')
  mainStage.querySelector('.request-text').textContent = request
  setState(4)
}
if (!reduced && scrollY < 100) {
  root.classList.add('loading-intro', 'stage-entering')
  pin.style.setProperty('--fly', '1')
  mainStage.dataset.state = '0'
  state = 0
  sceneProgress = 0
} else finishIntro()
addEventListener(
  'scroll',
  () => {
    schedule()
  },
  { passive: true },
)
addEventListener('resize', schedule, { passive: true })
addEventListener('pointermove', (e) => {
  if (!fine.matches || reduced || interaction.held || !heroVisible) return
  pointerX = (e.clientX / innerWidth - 0.5) * 12
  pointerY = -(e.clientY / innerHeight - 0.5) * 12
  schedule()
})
hero.addEventListener('pointerleave', () => {
  pointerX = 0
  pointerY = 0
  schedule()
})
addEventListener('blur', () => {
  pointerX = pointerY = 0
  schedule()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(frameId)
    frameId = 0
  } else {
    lastTime = 0
    schedule()
  }
})
reducedQuery.addEventListener('change', () => location.reload())

setupSequences(reduced)
import('./hero3d.js')
  .then(async ({ createHeroObjects }) => {
    if (reduced) await document.fonts.ready
    objects = createHeroObjects(layer, { reduced })
    interaction.setWebGL(!!objects)
    schedule()
  })
  .catch(() => {
    interaction.setWebGL(false)
    schedule()
  })
document.fonts.ready.then(schedule)
schedule()
