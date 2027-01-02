import type { SubjectBox } from '@/types'

type Point = { x: number; y: number }
type Ctx = CanvasRenderingContext2D
const oval = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
]
const ink = '#2a1928'
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

export function faceBounds(faces: Point[][]): SubjectBox | undefined {
  if (!faces.length) return
  const points = faces.flatMap(f => oval.map(i => f[i]))
  const xs = points.map(p => clamp(p.x * 100, 0, 100)),
    ys = points.map(p => clamp(p.y * 100, 0, 100))
  const x = Math.min(...xs),
    y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

function fill(ctx: Ctx, path: string, color: string) {
  ctx.fillStyle = color
  ctx.fill(new Path2D(path))
}
function dot(ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
  ctx.fill()
}

// Coordinates are normalized per eye. The near and far eye differ in width on three-quarter views.
function eye(ctx: Ctx, p: Point[], right: boolean, unit: number) {
  const [outer, inner, top, bottom, pupil, browStart, browPeak, browEnd] = (
    right ? [263, 362, 386, 374, 473, 336, 334, 300] : [33, 133, 159, 145, 468, 107, 105, 70]
  ).map(i => p[i])
  const w = distance(outer, inner)
  if (w < unit * 0.08) return
  const center = mid(top, bottom)
  const angle = Math.atan2(outer.y - inner.y, outer.x - inner.x)
  const dir = right ? 1 : -1
  const opening = distance(top, bottom) / w
  const laughing = distance(p[13], p[14]) / unit > 0.09
  const closed = opening < (laughing ? 0.28 : 0.128)
  const profile = distance(p[33], p[263]) / unit < 0.43
  // Pool the gaze across the eyelids, so an oblique far eye cannot drift
  // independently of the near one when its landmarks span very few pixels.
  const other = right ? mid(p[159], p[145]) : mid(p[386], p[374])
  const opposite = right ? p[468] : p[473]
  const totalWidth = w + (right ? distance(p[33], p[133]) : distance(p[263], p[362]))
  const gaze = (pupil.x - center.x + opposite.x - other.x) / totalWidth
  const skew = profile ? -0.22 : (0.76 * gaze + (0.24 * (pupil.x - center.x)) / w) * dir
  ctx.save()
  ctx.translate(center.x, center.y)
  ctx.rotate(angle)
  ctx.scale(w * 1.28, w * 1.28 * dir)
  if (closed) {
    fill(ctx, 'M-.54 0 Q-.12 -.4 .51 -.09 L.64 -.14 Q.57 -.05 .48 -.035 Q.01 -.21 -.54 0', ink)
  } else {
    const h = profile ? 0.82 : clamp(opening * 2.6, 0.72, 1.08)
    ctx.scale(1, h)
    const shape = new Path2D('M-.52 .086 C-.32 -.42 .21 -.51 .46 -.21 Q.51 .01 .31 .22 Q-.14 .36 -.52 .086')
    ctx.fillStyle = '#fffaf6'
    ctx.fill(shape)
    ctx.save()
    ctx.clip(shape)
    const x = clamp(skew * 0.89, -0.178, 0.17),
      y = clamp((pupil.y - center.y) / w, -0.1, 0.09) - 0.07
    dot(ctx, x, y, 0.284, 0.377, ink)
    const iris = ctx.createLinearGradient(0, -0.19, 0, 0.28)
    iris.addColorStop(0, '#281631')
    iris.addColorStop(0.64, '#90414b')
    iris.addColorStop(1, '#ffbb59')
    dot(ctx, x, y, 0.25, 0.337, iris)
    dot(ctx, x, y - 0.035, 0.145, 0.244, '#211321')
    dot(ctx, x + 0.065, y + 0.223, 0.069, 0.035, '#ffcc82')
    fill(ctx, 'M-.6 -.5 H.6 V-.13 Q.08 -.23 -.6 .04Z', '#58345552')
    dot(ctx, x - 0.11 * dir, y - 0.11, 0.084, 0.094, 'white')
    dot(ctx, x + 0.14 * dir, y + 0.08, 0.039, 0.046, 'white')
    ctx.restore()
    fill(
      ctx,
      'M-.54 .115 C-.34 -.44 .19 -.6 .5 -.27 L.63 -.34 L.52 -.19 L.618 -.21 L.46 -.065 C.32 -.44 -.27 -.39 -.54 .115',
      ink
    )
    fill(
      ctx,
      'M-.03 .284 Q.32 .25 .44 .077 Q.34 .31 -.03 .284 M-.44 -.15 Q-.22 -.52 .19 -.476 Q-.23 -.57 -.44 -.15',
      ink
    )
  }
  ctx.restore()
  ctx.beginPath()
  ctx.moveTo(browStart.x, browStart.y)
  ctx.quadraticCurveTo(browPeak.x, browPeak.y - unit * 0.028, browEnd.x, browEnd.y)
  ctx.quadraticCurveTo(browPeak.x, browPeak.y + unit * 0.011, browStart.x, browStart.y + unit * 0.015)
  ctx.fillStyle = ink
  ctx.fill()
}

function mouth(ctx: Ctx, p: Point[]) {
  const [a, b, upper, lower] = [61, 291, 13, 14].map(i => p[i])
  const w = distance(a, b)
  const center = mid(a, b)
  const dy = ((upper.y - center.y) * (b.x - a.x) - (upper.x - center.x) * (b.y - a.y)) / (w * w)
  const h = clamp(distance(upper, lower) / w, 0, 0.54)
  ctx.save()
  ctx.translate(center.x, center.y)
  ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x))
  ctx.scale(w * 0.91, w * 1.03)
  if (h > 0.165) {
    const edge = 'M-.5 0 Q-.03 ' + dy * 1.9 + ' .5 0'
    const shape = new Path2D(edge + ' Q.02 ' + (dy + h) * 2.1 + ' -.5 0Z')
    ctx.fillStyle = '#7b2d43'
    ctx.fill(shape)
    ctx.strokeStyle = ink
    ctx.lineWidth = 0.034
    ctx.stroke(shape)
    ctx.clip(shape)
    dot(ctx, 0.04, dy + 1.1 * h, 0.36, h * 0.47, '#f78083')
    fill(ctx, edge + ' Q0 ' + (dy + 0.33 * h) * 2 + ' -.5 0', '#fffdf2')
  } else {
    const d = clamp(dy * 2, -0.16, 0.32)
    fill(
      ctx,
      'M-.44 0 Q-.14 ' +
        (d - 0.05) +
        ' .11 ' +
        d * 0.47 +
        ' Q.28 ' +
        d * 0.53 +
        ' .47 -.045 Q.14 ' +
        (d + 0.06) +
        ' -.44 0',
      ink
    )
    fill(ctx, 'M-.17 .22 Q.01 .26 .14 .2 Q.02 .315 -.17 .22', '#c66d6c')
  }
  ctx.restore()
}

// Replace the photographic face plane while retaining its outline, turn and expression.
export function drawFaces(ctx: Ctx, faces: Point[][], source: ImageData) {
  const { width, height, data } = source
  for (const face of faces) {
    const p = face.map(({ x, y }) => ({ x: x * width, y: y * height }))
    const unit = distance(p[10], p[152])
    if (unit < 45) continue
    const tilt = Math.atan2(p[263].y - p[33].y, p[263].x - p[33].x)
    const ax = Math.cos(tilt),
      ay = Math.sin(tilt)
    const sideView = distance(p[33], p[263]) / unit < 0.43
    const jaw = new Path2D()
    // Face Mesh reports the anatomical oval, which passes *behind* the far
    // eyelid on a three-quarter view. Expand that temple in the local eye
    // axis just enough to enclose the outer lashes, nose and lip corner.
    const horizontal = (q: Point) => q.x * ax + q.y * ay
    const side = horizontal(p[1]) > horizontal(p[168]) ? 1 : -1
    const anchor = side === 1 ? p[454] : p[234]
    const extension = Math.min(
      0.14 * unit,
      Math.max(
        0,
        side * (horizontal(p[side === 1 ? 263 : 33]) - horizontal(anchor)) + 0.065 * unit,
        side * (horizontal(p[1]) - horizontal(anchor)) + 0.043 * unit,
        side * (horizontal(p[side === 1 ? 291 : 61]) - horizontal(anchor)) + 0.018 * unit
      )
    )
    const points = oval.map((i, j) => {
      const reach = Math.max(0, 1 - Math.min(j, oval.length - j) / 7)
      const temple = side === 1 ? j : oval.length - j
      const extra = side * extension * clamp(Math.min((temple - 3) / 3, (16 - temple) / 6), 0, 1)
      return {
        x: p[i].x + (p[10].x - p[152].x) * reach * 0.2 + ax * extra,
        y: p[i].y + (p[10].y - p[152].y) * reach * 0.2 + ay * extra,
      }
    })
    const start = mid(points.at(-1)!, points[0])
    jaw.moveTo(start.x, start.y)
    points.forEach((a, i) => {
      const end = mid(a, points[(i + 1) % points.length])
      jaw.quadraticCurveTo(a.x, a.y, end.x, end.y)
    })
    jaw.closePath()
    const sample = [50, 280, 4, 205, 425, 101, 330, 116, 345, 151]
      .map(i => {
        const k = (clamp(Math.round(p[i].y), 0, height - 1) * width + clamp(Math.round(p[i].x), 0, width - 1)) * 4
        return data[k] * 0.36 + data[k + 1] * 0.54 + data[k + 2] * 0.1
      })
      .sort((a, b) => a - b)[7]
    const t = clamp((sample - 44) / 119, 0, 1)
    const skin =
      'rgb(' + Math.round(151 + t * 104) + ' ' + Math.round(88 + t * 146) + ' ' + Math.round(73 + t * 146) + ')'
    const nose = p[1],
      chin = p[152]
    const d = unit / 100
    // In profile the mesh's far jaw can cut through the nose or mouth.
    // Keep the inferred profile, and draw both eyes only if both lids are visible.
    if (sideView) {
      const eyeWidths = [distance(p[33], p[133]), distance(p[263], p[362])]
      for (const right of [false, true]) {
        const span = eyeWidths[Number(right)]
        if (span < Math.max(unit * 0.08, Math.max(...eyeWidths) * 0.52)) continue
        const { x, y } = p[right ? 386 : 159]
        const radius = Math.min(d * 17, span * 0.94)
        ctx.save()
        const veil = ctx.createRadialGradient(x, y, radius * 0.31, x, y, radius)
        veil.addColorStop(0, skin)
        veil.addColorStop(1, skin.replace(')', ' / 0)'))
        dot(ctx, x, y, radius, radius, veil)
        eye(ctx, p, right, unit)
        ctx.restore()
      }
      continue
    }
    const left = clamp(Math.floor(Math.min(...points.map(q => q.x)) - 3 * d), 0, width - 1)
    const upper = clamp(Math.floor(Math.min(...points.map(q => q.y)) - 3 * d), 0, height - 1)
    const w = clamp(Math.ceil(Math.max(...points.map(q => q.x)) - left + 3 * d), 1, width - left)
    const h = clamp(Math.ceil(Math.max(...points.map(q => q.y)) - upper + 3 * d), 1, height - upper)
    const before = ctx.getImageData(left, upper, w, h)
    ctx.save()
    ctx.strokeStyle = ink
    ctx.lineWidth = Math.max(2, unit * 0.007)
    ctx.stroke(jaw)
    ctx.clip(jaw)
    // Fade the skin colour into the neck and temples rather than drawing a flat oval.
    const tint = ctx.createRadialGradient(nose.x, nose.y, 0.03 * unit, nose.x, nose.y, 0.52 * unit)
    tint.addColorStop(0, skin)
    tint.addColorStop(0.53, skin.replace(')', ' / 0.99)'))
    tint.addColorStop(1, skin.replace(')', ' / 0.74)'))
    ctx.fillStyle = tint
    ctx.fill(jaw)
    ctx.save()
    ctx.translate(nose.x, nose.y)
    ctx.rotate(tilt)
    ctx.scale(d, d)
    ctx.scale(side, 1)
    fill(ctx, 'M-76 -62 Q-16 -40 37 -45 L64 -35 Q12 -43 -34 -26 Q-41 -8 -34 8 Q-23 32 6 43 L-72 41Z', '#ac214817')
    fill(ctx, 'M-2 -6 L2 .1 L-4 2.5 L-1 0Z', '#a8384966')
    fill(ctx, 'M-.6 -3 Q-.3 -1 1.5 .1 L-.7 1.2 L.35 0Z', ink)
    dot(ctx, -2, -3, 1.25, 0.63, '#fff5e1')
    ctx.restore()
    for (const i of [50, 280]) {
      const { x, y } = p[i]
      const blush = ctx.createRadialGradient(x, y, 0, x, y, unit * 0.152)
      blush.addColorStop(0, '#ff4c6563')
      blush.addColorStop(1, '#f24b7100')
      dot(ctx, x, y, unit * 0.17, unit * 0.11, blush)
      for (let j = -2; j <= 2; j++) {
        ctx.beginPath()
        ctx.moveTo(x + (j * 2 - 1) * d, y + 1.4 * d)
        ctx.lineTo(x + (j * 2 + 1) * d, y - 1.4 * d)
        ctx.strokeStyle = '#c14d586e'
        ctx.lineWidth = 0.65 * d
        ctx.stroke()
      }
    }
    eye(ctx, p, false, unit)
    eye(ctx, p, true, unit)
    if (distance(p[61], p[291]) > unit * 0.08 && chin.y > p[13].y) mouth(ctx, p)
    ctx.restore()
    // Restore fringe, glasses edges at temples and foreground locks. Fade into the
    // original ink plate on the hairline instead of drawing an oval over the hair.
    const layer = ctx.getImageData(left, upper, w, h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = 4 * (y * w + x),
          k = 4 * ((y + upper) * width + x + left)
        const u = ((x + left - p[168].x) * ax + (y + upper - p[168].y) * ay) / unit
        const v = ((y + upper - p[168].y) * ax - (x + left - p[168].x) * ay) / unit
        const light = data[k] * 0.36 + data[k + 1] * 0.54 + data[k + 2] * 0.1
        const dark = clamp((sample * 0.52 - light) / 25, 0, 1)
        const border = clamp(Math.max((-v - 0.07) * 18, (Math.abs(u) - 0.298) * 23), 0, 1)
        const fade = clamp((-v - 0.15) * 5, 0, 1)
        const fringe = Math.max(
          border * dark,
          fade,
          clamp((-v - 0.02) * 9, 0, 1) * dark,
          clamp((Math.abs(u) - 0.23) * 5, 0, 0.55) * dark
        )
        const keep = side * u > 0 && v > -0.06 && v < 0.38 ? fringe * 0.22 : fringe
        for (let c = 0; c < 3; c++) layer.data[i + c] += keep * (before.data[i + c] - layer.data[i + c])
      }
    ctx.putImageData(layer, left, upper)
  }
}
