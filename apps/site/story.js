// Plays the steps that show an action: the drag, the typed request and the press on Deploy.
export function createStory({ stage, setProgress, request, reduced }) {
  const text = stage.querySelector('.request-text')
  let previous = null
  let frame = 0
  function clear() {
    cancelAnimationFrame(frame)
    frame = 0
    text.textContent = request
    stage.classList.remove(
      'marching',
      'typing',
      'typing-idle',
      'enter-pressed',
      'deploy-pressed',
      'deploy-pending',
    )
    setProgress(1)
  }
  function enter(step) {
    const from = previous
    clear()
    previous = step
    if (reduced) return
    const draw = step === 1 && (from === null || from === 0)
    if (!draw && step !== 2 && step !== 5) return
    const start = performance.now()
    if (draw) {
      setProgress(0)
      stage.classList.add('marching')
    }
    if (step === 2) {
      text.textContent = ''
      stage.classList.add('typing', 'typing-idle')
    }
    if (step === 5) stage.classList.add('deploy-pending')
    function tick(now) {
      const time = now - start
      let duration = 650
      if (draw) {
        const p = Math.min(1, time / duration)
        setProgress(p * p * (3 - 2 * p))
      } else if (step === 2) {
        const typed = Math.max(0, Math.min(request.length, Math.floor((time - 350) / 34)))
        text.textContent = request.slice(0, typed)
        const pressAt = 350 + request.length * 34 + 260
        duration = pressAt + 220
        stage.classList.toggle('typing-idle', time < 350 || typed === request.length)
        stage.classList.toggle('enter-pressed', time >= pressAt)
      } else {
        duration = 800
        stage.classList.toggle('deploy-pressed', time >= 600 && time < 760)
      }
      if (time < duration) frame = requestAnimationFrame(tick)
      else clear()
    }
    frame = requestAnimationFrame(tick)
  }
  return {
    enter,
    leave() {
      clear()
      previous = null
    },
  }
}
