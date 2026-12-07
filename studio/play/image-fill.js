import { imageFillCoverage, imageFillPolygon, imageFillSpec } from './image-geometry.js'

export { imageFillCoverage, imageFillPolygon, imageFillSpec }

const EMPTY = { kind: 'empty' }

/** Keep the original rectangle API for renderer callers and compatibility tests. */
export function imageFillRect(item, width, height) {
  const spec = imageFillSpec(item, width, height)
  return spec?.kind === 'rect' ? { x: spec.x, y: spec.y, width: spec.width, height: spec.height } : null
}

/**
 * Pixel-space clip shared by Canvas and Pixi callers. `null` paints the whole
 * image, `empty` hides the image's own artwork, anything else is a drawable path.
 * Geometry stays in `image-geometry.js` so coverage sampling and the vector clip
 * cannot drift apart.
 */
export function imageFillClip(item, width, height) {
  const spec = imageFillSpec(item, width, height)
  if (!spec) return null
  if (!(spec.width > 0 && spec.height > 0)) return EMPTY
  if (spec.kind === 'rect') return { kind: 'rect', x: spec.x, y: spec.y, width: spec.width, height: spec.height }
  // A complete radial sweep covers the whole image; no clip path is needed.
  if (spec.amount >= 1) return null
  const points = imageFillPolygon(spec)
  return points.length ? { kind: 'polygon', points: points.flatMap(point => [point.x, point.y]) } : EMPTY
}

/**
 * Apply a shared clip to a Canvas 2D context. Returns false when the caller must
 * skip drawing: a zero-area path would leave the image invisible anyway, and
 * every backend has to agree that amount zero is empty.
 * `scaleX`/`scaleY` stretch local units onto a raster of a different size.
 */
export function clipImageFill(ctx, clip, scaleX = 1, scaleY = 1) {
  if (!clip) return true
  if (clip.kind === 'empty') return false
  ctx.beginPath()
  if (clip.kind === 'rect') {
    ctx.rect(clip.x * scaleX, clip.y * scaleY, clip.width * scaleX, clip.height * scaleY)
  } else {
    const { points } = clip
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i] * scaleX, y = points[i + 1] * scaleY
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
    ctx.closePath()
  }
  ctx.clip()
  return true
}
