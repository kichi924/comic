import type { AnimeStyle } from './styles'

const unit = (n: number) => Math.min(1, Math.max(0, n))
const curve = (n: number) => {
  const x = unit(n)
  return x * x * (3 - 2 * x)
}

// Separate plates keep the pen work independent of the lighting and flat fills.
// Screen dots use a rotated lattice anchored in panel space, not random noise.
export function printAnime(
  ctx: CanvasRenderingContext2D,
  source: ImageData,
  plate: HTMLCanvasElement,
  style: AnimeStyle
) {
  const { width: w, height: h } = source
  ctx.drawImage(plate, 0, 0, w, h)
  const line = ctx.getImageData(0, 0, w, h).data
  const image = ctx.createImageData(w, h),
    pixels = image.data
  const blur = document.createElement('canvas')
  blur.width = Math.ceil(w / 4)
  blur.height = Math.ceil(h / 4)
  const b = blur.getContext('2d')!
  ctx.putImageData(source, 0, 0)
  b.imageSmoothingQuality = 'high'
  b.drawImage(ctx.canvas, 0, 0, blur.width, blur.height)
  ctx.drawImage(blur, 0, 0, w, h)
  const washed = ctx.getImageData(0, 0, w, h).data
  const sketch = style === 'mangaSketch',
    mono = style === 'mangaMono'
  const soft = style === 'mangaBlush'
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      const r = washed[p],
        g = washed[p + 1],
        b = washed[p + 2],
        v = r * 0.27 + g * 0.62 + b * 0.11
      const pen = curve((248 - line[p]) / (sketch ? 119 : 138))
      pixels[p + 3] = 255
      if (sketch || mono) {
        const d = 1 - curve((v - 28) / 120)
        const u = ((x + 2 * Math.floor(y / 4)) % 4) - 1.5,
          t = (y % 4) - 1.5
        const dot = curve((d * 4.6 - u * u - t * t + 0.72) / 1.44)
        const black = sketch
          ? 0.25 * (1 - curve((v - 26) / 35))
          : Math.max(1 - curve((v - 25) / 25), 0.22 * d + 0.56 * dot)
        const l = 255 - 246 * Math.max(pen, black)
        pixels[p] = pixels[p + 1] = pixels[p + 2] = l
      } else {
        const shadow = curve((v - 40) / 38)
        const mid = curve((v - 94) / 27)
        const sun = curve((v - 144) / 49)
        const lum = 25 + v * 0.34 + shadow * 51 + mid * 51 + sun * 43
        const chroma = (soft ? 0.88 : 1.37) * (0.41 + 0.59 * shadow)
        const fillR = lum + (r - v) * chroma + mid * 11 + (soft ? 37 : 1)
        const fillG = lum + (g - v) * chroma + mid * 3 + (soft ? 18 : 0)
        const fillB = lum + (b - v) * chroma + (1 - sun) * 22 + (soft ? 31 : 6)
        const alpha = pen * (soft ? 0.81 : 0.94)
        pixels[p] = fillR + ((soft ? 86 : 27) - fillR) * alpha
        pixels[p + 1] = fillG + ((soft ? 43 : 21) - fillG) * alpha
        pixels[p + 2] = fillB + ((soft ? 72 : 43) - fillB) * alpha
      }
    }
  ctx.putImageData(image, 0, 0)
}
