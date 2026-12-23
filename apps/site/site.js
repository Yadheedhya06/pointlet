import { createTryIt } from './interaction.js'
import { createStory } from './story.js'
import { setupSequences } from './sequences.js'
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)')
const reduced = reducedQuery.matches
const narrowQuery = matchMedia('(max-width: 999px)')
const pinnedQuery = matchMedia(
  '(max-width: 999px) and (min-height: 480px) and (prefers-reduced-motion: no-preference)',
)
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
const track = document.querySelector('.scene-track')
const how = document.querySelector('#how')
const probe = document.createElement('div')
probe.style.cssText = 'position:fixed;height:100svh;width:0;visibility:hidden;pointer-events:none'
document.body.append(probe)
let camera = null
let storyOn = false
let storyStep = null
let introHolding = false
const story = createStory({
  stage: mainStage,
  request,
  reduced,
  setProgress(value) {
    sceneProgress = value
    pin.style.setProperty('--frame-progress', value)
    schedule()
  },
})
// Sizes below 1000px. 100svh keeps the scale still when mobile browser bars collapse.
function readCamera() {
  const phone = innerWidth < 600
  const svh = probe.getBoundingClientRect().height
  const [width, height] = phone ? [440, 432] : [820, 570]
  const gutter = phone ? 20 : 32
  return {
    svh,
    width,
    height,
    heroLeft: phone ? 30 : gutter,
    heroScale: phone
      ? Math.min(1, (innerWidth - 44) / width)
      : Math.min(0.85, (innerWidth - 64) / width),
    storyScale: Math.min((innerWidth - 2 * gutter) / width, (0.46 * svh) / height),
    pinnedTop: (phone ? 72 : 80) + 12,
    sceneGap: phone ? 56 : 72,
  }
}
function measure() {
  camera = readCamera()
  const { width, height, heroScale, storyScale, sceneGap } = camera
  for (const name of ['--scene-row', '--pin-height', '--story-tail']) root.style.removeProperty(name)
  for (const name of ['--scene-x', '--flat']) pin.style.removeProperty(name)
  if (pinnedQuery.matches) {
    root.style.setProperty('--pin-height', `${storyScale * height}px`)
    root.style.setProperty('--scene-row', `${heroScale * height + sceneGap}px`)
    // The pin lets go exactly when the last step's copy does.
    const tail = steps.at(-1).querySelector('.step-copy').offsetHeight
    root.style.setProperty(
      '--story-tail',
      `${tail + 16 + parseFloat(getComputedStyle(how).paddingBottom)}px`,
    )
  }
  document.querySelectorAll('.mobile-stage').forEach((frame) => {
    const scale = Math.min(1, frame.clientWidth / width)
    frame.style.height = `${scale * height}px`
    frame.querySelector('.stage').style.setProperty('--stage-scale', scale)
  })
  schedule()
}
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
  // Time spent waiting for the stage to come into view does not count.
  const elapsed = lastTime && !introHolding ? now - lastTime : 16
  lastTime = now
  if (document.hidden) return
  // Read all geometry before any style mutations.
  const pinRect = pin.getBoundingClientRect()
  const trackRect = track.getBoundingClientRect()
  const railRect = document.querySelector('.story-rail').getBoundingClientRect()
  const heroRect = hero.getBoundingClientRect()
  const howRect = how.getBoundingClientRect()
  const rects = steps.map((s) => s.getBoundingClientRect())
  const cardRect = target.getBoundingClientRect()
  const reviewRect = mainStage.querySelector('.review-toolbar').getBoundingClientRect()
  const promptRect = mainStage.querySelector('.prompt-bar').getBoundingClientRect()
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
    let flat = narrowQuery.matches ? 0 : Math.min(1, Math.max(0, scrollY / (innerHeight * 0.8)))
    const content = Math.min(1280, innerWidth - 64)
    const baseScale =
      innerWidth < 1000 ? camera.heroScale : Math.min(1, Math.max(0.65, (innerHeight - 360) / 570))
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
    if (pinnedQuery.matches) {
      const { svh, width, heroLeft, storyScale, pinnedTop } = camera
      const travel = Math.max(1, trackRect.top + scrollY - pinnedTop)
      const distance = Math.min(0.45 * svh, travel * 0.9)
      flat = Math.max(0, Math.min(1, 1 - (travel - scrollY) / distance))
      const storyLeft = (innerWidth - width * storyScale) / 2
      pin.style.setProperty('--flat', flat)
      pin.style.setProperty('--explode', 1 - flat)
      pin.style.setProperty('--stage-scale', baseScale + (storyScale - baseScale) * flat)
      pin.style.setProperty('--tilt-x', `${8 * (1 - flat)}deg`)
      pin.style.setProperty('--tilt-y', `${-12 * (1 - flat)}deg`)
      pin.style.setProperty('--scene-x', `${heroLeft + (storyLeft - heroLeft) * flat}px`)
    }
    pin.classList.toggle('is-flat', flat > 0.96)
    layer.style.opacity = String(1 - flat)
    if (!introDone && !heroVisible) finishIntro()
    if (!introDone) {
      const visiblePart = Math.max(
        0,
        Math.min(innerHeight, stageRect.bottom) - Math.max(0, stageRect.top),
      )
      introHolding = pinnedQuery.matches && introTime === 1900 && visiblePart < stageRect.height * 0.45
      if (!introHolding)
        introTime =
          pinnedQuery.matches && introTime < 1900
            ? Math.min(1900, introTime + elapsed)
            : introTime + elapsed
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
    // Measured from where the pin comes to rest, so the hero demo is not cut short on the way up.
    const pinnedBottom = camera.pinnedTop + camera.storyScale * camera.height
    const storyLine = pinnedBottom + 0.5 * (innerHeight - pinnedBottom)
    const nextStoryOn = pinnedQuery.matches
      ? howRect.top < storyLine
      : !narrowQuery.matches && howRect.top < innerHeight * 0.68
    if (nextStoryOn) {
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
      activeStep = pinnedQuery.matches
        ? rects.reduce((step, rect, i) => (rect.top <= storyLine ? i + 1 : step), 0)
        : closest + 1
      setState(activeStep)
      if (!storyOn || storyStep !== activeStep) story.enter(activeStep)
      storyStep = activeStep
    } else {
      if (storyOn) story.leave()
      storyStep = null
      if (introDone) {
        activeStep = 0
        setState(4)
      }
    }
    storyOn = nextStoryOn
    mainStage.querySelector('.progress-circle svg').style.animationPlayState =
      howRect.bottom > 0 && howRect.top < innerHeight ? 'running' : 'paused'
  }
  steps.forEach((s, i) =>
    s.classList.toggle(
      'is-active',
      reduced || (narrowQuery.matches && !pinnedQuery.matches) || i + 1 === activeStep,
    ),
  )
  keyHeld = interaction.held
  pin.classList.toggle('can-try', canTry())
  // Docked copy: the rail fills exactly to the current number.
  const railProgress = pinnedQuery.matches
    ? Math.min(1, Math.max(0, (pinRect.bottom + 24 - railRect.top) / railRect.height))
    : Math.max(0, (activeStep - 1) / 4)
  document.querySelector('.story-steps').style.setProperty('--story-progress', railProgress)
  pin.style.setProperty('--press', keyHeld ? 1 : press)
  const renderVisible = heroVisible && (!pin.classList.contains('is-flat') || reduced)
  // While the hero types, the cursor slides below the prompt so it never covers the words.
  let aside = null
  if (!introDone && state === 2) {
    const t = Math.min(1, (introTime - 3100) / 300)
    const eased = t * t * (3 - 2 * t)
    const x = Math.min(promptRect.right, innerWidth - 24) - 64
    aside = {
      x: cardRect.right + (x - cardRect.right) * eased,
      y: cardRect.bottom + (promptRect.bottom + 10 - cardRect.bottom) * eased,
    }
  }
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
        aside ||
        (introDone && !interaction.active && state >= 4
          ? { x: reviewRect.right + 16, y: reviewRect.top + 8 }
          : null),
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
  if ((!introDone && !introHolding) || moving) schedule()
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
addEventListener('resize', measure, { passive: true })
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
pinnedQuery.addEventListener('change', measure)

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
document.fonts.ready.then(measure)
measure()
