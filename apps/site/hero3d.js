import * as THREE from 'three'
import { RoomEnvironment } from './vendor/RoomEnvironment.js'

// The objects live in screen coordinates; the interface remains accessible DOM.
export function createHeroObjects(layer, { reduced = false } = {}) {
  const probe = document.createElement('canvas')
  let gl
  try {
    gl = probe.getContext('webgl2', { alpha: true, antialias: true })
  } catch {
    return null
  }
  if (!gl) return null
  let renderer
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: probe,
      context: gl,
      alpha: true,
      antialias: true,
    })
  } catch {
    return null
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.setClearColor(0, 0)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.85
  layer.append(renderer.domElement)
  layer.classList.add('has-webgl')
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000)
  camera.position.z = 1000
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = pmrem.fromScene(room, 0.04)
  scene.environment = environment.texture
  room.dispose()
  pmrem.dispose()
  const light = new THREE.DirectionalLight(0xffffff, 1.5)
  light.position.set(-300, 500, 600)
  scene.add(light)
  const pink = new THREE.MeshPhysicalMaterial({
    color: '#F52F86',
    roughness: 0.27,
    metalness: 0.05,
    clearcoat: 0.6,
    clearcoatRoughness: 0.23,
  })
  const ink = new THREE.MeshPhysicalMaterial({
    color: '#1F0E18',
    roughness: 0.36,
    clearcoat: 0.2,
  })
  const arrow = new THREE.Shape()
  arrow.moveTo(0, 0)
  arrow.lineTo(0, -82)
  arrow.lineTo(22, -62)
  arrow.lineTo(40, -100)
  arrow.lineTo(54, -93)
  arrow.lineTo(36, -57)
  arrow.lineTo(74, -57)
  arrow.closePath()
  const arrowGeo = new THREE.ExtrudeGeometry(arrow, {
    depth: 14,
    bevelEnabled: true,
    bevelSegments: 4,
    steps: 1,
    bevelSize: 1.5,
    bevelThickness: 1.5,
    curveSegments: 12,
  })
  const cursor = new THREE.Mesh(arrowGeo, [
    pink,
    new THREE.MeshPhysicalMaterial({
      color: '#c51f68',
      roughness: 0.36,
      clearcoat: 0.25,
    }),
  ])
  scene.add(cursor)
  function roundRect(w, h, radius) {
    const s = new THREE.Shape(),
      x = -w / 2,
      y = -h / 2
    s.moveTo(x + radius, y)
    s.lineTo(x + w - radius, y)
    s.quadraticCurveTo(x + w, y, x + w, y + radius)
    s.lineTo(x + w, y + h - radius)
    s.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
    s.lineTo(x + radius, y + h)
    s.quadraticCurveTo(x, y + h, x, y + h - radius)
    s.lineTo(x, y + radius)
    s.quadraticCurveTo(x, y, x + radius, y)
    return s
  }
  const key = new THREE.Group()
  const keyGeo = new THREE.ExtrudeGeometry(roundRect(98, 98, 16), {
    depth: 20,
    bevelEnabled: true,
    bevelSize: 5,
    bevelThickness: 5,
    bevelSegments: 5,
    steps: 1,
    curveSegments: 16,
  })
  key.add(new THREE.Mesh(keyGeo, ink))
  // A curved top, recessed at its centre, gives the cap a shallow dish.
  const topGeo = new THREE.PlaneGeometry(83, 83, 24, 24)
  const position = topGeo.attributes.position
  for (let i = 0; i < position.count; i++) {
    let x = position.getX(i),
      y = position.getY(i)
    const limit = 41.5,
      r = 10
    if (Math.abs(x) > limit - r && Math.abs(y) > limit - r) {
      const cx = Math.sign(x) * (limit - r),
        cy = Math.sign(y) * (limit - r)
      const dx = x - cx,
        dy = y - cy,
        d = Math.hypot(dx, dy)
      if (d > r) {
        x = cx + (dx * r) / d
        y = cy + (dy * r) / d
      }
    }
    const dish = 4 * Math.max(0, 1 - (x / 42) ** 2) * Math.max(0, 1 - (y / 42) ** 2)
    position.setXYZ(i, x, y, 31 - dish)
  }
  topGeo.computeVertexNormals()
  const legend = document.createElement('canvas')
  legend.width = legend.height = 256
  const ctx = legend.getContext('2d')
  ctx.fillStyle = '#24121e'
  ctx.fillRect(0, 0, 256, 256)
  ctx.fillStyle = '#F52F86'
  ctx.font = '600 144px system-ui'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('S', 128, 137)
  const texture = new THREE.CanvasTexture(legend)
  texture.colorSpace = THREE.SRGBColorSpace
  key.add(
    new THREE.Mesh(
      topGeo,
      new THREE.MeshPhysicalMaterial({
        map: texture,
        roughness: 0.4,
        clearcoat: 0.15,
      }),
    ),
  )
  key.rotation.set(0.32, -0.28, -0.16)
  scene.add(key)
  const shade = document.createElement('canvas')
  shade.width = shade.height = 128
  const sc = shade.getContext('2d'),
    gradient = sc.createRadialGradient(64, 64, 4, 64, 64, 64)
  gradient.addColorStop(0, 'rgba(31,14,24,.28)')
  gradient.addColorStop(1, 'rgba(31,14,24,0)')
  sc.fillStyle = gradient
  sc.fillRect(0, 0, 128, 128)
  const shadowTexture = new THREE.CanvasTexture(shade)
  const cursorShadow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
    }),
  )
  const keyShadow = cursorShadow.clone()
  scene.add(cursorShadow, keyShadow)
  let width = 0,
    height = 0,
    lastX = 0,
    lastY = 0,
    stillRendered = false
  return {
    render({ bounds, card, stage, progress = 1, press = 0, visible = true, pointer = null }) {
      if (!visible || document.hidden || (reduced && stillRendered)) return
      if (bounds.width !== width || bounds.height !== height) {
        width = bounds.width
        height = bounds.height
        renderer.setSize(width, height, false)
        camera.left = -width / 2
        camera.right = width / 2
        camera.top = height / 2
        camera.bottom = -height / 2
        camera.updateProjectionMatrix()
      }
      const small = innerWidth < 600,
        scale = small ? 0.52 : innerWidth < 1000 ? 0.8 : 1
      const x = pointer ? pointer.x - bounds.left : card.left - bounds.left + card.width * progress
      const y = pointer ? pointer.y - bounds.top : card.top - bounds.top + card.height * progress
      cursor.position.set(x - width / 2, height / 2 - y, 100)
      cursor.rotation.set(
        Math.max(-0.12, Math.min(0.12, (y - lastY) * 0.0015)),
        Math.max(-0.12, Math.min(0.12, (x - lastX) * 0.0015)),
        0,
      )
      cursor.scale.setScalar(scale)
      const cornerX = stage.left - bounds.left + 12 * scale
      const keyX = innerWidth < 1000 ? Math.max(84 * scale - bounds.left, cornerX) : cornerX
      const keyY = stage.bottom - bounds.top - 20 * scale
      key.position.set(keyX - width / 2, height / 2 - keyY - press * 6, 70 - press * 6)
      key.scale.setScalar(scale * 1.25)
      cursorShadow.position.set(cursor.position.x + 30 * scale, cursor.position.y - 80 * scale, 0)
      cursorShadow.scale.set(140 * scale, 80 * scale, 1)
      keyShadow.position.set(key.position.x + 16 * scale, key.position.y - 36 * scale, 0)
      keyShadow.scale.set(210 * scale, 100 * scale, 1)
      lastX = x
      lastY = y
      renderer.render(scene, camera)
      stillRendered = true
    },
    dispose() {
      scene.traverse((obj) => {
        obj.geometry?.dispose()
        if (obj.material) obj.material.dispose()
      })
      texture.dispose()
      shadowTexture.dispose()
      environment.dispose()
      renderer.dispose()
      probe.remove()
    },
  }
}
