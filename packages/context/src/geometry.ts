import type { ImageRect, ViewportState } from '../../contracts/src'
export function crop(
  b: Omit<ImageRect, 'space'>,
  vp: Pick<ViewportState, 'widthCss' | 'heightCss'>,
  width: number,
  height: number,
  margin = 24,
): ImageRect {
  const sx = width / vp.widthCss,
    sy = height / vp.heightCss
  if (
    ![b.x, b.y, b.width, b.height, margin].every(Number.isFinite) ||
    margin < 0 ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    Math.min(width, height, vp.widthCss, vp.heightCss) <= 0 ||
    !Number.isFinite(sx + sy) ||
    Math.abs(sx - sy) > 0.005 ||
    Math.min(b.width, b.height) < 4 ||
    b.x >= vp.widthCss ||
    b.y >= vp.heightCss ||
    b.x + b.width <= 0 ||
    b.y + b.height <= 0
  )
    throw Error('CAPTURE_UNSTABLE')
  const x = Math.max(0, Math.floor((b.x - margin) * sx)),
    y = Math.max(0, Math.floor((b.y - margin) * sy))
  return {
    space: 'image-pixel',
    x,
    y,
    width: Math.min(width, Math.ceil((b.x + b.width + margin) * sx)) - x,
    height: Math.min(height, Math.ceil((b.y + b.height + margin) * sy)) - y,
  }
}
